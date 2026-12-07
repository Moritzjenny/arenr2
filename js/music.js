// Background music, synthesized live (no audio files). Each map type has its own track and the menu has
// one too. A track is a chord progression in a mode plus instrument settings; its melody is composed once
// from a fixed seed (a two-bar motif, varied over the chords, an answering phrase, back to the motif), so a
// track always sounds the same. Notes are scheduled a little ahead on the Web Audio clock.
import { audioCtx } from './sfx.js';

const mtof = m => 440 * 2 ** ((m - 69) / 12);
const mod = (a, n) => ((a % n) + n) % n;
const SCALES = {
  dorian: [0, 2, 3, 5, 7, 9, 10], mixo: [0, 2, 4, 5, 7, 9, 10], harmonic: [0, 2, 3, 5, 7, 8, 11],
  minor: [0, 2, 3, 5, 7, 8, 10], lydian: [0, 2, 4, 6, 7, 9, 11], phrygdom: [0, 1, 4, 5, 7, 8, 10], phryg: [0, 1, 3, 5, 7, 8, 10],
};

// prog: chord per bar, as scale degrees (0 = the tonic). Patterns are 16 steps (sixteenth notes) per bar.
// Drum lanes: k kick, s snare, h hat, t low drum / doum, c clap / tek.
const TRACKS = {
  menu: { // calm and a little heroic
    bpm: 84, root: 50, scale: 'dorian', prog: [0, 6, 2, 3, 0, 6, 3, 4], seed: 11, density: 0.5,
    lead: { wave: 'triangle', oct: 12, vol: 0.07, dec: 0.7, cut: 3000 },
    arp: { wave: 'square', pat: 'x...x...x...x...', vol: 0.018, cut: 1400, dec: 0.4 },
    bass: { wave: 'triangle', pat: 'x.......x.......', vol: 0.1 },
    pad: { vol: 0.016, cut: 700 },
    drums: { k: 'x.......x.......', t: '..............x.', vol: 0.35 },
    echo: 0.3,
  },
  greece: { // bright lyre plucks over a frame drum
    bpm: 104, root: 57, scale: 'mixo', prog: [0, 6, 3, 0, 0, 6, 4, 4], seed: 3, density: 0.6,
    lead: { wave: 'triangle', oct: 12, vol: 0.07, dec: 0.35, cut: 4000 },
    arp: { wave: 'triangle', pat: 'x.xx.xx.x.xx.xx.', vol: 0.03, cut: 3000, dec: 0.18 },
    bass: { wave: 'triangle', pat: 'x.....x.x.......', vol: 0.09 },
    drums: { t: 'x..x..x.x..x..x.', h: '..x...x...x...x.', vol: 0.35 },
    echo: 0.2,
  },
  rome: { // martial: brass and marching drums
    bpm: 96, root: 48, scale: 'harmonic', prog: [0, 5, 6, 0, 0, 5, 4, 4], seed: 7, density: 0.5,
    lead: { wave: 'square', oct: 12, vol: 0.04, dec: 0.6, cut: 1600 },
    bass: { wave: 'sawtooth', pat: 'x...x...x.x.x...', vol: 0.05, cut: 500 },
    pad: { vol: 0.02, cut: 900 },
    drums: { k: 'x.......x.x.....', s: '....x.......x...', t: 'x..x..x.x..x..x.', vol: 0.45 },
    echo: 0.15,
  },
  norse: { // slow and cold: horn calls over a drone and a big drum
    bpm: 70, root: 50, scale: 'minor', prog: [0, 0, 5, 6, 0, 0, 3, 4], seed: 5, density: 0.3,
    lead: { wave: 'sawtooth', oct: 12, vol: 0.035, dec: 1.2, cut: 900 },
    bass: { wave: 'sawtooth', pat: 'x...............', vol: 0.05, cut: 300, dec: 2.4 },
    pad: { vol: 0.024, cut: 600 },
    drums: { t: 'x.......x...x...', vol: 0.55 },
    echo: 0.35,
  },
  arcane: { // dreamy bells and shimmering arpeggios
    bpm: 80, root: 52, scale: 'lydian', prog: [0, 1, 0, 1, 5, 4, 1, 1], seed: 9, density: 0.35,
    lead: { wave: 'sine', oct: 24, vol: 0.06, dec: 1.4, cut: 6000 },
    arp: { wave: 'sine', pat: 'xxxxxxxxxxxxxxxx', vol: 0.025, cut: 5000, dec: 0.3, up: 12 },
    bass: { wave: 'sine', pat: 'x.......x.......', vol: 0.1, dec: 1.6 },
    pad: { vol: 0.016, cut: 1200 },
    echo: 0.5,
  },
  egypt: { // a plucked oud over a darbuka rhythm
    bpm: 100, root: 52, scale: 'phrygdom', prog: [0, 0, 1, 0, 0, 6, 1, 0], seed: 13, density: 0.7,
    lead: { wave: 'sawtooth', oct: 12, vol: 0.04, dec: 0.25, cut: 2200 },
    bass: { wave: 'triangle', pat: 'x.....x...x.....', vol: 0.1 },
    pad: { vol: 0.012, cut: 700 },
    drums: { t: 'x.....x...x.....', c: '..x.x...x.x.x.xx', vol: 0.45 },
    echo: 0.2,
  },
  volcano: { // driving and heavy
    bpm: 126, root: 40, scale: 'phryg', prog: [0, 0, 1, 0, 5, 5, 1, 6], seed: 17, density: 0.45,
    lead: { wave: 'square', oct: 24, vol: 0.035, dec: 0.3, cut: 1500 },
    bass: { wave: 'sawtooth', pat: 'x.x.x.x.x.x.x.x.', vol: 0.05, cut: 450, dec: 0.2 },
    pad: { vol: 0.016, cut: 600 },
    drums: { k: 'x...x...x...x...', s: '....x.......x...', h: 'x.x.x.x.x.x.x.x.', vol: 0.45 },
    echo: 0.15,
  },
  caves: { // sparse drips echoing in the dark over a low drone
    bpm: 64, root: 48, scale: 'minor', prog: [0, 0, 5, 5, 3, 3, 4, 4], seed: 21, density: 0.2,
    lead: { wave: 'sine', oct: 24, vol: 0.05, dec: 1.6, cut: 5000 },
    bass: { wave: 'triangle', pat: 'x...............', vol: 0.1, dec: 3 },
    pad: { vol: 0.012, cut: 500 },
    drums: { t: 'x...............', vol: 0.3 },
    echo: 0.6,
  },
};

