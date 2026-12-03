// 畫面、事件、狀態切換。文案來自 content.js（缺漏時有後備，不會崩潰）。
import * as D from './data.js';
import * as E from './engine.js';
import * as Audio from './audio.js';

let C = {};
try { C = await import('./content.js'); } catch (err) { console.warn('content.js 載入失敗，改用內建後備文案', err); }

/* ============ 文案存取（含後備） ============ */
const get = (o, k) => (o && typeof o === 'object' ? o[k] : undefined);
const U = (path, fb = '') => { const v = path.split('.').reduce((o, k) => get(o, k), C.UI_TEXT); return typeof v === 'string' ? v : fb; };
const fmt = (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => (o[k] ?? ''));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const chT = (id) => get(C.CHARACTER_TEXT, id) || {};
const noteOf = (id) => get(C.CATEGORY_NOTES, id) || {};
const barrierT = (id) => { const t = get(C.BARRIER_TEXT, id) || {}; return { title: t.title || D.BARRIER_BY_ID[id]?.label || id, desc: t.desc || '' }; };
const supportT = (tag) => { const t = get(C.SUPPORT_TEXT, 's_' + tag) || {}; return { title: t.title || D.TAGS[tag].support, desc: t.desc || '', curbCut: t.curbCut || '' }; };
const eventT = (id) => { const t = get(C.EVENT_TEXT, id) || {}; return { title: t.title || D.EVENT_BY_ID[id]?.label || id, desc: t.desc || D.EVENT_BY_ID[id]?.rule || '' }; };
const tokenName = (t) => U('tokens.' + t, D.TOKENS[t].name);

const T = { // 內建介面用語（UI_TEXT 有對應鍵時優先使用 UI_TEXT）
  title: U('title', '一起辦畢展！'), subtitle: U('subtitle', '共好學園'),
  tagline: U('tagline', '全班只剩 6 天就要開畢業展！排除校園障礙，讓每個人都能發揮。'),
  quick: U('buttons.quickStart', '快速開始'), custom: U('buttons.customStart', '自選隊伍'),
  how: U('buttons.howToPlay', '怎麼玩'), gallery: U('buttons.gallery', '角色圖鑑'),
  reset: U('buttons.reset', '重設'), again: U('buttons.playAgain', '再玩一次（同隊）'), home: U('buttons.home', '回首頁'),
  random: U('buttons.random', '隨機'), rest: U('buttons.rest', '休息'),
  pts: U('supportPoints', '支持點'),
};

