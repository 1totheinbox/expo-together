// 平衡模擬：以貪婪 AI 自動玩 N 局（多執行緒），輸出各難度勝率、平均完成展區數、
// 平均購買支持張數與點數、「完全不買支持」的勝率，以及（--chars）標準難度各角色在隊勝率。
// 用法：node tools/simulate.mjs [--n 2000] [--seed 1] [--chars] [--cn 8000]
//   --cn：角色勝率另用的標準難度局數（預設同 n；角色表雜訊較大，建議 ≥ 6000）
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import os from 'node:os';
import * as E from '../js/engine.js';
import { TAGS, BOOTH_IDS, BOOTH_BY_ID, SUPPORT_BY_TAG, BARRIER_BY_ID, CHAR_BY_ID, CHAR_IDS, DIFFICULTIES, CONFIG } from '../js/data.js';

const args = process.argv.slice(2);
const argv = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 && args[i + 1] !== undefined && !args[i + 1].startsWith('--') ? Number(args[i + 1]) : d; };
const N = argv('n', 2000);
const SEED = argv('seed', 1);
const CN = argv('cn', 0);
const SHOW_CHARS = args.includes('--chars');
// 調參用：--cfg boothBarrierPenalty=1,schoolBarrierPenalty=1
const costIdx = args.indexOf('--costs'); // 例：--costs 3,3,3,3,3,2,2,2,3,3（依 TAG 順序）
if (costIdx >= 0) args[costIdx + 1].split(',').forEach((v, i) => { SUPPORT_BY_TAG[Object.keys(TAGS)[i]].cost = Number(v); });
const usesIdx = args.indexOf('--uses'); // 例：--uses c01=3,c02=99（專長技每局次數上限；99＝不限）
if (usesIdx >= 0) for (const kv of args[usesIdx + 1].split(',')) { const [k, v] = kv.split('='); CONFIG.skillUses[k] = Number(v); }
const needsIdx = args.indexOf('--needs'); // 調參用：--needs lab:idea=1,story:care=1（在該展區加／減代幣需求）
if (needsIdx >= 0) for (const kv of args[needsIdx + 1].split(',')) { const [bt, v] = kv.split('='); const [b, t] = bt.split(':'); const need = BOOTH_BY_ID[b].needs; need[t] = (need[t] || 0) + Number(v); if (need[t] <= 0) delete need[t]; }
const ONLY_CHARS = args.includes('--only-chars'); // 只跑標準難度（買支持）並輸出角色表，調參用
const cfgIdx = args.indexOf('--cfg');
if (cfgIdx >= 0) for (const kv of args[cfgIdx + 1].split(',')) { const [k, v] = kv.split('='); CONFIG[k] = Number(v); }

function score(g) {
  let s = 0;
  for (const id of BOOTH_IDS) {
    const b = g.booths[id];
    const tot = Object.values(BOOTH_BY_ID[id].needs).reduce((a, c) => a + c, 0);
    if (b.done) { s += 14; continue; }
    const have = tot - E.remainingTotal(g, id);
    s += Math.pow(have / tot, 2) * 9;
  }
  return s;
}
function evalAssign(g, assign) {
  const c = E.cloneState(g);
  c.assign = { ...assign };
  E.resolveDay(c, { quiet: true });
  let s = score(c);
  s += (c.points - g.points) * 0.35; // 支持點的價值
  return s;
}
function planAssign(g) {
  const open = E.unfinishedBooths(g);
  if (!open.length) return;
  const assign = {};
  const opts = (c) => (c === 'c07' && g.day < g.maxDays ? [...open, 'rest'] : open);
  for (const c of g.team) {
    let best = null, bs = -1e9;
    for (const o of opts(c)) { const s = evalAssign(g, { ...assign, [c]: o }); if (s > bs + 1e-9) { bs = s; best = o; } }
    assign[c] = best;
  }
  for (let pass = 0; pass < 2; pass++) {
    let improved = false;
    for (const c of g.team) {
      let bs = evalAssign(g, assign);
      for (const o of opts(c)) {
        if (o === assign[c]) continue;
        const s = evalAssign(g, { ...assign, [c]: o });
        if (s > bs + 1e-9) { bs = s; assign[c] = o; improved = true; }
      }
    }
    if (!improved) break;
  }
  for (const c of g.team) E.assign(g, c, assign[c]);
}
function shopScore(g, tag) {
  const daysLeft = g.maxDays - g.day + 1;
  const teamNeed = g.team.filter(c => CHAR_BY_ID[c].needs.includes(tag)).length;
  let s = 0;
  for (const b of g.barriers.filter(x => x.tag === tag)) {
    const hit = g.team.filter(c => CHAR_BY_ID[c].needs.includes(tag)).length;
    s += hit * 1.6 + (b.scope === 'booth' ? 2.2 : 0.2);
  }
  const seen = g.deck.slice(0, g.deckIdx).filter(id => BARRIER_BY_ID[id]?.tag === tag).length;
  const drawsLeft = Math.max(0, (g.maxDays - g.day) * (2 + DIFFICULTIES[g.difficulty].extraDraw));
  const deckLeft = Math.max(1, g.deck.length - g.deckIdx);
  const fut = (2 - seen) * Math.min(1, drawsLeft / deckLeft);
  s += fut * (1.2 + teamNeed * 1.3);
  s += daysLeft * 0.75 * (g.built.length < CONFIG.bonusCapPerDay ? 1 : 0.2); // 通用設計紅利（有每日上限，前幾張才有完整價值）
  return s;
}
function planBuy(g, nobuy) {
  if (nobuy) return;
  for (;;) {
    let best = null, bv = 0;
    for (const t of g.shop) {
      if (!E.canBuy(g, t).ok) continue;
      const v = shopScore(g, t) / E.supportCost(g, t);
      if (v > bv) { bv = v; best = t; }
    }
    if (!best || bv < 0.9) break;
    E.buySupport(g, best);
  }
}
export function playGame(cfg) {
  const g = E.createGame(cfg);
  for (;;) {
    E.startDay(g); E.nextPhase(g); // challenge → support
    planBuy(g, cfg.nobuy); E.nextPhase(g);   // support → assign
    planAssign(g);
    E.resolveDay(g, { quiet: true });
    if (E.isOver(g)) break;
  }
  return g;
}