function rng(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// Melody: { step -> { deg, len } } over the whole loop.
function compose(tr) {
  const R = rng(tr.seed), pick = a => a[Math.floor(R() * a.length)], bars = tr.prog.length;
  const motif = () => { // a two-bar rhythm
    const out = [];
    for (let s = 0; s < 32;) {
      const len = pick(tr.density > 0.55 ? [1, 2, 2, 2, 3, 4] : [2, 2, 4, 4, 6, 8]);
      if (s % 8 === 0 || R() < tr.density) out.push({ s, len: Math.min(len, 32 - s) });
      s += len;
    }
    return out;
  };
  const A = motif(), B = motif(), mel = new Map();
  let prev = 9;
  for (let pb = 0; pb < bars; pb += 2) {
    const phrase = (pb / 2) % 4 === 2 ? B : A;
    for (const n of phrase) {
      const bar = pb + Math.floor(n.s / 16), c = tr.prog[bar % bars];
      let d;
      if (n.s % 8 === 0) { // strong beats: the chord tone closest to the last note
        const tones = [c, c + 2, c + 4, c + 7, c + 9, c + 11];
        d = tones.reduce((b, x) => (Math.abs(x - prev) < Math.abs(b - prev) ? x : b), tones[0]);
      } else d = prev + pick([-1, 1, -1, 1, -2, 2, 0]);
      d = Math.max(4, Math.min(14, d));
      mel.set(pb * 16 + n.s, { deg: d, len: n.len });
      prev = d;
    }
  }
  const last = [...mel.keys()].pop(); // end the loop at home
  if (last !== undefined) mel.get(last).deg = 7;
  return mel;
}

let bus = null, cur = null, enabled = localStorage.getItem('arenr-music') !== 'off', want = null, noiseBuf = null;

function master(ac) {
  if (bus) return bus;
  const out = ac.createGain(); out.gain.value = enabled ? 0.7 : 0; out.connect(ac.destination);
  bus = { out };
  return bus;
}

function noiseSrc(ac) {
  if (!noiseBuf) { noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  const s = ac.createBufferSource(); s.buffer = noiseBuf; return s;
}

function note(ac, dest, t, freq, dur, { wave = 'triangle', vol = 0.05, dec, cut = 3000, att = 0.008 }) {
  const o = ac.createOscillator(), g = ac.createGain(), f = ac.createBiquadFilter();
  o.type = wave; o.frequency.value = freq;
  f.type = 'lowpass'; f.frequency.value = cut;
  const end = t + Math.max(dur, dec || dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(vol, t + att);
  g.gain.exponentialRampToValueAtTime(0.0001, end);
  o.connect(f).connect(g).connect(dest);
  o.start(t); o.stop(end + 0.05);
}

function drum(ac, dest, t, kind, vol) {
  const g = ac.createGain(); g.connect(dest);
  if (kind === 'k' || kind === 't') { // kick / low drum: a falling sine thump
    const o = ac.createOscillator(), [f0, f1, d] = kind === 'k' ? [140, 45, 0.18] : [110, 65, 0.3];
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + d);
    g.gain.setValueAtTime(vol * (kind === 'k' ? 0.5 : 0.4), t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g); o.start(t); o.stop(t + d + 0.02);
  } else { // snare, hat, clap: filtered noise
    const s = noiseSrc(ac), f = ac.createBiquadFilter(), [type, fr, d, v] = { s: ['bandpass', 1800, 0.14, 0.22], h: ['highpass', 7000, 0.04, 0.08], c: ['bandpass', 3200, 0.06, 0.16] }[kind];
    f.type = type; f.frequency.value = fr;
    g.gain.setValueAtTime(vol * v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    s.connect(f).connect(g); s.start(t); s.stop(t + d + 0.02);
  }
}

// Start a track: the old one fades out, the new one fades in.
function start(name) {
  const ac = audioCtx(); if (!ac) return;
  const tr = TRACKS[name] || TRACKS.menu, M = master(ac);
  if (cur) { const old = cur; old.gain.gain.cancelScheduledValues(ac.currentTime); old.gain.gain.setTargetAtTime(0, ac.currentTime, 0.4); setTimeout(() => old.gain.disconnect(), 2500); }
  const gain = ac.createGain(); gain.gain.setValueAtTime(0, ac.currentTime); gain.gain.linearRampToValueAtTime(1, ac.currentTime + 1.5);
  gain.connect(M.out);
  const sd = 60 / tr.bpm / 4;
  if (tr.echo) { // a feedback delay, three sixteenths long
    const dl = ac.createDelay(1), fb = ac.createGain(), wet = ac.createGain(), lp = ac.createBiquadFilter();
    dl.delayTime.value = sd * 3; fb.gain.value = tr.echo * 0.7; wet.gain.value = tr.echo; lp.type = 'lowpass'; lp.frequency.value = 2500;
    gain.connect(dl); dl.connect(lp).connect(fb).connect(dl); lp.connect(wet).connect(M.out);
  }
  cur = { name, tr, gain, sd, mel: compose(tr), step: 0, next: ac.currentTime + 0.1, len: tr.prog.length * 16 };
}

function playStep(c, step, t) {
  const ac = audioCtx(), tr = c.tr, S = SCALES[tr.scale], bar = Math.floor(step / 16), s16 = step % 16, chord = tr.prog[bar];
  const midi = (deg, base = tr.root) => base + 12 * Math.floor(deg / 7) + S[mod(deg, 7)];
  const dest = c.gain;
  if (tr.pad && s16 === 0) for (const d of [chord, chord + 2, chord + 4]) {
    note(ac, dest, t, mtof(midi(d)), c.sd * 16, { wave: 'sawtooth', vol: tr.pad.vol, cut: tr.pad.cut, att: 0.4, dec: c.sd * 16 });
  }
  if (tr.bass && tr.bass.pat[s16] === 'x') note(ac, dest, t, mtof(midi(chord, tr.root - 12)), c.sd * 3, { wave: tr.bass.wave, vol: tr.bass.vol, cut: tr.bass.cut || 1200, dec: tr.bass.dec || 0.35 });
  if (tr.arp && tr.arp.pat[s16] === 'x') {
    const k = step % 3, d = chord + [0, 2, 4][k];
    note(ac, dest, t, mtof(midi(d) + 12 + (tr.arp.up || 0)), c.sd, { wave: tr.arp.wave, vol: tr.arp.vol, cut: tr.arp.cut, dec: tr.arp.dec });
  }
  const m = c.mel.get(step);
  if (m) note(ac, dest, t, mtof(midi(m.deg) + tr.lead.oct - 12), c.sd * m.len, { wave: tr.lead.wave, vol: tr.lead.vol, cut: tr.lead.cut, dec: tr.lead.dec });
  if (tr.drums) for (const lane of 'ksthc') if (tr.drums[lane] && tr.drums[lane][s16] === 'x') drum(ac, dest, t, lane, tr.drums.vol);
}

setInterval(() => {
  const ac = audioCtx();
  if (!ac || ac.state !== 'running') return;
  if (want && (!cur || cur.name !== want)) start(want);
  if (!cur) return;
  if (!enabled) { cur.next = ac.currentTime + 0.05; return; } // muted: don't schedule anything
  if (cur.next < ac.currentTime - 0.3) cur.next = ac.currentTime + 0.05; // the tab was asleep: don't rush to catch up
  while (cur.next < ac.currentTime + 0.2) { playStep(cur, cur.step, cur.next); cur.next += cur.sd; cur.step = (cur.step + 1) % cur.len; }
}, 50);

export const music = {
  play(name) { want = TRACKS[name] ? name : 'menu'; },
  get enabled() { return enabled; },
  toggle() {
    enabled = !enabled;
    localStorage.setItem('arenr-music', enabled ? 'on' : 'off');
    const ac = audioCtx();
    if (ac && bus) bus.out.gain.setTargetAtTime(enabled ? 0.7 : 0, ac.currentTime, 0.1);
    return enabled;
  },
};