/* ============ 狀態 ============ */
const LS = 'expo-together.v1';
const store = { get(k) { try { return localStorage.getItem(LS + '.' + k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(LS + '.' + k, v); } catch { /* ignore */ } } };
const prefersReduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const savedReduce = store.get('reduce');
const ui = {
  view: 'home', back: 'home',
  settings: {
    big: store.get('big') === '1',
    contrast: store.get('contrast') === '1',
    reduce: savedReduce === null ? prefersReduce : savedReduce === '1',
    sound: store.get('sound') !== '0',
  },
  setup: { team: [], players: 1, difficulty: 'normal' },
  cfg: null, game: null, selected: null,
  flipped: new Set(), justFlipped: null,
  logItems: [], logCursor: 0,
  reveal: null, tut: { step: 0, next: 'home' },
  idle: null, confirm: false, note: '', focus: null, anim: null,
};

const REVEAL_MS = 400; // 逐展區揭示：每個展區（含其貢獻、進度、完成）一次顯示
const $app = document.getElementById('app');
const $live = document.getElementById('sr-live');

function applySettings() {
  const r = document.documentElement;
  r.dataset.big = String(ui.settings.big); r.dataset.contrast = ui.settings.contrast ? 'high' : 'normal'; r.dataset.reduce = String(ui.settings.reduce);
  Audio.setEnabled(ui.settings.sound);
}
function announce(text) {
  if (!text) return;
  const p = document.createElement('p'); p.textContent = text; $live.appendChild(p);
  while ($live.childNodes.length > 8) $live.removeChild($live.firstChild);
}

/* ============ 小型 HTML 元件 ============ */
const A = (action, arg = '') => `data-action="${action}" data-arg="${esc(arg)}" data-fk="${action}:${esc(arg)}"`;
const tok = (t, n) => `<span class="tok tok-${t}"><span aria-hidden="true">${D.TOKENS[t].icon}</span><span>${esc(tokenName(t))}</span>${n != null ? `<b>${n}</b>` : ''}</span>`;
const tagChip = (tag) => `<span class="tagchip"><span aria-hidden="true">${D.TAGS[tag].icon}</span>${esc(supportT(tag).title)}</span>`;
const avatar = (id) => { const c = D.CHAR_BY_ID[id]; const h = (D.CHAR_IDS.indexOf(id) * 47 + 20) % 360; return `<span class="avatar" style="--h:${h}" aria-hidden="true">${esc(c.name.slice(-1))}</span>`; };
const nameOf = (id) => D.CHAR_BY_ID[id].name;
const boothName = (id) => D.BOOTH_BY_ID[id].name;
const LOG_ICON = { contrib: '🛠️', penalty: '⚠️', bonus: '✨', booth: '📊', done: '🎉', points: '🪙', event: '🎁', barrier: '🚧', support: '🧱', info: '•' };
const LOG_LABEL = { contrib: '貢獻', penalty: '障礙', bonus: '紅利', booth: '進度', done: '完成', points: '支持點', event: '事件', barrier: '障礙卡', support: '建置', info: '' };

/* ============ 流程 ============ */
function go(view, opts = {}) { ui.view = view; ui.focus = opts.focus ?? 'main'; render(); window.scrollTo(0, 0); }
function clearReveal() { if (ui.reveal?.timer) clearTimeout(ui.reveal.timer); ui.reveal = null; }

function startGame(cfg) {
  clearReveal();
  ui.cfg = { team: [...cfg.team], players: cfg.players, difficulty: cfg.difficulty };
  ui.game = E.createGame({ ...ui.cfg, seed: E.randomSeed() });
  ui.logItems = []; ui.logCursor = 0; ui.flipped = new Set(); ui.justFlipped = null;
  E.startDay(ui.game); ui.logCursor = ui.game.log.length; autoSelect();
  announce(`第 1 天開始。`);
  if (store.get('tutorial') !== '1') { ui.tut = { step: 0, next: 'game' }; go('tutorial'); } else go('game', { focus: '#phase-title' });
}
function quickStart() { startGame({ team: E.randomTeam(), players: 1, difficulty: 'normal' }); }
function pullLog() {
  const fresh = ui.game.log.slice(ui.logCursor); ui.logCursor = ui.game.log.length;
  ui.logItems.push(...fresh);
  if (fresh.length) announce(fresh.map(e => e.text).join(' '));
}
function autoSelect() {
  const g = ui.game; if (!g) return;
  ui.selected = g.phase === 'assign' ? (g.team.find(c => !g.assign[c]) ?? null) : null;
}
function resetAll() {
  clearReveal(); ui.game = null; ui.idle = null; ui.confirm = false; ui.selected = null; ui.note = '';
  go('home');
}
function phaseKey(g) { return ui.reveal ? 'resolving' : g.phase; }
/** 畫面上顯示的支持點：翻牌前不先洩漏「家長志工」等事件帶來的加點；結算動畫中顯示結算前的點數 */
function shownPoints(g) {
  if (ui.reveal) return ui.reveal.pointsBefore;
  if (g.phase === 'challenge') return g.points - g.today.cards.reduce((a, c, i) => a + (!ui.flipped.has(i) && c.points ? c.points : 0), 0);
  return g.points;
}

/** 把結算紀錄分成「一個展區一組」：貢獻 → 進度 →（完成）；最後的支持點紀錄自成一組 */
function groupEntries(entries) {
  const groups = []; let cur = [];
  entries.forEach((e, i) => {
    cur.push(i);
    if (e.kind === 'done' || (e.kind === 'booth' && entries[i + 1]?.kind !== 'done')) { groups.push(cur); cur = []; }
  });
  if (cur.length) groups.push(cur);
  return groups;
}
function doResolve() {
  const g = ui.game;
  if (!E.canResolve(g)) return;
  const before = {}; for (const id of D.BOOTH_IDS) before[id] = { progress: { ...g.booths[id].progress }, done: g.booths[id].done };
  const pointsBefore = g.points;
  const { entries } = E.resolveDay(g);
  ui.logCursor = g.log.length; // 結算紀錄改由逐步揭示加入
  ui.reveal = { entries, groups: groupEntries(entries), gi: 0, shown: 0, before, pointsBefore, timer: null };
  ui.selected = null;
  Audio.play('click');
  if (ui.settings.reduce) { finishReveal(true); return; }
  render(); scheduleReveal();
}
function scheduleReveal() {
  const r = ui.reveal; if (!r) return;
  r.timer = setTimeout(() => stepReveal(), REVEAL_MS);
}
function pushEntry(e) { ui.logItems.push({ day: ui.game.day, kind: e.kind, text: e.text }); }
function stepReveal() {
  const r = ui.reveal; if (!r) return;
  const grp = r.groups[r.gi++] || [];
  const es = grp.map(i => r.entries[i]);
  es.forEach(pushEntry); r.shown += es.length;
  if (es.length) {
    announce(es.map(e => e.text).join(' '));
    const kinds = es.map(e => e.kind);
    Audio.play(kinds.includes('done') ? 'complete' : kinds.includes('penalty') ? 'penalty' : kinds.includes('contrib') ? 'contrib' : kinds.includes('bonus') ? 'buy' : 'click');
  }
  ui.anim = { pulse: [...es].reverse().find(e => e.snap)?.snap.booth || null };
  if (r.gi >= r.groups.length) { finishReveal(false); return; }
  render(); scheduleReveal();
}
function finishReveal(instant) {
  const r = ui.reveal; if (!r) return;
  if (r.timer) clearTimeout(r.timer);
  const rest = r.entries.slice(r.shown);
  rest.forEach(pushEntry);
  if (instant) announce(r.entries.map(e => e.text).join(' '));
  ui.reveal = null; ui.anim = null;
  const g = ui.game;
  announce(g.over ? '第 6 天結算完成，請查看畢展結果。' : `第 ${g.day} 天結算完成。`);
  ui.focus = '#phase-title';
  render();
}
function nextDay() {
  const g = ui.game;
  if (g.over) { Audio.play(g.won ? 'win' : 'soft'); announce(g.won ? '畢展開幕成功！' : '畢展照常開幕。'); go('result'); return; }
  E.nextDay(g);
  ui.logItems = []; ui.flipped = new Set(); ui.justFlipped = null;
  ui.logCursor = g.log.length; autoSelect(); ui.focus = '#phase-title';
  announce(`第 ${g.day} 天開始。`);
  render();
}

/* ============ 動作 ============ */
const actions = {
  home: () => resetAll(),
  resetAsk: () => { // 進行中的遊戲先二次確認，避免誤觸（展覽現場很常發生）
    if (ui.game && !ui.game.over) { ui.confirm = true; ui.focus = '#confirm-no'; render(); } else resetAll();
  },
  confirmYes: () => { ui.confirm = false; resetAll(); },
  confirmNo: () => { ui.confirm = false; ui.focus = '[data-fk="resetAsk:"]'; render(); },
  showLog: () => { const el = document.getElementById('log-h'); if (el) { el.setAttribute('tabindex', '-1'); el.scrollIntoView({ block: 'start', behavior: ui.settings.reduce ? 'auto' : 'smooth' }); el.focus({ preventScroll: true }); } },
  quick: () => quickStart(),
  setup: () => { if (ui.setup.team.length !== 4) ui.setup.team = E.randomTeam(); go('setup'); },
  tutorial: () => { ui.tut = { step: 0, next: ui.view === 'home' ? 'home' : ui.view }; go('tutorial'); },
  tutNext: () => { if (ui.tut.step >= tutorialSteps().length - 1) return actions.tutDone(); ui.tut.step++; render(); },
  tutPrev: () => { ui.tut.step = Math.max(0, ui.tut.step - 1); render(); },
  tutDone: () => { store.set('tutorial', '1'); go(ui.tut.next === 'game' && ui.game ? 'game' : ui.tut.next || 'home'); },
  rules: () => { ui.back = ui.view; go('rules'); },
  roster: () => { ui.back = ui.view; go('roster'); },
  back: () => { go(ui.back && ui.game && ui.back === 'game' ? 'game' : ui.back === 'game' ? 'home' : ui.back || 'home'); },
  toggle: (k) => {
    ui.settings[k] = !ui.settings[k];
    store.set(k, ui.settings[k] ? '1' : '0'); applySettings();
    if (k === 'sound' && ui.settings.sound) Audio.play('click');
    announce(`${{ big: '字級放大', contrast: '高對比', reduce: '減少動態', sound: '音效' }[k]}：${ui.settings[k] ? '開' : '關'}`);
    render();
  },
  pickChar: (id) => {
    const t = ui.setup.team, i = t.indexOf(id);
    if (i >= 0) t.splice(i, 1); else if (t.length < 4) t.push(id); else { ui.note = '最多選 4 位，請先取消一位。'; announce(ui.note); }
    Audio.play('click'); render();
  },
  randomTeam: () => { ui.setup.team = E.randomTeam(); ui.note = ''; Audio.play('flip'); render(); },
  players: (n) => { ui.setup.players = Number(n); render(); },
  diff: (d) => { ui.setup.difficulty = d; render(); },
  startCustom: () => { if (ui.setup.team.length === 4) startGame({ ...ui.setup }); },
  flip: (i) => {
    ui.flipped.add(Number(i)); ui.justFlipped = Number(i); Audio.play('flip');
    const c = ui.game.today.cards[Number(i)]; announce(describeCard(c)); showCardLogs(c);
    const nxt = ui.game.today.cards.findIndex((_, k) => !ui.flipped.has(k));
    ui.focus = nxt >= 0 ? `[data-fk="flip:${nxt}"]` : '#to-support'; render(); ui.justFlipped = null;
  },
  flipAll: () => { ui.game.today.cards.forEach((c, i) => { if (!ui.flipped.has(i)) showCardLogs(c); ui.flipped.add(i); }); Audio.play('flip'); announce(ui.game.today.cards.map(describeCard).join(' ')); ui.focus = '#to-support'; render(); },
  toSupport: () => { E.nextPhase(ui.game); ui.focus = '#phase-title'; render(); },
  toAssign: () => { E.nextPhase(ui.game); autoSelect(); ui.focus = '#phase-title'; render(); },
  buy: (tag) => {
    const g = ui.game, r = E.buySupport(g, tag);
    if (r.ok) { Audio.play('buy'); pullLog(); ui.anim = { buy: tag }; } else { ui.note = '點數不足或目前不能建置。'; announce(ui.note); }
    ui.focus = null; render();
  },
  select: (id) => { ui.selected = ui.selected === id ? null : id; Audio.play('click'); render(); },
  assignTo: (bid) => {
    const g = ui.game; if (g.phase !== 'assign' || ui.reveal) return;
    if (!ui.selected) { ui.note = '請先點選一位隊員，再點展區。'; announce(ui.note); render(); return; }
    const cid = ui.selected;
    if (E.assign(g, cid, bid)) {
      Audio.play('assign');
      const bl = E.blockersFor(g, cid, bid);
      announce(`${nameOf(cid)}已安排到${boothName(bid)}。${bl.length ? `提醒：此處的環境障礙會擋住${nameOf(cid)}的參與。` : ''}`);
      ui.selected = g.team.find(c => !g.assign[c]) ?? null; ui.note = '';
    }
    ui.focus = ui.selected ? `[data-fk="select:${ui.selected}"]` : '#resolve-btn'; render();
  },
  rest: () => { const g = ui.game; if (E.assign(g, 'c07', 'rest')) { Audio.play('assign'); announce(`尊重${nameOf('c07')}的休息安排，結算時團隊 +${D.CONFIG.restPoints} 支持點。`); ui.selected = g.team.find(c => !g.assign[c]) ?? null; } render(); },
  unassign: (id) => { E.assign(ui.game, id, null); ui.selected = id; Audio.play('click'); render(); },
  repeat: () => { E.repeatAssign(ui.game); ui.selected = ui.game.team.find(c => !ui.game.assign[c]) ?? null; Audio.play('assign'); render(); },
  resolve: () => doResolve(),
  skipReveal: () => finishReveal(true),
  nextDay: () => nextDay(),
  again: () => { if (ui.cfg) startGame(ui.cfg); },
  idleStay: () => { bump(); ui.idle = null; render(); },
};
const tutorialSteps = () => (Array.isArray(C.TUTORIAL) && C.TUTORIAL.length ? C.TUTORIAL : [
  { title: '目標：一起辦畢展', body: '6 天內帶領 4 位同學分工布展，完成足夠的展區。' },
  { title: '每天三個步驟', body: '翻開環境挑戰卡、建置支持、把同學指派到展區。' },
  { title: '看懂障礙與支持', body: '障礙描述環境狀況，建置支持就能永久排除，並讓所有人受益。' },
  { title: '結算與開幕', body: '同學依能力貢獻代幣，展區湊齊需求即完成。' },
]);
function showCardLogs(c) { for (const e of c.logs || []) ui.logItems.push({ day: e.day, kind: e.kind, text: e.text }); }
function hiddenUids() { // 尚未翻開的障礙卡：先不在展區上顯示
  const g = ui.game, set = new Set();
  if (g.phase === 'challenge') g.today.cards.forEach((c, i) => { if (c.uid && !ui.flipped.has(i)) set.add(c.uid); });
  return set;
}
function describeCard(c) {
  if (!c) return '';
  if (c.kind === 'event') { const t = eventT(c.id); return `共好事件：${t.title}。${c.note}`; }
  const t = barrierT(c.id);
  if (c.voided) return `障礙卡：${t.title}。已被「${supportT(c.by).title}」排除，作廢。`;
  return `障礙卡：${t.title}。${c.scope === 'school' ? '全校範圍。' : `放在${boothName(c.boothId)}。`}`;
}

/* ============ 繪製：共用 ============ */
function topbar() {
  const s = ui.settings;
  const tg = (k, label, icon) => `<button class="btn btn-ghost btn-sm toggle" ${A('toggle', k)} aria-pressed="${s[k]}"><span aria-hidden="true">${icon}</span><span class="tg-label">${label}</span><span class="tg-state">${s[k] ? '開' : '關'}</span></button>`;
  return `<header class="topbar">
    <div class="brand"><span class="brand-mark" aria-hidden="true">🏫</span><span class="brand-text"><strong>${esc(T.title)}</strong><small>${esc(T.subtitle)}・Expo Together</small></span></div>
    <div class="settings" role="group" aria-label="設定">
      ${tg('big', U('settings.fontLarge', '字級放大'), '🔠')}${tg('contrast', U('settings.highContrast', '高對比'), '◐')}${tg('reduce', U('settings.reduceMotion', '減少動態'), '🐢')}${tg('sound', U('settings.sound', '音效'), s.sound ? '🔊' : '🔇')}
      ${ui.view !== 'home' ? `<button class="btn btn-danger btn-sm" ${A('resetAsk')}><span aria-hidden="true">↺</span> ${esc(T.reset)}</button>` : ''}
    </div>
  </header>`;
}
const pageHead = (title, sub = '') => `<div class="page-head"><h1 id="page-title" tabindex="-1">${esc(title)}</h1>${sub ? `<p class="lead">${esc(sub)}</p>` : ''}</div>`;
const backBtn = (label = '返回') => `<button class="btn btn-ghost" ${A('back')}><span aria-hidden="true">←</span> ${esc(label)}</button>`;

/* ============ 首頁 ============ */
function viewHome() {
  return `<main id="main" class="home" tabindex="-1">
    <div class="home-hero">
      <div class="home-stickers" aria-hidden="true">${D.BOOTHS.map((b, i) => `<span class="sticker s${i}">${b.icon}</span>`).join('')}</div>
      <p class="eyebrow">特殊教育畢業展覽・合作桌遊</p>
      <h1 id="page-title" tabindex="-1"><span class="h1-a">${esc(T.title)}</span><span class="h1-b">${esc(T.subtitle)}</span></h1>
      <p class="lead">${esc(T.tagline)}</p>
      <div class="home-actions">
        <button class="btn btn-primary btn-xl" ${A('quick')}>${esc(T.quick)}<small>隨機組隊・標準難度・1 人</small></button>
        <button class="btn btn-secondary btn-xl" ${A('setup')}>${esc(T.custom)}<small>選 4 位同學、人數與難度</small></button>
        <button class="btn btn-ghost btn-xl" ${A('tutorial')}>${esc(T.how)}<small>1 分鐘新手引導</small></button>
        <button class="btn btn-ghost btn-xl" ${A('roster')}>${esc(T.gallery)}<small>認識 19 位同學</small></button>
      </div>
      <p class="home-foot"><button class="linkbtn" ${A('rules')}>完整規則</button>　1–4 人輪流・約 5–15 分鐘・不蒐集個人資料</p>
    </div>
  </main>`;
}

/* ============ 引導 / 規則 ============ */
function viewTutorial() {
  const steps = tutorialSteps(), i = Math.min(ui.tut.step, steps.length - 1), s = steps[i];
  const art = ['🎯🏫', '🃏🧱🧑‍🤝‍🧑', '🚧➡️🧱✨', '📊🎉'][i] || '🎪';
  return `<main id="main" class="narrow" tabindex="-1">
    <section class="panel tut" aria-labelledby="page-title">
      <p class="eyebrow">新手引導 ${i + 1} / ${steps.length}</p>
      <div class="tut-art" aria-hidden="true">${art}</div>
      <h1 id="page-title" tabindex="-1">${esc(s.title)}</h1>
      <p class="lead tut-body">${esc(s.body)}</p>
      <div class="dots" aria-hidden="true">${steps.map((_, k) => `<span class="dot ${k === i ? 'on' : ''}"></span>`).join('')}</div>
      <div class="row-actions">
        <button class="btn btn-ghost" ${A('tutDone')}>跳過</button>
        <span class="grow"></span>
        ${i > 0 ? `<button class="btn btn-secondary" ${A('tutPrev')}>上一步</button>` : ''}
        <button class="btn btn-primary" ${A('tutNext')}>${i === steps.length - 1 ? (ui.tut.next === 'game' ? '開始遊戲' : '知道了') : '下一步'}</button>
      </div>
    </section>
  </main>`;
}
function viewRules() {
  const rules = Array.isArray(C.RULES) ? C.RULES : [];
  const needsRows = D.BOOTHS.map(b => `<tr><th scope="row">${b.icon} ${esc(b.name)}</th><td>${Object.entries(b.needs).map(([t, n]) => tok(t, n)).join(' ')}</td></tr>`).join('');
  const supRows = D.SUPPORTS.map(s => `<tr><th scope="row">${D.TAGS[s.tag].icon} ${esc(supportT(s.tag).title)}</th><td>${s.cost} 點</td><td>${tok(s.bonus, '+' + D.CONFIG.bonusPerSupport)}</td><td>${esc(D.TAGS[s.tag].barrier)}</td></tr>`).join('');
  return `<main id="main" class="wide" tabindex="-1">
    ${backBtn()}
    ${pageHead('遊戲規則', '1–2 分鐘就能看懂；細節都在這裡。')}
    <div class="rules-grid">
      ${rules.map((r, i) => `<section class="panel rule"><h2><span class="num">${i + 1}</span>${esc(r.heading)}</h2><p>${esc(r.body)}</p></section>`).join('') || '<p>規則文字載入中。</p>'}
    </div>
    <section class="panel rule-data" aria-labelledby="rd-h"><h2 id="rd-h">本版數值與細節</h2>
      <ul class="plain-list">
        <li><b>難度：</b>輕鬆（完成 3 展區）、標準（完成 4 展區）、挑戰（完成 4 展區，每天多 1 張一定是障礙的卡，障礙還會讓展區本日少 ${D.DIFFICULTIES.hard.penaltyBonus} 個代幣）。</li>
        <li><b>支持點：</b>開局 ${D.CONFIG.startPoints} 點，每天結束 +${D.CONFIG.dayEndPoints} 點。商店展示 ${D.CONFIG.shopSize} 張支持卡，每天會換 1 張。</li>
        <li><b>環境障礙：</b>展區障礙放在某個未完成展區，持續到被支持排除或展區完成；全校障礙在任何展區都有效，直到被排除。障礙會擋住需要該支持的同學，讓這位同學在那裡的貢獻 −${D.CONFIG.charPenalty}（最少 0）；建置支持後，大家都能全力發揮。</li>
        <li><b>通用設計紅利：</b>每張已建置的支持，每天結算時為「有人在場、且仍需要該代幣」的一個展區 +${D.CONFIG.bonusPerSupport}（優先剩餘需求最多者）。每天最多 ${D.CONFIG.bonusCapPerDay} 個紅利生效，依建置順序，用不上的順延給下一張；所以不必把所有點數都花光，挑對隊員需要的支持更重要。</li>
        <li><b>貢獻：</b>只算展區還需要的代幣種類，多的浪費；專長技在障礙擋住參與之後才加上。</li>
        <li><b>共好指數：</b>完成展區 ×10 ＋ 支持數 ×5 ＋ 未被障礙擋住的貢獻次數。</li>
        <li><b>共好事件：</b>${D.EVENTS.map(e => `${esc(eventT(e.id).title)}（${esc(e.rule)}）`).join('；')}。</li>
      </ul>
      <h3>展區需求</h3><div class="table-wrap"><table class="tbl"><tbody>${needsRows}</tbody></table></div>
      <h3>支持卡：費用、紅利與排除的障礙</h3><div class="table-wrap"><table class="tbl"><thead><tr><th>支持</th><th>費用</th><th>每日紅利</th><th>排除的環境障礙</th></tr></thead><tbody>${supRows}</tbody></table></div>
    </section>
    <div class="row-actions">${backBtn()}</div>
  </main>`;
}

/* ============ 圖鑑 ============ */
function charCard(id, { compact = false } = {}) {
  const c = D.CHAR_BY_ID[id], t = chT(id), n = noteOf(id);
  return `<article class="panel char-card" aria-labelledby="cc-${id}">
    <header class="char-head">${avatar(id)}<div><h3 id="cc-${id}">${esc(c.name)}</h3><p class="cat">${esc(n.category || c.category)}${n.law ? `<span class="law">${esc(n.law)}</span>` : ''}</p></div></header>
    ${t.intro ? `<p class="quote">「${esc(t.intro.replace(/^[「"]|[」"]$/g, ''))}」</p>` : ''}
    <div class="abil" aria-label="能力">${Object.entries(c.abilities).map(([k, v]) => tok(k, v)).join(' ')}</div>
    ${compact ? '' : `<dl class="kv">
      ${t.strengths ? `<dt>優勢</dt><dd>${esc(t.strengths)}</dd>` : ''}
      ${t.supports ? `<dt>喜歡的支持</dt><dd>${esc(t.supports)}</dd>` : ''}
      <dt>需要的支持</dt><dd class="tags">${c.needs.map(tagChip).join(' ')}</dd>
      <dt>專長技</dt><dd>${esc(t.ability || `${c.skill.name}：${c.skill.desc}`)}</dd>
      ${n.note ? `<dt>正確認識</dt><dd>${esc(n.note)}</dd>` : ''}
      ${n.tip ? `<dt>一起合作</dt><dd>${esc(n.tip)}</dd>` : ''}
    </dl>`}
  </article>`;
}
function viewRoster() {
  const grp = (gp, title) => `<section aria-labelledby="g${gp}"><h2 id="g${gp}" class="grp-title">${esc(title)}</h2><div class="char-grid">${D.CHARACTERS.filter(c => c.group === gp).map(c => charCard(c.id)).join('')}</div></section>`;
  return `<main id="main" class="wide" tabindex="-1">
    ${backBtn()}
    ${pageHead('角色圖鑑', '每位同學的能力總和相同，都有只屬於自己的專長。障礙來自環境，不來自人。')}
    ${grp(3, '特殊教育法第 3 條：身心障礙（13 類）')}${grp(4, '特殊教育法第 4 條：資賦優異（6 類）')}
    <div class="row-actions">${backBtn()}</div>
  </main>`;
}

/* ============ 自選隊伍 ============ */
function viewSetup() {
  const s = ui.setup, full = s.team.length >= 4;
  const pick = (id) => {
    const c = D.CHAR_BY_ID[id], on = s.team.includes(id);
    return `<button class="pick ${on ? 'on' : ''}" ${A('pickChar', id)} aria-pressed="${on}" ${!on && full ? 'aria-disabled="true"' : ''}>
      ${avatar(id)}<span class="pick-name">${esc(c.name)}</span><span class="pick-cat">${esc(c.category)}</span>
      <span class="pick-abil">${Object.entries(c.abilities).map(([k, v]) => `<span aria-hidden="true">${D.TOKENS[k].icon}</span>${v > 1 ? v : ''}`).join(' ')}</span>
      <span class="pick-check" aria-hidden="true">${on ? '✓' : ''}</span></button>`;
  };
  const optGroup = (label, items) => `<fieldset class="opt"><legend>${label}</legend><div class="opt-row">${items}</div></fieldset>`;
  return `<main id="main" class="wide" tabindex="-1">
    ${backBtn('回首頁')}
    ${pageHead('自選隊伍', '從 19 位同學中選 4 位，再決定人數與難度。')}
    <section class="panel" aria-labelledby="team-h">
      <div class="team-bar"><h2 id="team-h">已選 ${s.team.length} / 4</h2>
        <div class="chosen">${s.team.map(id => `<span class="chosen-chip">${avatar(id)}${esc(nameOf(id))}</span>`).join('') || '<span class="muted">尚未選擇</span>'}</div>
        <button class="btn btn-secondary" ${A('randomTeam')}><span aria-hidden="true">🎲</span> ${esc(T.random)}</button></div>
      <p class="note" role="status">${esc(ui.note)}</p>
      <div class="pick-grid" role="group" aria-labelledby="team-h">${D.CHARACTERS.map(c => pick(c.id)).join('')}</div>
    </section>
    <section class="opts">
      ${optGroup('玩家人數', [1, 2, 3, 4].map(n => `<button class="btn btn-chip" ${A('players', n)} aria-pressed="${s.players === n}">${n} 人</button>`).join(''))}
      ${optGroup('難度', ['easy', 'normal', 'hard'].map(d => `<button class="btn btn-chip wide-chip" ${A('diff', d)} aria-pressed="${s.difficulty === d}"><b>${esc(U('difficulty.' + d, D.DIFFICULTIES[d].label))}</b><small>${esc(U('difficultyHints.' + d, ''))}</small></button>`).join(''))}
    </section>
    <div class="row-actions"><span class="grow"></span>
      <button class="btn btn-primary btn-xl" id="start-custom" ${A('startCustom')} ${s.team.length === 4 ? '' : 'disabled'}>開始布展</button></div>
    ${s.team.length === 4 ? '' : '<p class="note">請選滿 4 位同學才能開始。</p>'}
  </main>`;
}

/* ============ 遊戲 ============ */
function viewBooth(bid) {
  const g = ui.game, r = ui.reveal;
  if (r) {
    for (let k = r.shown - 1; k >= 0; k--) { const sn = r.entries[k].snap; if (sn && sn.booth === bid) return { progress: sn.progress, done: sn.done }; }
    return r.before[bid];
  }
  return { progress: g.booths[bid].progress, done: g.booths[bid].done };
}
const penOf = (scope) => (scope === 'school' ? D.CONFIG.schoolBarrierPenalty : D.CONFIG.boothBarrierPenalty) + D.DIFFICULTIES[ui.game.difficulty].penaltyBonus;
const barrierEffect = (b) => {
  const pen = penOf(b.scope), sup = `「${supportT(b.tag).title}」`;
  const block = b.scope === 'school' ? `全校：在任何展區都會擋住需要${sup}的同學參與（−${D.CONFIG.charPenalty}）` : `會擋住在這個展區、需要${sup}的同學參與（−${D.CONFIG.charPenalty}）`;
  return block + (pen > 0 ? (b.scope === 'school' ? `；每天也讓進度最多的展區少 ${pen} 個代幣` : `；該展區本日少 ${pen} 個代幣`) : '');
};
function affectedNames(g, b) { return g.team.filter(c => D.CHAR_BY_ID[c].needs.includes(b.tag)).map(nameOf); }

function boothCard(g, bid, ph) {
  const def = D.BOOTH_BY_ID[bid], v = viewBooth(bid);
  const total = D.boothTotal(bid), have = Object.keys(def.needs).reduce((a, t) => a + Math.min(def.needs[t], v.progress[t] || 0), 0);
  const members = g.team.filter(c => g.assign[c] === bid);
  const hid = hiddenUids();
  const barriers = E.boothBarriers(g, bid).filter(b => !hid.has(b.uid));
  const sel = ui.selected;
  const canAssign = ph === 'assign' && !v.done;
  const pv = sel && canAssign ? E.previewAssign(g, sel, bid) : null;
  const pulse = ui.anim?.pulse === bid;
  return `<article class="booth ${v.done ? 'is-done' : ''} ${pulse ? 'pulse' : ''} ${barriers.length ? 'has-barrier' : ''}" aria-labelledby="bt-${bid}" data-booth="${bid}" ${canAssign ? A('assignTo', bid).replace(/data-fk="[^"]*"/, '') : ''}>
    <header class="booth-head"><h3 id="bt-${bid}"><span class="booth-ico" aria-hidden="true">${def.icon}</span>${esc(def.name)}</h3>
      ${v.done ? '<span class="badge badge-ok"><span aria-hidden="true">✔</span> 已完成</span>' : `<span class="count" aria-label="進度 ${have} / ${total}">${have}/${total}</span>`}</header>
    <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${have}" aria-label="${esc(def.name)}進度"><span style="width:${Math.round(have / total * 100)}%"></span></div>
    <ul class="needs">${Object.entries(def.needs).map(([t, n]) => { const h = Math.min(n, v.progress[t] || 0); return `<li class="need ${h >= n ? 'full' : ''}">${tok(t)}<span class="frac"><span class="sr-only">已有 </span>${h}/${n}</span></li>`; }).join('')}</ul>
    ${barriers.length ? `<ul class="bar-list" aria-label="這個展區的障礙">${barriers.map(b => `<li class="bar-tag"><span aria-hidden="true">🚧</span><span><b>${esc(barrierT(b.id).title)}</b><small>${D.TAGS[b.tag].icon} 需要：${esc(supportT(b.tag).title)}</small></span></li>`).join('')}</ul>` : ''}
    <div class="members" aria-label="已安排的隊員">${members.map(c => `<span class="member">${avatar(c)}${esc(nameOf(c))}${ph === 'assign' ? `<button class="x" ${A('unassign', c)} aria-label="取消${esc(nameOf(c))}的安排">✕</button>` : ''}</span>`).join('')}</div>
    ${canAssign ? `<button class="btn ${sel ? 'btn-primary' : 'btn-ghost'} booth-btn" ${A('assignTo', bid)} ${sel ? '' : 'aria-disabled="true"'}>${sel ? `派${esc(nameOf(sel))}到這裡` : '先選一位隊員'}</button>
      ${pv ? `<p class="preview" aria-label="預估結果">預估：可用 <b>+${pv.useful}</b>／浪費 <b>${pv.waste}</b></p>` : ''}
      ${pv && pv.blockers.length ? `<p class="warn" role="note"><span aria-hidden="true">⚠️</span> 「${esc(pv.blockers.join('、'))}」擋住了${esc(nameOf(sel))}的參與（−${pv.removed}）</p>` : ''}` : ''}
  </article>`;
}

function cardView(c, i) {
  const flipped = ui.flipped.has(i), just = ui.justFlipped === i;
  if (!flipped) return `<button class="ccard back" ${A('flip', i)} aria-label="翻開第 ${i + 1} 張環境挑戰卡"><span class="back-mark" aria-hidden="true">?</span><span>環境挑戰卡</span><small>點一下翻開</small></button>`;
  if (c.kind === 'event') {
    const t = eventT(c.id);
    return `<article class="ccard face event ${just ? 'flipin' : ''}"><p class="kind"><span aria-hidden="true">🎁</span> 共好事件</p><h3>${esc(t.title)}</h3><p>${esc(t.desc)}</p><p class="result">${esc(c.note)}</p></article>`;
  }
  const t = barrierT(c.id);
  return `<article class="ccard face barrier ${c.voided ? 'voided' : ''} ${just ? 'flipin' : ''}"><p class="kind"><span aria-hidden="true">🚧</span> 障礙卡${c.voided ? '（已排除）' : ''}</p><h3>${D.TAGS[c.tag].icon} ${esc(t.title)}</h3>
    ${t.desc ? `<p>${esc(t.desc)}</p>` : ''}
    <p class="result">${c.voided ? `<span aria-hidden="true">✅</span> ${esc(fmt(U('removedBy', '已被{name}排除'), { name: `「${supportT(c.by).title}」` }))}，直接作廢。` : c.scope === 'school' ? '📍 全校範圍' : `📍 放在：${esc(boothName(c.boothId))}`}</p>
    ${c.voided ? '' : `<p class="effect">${esc(barrierEffect(c))}</p>`}</article>`;
}

function teamPanel(g, ph) {
  const order = E.turnOrder(g.players);
  return `<details class="panel fold" open><summary><h2>隊員（${g.team.length} 位）</h2></summary>
    <div class="team">${g.team.map((c, i) => {
      const ch = D.CHAR_BY_ID[c], a = g.assign[c], on = ui.selected === c;
      const status = a === 'rest' ? '休息中' : a ? `→ ${boothName(a)}` : (ph === 'assign' ? '尚未安排' : '');
      return `<div class="mate ${on ? 'on' : ''} ${a ? 'set' : ''}">
        <button class="mate-main" ${A('select', c)} aria-pressed="${on}" ${ph === 'assign' ? '' : 'aria-disabled="true"'}>
          ${avatar(c)}<span class="mate-info"><b>${esc(ch.name)}</b><small>${esc(ch.category)}</small>
          <span class="abil">${Object.entries(ch.abilities).map(([k, v]) => tok(k, v)).join(' ')}</span></span></button>
        <div class="mate-meta"><span class="who">玩家 ${order[i]}</span>${status ? `<span class="status">${esc(status)}</span>` : ''}
          <span class="needs-line">${ch.needs.map(t => `<span class="tagchip ${g.built.includes(t) ? 'met' : ''}"><span aria-hidden="true">${D.TAGS[t].icon}</span>${esc(supportT(t).title)}${g.built.includes(t) ? '（已建置）' : ''}</span>`).join(' ')}</span>
          <span class="skill">${esc(chT(c).ability || `${ch.skill.name}：${ch.skill.desc}`)}</span>
          ${c === 'c07' && ph === 'assign' ? `<button class="btn btn-sm btn-secondary" ${A('rest')} ${a === 'rest' ? 'aria-pressed="true"' : ''}><span aria-hidden="true">🛋️</span> 尊重${esc(nameOf('c07'))}的${esc(T.rest)}安排（團隊 +${D.CONFIG.restPoints} ${esc(T.pts)}）</button>` : ''}</div>
      </div>`;
    }).join('')}</div></details>`;
}
function shopCards(g, ph) {
  const can = ph === 'support';
  const card = (tag) => {
    const sp = D.SUPPORT_BY_TAG[tag], t = supportT(tag), cost = E.supportCost(g, tag);
    const ok = can && cost <= g.points;
    const hits = g.barriers.filter(b => b.tag === tag).length, who = g.team.filter(c => D.CHAR_BY_ID[c].needs.includes(tag)).map(nameOf);
    return `<article class="shopcard ${ui.anim?.buy === tag ? 'pop' : ''}" aria-labelledby="sh-${tag}">
      <header><span class="shop-ico" aria-hidden="true">${D.TAGS[tag].icon}</span><h3 id="sh-${tag}">${esc(t.title)}</h3><span class="cost" aria-label="費用 ${cost} 點">${cost}<small>${esc(T.pts)}</small></span></header>
      ${t.desc ? `<p class="sdesc">${esc(t.desc)}</p>` : ''}
      <ul class="sfx"><li>🚧 排除「${esc(D.TAGS[tag].barrier)}」${hits ? `（場上 ${hits} 張）` : ''}</li><li>紅利：${tok(sp.bonus, '+' + D.CONFIG.bonusPerSupport)}（每天最多 ${D.CONFIG.bonusCapPerDay} 個紅利）</li>${who.length ? `<li>🧑‍🤝‍🧑 隊員需要：${esc(who.join('、'))}</li>` : ''}</ul>
      <button class="btn ${ok ? 'btn-primary' : 'btn-ghost'}" ${A('buy', tag)} ${ok ? '' : 'disabled'}>${ok ? `建置（−${cost}）` : can ? `點數不足（差 ${cost - g.points}）` : '建置階段才能購買'}</button></article>`;
  };
  return `<div class="shop">${g.shop.map(card).join('')}</div>`;
}
function builtList(g) {
  return `<div class="built"><h3>已建置的支持（${g.built.length}）</h3>${g.built.length ? `<ul class="built-list">${g.built.map(t => `<li><span aria-hidden="true">${D.TAGS[t].icon}</span> ${esc(supportT(t).title)} ${tok(D.TAGS[t].bonus, '+1')}</li>`).join('')}</ul><p class="muted">紅利每天最多 ${D.CONFIG.bonusCapPerDay} 個生效（依建置順序）。</p>` : '<p class="muted">還沒有。建置後永久有效，所有人都受益。</p>'}</div>`;
}
function shopPanel(g, ph) {
  const pts = shownPoints(g);
  // 建置階段的商店已直接放在流程面板內（首屏可見），這裡只列出已建置的支持，避免重複
  if (ph === 'support') return `<details class="panel fold" open><summary><h2>已建置的支持</h2><span class="pts-inline" aria-label="${pts} 支持點">🪙 ${pts}</span></summary>${builtList(g)}</details>`;
  return `<details class="panel fold" open><summary><h2>支持商店</h2><span class="pts-inline" aria-label="${pts} 支持點">🪙 ${pts}</span></summary>
    ${shopCards(g, ph)}${builtList(g)}</details>`;
}
function logPanel(g) {
  const today = ui.logItems;
  const older = g.log.filter(e => e.day < g.day);
  const hid = hiddenUids();
  const school = g.barriers.filter(b => b.scope === 'school' && !hid.has(b.uid));
  return `<section class="panel logp" aria-labelledby="log-h"><h2 id="log-h">第 ${g.day} 天紀錄</h2>
    <ol class="log" aria-label="當日紀錄">${today.length ? today.map((e, i) => `<li class="log-${e.kind}${ui.reveal && i === today.length - 1 ? ' new' : ''}"><span class="lg-ico" aria-hidden="true">${LOG_ICON[e.kind] || '•'}</span><span class="sr-only">${LOG_LABEL[e.kind] || ''}：</span><span>${esc(e.text)}</span></li>`).join('') : '<li class="muted">今天還沒有紀錄。</li>'}</ol>
    ${older.length ? `<details class="older"><summary>前幾天紀錄（${older.length}）</summary><ol class="log small">${older.map(e => `<li class="log-${e.kind}"><span class="lg-ico" aria-hidden="true">${LOG_ICON[e.kind] || '•'}</span><span>第 ${e.day} 天：${esc(e.text)}</span></li>`).join('')}</ol></details>` : ''}
    ${school.length ? `<div class="school"><h3>🚧 全校障礙</h3><ul>${school.map(b => `<li><b>${esc(barrierT(b.id).title)}</b><small>${esc(barrierEffect(b))}（影響：${esc(affectedNames(g, b).join('、') || '目前隊伍無人需要')}）</small></li>`).join('')}</ul></div>` : ''}
  </section>`;
}

/** 結算時放在流程面板內的當日紀錄摘要：最近 3 行＋「看完整紀錄」 */
function logSummary() {
  const last = ui.logItems.slice(-3);
  return `<div class="sumlog"><h3>今日紀錄摘要</h3><ol class="log small">${last.length ? last.map(e => `<li class="log-${e.kind}"><span class="lg-ico" aria-hidden="true">${LOG_ICON[e.kind] || '•'}</span><span class="sr-only">${LOG_LABEL[e.kind] || ''}：</span><span>${esc(e.text)}</span></li>`).join('') : '<li class="muted">紀錄即將出現…</li>'}</ol>
    <button class="linkbtn" ${A('showLog')}>看完整紀錄</button></div>`;
}
function phasePanel(g, ph) {
  const total = g.today.cards.length, allFlipped = g.today.cards.every((_, i) => ui.flipped.has(i));
  const steps = [['challenge', '① 環境挑戰'], ['support', '② 建置支持'], ['assign', '③ 分派'], ['resolve', '④ 結算']];
  const cur = ph === 'challenge' ? 0 : ph === 'support' ? 1 : ph === 'assign' ? 2 : 3;
  const stepper = `<ol class="steps" aria-label="今日流程">${steps.map((s, i) => `<li class="${i < cur ? 'past' : i === cur ? 'now' : ''}" ${i === cur ? 'aria-current="step"' : ''}>${esc(s[1])}</li>`).join('')}</ol>`;
  let body = '';
  if (ph === 'challenge') {
    body = `<h2 id="phase-title" tabindex="-1">環境挑戰：翻開今日的 ${total} 張卡</h2>
      <p class="hint">障礙卡描述的是校園「環境」的狀況；共好事件則帶來幫助。</p>
      <div class="cards">${g.today.cards.map(cardView).join('')}</div>
      <div class="row-actions">${allFlipped ? '' : `<button class="btn btn-secondary" ${A('flipAll')}>全部翻開</button>`}<span class="grow"></span>
        <button class="btn btn-primary" id="to-support" ${A('toSupport')} ${allFlipped ? '' : 'disabled'}>下一步：建置支持</button></div>`;
  } else if (ph === 'support') {
    body = `<h2 id="phase-title" tabindex="-1">建置支持（可略過）</h2>
      <p class="hint">你有 <b>${g.points}</b> 點${g.today.discount ? '，本日費用 −1' : ''}。挑一張支持卡：永久排除同類障礙，還有每天的通用設計紅利（每天最多 ${D.CONFIG.bonusCapPerDay} 個生效）。</p>
      ${shopCards(g, ph)}
      <div class="row-actions"><span class="grow"></span><button class="btn btn-primary" id="to-assign" ${A('toAssign')}>${g.points > 0 && g.shop.some(t => E.canBuy(g, t).ok) ? '完成建置，進入分派' : '進入分派'}</button></div>`;
  } else if (ph === 'assign') {
    const sel = ui.selected, idx = sel ? g.team.indexOf(sel) : -1, pl = idx >= 0 ? E.turnOrder(g.players)[idx] : null;
    const ready = E.canResolve(g);
    body = `<h2 id="phase-title" tabindex="-1">分派：${sel ? esc(fmt(U('assignPrompt', '輪到玩家 {n} 安排：{name}'), { n: pl, name: nameOf(sel) })) : ready ? '所有人都安排好了' : '點選一位隊員'}</h2>
      <p class="hint">${sel ? `點選下方展區的「派${esc(nameOf(sel))}到這裡」。` : ready ? '確認後按「開始結算」。' : '先點隊員，再點展區。'}${g.team.includes('c07') ? ' 思妍也可以選擇休息。' : ''}</p>
      <div class="pickrow" role="group" aria-label="選擇要安排的隊員">${g.team.map(c => { const a = g.assign[c]; return `<button class="btn btn-chip pickbtn ${a ? 'set' : ''}" ${A('select', c)} aria-pressed="${ui.selected === c}">${avatar(c)}<span><b>${esc(nameOf(c))}</b><small>${a === 'rest' ? '休息中' : a ? '→ ' + esc(boothName(a)) : '尚未安排'}</small></span></button>`; }).join('')}</div>
      <p class="note" role="status">${esc(ui.note)}</p>
      <div class="row-actions">${g.day > 1 ? `<button class="btn btn-ghost" ${A('repeat')}>沿用昨天的分派</button>` : ''}<span class="grow"></span>
        <button class="btn btn-primary btn-lg" id="resolve-btn" ${A('resolve')} ${ready ? '' : 'disabled'}>${esc(U('buttons.endAssign', '完成安排'))}・開始結算</button></div>`;
  } else if (ph === 'resolving') {
    const r = ui.reveal;
    body = `<h2 id="phase-title" tabindex="-1">結算中…（${Math.min(r.gi, r.groups.length)}/${r.groups.length} 個展區）</h2>
      <p class="hint">逐展區看看每位同學做了什麼、哪裡被障礙擋住了參與。</p>
      ${logSummary()}
      <div class="row-actions"><span class="grow"></span><button class="btn btn-secondary" ${A('skipReveal')}>跳過動畫，直接看結果</button></div>`;
  } else { // resolved
    const done = E.completedCount(g);
    body = `<h2 id="phase-title" tabindex="-1">第 ${g.day} 天結算完成</h2>
      <p class="hint">目前完成 ${done} / ${g.target} 個展區（目標 ${g.target}）。${g.over ? '第 6 天已結束，來看畢展結果！' : '明天會有新的環境挑戰。'}</p>
      ${logSummary()}
      <div class="row-actions"><span class="grow"></span><button class="btn btn-primary btn-lg" id="next-day" ${A('nextDay')}>${g.over ? '看畢展結果' : esc(fmt('進入第 {n} 天', { n: g.day + 1 }))}</button></div>`;
  }
  return `<section class="panel phase" aria-label="今日流程">${stepper}${body}</section>`;
}

function viewGame() {
  const g = ui.game, ph = phaseKey(g);
  const pts = shownPoints(g);
  const done = D.BOOTH_IDS.filter(id => viewBooth(id).done).length;
  const stat = `<section class="statbar" aria-label="遊戲狀態">
    <div class="stat"><span class="stat-k">進度</span><b>${esc(fmt(U('dayLabel', '第 {n}/6 天'), { n: g.day }))}</b></div>
    <div class="stat"><span class="stat-k">${esc(T.pts)}</span><b><span aria-hidden="true">🪙</span> ${pts}</b></div>
    <div class="stat"><span class="stat-k">展區</span><b>${esc(fmt(U('completedLabel', '完成 {done}/{goal}'), { done, goal: g.target }))}</b></div>
    <div class="stat stat-diff"><span class="stat-k">難度</span><b>${esc(U('difficulty.' + g.difficulty, D.DIFFICULTIES[g.difficulty].label))}・${g.players} 人</b></div>
    <button class="btn btn-ghost btn-sm" ${A('rules')}>規則</button></section>`;
  return `<main id="main" class="game" tabindex="-1"><h1 class="sr-only" id="page-title" tabindex="-1">${esc(T.title)}遊戲進行中</h1>
    ${stat}
    <div class="game-grid">
      <div class="col-main">
        ${phasePanel(g, ph)}
        <section class="booths" aria-label="6 個展區">${D.BOOTH_IDS.map(id => boothCard(g, id, ph)).join('')}</section>
        <div class="lower">${teamPanel(g, ph)}${shopPanel(g, ph)}</div>
      </div>
      <aside class="col-side">${logPanel(g)}</aside>
    </div></main>`;
}

/* ============ 結算 ============ */
function viewResult() {
  const g = ui.game, r = g.result, won = r.won;
  const unfinished = D.BOOTH_IDS.filter(id => !g.booths[id].done);
  return `<main id="main" class="narrow result ${won ? 'win' : ''}" tabindex="-1">
    <section class="panel result-hero">
      <p class="eyebrow">${won ? '展覽開幕' : '展覽開幕・下次更好'}</p>
      <h1 id="page-title" tabindex="-1">${esc(won ? U('winTitle', '畢展開幕成功！') : U('notYetTitle', '畢展照常開幕，還有展區沒準備好'))}</h1>
      <div class="score"><div><span>完成展區</span><b>${r.completed}<small>/ ${D.BOOTH_IDS.length}（目標 ${r.target}）</small></b></div>
        <div class="score-main"><span>共好指數</span><b>${r.harmony}</b></div>
        <div><span>建置支持</span><b>${r.supportCount}</b></div></div>
      <p class="formula">共好指數 ＝ 完成展區 ${r.completed}×10 ＋ 支持 ${r.supportCount}×5 ＋ 未被障礙擋住的貢獻 ${r.unblocked} 次</p>
      <div class="booth-strip" aria-label="展區結果">${D.BOOTHS.map(b => `<span class="chip ${g.booths[b.id].done ? 'ok' : 'no'}">${b.icon} ${esc(b.name)} ${g.booths[b.id].done ? '✔ 完成' : '尚未完成'}</span>`).join('')}</div>
      ${won ? '' : `<p class="lead">${esc(U('retry', '再挑戰一次'))}：多建置支持，先排除會影響隊員的障礙，下次會更順利。${unfinished.length ? '' : ''}</p>`}
    </section>
    <section class="panel" aria-labelledby="sup-h"><h2 id="sup-h">我們建置的支持，讓誰受益？</h2>
      ${g.built.length ? `<ul class="curb">${g.built.map(tag => { const t = supportT(tag), who = g.team.filter(c => D.CHAR_BY_ID[c].needs.includes(tag)).map(nameOf); return `<li><h3><span aria-hidden="true">${D.TAGS[tag].icon}</span> ${esc(t.title)}</h3>
        <p>${who.length ? `本隊的 ${esc(who.join('、'))}特別需要它，` : '本隊雖然沒有人特別需要它，'}而且它對所有人都有幫助，這就是「路緣斜坡效應」。</p>${t.curbCut ? `<p class="curbcut"><b>還有誰也受益：</b>${esc(t.curbCut)}</p>` : ''}</li>`; }).join('')}</ul>` : '<p>這局沒有建置支持。下次試試用支持點排除障礙，看看大家是不是更順利！</p>'}
    </section>
    <section class="panel" aria-labelledby="mate-h"><h2 id="mate-h">本局隊員想說</h2>
      <ul class="mates">${g.team.map(c => `<li>${avatar(c)}<div><b>${esc(nameOf(c))}</b><p>${esc(chT(c).quote || D.CHAR_BY_ID[c].skill.name)}</p></div></li>`).join('')}</ul></section>
    <div class="row-actions center"><button class="btn btn-primary btn-xl" id="again" ${A('again')}>${esc(T.again)}</button><button class="btn btn-secondary btn-xl" ${A('home')}>${esc(T.home)}</button></div>
  </main>`;
}

/* ============ 閒置對話框 ============ */
function confirmDialog() {
  return `<div class="overlay"><div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="cf-t" aria-describedby="cf-d">
    <h2 id="cf-t">確定要回到首頁嗎？</h2>
    <p id="cf-d">目前進度不會保留。</p>
    <div class="row-actions center"><button class="btn btn-primary btn-xl" id="confirm-no" ${A('confirmNo')}>取消，繼續遊戲</button><button class="btn btn-danger btn-xl" ${A('confirmYes')}>確定回首頁</button></div></div></div>`;
}
function idleDialog() {
  if (ui.confirm && !ui.idle) return confirmDialog();
  if (!ui.idle) return '';
  return `<div class="overlay"><div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="idle-t" aria-describedby="idle-d">
    <h2 id="idle-t">${esc(U('idlePrompt', '還有人在玩嗎？'))}</h2>
    <p id="idle-d"><span id="idle-count">${ui.idle.left}</span> 秒後會自動回到首頁，讓下一位朋友使用。</p>
    <button class="btn btn-primary btn-xl" id="idle-stay" ${A('idleStay')}>我還在玩！</button></div></div>`;
}

/* ============ 繪製主程序 ============ */
const VIEWS = { home: viewHome, tutorial: viewTutorial, rules: viewRules, roster: viewRoster, setup: viewSetup, game: viewGame, result: viewResult };
function render() {
  const active = document.activeElement;
  const fk = active?.dataset?.fk || null;
  const sy = window.scrollY;
  let html;
  try { html = VIEWS[ui.view](); } catch (err) { console.error(err); html = `<main id="main" class="narrow"><p>畫面發生問題，請按「重設」回到首頁。</p></main>`; }
  $app.innerHTML = topbar() + html + idleDialog();
  window.scrollTo(0, sy);
  const f = ui.focus; ui.focus = null;
  let target = null;
  if (ui.idle) target = document.getElementById('idle-stay');
  else if (ui.confirm) target = document.getElementById('confirm-no');
  else if (f === 'main') target = document.getElementById('page-title') || document.getElementById('main');
  else if (f) target = document.querySelector(f);
  if (!target && fk) target = document.querySelector(`[data-fk="${CSS.escape(fk)}"]`);
  if (target && target !== document.body) target.focus({ preventScroll: f !== 'main' && f !== '#phase-title' ? true : false });
  ui.anim = null;
}

/* ============ 事件 ============ */
$app.addEventListener('click', (ev) => {
  Audio.unlock();
  const el = ev.target.closest('[data-action]');
  if (!el || !$app.contains(el)) return;
  if (el.getAttribute('aria-disabled') === 'true' && !['assignTo', 'pickChar'].includes(el.dataset.action)) return;
  if (el.disabled) return;
  const fn = actions[el.dataset.action];
  if (fn) fn(el.dataset.arg);
});
document.addEventListener('keydown', (ev) => {
  Audio.unlock();
  if (ev.key === 'Escape' && ui.confirm) { actions.confirmNo(); return; }
  if (ev.key === 'Escape' && ui.view !== 'home' && !ui.idle && ['rules', 'roster', 'setup'].includes(ui.view)) actions.back();
});

/* ============ 閒置偵測：120 秒無操作 → 10 秒倒數 → 回首頁 ============ */
const IDLE_MS = 120000, IDLE_COUNT = 10;
let lastActive = Date.now();
const bump = () => { lastActive = Date.now(); };
for (const evn of ['pointerdown', 'click', 'keydown', 'touchstart', 'wheel']) window.addEventListener(evn, bump, { passive: true });
setInterval(() => {
  if (ui.idle) {
    ui.idle.left--;
    const c = document.getElementById('idle-count'); if (c) c.textContent = String(Math.max(0, ui.idle.left));
    if (ui.idle.left <= 0) { ui.idle = null; resetAll(); }
    return;
  }
  if (ui.view !== 'home' && Date.now() - lastActive >= IDLE_MS) {
    ui.confirm = false; ui.idle = { left: IDLE_COUNT }; announce('還有人在玩嗎？10 秒後將回到首頁。'); render();
  }
}, 1000);
// 測試用：window.__expoIdleNow() 立即觸發閒置提示
window.__expoIdleNow = () => { lastActive = 0; };

applySettings();
render();
