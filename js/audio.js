// Web Audio 合成音效：無外部音檔、短而柔和；需使用者互動後才建立 AudioContext。
let ctx = null;
let enabled = true;

export function setEnabled(v) { enabled = !!v; }
export function isEnabled() { return enabled; }

/** 必須在使用者手勢（click / keydown / touch）中呼叫 */
export function unlock() {
  try {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') ctx.resume();
  } catch (e) { /* 靜默：沒有音效不影響遊戲 */ }
}

function tone(freq, start, dur, { type = 'sine', vol = 0.09, to = null } = {}) {
  const t0 = ctx.currentTime + start;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g); g.connect(ctx.destination);
  o.start(t0); o.stop(t0 + dur + 0.03);
}

const NOTE = { c5: 523.25, e5: 659.25, g5: 783.99, a5: 880, c6: 1046.5, e6: 1318.5, g4: 392, d5: 587.33 };

const SOUNDS = {
  flip()     { tone(420, 0, 0.09, { type: 'triangle', to: 760 }); tone(760, 0.07, 0.08, { type: 'sine', vol: 0.05 }); },
  assign()   { tone(520, 0, 0.08, { type: 'triangle', to: 380 }); },
  contrib()  { tone(880, 0, 0.05, { type: 'sine', vol: 0.05 }); },
  penalty()  { tone(220, 0, 0.14, { type: 'triangle', to: 170, vol: 0.07 }); },
  buy()      { tone(NOTE.e5, 0, 0.1, { type: 'triangle' }); tone(NOTE.a5, 0.09, 0.16, { type: 'triangle' }); tone(NOTE.e6, 0.09, 0.14, { type: 'sine', vol: 0.035 }); },
  complete() { [NOTE.c5, NOTE.e5, NOTE.g5, NOTE.c6].forEach((f, i) => tone(f, i * 0.08, 0.22, { type: 'triangle', vol: 0.08 })); },
  win()      { [NOTE.c5, NOTE.e5, NOTE.g5, NOTE.c6, NOTE.g5, NOTE.c6, NOTE.e6].forEach((f, i) => tone(f, i * 0.12, i === 6 ? 0.6 : 0.24, { type: 'triangle', vol: 0.08 })); },
  soft()     { [NOTE.g4, NOTE.d5].forEach((f, i) => tone(f, i * 0.14, 0.3, { type: 'sine', vol: 0.07 })); },
  click()    { tone(600, 0, 0.04, { type: 'sine', vol: 0.04 }); },
};

export function play(name) {
  if (!enabled || !ctx || ctx.state !== 'running') return;
  try { (SOUNDS[name] || SOUNDS.click)(); } catch (e) { /* ignore */ }
}
