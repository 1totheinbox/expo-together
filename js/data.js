// 數值資料（唯一依據：docs/GDD.md）。平衡調整只改此檔。
// 純資料，無 DOM；可由 Node 匯入。
// 文字單一來源：障礙、支持、事件、專長技的名稱與說明一律取自 content.js，本檔不另寫一份。
import { BARRIER_TEXT, SUPPORT_TEXT, EVENT_TEXT, CHARACTER_TEXT } from './content.js';

export const MAX_DAYS = 6;

// 可調數值
export const CONFIG = {
  startPoints: 3,
  dayEndPoints: 2,
  shopSize: 3,
  charPenalty: 2,        // 環境障礙擋住需要該支持的同學時，其參與減少 2
  boothBarrierPenalty: 0, // 展區障礙：該展區本日有效進度 -2
  schoolBarrierPenalty: 0, // 全校障礙：本日有效進度最多的展區 -2（另擋住需要該支持的隊員）
  bonusPerSupport: 1,    // 通用設計紅利：每張支持每天 +1
  bonusCapPerDay: 2,     // 每天最多套用幾個紅利（依建置順序，用不上的順延）
  restPoints: 2,         // 思妍休息
  gadgetPoints: 1,       // 子軒：指定天結束時
  gadgetDays: [2, 4],
  detailCheckMax: 1,     // 家睿：每局最多幾次
  detailCheckFromDay: 1, // 家睿：第幾天起才能使用
  c14Left: 3,            // 若瑜：展區至少還缺幾個代幣
  skillUses: { c01: 1, c02: 2, c03: 3, c04: 1, c05: 1, c06: 1, c09: 3, c11: 3, c12: 4, c14: 3, c16: 3, c17: 2, c18: 2 }, // 有「每局 N 次」上限的專長技
  c05Members: 3,         // 品妤：所在展區至少幾人才 +1
  c18Cap: 3,             // 采薇：凝聚團隊加成上限
};

export const DIFFICULTIES = {
  easy:   { id: 'easy',   target: 3, extraDraw: 0, penaltyBonus: 0, label: '輕鬆' },
  normal: { id: 'normal', target: 4, extraDraw: 0, penaltyBonus: 0, label: '標準' },
  hard:   { id: 'hard',   target: 4, extraDraw: 1, penaltyBonus: 1, label: '挑戰' },
};

export const TOKENS = {
  idea:  { id: 'idea',  name: '創意', icon: '💡' },
  talk:  { id: 'talk',  name: '溝通', icon: '💬' },
  make:  { id: 'make',  name: '動手', icon: '🛠️' },
  logic: { id: 'logic', name: '邏輯', icon: '🧩' },
  sense: { id: 'sense', name: '觀察', icon: '👁️' },
  care:  { id: 'care',  name: '協作', icon: '🤝' },
};
export const TOKEN_IDS = Object.keys(TOKENS);

// 6 個展區各需 6–7 個代幣；6 種代幣在全部展區的總需求各為 6–7，避免某類能力天生較搶手。
export const BOOTHS = [
  { id: 'gallery', name: '觸摸藝廊',   icon: '🎨', needs: { idea: 2, make: 2, sense: 1, care: 1 } },
  { id: 'escape',  name: '互動解謎室', icon: '🗝️', needs: { logic: 4, idea: 1, talk: 1, care: 1 } },
  { id: 'stage',   name: '舞台表演區', icon: '🎭', needs: { talk: 2, care: 3, idea: 1, sense: 1 } },
  { id: 'lab',     name: '動手科學館', icon: '🔬', needs: { logic: 2, make: 2, sense: 2, idea: 1 } },
  { id: 'cafe',    name: '共好咖啡站', icon: '☕', needs: { care: 2, make: 2, talk: 2 } },
  { id: 'story',   name: '影像故事牆', icon: '🎞️', needs: { sense: 2, idea: 2, talk: 2, logic: 1 } },
];
export const BOOTH_IDS = BOOTHS.map(b => b.id);
export const BOOTH_BY_ID = Object.fromEntries(BOOTHS.map(b => [b.id, b]));
export const boothTotal = (id) => Object.values(BOOTH_BY_ID[id].needs).reduce((a, b) => a + b, 0);

// 支持需求標籤：障礙卡與支持卡一一對應（名稱與說明取自 content.js 的 SUPPORT_TEXT）
const TAG_BASE = {
  visual:    { icon: '🖼️', bonus: 'sense', cost: 3 },
  audio:     { icon: '🔊', bonus: 'talk',  cost: 3 },
  mobility:  { icon: '♿', bonus: 'make',  cost: 3 },
  sensory:   { icon: '🎧', bonus: 'sense', cost: 3 },
  change:    { icon: '📅', bonus: 'logic', cost: 4 },
  text:      { icon: '📄', bonus: 'idea',  cost: 2 },
  speech:    { icon: '🗣️', bonus: 'talk',  cost: 2 },
  stamina:   { icon: '🔋', bonus: 'care',  cost: 2 },
  emotion:   { icon: '🌧️', bonus: 'care',  cost: 3 },
  challenge: { icon: '📈', bonus: 'idea',  cost: 4 },
};
export const TAGS = Object.fromEntries(Object.entries(TAG_BASE).map(([id, t]) => [id, {
  id, ...t, support: SUPPORT_TEXT['s_' + id].title, barrier: SUPPORT_TEXT['s_' + id].theme,
}]));
export const TAG_IDS = Object.keys(TAGS);

export const SUPPORTS = TAG_IDS.map(tag => ({
  id: 's_' + tag, tag, cost: TAGS[tag].cost, bonus: TAGS[tag].bonus, label: TAGS[tag].support,
}));
export const SUPPORT_BY_TAG = Object.fromEntries(SUPPORTS.map(s => [s.tag, s]));

