// Tiny synthesized sound effects (no audio files needed).
let ac = null;
export function initAudio() {
  try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume(); } catch { ac = null; }
}

function tone(freq, dur, type = 'square', vol = 0.05, slide = 0) {
  if (!ac) return;
  const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ac.destination);
  o.start(t); o.stop(t + dur);
}

let noiseBuf = null;
function noise(dur, vol, freq) {
  if (!ac) return;
  if (!noiseBuf) {
    noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const t = ac.currentTime, src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
  src.buffer = noiseBuf;
  f.type = 'bandpass'; f.frequency.value = freq;
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(ac.destination);
  src.start(t); src.stop(t + dur);
}

export const sfx = {
  jump: () => tone(180, 0.08, 'square', 0.02, 120),
  land: () => noise(0.06, 0.08, 500),
  swing: () => noise(0.12, 0.12, 2400),
  throw: () => noise(0.14, 0.1, 3200),
  hit: () => { noise(0.18, 0.25, 600); tone(110, 0.18, 'sawtooth', 0.05, -50); },
  death: () => { tone(220, 0.6, 'sawtooth', 0.05, -170); noise(0.3, 0.2, 300); },
  clang: () => { tone(1400, 0.25, 'square', 0.03, -400); tone(2100, 0.15, 'triangle', 0.04); },
  thunk: () => { tone(90, 0.1, 'square', 0.05, -30); noise(0.05, 0.1, 900); },
  shoot: () => { tone(300, 0.1, 'triangle', 0.06, -180); noise(0.06, 0.06, 4000); },
  clatter: () => { tone(900, 0.08, 'square', 0.025, -300); noise(0.06, 0.08, 2500); },
  spawn: () => { tone(660, 0.1, 'triangle', 0.04, 220); setTimeout(() => tone(990, 0.14, 'triangle', 0.035), 80); },
  pick: () => tone(520, 0.08, 'square', 0.03, 260),
  round: () => { tone(392, 0.15, 'square', 0.04); setTimeout(() => tone(523, 0.3, 'square', 0.04), 150); },
};
