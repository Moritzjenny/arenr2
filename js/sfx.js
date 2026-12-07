// Tiny synthesized sound effects (no audio files needed).
let ac = null;
export function initAudio() {
  try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume(); } catch { ac = null; }
}

export const audioCtx = () => ac;

// A soft blip with a gentle attack (menu sounds: no click at the start, very quiet).
function blip(freq, dur, vol, type = 'sine', slide = 0) {
  if (!ac || ac.state !== 'running') return;
  const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(freq + slide, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ac.destination);
  o.start(t); o.stop(t + dur + 0.02);
}
let lastHover = 0;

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
  shatter: () => { noise(0.3, 0.3, 900); tone(160, 0.3, 'sawtooth', 0.05, -100); },
  heal: () => { tone(520, 0.12, 'triangle', 0.04, 200); setTimeout(() => tone(780, 0.2, 'triangle', 0.035, 200), 90); },
  charge: () => { noise(0.25, 0.15, 1200); tone(140, 0.25, 'sawtooth', 0.04, 160); },
  tele: () => { tone(500, 0.18, 'sine', 0.05, 700); tone(1000, 0.2, 'triangle', 0.025, -300); },
  blink: () => { tone(900, 0.1, 'sine', 0.05, -600); tone(1400, 0.12, 'triangle', 0.03, 400); },
  rage: () => { tone(90, 0.4, 'sawtooth', 0.06, 60); noise(0.3, 0.12, 400); },
  wave: () => { tone(70, 0.35, 'square', 0.06, -30); noise(0.35, 0.25, 250); },
  vanish: () => { noise(0.3, 0.12, 5000); tone(600, 0.25, 'sine', 0.03, -450); },
  boom: () => { noise(0.5, 0.35, 220); tone(70, 0.45, 'sawtooth', 0.07, -40); },
  thud: () => { tone(60, 0.2, 'square', 0.06, -20); noise(0.15, 0.2, 300); },
  freeze: () => { tone(1800, 0.25, 'triangle', 0.03, 900); noise(0.3, 0.12, 6000); },
  sizzle: () => noise(0.35, 0.08, 5200),
  splash: () => { noise(0.25, 0.14, 1400); tone(240, 0.12, 'sine', 0.03, -120); },
  uiHover: () => { const now = performance.now(); if (now - lastHover < 70) return; lastHover = now; blip(1320, 0.05, 0.012); },
  uiClick: () => { blip(660, 0.07, 0.04, 'triangle', 220); setTimeout(() => blip(990, 0.09, 0.03, 'triangle'), 45); },
  uiBack: () => { blip(660, 0.08, 0.035, 'triangle', -200); },
  round: () => { tone(392, 0.15, 'square', 0.04); setTimeout(() => tone(523, 0.3, 'square', 0.04), 150); },
};