// 20 張障礙：每 tag 2 張。_1 為展區障礙（放到某個未完成展區）、_2 為全校障礙。
export const BARRIERS = [];
for (const tag of TAG_IDS) {
  BARRIERS.push({ id: `b_${tag}_1`, tag, scope: 'booth',  label: BARRIER_TEXT[`b_${tag}_1`].title });
  BARRIERS.push({ id: `b_${tag}_2`, tag, scope: 'school', label: BARRIER_TEXT[`b_${tag}_2`].title });
}
export const BARRIER_BY_ID = Object.fromEntries(BARRIERS.map(b => [b.id, b]));

export const EVENTS = [
  { id: 'e01', label: EVENT_TEXT.e01.title,   rule: '本日每個有人的展區協作 +1' },
  { id: 'e02', label: EVENT_TEXT.e02.title,   rule: '立即 +2 支持點' },
  { id: 'e03', label: EVENT_TEXT.e03.title, rule: '移除場上 1 張障礙（沒有障礙時改得 1 支持點）' },
  { id: 'e04', label: EVENT_TEXT.e04.title,       rule: '需求最多的展區立即獲得 2 個所需代幣' },
  { id: 'e05', label: EVENT_TEXT.e05.title,       rule: '本日不再翻出新的障礙卡' },
  { id: 'e06', label: EVENT_TEXT.e06.title,       rule: '本日支持費用 −1（最低 1 點）' },
];
export const EVENT_BY_ID = Object.fromEntries(EVENTS.map(e => [e.id, e]));

// 專長技的名稱與說明取自 content.js 的 CHARACTER_TEXT[id].ability（格式「名稱：說明」），機制實作在 engine.js。
const skillOf = (id) => {
  const t = CHARACTER_TEXT[id].ability, i = t.indexOf('：');
  return { name: t.slice(0, i), desc: t.slice(i + 1) };
};
// 19 位角色：能力總和一律 3。順序即「列出能力」的順序，環境障礙擋住參與時從最後一項開始減少。
const RAW_CHARACTERS = [
  { id: 'c01', name: '小安', category: '智能障礙', group: 3, abilities: { care: 2, make: 1 }, needs: ['text', 'change'] },
  { id: 'c02', name: '阿晴', category: '視覺障礙', group: 3, abilities: { sense: 2, talk: 1 }, needs: ['visual', 'mobility'] },
  { id: 'c03', name: '小羽', category: '聽覺障礙', group: 3, abilities: { sense: 2, idea: 1 }, needs: ['audio'] },
  { id: 'c04', name: '承恩', category: '語言障礙', group: 3, abilities: { idea: 2, make: 1 }, needs: ['speech'] },
  { id: 'c05', name: '品妤', category: '肢體障礙', group: 3, abilities: { logic: 2, care: 1 }, needs: ['mobility'] },
  { id: 'c06', name: '宥廷', category: '腦性麻痺', group: 3, abilities: { idea: 1, talk: 1, care: 1 }, needs: ['mobility', 'speech'] },
  { id: 'c07', name: '思妍', category: '身體病弱', group: 3, abilities: { logic: 1, sense: 1, care: 1 }, needs: ['stamina'] },
  { id: 'c08', name: '柏翰', category: '情緒行為障礙', group: 3, abilities: { make: 2, idea: 1 }, needs: ['emotion', 'sensory'] },
  { id: 'c09', name: '語彤', category: '學習障礙', group: 3, abilities: { idea: 2, talk: 1 }, needs: ['text'] },
  { id: 'c10', name: '浩宇', category: '自閉症', group: 3, abilities: { logic: 2, sense: 1 }, needs: ['sensory', 'change'] },
  { id: 'c11', name: '小芸', category: '多重障礙', group: 3, abilities: { sense: 1, care: 1, idea: 1 }, needs: ['mobility', 'stamina'] },
  { id: 'c12', name: '小樂', category: '發展遲緩（附設幼兒園）', group: 3, abilities: { idea: 2, care: 1 }, needs: ['change', 'text'] },
  { id: 'c13', name: '家睿', category: '其他障礙', group: 3, abilities: { make: 1, idea: 1, care: 1 }, needs: ['stamina', 'sensory'] },
  { id: 'c14', name: '若瑜', category: '一般智能資賦優異', group: 4, abilities: { logic: 2, idea: 1 }, needs: ['challenge', 'emotion'] },
  { id: 'c15', name: '冠廷', category: '學術性向資賦優異（數理）', group: 4, abilities: { logic: 2, sense: 1 }, needs: ['challenge', 'change'] },
  { id: 'c16', name: '詩涵', category: '藝術才能資賦優異', group: 4, abilities: { sense: 2, idea: 1 }, needs: ['challenge', 'sensory'] },
  { id: 'c17', name: '昊天', category: '創造能力資賦優異', group: 4, abilities: { idea: 2, make: 1 }, needs: ['challenge', 'change'] },
  { id: 'c18', name: '采薇', category: '領導能力資賦優異', group: 4, abilities: { care: 2, talk: 1 }, needs: ['challenge', 'stamina'] },
  { id: 'c19', name: '子軒', category: '其他特殊才能資賦優異（資訊）', group: 4, abilities: { logic: 1, idea: 1, sense: 1 }, needs: ['challenge', 'sensory'] },
];
export const CHARACTERS = RAW_CHARACTERS.map(c => ({ ...c, skill: skillOf(c.id) }));
export const CHAR_BY_ID = Object.fromEntries(CHARACTERS.map(c => [c.id, c]));
export const CHAR_IDS = CHARACTERS.map(c => c.id);