function runChunk({ diff, nobuy, from, to }) {
  const r = { n: 0, wins: 0, done: 0, sup: 0, spent: 0, dist: Array(7).fill(0), chars: {} };
  for (let i = from; i < to; i++) {
    const seed = (SEED * 1000003 + i * 7919 + diff.length * 31) >>> 0;
    const team = E.randomTeam(seed ^ 0x9e3779b9);
    const g = playGame({ team, players: 1, difficulty: diff, seed, nobuy });
    r.n++; if (g.won) r.wins++;
    r.done += g.result.completed; r.sup += g.result.supportCount; r.spent += g.result.spent; r.dist[g.result.completed]++;
    for (const c of team) { const k = r.chars[c] ||= { n: 0, w: 0, d: 0, sup: 0 }; k.n++; k.d += g.result.completed; k.sup += g.result.supportCount; if (g.won) k.w++; }
  }
  return r;
}

if (!isMainThread) {
  parentPort.postMessage(runChunk(workerData));
} else if (process.argv[1]?.endsWith('simulate.mjs')) {
  const t0 = Date.now();
  const W = Math.max(1, Math.min(os.cpus().length, 12));
  const merge = (a, b) => {
    a.n += b.n; a.wins += b.wins; a.done += b.done; a.sup += b.sup; a.spent += b.spent; b.dist.forEach((v, i) => a.dist[i] += v);
    for (const [c, k] of Object.entries(b.chars)) { const t = a.chars[c] ||= { n: 0, w: 0, d: 0, sup: 0 }; t.n += k.n; t.w += k.w; t.d += k.d; t.sup += k.sup; }
    return a;
  };
  const job = (diff, nobuy, total) => Promise.all(Array.from({ length: W }, (_, w) => new Promise((res, rej) => {
    const from = Math.floor(total * w / W), to = Math.floor(total * (w + 1) / W);
    const wk = new Worker(new URL(import.meta.url), { workerData: { diff, nobuy, from, to }, argv: process.argv.slice(2) });
    wk.once('message', res); wk.once('error', rej);
  }))).then(rs => rs.reduce(merge, { n: 0, wins: 0, done: 0, sup: 0, spent: 0, dist: Array(7).fill(0), chars: {} }));
  const pct = (a, b) => (a / b * 100).toFixed(1) + '%';
  console.log(`模擬 ${N} 局 / 難度（貪婪 AI，隨機 4 人隊伍，seed=${SEED}；紅利每日上限 ${CONFIG.bonusCapPerDay}）`);
  let normalRes = null;
  if (ONLY_CHARS) normalRes = await job('normal', false, CN || N);
  else for (const diff of ['easy', 'normal', 'hard']) {
    const r = await job(diff, false, N);
    if (diff === 'normal') normalRes = r;
    console.log(`${DIFFICULTIES[diff].label.padEnd(4)}  勝率 ${pct(r.wins, r.n)}  平均完成 ${(r.done / r.n).toFixed(2)}  平均購買支持 ${(r.sup / r.n).toFixed(2)} 張／${(r.spent / r.n).toFixed(1)} 點  完成分布 ${r.dist.join('/')}`);
  }
  if (!ONLY_CHARS) for (const diff of ['easy', 'normal', 'hard']) {
    const r = await job(diff, true, N);
    console.log(`不買任何支持・${DIFFICULTIES[diff].label.padEnd(4)}  勝率 ${pct(r.wins, r.n)}  平均完成 ${(r.done / r.n).toFixed(2)}`);
  }
  if (SHOW_CHARS) {
    const cr = ONLY_CHARS || !CN || CN === N ? normalRes : await job('normal', false, CN);
    console.log(`\n標準難度各角色「在隊時」勝率（${cr.n} 局）：`);
    const rows = CHAR_IDS.map(id => { const k = cr.chars[id]; return { id, wr: k.w / k.n * 100, k }; });
    for (const { id, wr, k } of rows) console.log(`${id} ${CHAR_BY_ID[id].name.padEnd(2)} ${CHAR_BY_ID[id].category.padEnd(14)} n=${k.n}  勝率 ${wr.toFixed(1)}%  平均完成 ${(k.d / k.n).toFixed(2)}  平均購買 ${(k.sup / k.n).toFixed(2)} 張`);
    const hi = rows.reduce((a, b) => (b.wr > a.wr ? b : a)), lo = rows.reduce((a, b) => (b.wr < a.wr ? b : a));
    console.log(`最高 ${CHAR_BY_ID[hi.id].name} ${hi.wr.toFixed(1)}%｜最低 ${CHAR_BY_ID[lo.id].name} ${lo.wr.toFixed(1)}%｜差 ${(hi.wr - lo.wr).toFixed(1)} 個百分點`);
    const grp = (gp) => { let n = 0, d = 0; for (const id of CHAR_IDS) if (CHAR_BY_ID[id].group === gp) { n += cr.chars[id].n; d += cr.chars[id].d; } return d / n; };
    console.log(`第 3 條角色平均完成 ${grp(3).toFixed(2)}；第 4 條 ${grp(4).toFixed(2)}`);
  }
  console.log(`耗時 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}
