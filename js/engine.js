// 純邏輯引擎：無 DOM、可由 Node 匯入。狀態皆為純資料（可 structuredClone）。
import {
  MAX_DAYS, CONFIG, DIFFICULTIES, TOKENS, TOKEN_IDS, BOOTHS, BOOTH_IDS, BOOTH_BY_ID,
  TAGS, TAG_IDS, SUPPORT_BY_TAG, BARRIERS, BARRIER_BY_ID, EVENTS, EVENT_BY_ID, CHARACTERS, CHAR_BY_ID,
} from './data.js';

/* ---------- 隨機（可注入種子；狀態存在 g.rngState，便於複製） ---------- */
export function randomSeed() { return (Math.random() * 4294967296) >>> 0; }
function rnd(g) {
  g.rngState = (g.rngState + 0x6D2B79F5) | 0;
  let t = g.rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function rint(g, n) { return Math.floor(rnd(g) * n); }
function shuffle(g, arr) {
  for (let i = arr.length - 1; i > 0; i--) { const j = rint(g, i + 1); [arr[i], arr[j]] = [arr[j], arr[i]]; }
  return arr;
}
/** 以種子洗出隨機隊伍（供 UI 與模擬使用） */
export function randomTeam(seed = randomSeed(), size = 4) {
  const tmp = { rngState: seed | 0 };
  return shuffle(tmp, CHARACTERS.map(c => c.id)).slice(0, size);
}
/** 4 位角色依序分給玩家：1 人全部；2 人各 2；3 人 2/1/1；4 人各 1 */
export function turnOrder(players) {
  return { 1: [1, 1, 1, 1], 2: [1, 1, 2, 2], 3: [1, 1, 2, 3], 4: [1, 2, 3, 4] }[players] || [1, 1, 1, 1];
}

/* ---------- 小工具 ---------- */
const tn = (t) => TOKENS[t].name;
const fmtTokens = (c) => Object.entries(c).filter(([, n]) => n > 0).map(([t, n]) => `${tn(t)} +${n}`).join('、');
const abilityList = (ch) => { const l = []; for (const [t, n] of Object.entries(ch.abilities)) for (let i = 0; i < n; i++) l.push(t); return l; };
const sumVals = (o) => Object.values(o).reduce((a, b) => a + b, 0);

export function remaining(g, bid) {
  const def = BOOTH_BY_ID[bid], p = g.booths[bid].progress, r = {};
  for (const t of Object.keys(def.needs)) r[t] = def.needs[t] - (p[t] || 0);
  return r;
}
export const remainingTotal = (g, bid) => sumVals(remaining(g, bid));
export const isBuilt = (g, tag) => g.built.includes(tag);
export const completedCount = (g) => BOOTH_IDS.filter(id => g.booths[id].done).length;
export const unfinishedBooths = (g) => BOOTH_IDS.filter(id => !g.booths[id].done);
export const boothBarriers = (g, bid) => g.barriers.filter(b => b.boothId === bid);
/** 對某角色在某展區生效的障礙（展區障礙在該展區、或全校障礙，且為角色所需支持） */
export function blockersFor(g, charId, bid) {
  const ch = CHAR_BY_ID[charId];
  return g.barriers.filter(b => (b.boothId === bid || b.scope === 'school') && ch.needs.includes(b.tag));
}
export function supportCost(g, tag) {
  return Math.max(1, SUPPORT_BY_TAG[tag].cost - (g.today?.discount || 0));
}
const maxToken = (u) => { let bt = null; for (const t of TOKEN_IDS) if (u[t] > 0 && (bt === null || u[t] > u[bt])) bt = t; return bt; };
const primaryToken = (ch) => abilityList(ch)[0];

/* ---------- 建立 / 開局 ---------- */
export function createGame({ team, players = 1, difficulty = 'normal', seed = randomSeed() } = {}) {
  const g = {
    seed, rngState: seed | 0,
    team: team.slice(0, 4), players, difficulty,
    target: DIFFICULTIES[difficulty].target,
    day: 0, maxDays: MAX_DAYS, phase: 'idle', over: false, won: null, result: null,
    points: CONFIG.startPoints, built: [], shop: [], pool: [],
    deck: [], deckIdx: 0,
    booths: Object.fromEntries(BOOTH_IDS.map(id => [id, { progress: {}, done: false, doneDay: null }])),
    barriers: [], uid: 0,
    assign: {}, prevBooth: {},
    today: { cards: [], discount: 0, noMore: false, careBonus: false },
    log: [], stats: { contribs: 0, unblocked: 0, detail: 0, spent: 0, uses: {} },
  };
  g.deck = shuffle(g, [...BARRIERS.map(b => b.id), ...EVENTS.map(e => e.id)]);
  const tags = shuffle(g, [...TAG_IDS]);
  g.shop = tags.slice(0, CONFIG.shopSize);
  g.pool = tags.slice(CONFIG.shopSize);
  return g;
}
const addLog = (g, kind, text) => {
  const e = { day: g.day, kind, text };
  g.log.push(e);
  const c = g.phase === 'challenge' ? g.today.cards[g.today.cards.length - 1] : null; // 翻牌階段的紀錄綁在該張卡上，翻開時才揭露
  if (c) (c.logs ||= []).push(e);
};

/* ---------- 每日：環境挑戰 ---------- */
export function startDay(g) {
  g.day++; g.phase = 'challenge'; g.assign = {};
  g.today = { cards: [], discount: 0, noMore: false, careBonus: false };
  if (g.day > 1 && g.pool.length) { // 商店每天換 1 張
    const i = rint(g, g.shop.length), j = rint(g, g.pool.length);
    const old = g.shop[i]; g.shop[i] = g.pool[j]; g.pool[j] = old;
  }
  const base = g.day === 1 ? 1 : 2, extra = DIFFICULTIES[g.difficulty].extraDraw;
  for (let i = 0; i < base + extra && g.deckIdx < g.deck.length; i++) {
    let id;
    if (i >= base) { // 挑戰難度多出的那 1 張一定是障礙卡
      // 在尚未建置、且隊員最需要的支持類型中挑一張（挑戰難度的「專屬針對」）
      let k = -1, ks = -1;
      for (let j = g.deckIdx; j < g.deck.length; j++) {
        const c = g.deck[j]; if (c.startsWith('e')) continue;
        const bt = BARRIER_BY_ID[c].tag;
        const sc = (isBuilt(g, bt) ? -5 : 0) + g.team.filter(m => CHAR_BY_ID[m].needs.includes(bt)).length + (BARRIER_BY_ID[c].scope === 'school' ? 0 : 0.5) + rnd(g) * 0.4;
        if (sc > ks) { ks = sc; k = j; }
      }
      if (k < 0) break;
      id = g.deck.splice(k, 1)[0];
    } else id = g.deck[g.deckIdx++];
    if (id.startsWith('e')) {
      const card = { kind: 'event', id, note: '' };
      g.today.cards.push(card);
      applyEvent(g, card);
      if (g.today.noMore) break;
    } else {
      const b = BARRIER_BY_ID[id];
      const card = { kind: 'barrier', id, tag: b.tag, scope: b.scope, boothId: null, voided: false, by: null, uid: 0 };
      g.today.cards.push(card);
      if (isBuilt(g, b.tag)) {
        card.voided = true; card.by = b.tag;
        addLog(g, 'barrier', `障礙「${b.label}」已被「${SUPPORT_BY_TAG[b.tag].label}」排除，直接作廢。`);
      } else if (b.scope === 'booth') {
        const open = unfinishedBooths(g);
        if (!open.length) { card.voided = true; card.by = 'none'; continue; }
        card.boothId = open[rint(g, open.length)];
        card.uid = ++g.uid;
        g.barriers.push({ uid: card.uid, id, tag: b.tag, scope: b.scope, boothId: card.boothId });
        addLog(g, 'barrier', `障礙「${b.label}」出現在${BOOTH_BY_ID[card.boothId].name}。`);
      } else {
        card.uid = ++g.uid;
        g.barriers.push({ uid: card.uid, id, tag: b.tag, scope: b.scope, boothId: null });
        addLog(g, 'barrier', `全校障礙「${b.label}」出現：在任何展區都會擋住需要「${SUPPORT_BY_TAG[b.tag].label}」的隊員參與。`);
      }
    }
  }
  return g.today.cards;
}

function applyEvent(g, card) {
  const ev = EVENT_BY_ID[card.id];
  let note = '';
  switch (card.id) {
    case 'e01': g.today.careBonus = true; note = '本日每個有人的展區協作 +1。'; break;
    case 'e02': g.points += 2; card.points = 2; note = '獲得 2 點支持點。'; break;
    case 'e03': {
      if (!g.barriers.length) { g.points += 1; card.points = 1; note = '場上沒有障礙，改得 1 點支持點。'; break; }
      let best = null, bs = -1;
      for (const b of g.barriers) {
        const hit = g.team.filter(c => CHAR_BY_ID[c].needs.includes(b.tag)).length;
        const s = hit * 2 + (b.scope === 'booth' ? 3 : 0);
        if (s > bs) { bs = s; best = b; }
      }
      g.barriers = g.barriers.filter(b => b !== best);
      note = `移除了障礙「${BARRIER_BY_ID[best.id].label}」。`;
      break;
    }
    case 'e04': {
      const open = unfinishedBooths(g);
      if (!open.length) break;
      let tgt = open[0];
      for (const id of open) if (remainingTotal(g, id) > remainingTotal(g, tgt)) tgt = id;
      const got = {};
      for (let k = 0; k < 2; k++) {
        const r = remaining(g, tgt); let bt = null;
        for (const t of Object.keys(r)) if (r[t] > 0 && (bt === null || r[t] > r[bt])) bt = t;
        if (!bt) break;
        g.booths[tgt].progress[bt] = (g.booths[tgt].progress[bt] || 0) + 1; got[bt] = (got[bt] || 0) + 1;
      }
      note = `${BOOTH_BY_ID[tgt].name}獲得 ${fmtTokens(got) || '0 個代幣'}。`;
      card.boothId = tgt;
      finishIfDone(g, tgt, (k, t) => addLog(g, k, t));
      break;
    }
    case 'e05': g.today.noMore = true; note = '本日不再翻出新的障礙卡。'; break;
    case 'e06': g.today.discount = 1; note = '本日支持費用 −1（最低 1 點）。'; break;
    default: break;
  }
  card.note = note;
  addLog(g, 'event', `共好事件「${ev.label}」：${note}`);
}

function finishIfDone(g, bid, say) {
  const b = g.booths[bid];
  if (b.done || remainingTotal(g, bid) > 0) return false;
  b.done = true; b.doneDay = g.day;
  g.barriers = g.barriers.filter(x => x.boothId !== bid);
  say('done', `🎉 ${BOOTH_BY_ID[bid].name}完成了！該展區的障礙卡一併退場。`);
  return true;
}

/* ---------- 階段切換 ---------- */
export function nextPhase(g) {
  if (g.phase === 'challenge') g.phase = 'support';
  else if (g.phase === 'support') g.phase = 'assign';
  return g.phase;
}

/* ---------- 建置支持 ---------- */
export function canBuy(g, tag) {
  if (g.phase !== 'support') return { ok: false, reason: 'phase' };
  if (!g.shop.includes(tag)) return { ok: false, reason: 'notinshop' };
  if (supportCost(g, tag) > g.points) return { ok: false, reason: 'points' };
  return { ok: true };
}
export function buySupport(g, tag) {
  const c = canBuy(g, tag);
  if (!c.ok) return c;
  const cost = supportCost(g, tag), sp = SUPPORT_BY_TAG[tag];
  g.points -= cost; g.stats.spent += cost; g.built.push(tag);
  g.shop = g.shop.filter(t => t !== tag);
  if (g.pool.length) { const j = rint(g, g.pool.length); g.shop.push(g.pool.splice(j, 1)[0]); }
  const removed = g.barriers.filter(b => b.tag === tag);
  g.barriers = g.barriers.filter(b => b.tag !== tag);
  addLog(g, 'support', `建置「${sp.label}」（−${cost} 點）：${removed.length ? `排除場上 ${removed.length} 張障礙，` : ''}之後同類障礙一律作廢；通用設計紅利：${tn(sp.bonus)} +${CONFIG.bonusPerSupport}（每天最多 ${CONFIG.bonusCapPerDay} 個紅利生效）。`);
  return { ok: true, removed: removed.length, cost };
}

/* ---------- 分派 ---------- */
/** target：展區 id、'rest'（僅思妍）或 null（取消） */
export function assign(g, charId, target) {
  if (g.phase !== 'assign' || !g.team.includes(charId)) return false;
  if (target === null) { delete g.assign[charId]; return true; }
  if (target === 'rest') {
    if (charId !== 'c07') return false;
    g.assign[charId] = 'rest'; return true;
  }
  if (!BOOTH_BY_ID[target] || g.booths[target].done) return false;
  g.assign[charId] = target; return true;
}
export function repeatAssign(g) {
  for (const c of g.team) {
    const p = g.prevBooth[c];
    if (p && !g.booths[p].done && !g.assign[c]) g.assign[c] = p;
  }
}
export function canResolve(g) {
  if (g.phase !== 'assign') return false;
  if (!unfinishedBooths(g).length) return true;
  return g.team.every(c => g.assign[c]);
}

/* ---------- 專長技 ---------- */
// 回傳 [{t, n}]；c07 / c13 / c19 為特殊處理（見 computeDay / resolveDay）
function skillBonus(g, ch, x) {
  const { bid, members, rem0 } = x;
  const has = (...b) => b.includes(bid);
  const one = (t) => [{ t, n: 1 }];
  const left = sumVals(rem0);
  // 「補上最缺的 1 個代幣」：挑該展區還缺最多的那種（不會浪費）
  // 「補上最缺的代幣」：從指定種類（預設全部）挑該展區還缺最多的那種，連補 n 個（不會浪費）
  const pickN = (n, types = TOKEN_IDS) => {
    const r = { ...rem0 }, out = {};
    for (let k = 0; k < n; k++) { let bt = null; for (const t of types) if ((r[t] || 0) > 0 && (bt === null || r[t] > r[bt])) bt = t; if (!bt) break; r[bt]--; out[bt] = (out[bt] || 0) + 1; }
    return Object.entries(out).map(([t, c]) => ({ t, n: c }));
  };
  const flex = () => pickN(1);
  switch (ch.id) {
    case 'c01': return g.prevBooth[ch.id] === bid ? flex() : [];
    case 'c02': return has('gallery', 'stage') ? flex() : [];
    case 'c03': return isBuilt(g, 'audio') ? flex() : [];
    case 'c04': return has('story', 'escape') ? flex() : [];
    case 'c05': return members.length >= CONFIG.c05Members ? flex() : [];
    case 'c06': return isBuilt(g, 'speech') ? flex() : [];
    case 'c08': return pickN(2, ['make', 'idea', 'care']);
    case 'c09': return has('stage', 'story') ? flex() : [];
    case 'c10': return (rem0.logic || 0) >= 2 ? one('logic') : [];
    case 'c11': return has('stage', 'cafe') ? flex() : [];
    case 'c12': return members.length >= 2 ? flex() : [];
    case 'c14': return left >= CONFIG.c14Left ? flex() : [];
    case 'c15': return has('lab', 'escape') ? one('logic') : [];
    case 'c16': return has('gallery', 'story') ? flex() : [];
    case 'c17': return (rem0.idea || 0) > 0 ? pickN(2) : [];
    case 'c18': return pickN(Math.min(CONFIG.c18Cap, members.length - 1));
    default: return [];
  }
}

/* ---------- 結算 ---------- */
/** 計算一天的結果（純計算，不改動 g）。quiet 時不建立文字。 */
function computeDay(g, quiet) {
  const info = {}; // bid → 當日計算資料
  const open = unfinishedBooths(g);
  let contribs = 0, unblocked = 0, detailUsed = 0;
  const usesDelta = {}; // 有「每局 N 次」上限的專長技，本次結算用掉的次數

  for (const bid of open) {
    const def = BOOTH_BY_ID[bid];
    const members = g.team.filter(c => g.assign[c] === bid);
    if (!members.length) continue;
    const rem0 = remaining(g, bid);
    const gain = {}; const lines = [];
    const talkGiven = { v: false };
    for (const cid of members) {
      const ch = CHAR_BY_ID[cid];
      let list = abilityList(ch);
      const blockers = blockersFor(g, cid, bid);
      let removed = 0;
      contribs++;
      if (blockers.length) {
        removed = Math.min(CONFIG.charPenalty, list.length);
        list = list.slice(0, list.length - removed);
      } else unblocked++;
      const base = {};
      for (const t of list) { base[t] = (base[t] || 0) + 1; gain[t] = (gain[t] || 0) + 1; }
      let extras = CONFIG.noSkills ? [] : skillBonus(g, ch, { bid, members, rem0, talkGiven }); // noSkills：僅供模擬器診斷用
      const cap = CONFIG.skillUses[cid];
      if (cap && extras.length) {
        if ((g.stats.uses[cid] || 0) + (usesDelta[cid] || 0) >= cap) extras = [];
        else usesDelta[cid] = (usesDelta[cid] || 0) + 1;
      }
      const notes = [];
      for (const { t, n } of extras) { gain[t] = (gain[t] || 0) + n; notes.push(`${ch.skill.name}：${tn(t)} +${n}`); }
      if (!quiet) {
        let text = `${ch.name}在${def.name}：${fmtTokens(base) || '本日沒有貢獻'}`;
        if (blockers.length) text += `（「${[...new Set(blockers.map(b => BARRIER_BY_ID[b.id].label))].join('、')}」擋住了${ch.name}的參與，−${removed}）`;
        if (notes.length) text += `（${notes.join('；')}）`;
        lines.push({ kind: blockers.length ? 'penalty' : 'contrib', text });
      }
    }
    if (g.today.careBonus) {
      gain.care = (gain.care || 0) + 1;
      if (!quiet) lines.push({ kind: 'event', text: `共好事件「同儕小老師日」：${def.name}協作 +1。` });
    }
    // 有效 / 浪費
    const useful = {}; let waste = 0;
    for (const t of TOKEN_IDS) {
      const have = gain[t] || 0, need = Math.max(0, rem0[t] || 0);
      useful[t] = Math.min(have, need); waste += have - useful[t];
    }
    // 展區障礙的通用效果
    for (const b of boothBarriers(g, bid)) {
      for (let k = 0; k < CONFIG.boothBarrierPenalty + DIFFICULTIES[g.difficulty].penaltyBonus; k++) {
        const bt = maxToken(useful);
        if (bt) { useful[bt]--; if (!quiet) lines.push({ kind: 'penalty', text: `障礙「${BARRIER_BY_ID[b.id].label}」讓${def.name}本日少了 1 個${tn(bt)}。` }); }
      }
    }
    info[bid] = { def, members, rem0, useful, waste, lines, gainTotal: sumVals(gain) };
  }

  // 全校障礙：本日有效進度最多的展區被拖慢
  // （多張全校障礙不疊加：每天只拖慢一次，避免越積越多而無法挽回）
  for (const b of g.barriers.filter(x => x.scope === 'school').slice(0, 1)) {
    for (let k = 0; k < CONFIG.schoolBarrierPenalty + DIFFICULTIES[g.difficulty].penaltyBonus; k++) {
      let tb = null;
      for (const bid of Object.keys(info)) if (sumVals(info[bid].useful) > 0 && (tb === null || sumVals(info[bid].useful) > sumVals(info[tb].useful))) tb = bid;
      if (!tb) break;
      const bt = maxToken(info[tb].useful); info[tb].useful[bt]--;
      if (!quiet) info[tb].lines.push({ kind: 'penalty', text: `全校障礙「${BARRIER_BY_ID[b.id].label}」讓${info[tb].def.name}本日少了 1 個${tn(bt)}。` });
    }
  }

  // 通用設計紅利：依建置順序，每張已建置支持為「有人在場且仍需要該代幣」的一個展區 +1（優先剩餘需求最多者）；
  // 每天最多套用 bonusCapPerDay 個，用不上的順延給下一張。
  let bonusUsed = 0;
  for (const tag of g.built) {
    if (bonusUsed >= CONFIG.bonusCapPerDay) break;
    const sp = SUPPORT_BY_TAG[tag];
    let best = null, bs = -1;
    for (const bid of Object.keys(info)) {
      const r = info[bid].rem0[sp.bonus] - info[bid].useful[sp.bonus];
      if (!(r > 0)) continue;
      const tot = sumVals(info[bid].rem0) - sumVals(info[bid].useful);
      if (tot > bs) { bs = tot; best = bid; }
    }
    if (best) {
      for (let k = 0; k < CONFIG.bonusPerSupport; k++) {
        if (info[best].rem0[sp.bonus] - info[best].useful[sp.bonus] > 0) info[best].useful[sp.bonus]++;
      }
      bonusUsed++;
      if (!quiet) info[best].lines.push({ kind: 'bonus', text: `通用設計紅利「${sp.label}」：${info[best].def.name}${tn(sp.bonus)} +${CONFIG.bonusPerSupport}。` });
    }
  }

  // 細節檢查（家睿）：所在展區有用不上而浪費的代幣時，把其中 1 個改補成最缺的代幣（每局有次數上限）
  for (const bid of Object.keys(info)) {
    const it = info[bid];
    if (!it.members.includes('c13') || CONFIG.noSkills) continue;
    if (!(it.waste > 0) || g.stats.detail + detailUsed >= CONFIG.detailCheckMax || g.day < CONFIG.detailCheckFromDay) continue;
    let bt = null, bv = 0;
    for (const t of Object.keys(it.rem0)) { const r = it.rem0[t] - it.useful[t]; if (r > bv) { bv = r; bt = t; } }
    if (!bt) continue;
    it.useful[bt]++; it.waste--; detailUsed++;
    if (!quiet) it.lines.push({ kind: 'bonus', text: `家睿在${it.def.name}：細節檢查，把用不上的 1 個代幣改補成${tn(bt)}。` });
  }
  return { info, open, contribs, unblocked, detailUsed, usesDelta };
}

/** 預估：把某位隊員派到某展區，對該展區本日的邊際影響（供介面提示，不改動 g） */
export function previewAssign(g, charId, bid) {
  const run = (withChar) => {
    const assign = { ...g.assign };
    if (withChar) assign[charId] = bid; else delete assign[charId];
    const it = computeDay({ ...g, assign, phase: 'assign' }, true).info[bid];
    return it ? { useful: sumVals(it.useful), waste: it.waste } : { useful: 0, waste: 0 };
  };
  const a = run(true), b = run(false);
  const blockers = blockersFor(g, charId, bid);
  return {
    useful: Math.max(0, a.useful - b.useful), waste: Math.max(0, a.waste - b.waste),
    blockers: [...new Set(blockers.map(x => BARRIER_BY_ID[x.id].label))],
    removed: blockers.length ? Math.min(CONFIG.charPenalty, abilityList(CHAR_BY_ID[charId]).length) : 0,
  };
}

/** 結算一天（不含隨機）。回傳 { entries:[{kind,text,snap?}] }；quiet 時不建立文字。 */
export function resolveDay(g, { quiet = false } = {}) {
  if (g.phase !== 'assign') return { entries: [] };
  const entries = [];
  const say = (kind, text, snap) => { if (!quiet) { entries.push({ kind, text, snap }); g.log.push({ day: g.day, kind, text }); } };

  const { info, open, contribs, unblocked, detailUsed, usesDelta } = computeDay(g, quiet);
  for (const [c, n] of Object.entries(usesDelta)) g.stats.uses[c] = (g.stats.uses[c] || 0) + n;
  g.stats.contribs += contribs; g.stats.unblocked += unblocked; g.stats.detail += detailUsed;

  // 套用、輸出
  for (const bid of open) {
    const it = info[bid];
    if (!it) continue;
    for (const t of Object.keys(it.useful)) if (it.useful[t] > 0) g.booths[bid].progress[t] = (g.booths[bid].progress[t] || 0) + it.useful[t];
    const total = sumVals(it.useful);
    const done = remainingTotal(g, bid) === 0;
    if (!quiet) {
      for (const l of it.lines) say(l.kind, l.text);
      const tot = sumVals(BOOTH_BY_ID[bid].needs), have = tot - remainingTotal(g, bid);
      say('booth', `${it.def.name}：本日有效進度 +${total}${it.waste ? `（${it.waste} 個代幣用不上而浪費）` : ''}，累計 ${have}/${tot}。`,
        { booth: bid, progress: { ...g.booths[bid].progress }, done });
    }
    finishIfDone(g, bid, (k, t) => say(k, t, { booth: bid, progress: { ...g.booths[bid].progress }, done: true }));
  }

  // 思妍休息、點數
  let gain = CONFIG.dayEndPoints;
  if (g.assign.c07 === 'rest') { g.points += CONFIG.restPoints; say('points', `尊重思妍的休息安排：團隊 +${CONFIG.restPoints} 支持點。`); }
  if (g.team.includes('c19') && CONFIG.gadgetDays.includes(g.day)) { gain += CONFIG.gadgetPoints; say('points', `子軒的小幫手程式：第 ${g.day} 天結束 +${CONFIG.gadgetPoints} 支持點。`); }
  g.points += gain;
  say('points', `一天結束：獲得 ${gain} 支持點（目前 ${g.points} 點）。`);

  for (const c of g.team) if (g.assign[c] && g.assign[c] !== 'rest') g.prevBooth[c] = g.assign[c]; else delete g.prevBooth[c];
  g.phase = 'resolved';
  if (g.day >= g.maxDays) endGame(g);
  return { entries };
}

function endGame(g) {
  g.over = true;
  const done = completedCount(g);
  g.won = done >= g.target;
  g.result = {
    completed: done, target: g.target, won: g.won,
    supports: [...g.built], supportCount: g.built.length, spent: g.stats.spent,
    unblocked: g.stats.unblocked,
    harmony: done * 10 + g.built.length * 5 + g.stats.unblocked,
  };
}
export const isOver = (g) => g.over;
export function nextDay(g) { if (g.over) return false; startDay(g); return true; }
export const cloneState = (g) => structuredClone(g);
