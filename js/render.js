// Pixel-art renderer, flat "no outline" style: shapes are read from colour and shading only.
// Draws a snapshot "view" (same shape on host and clients). The world is W x H game pixels,
// drawn at an integer backing scale so it stays crisp at any display size.
import { TILE, W, H, COLS, ROWS, isSolid, isPlat, isBush, mod, mapIndex, MAPS } from './level.js';
import { COLORS, PW, PH, MAX_HP } from './sim.js';
import { sfx } from './sfx.js';

const PAL = {
  s: '#e8b48a', S: '#c48a62', e: '#3a2a3e',
  h: '#d49a3a', H: '#f2c66a', d: '#a36d22', D: '#7a5018',
  l: '#6b4428', L: '#9a6a3a', W: '#eef0f6', V: '#a8aec0', w: '#efe6d4',
  g: '#5a8a3e', G: '#3c612c', b: '#7a4a28', k: '#3a3248', K: '#241f2e', r: '#b8433a',
};
const SANDAL = '#6b4428';

// Headgear per character (12 x 8, facing right). c/C = team colour light/dark.
const HEADS = {
  knight: [
    '....ccc.....',
    '...cccCc....',
    '...HHHHhh...',
    '..HHhhhhhh..',
    '..hhhhdsss..',
    '..dhhhdses..',
    '...dhhhss...',
    '....dSss....',
  ],
  ranger: [
    '............',
    '....ggg.....',
    '...gggGg....',
    '..ggGGGgg...',
    '..gGGssss...',
    '..gGGsses...',
    '..ggGssss...',
    '...gGSss....',
  ],
  brute: [
    '..W.....W...',
    '..WW...WW...',
    '...VVVVV....',
    '..VVVVVVV...',
    '..VVVssss...',
    '...bsssess..',
    '...bbbbbs...',
    '....bbbb....',
  ],
  monk: [
    '............',
    '............',
    '....ssss....',
    '...ssssss...',
    '..cccccccc..',
    '...sSssses..',
    '...sSsssss..',
    '....SSss....',
  ],
  rogue: [
    '............',
    '....kkk.....',
    '...kkkKk....',
    '..kkKKkkk...',
    '..kKKsses...',
    '..kKKkkkk...',
    '..kkKkkkk...',
    '...kKkkk....',
  ],
  cleric: [
    '............',
    '....www.....',
    '...wwwVw....',
    '..wwHHHHH...',
    '..wVVssss...',
    '..wVVsses...',
    '..wwVssss...',
    '...wVSss....',
  ],
};
const TORSO = [
  '...cccccc...',
  '...cCcccCc..',
  '...llllll...',
  '...cCcCcC...',
];
const SHIELD = [
  '.HHh.',
  'HhhhD',
  'Hhcdd',
  'hcccD',
  'hhcdD',
  'hhhdD',
  '.dDD.',
];
const CRACKS = [
  '.....',
  '..e..',
  '...e.',
  '..e..',
  '.e...',
  '..e..',
  '.....',
];
// Weapons drawn pointing right. g = grip pixel (where the hand holds it), c = centre (for flying/lying items).
const WEAPON_ART = {
  sword: { g: [1, 1], c: [6, 1], art: [
    '..d.........',
    'llhWWWWWWWWW',
    '..dVVVVVVVV.',
  ] },
  spear: { g: [6, 1], c: [10, 1], art: [
    '................H...',
    'LLLLLLLLLLLLLLLHHHHH',
    '................d...',
  ] },
  jav: { g: [5, 1], c: [7, 1], art: [
    '...........H..',
    'wLLLLLLLLLLHHH',
    '...........d..',
  ] },
  arrow: { g: [1, 1], c: [4, 1], art: [
    'w........',
    '.wLLLLLVW',
    'w........',
  ] },
  axe: { g: [1, 3], c: [6, 3], art: [
    '.........WW..',
    '........WWWW.',
    '........VWWW.',
    'LLLLLLLLLdLL.',
    '........VWWW.',
    '........WWWW.',
    '.........WW..',
  ] },
  bow: { g: [4, 6], c: [2, 6], art: [
    'wL...',
    'w.L..',
    'w..L.',
    'w..L.',
    'w...L',
    'w...L',
    'w...l',
    'w...L',
    'w...L',
    'w..L.',
    'w..L.',
    'w.L..',
    'wL...',
  ] },
  shield: { g: [2, 3], c: [2, 3], art: SHIELD },
};
// [handX, handY, angle] per weapon and state, facing right. 'aim' = follow the player's aim.
const POSES = {
  fists: { idle: [8, 9], windup: [4, 8], strike: [11, 8], recover: [8, 8], twind: [4, 4], trec: [10, 6], stagger: [6, 9], dash: [10, 8] },
  sword: { idle: [8, 9, -1.1], windup: [4, 4, -2.4], strike: [9, 9, 0.5], recover: [8, 10, 1.0], twind: [3, 2, -2.4], stagger: [7, 9, -0.6], dash: [9, 8, 0] },
  spear: { idle: [8, 9, -1.5708], windup: [3, 8, 0], strike: [11, 8, 0], recover: [7, 8, 0], twind: [2, 4, 'aim'], stagger: [6, 9, -1.0], dash: [9, 8, 0] },
  axe: { idle: [8, 9, -1.9], windup: [6, 2, -2.6], strike: [10, 9, 0.9], recover: [8, 10, 1.3], twind: [3, 2, -2.4], stagger: [6, 9, -1.2], dash: [9, 8, -0.4] },
  bow: { idle: [9, 8, 'aim'], windup: [10, 8, 'aim'], strike: [9, 8, 'aim'], recover: [9, 8, 'aim'], twind: [3, 2, -1.0], stagger: [7, 9, 0.4], dash: [9, 8, 0] },
  jav: { idle: [8, 9, -1.5708], windup: [2, 4, 'aim'], strike: [10, 7, 'aim'], recover: [10, 7, 'aim'], twind: [2, 4, 'aim'], stagger: [6, 9, -1.0], dash: [9, 8, 0] },
};

// 3x5 pixel digits for damage numbers.
const DIGITS = {
  0: '111101101101111', 1: '010110010010111', 2: '111001111100111', 3: '111001111001111', 4: '101101111001001',
  5: '111100111001111', 6: '111100111101111', 7: '111001010010010', 8: '111101111101111', 9: '111101111001111',
  '+': '000010111010000',
  B: '110101110101110', R: '110101110101101', E: '111100110100111', A: '010101111101101', K: '101101110101101',
};

const THEMES = {
  dusk: {
    sky: [[24, 18, 44], [44, 30, 72], [92, 46, 92], [168, 74, 84], [222, 128, 88], [240, 176, 110]],
    sun: [[252, 226, 150], [248, 200, 120]], hills: [[86, 46, 82], [58, 34, 64]], ground: [34, 22, 44], deco: 'columns', decoCol: [[52, 34, 64], [44, 28, 54]],
    stone: ['#6e6584', '#675e7c', '#766d8d'], fleck: '#7f7697', top: ['#e2d9c8', '#bdb3a2'], moss: '#6f9a58', under: '#5a5270',
    plat: ['#e6c18a', '#c0925a', '#9a6e40'], bush: ['#3f6b3a', '#558a45', '#6fa856'],
  },
  forest: {
    sky: [[8, 14, 26], [12, 24, 38], [18, 38, 50], [28, 56, 60], [42, 76, 68], [60, 98, 76]],
    moon: [[226, 236, 210], [196, 210, 186]], hills: [[22, 46, 40], [14, 32, 30]], ground: [10, 22, 22], deco: 'trees', decoCol: [[18, 40, 34], [12, 28, 26]],
    stone: ['#566152', '#4f5a4b', '#5e6b59'], fleck: '#6a7864', top: ['#8fbf62', '#5f8f44'], moss: '#a6d47a', under: '#3d463a',
    plat: ['#c49a62', '#94693e', '#6e4b2a'], bush: ['#245a2c', '#337a38', '#4c9a48'],
  },
  snow: {
    sky: [[64, 84, 132], [92, 122, 172], [128, 160, 202], [168, 194, 222], [204, 220, 236], [228, 236, 246]],
    sun: [[255, 252, 236], [246, 240, 214]], hills: [[176, 192, 220], [140, 158, 196]], ground: [112, 128, 168], deco: 'peaks', decoCol: [[150, 168, 204], [126, 144, 184]],
    stone: ['#7d8aa6', '#74819d', '#8693ae'], fleck: '#94a1ba', top: ['#f6f9ff', '#d4def0'], moss: '#ffffff', under: '#5f6b86',
    plat: ['#d8c4a0', '#a88a62', '#7e6444'], bush: ['#4d6e5a', '#5f8a6c', '#7aa486'],
  },
  ember: {
    sky: [[18, 6, 10], [40, 12, 16], [74, 20, 20], [124, 38, 24], [176, 66, 28], [220, 108, 40]],
    sun: [[255, 196, 96], [244, 150, 60]], hills: [[70, 22, 22], [46, 14, 18]], ground: [28, 8, 12], deco: 'pillars', decoCol: [[60, 20, 22], [48, 14, 18]],
    stone: ['#6a4f45', '#61483f', '#73574c'], fleck: '#80645a', top: ['#e8b468', '#b9823e'], moss: '#d06a2a', under: '#46332d',
    plat: ['#d8a060', '#a8703a', '#7a4e26'], bush: ['#5a5a24', '#727030', '#8c8a3e'],
  },
};

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map(v => Math.max(0, Math.min(255, Math.round(v * f))));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}
function makeSprite(grid, color = '#8a93a8') {
  const c = document.createElement('canvas'); c.width = grid[0].length; c.height = grid.length;
  const g = c.getContext('2d');
  grid.forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch === '.') return;
    g.fillStyle = ch === 'c' ? color : ch === 'C' ? shade(color, 0.68) : PAL[ch];
    g.fillRect(x, y, 1, 1);
  }));
  return c;
}
const bodyGrid = ch => [...(HEADS[ch] || HEADS.knight), ...TORSO];
function hash(x, y) { let n = x * 374761393 + y * 668265263; n = (n ^ (n >> 13)) * 1274126177; return ((n ^ (n >> 16)) >>> 0) / 4294967296; }
function wrapOffsets(x, y, m) {
  const xs = [0], ys = [0];
  if (x < m) xs.push(W); if (x > W - m) xs.push(-W);
  if (y < m) ys.push(H); if (y > H - m) ys.push(-H);
  const out = [];
  for (const a of xs) for (const b of ys) out.push([a, b]);
  return out;
}

// Portrait (head and shoulders) of a character as an image URL, for menus and the HUD.
const portraitCache = new Map();
export function portrait(ch, colorIndex, size = 40) {
  const key = ch + colorIndex + ':' + size;
  if (portraitCache.has(key)) return portraitCache.get(key);
  const spr = makeSprite(bodyGrid(ch), COLORS[colorIndex] || COLORS[0]);
  const c = document.createElement('canvas'); c.width = size; c.height = size;
  const g = c.getContext('2d'); g.imageSmoothingEnabled = false;
  g.drawImage(spr, 1, 0, 10, 10, 0, 0, size, size);
  const url = c.toDataURL();
  portraitCache.set(key, url);
  return url;
}

export function buildBackground(map) {
  const T = THEMES[MAPS[map].theme] || THEMES.dusk;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  const img = g.createImageData(W, H), d = img.data;
  const bayer = [0.1, 0.6, 0.85, 0.35];
  const set = (x, y, rgb) => { if (x < 0 || x >= W || y < 0 || y >= H) return; const i = (y * W + x) * 4; d[i] = rgb[0]; d[i + 1] = rgb[1]; d[i + 2] = rgb[2]; d[i + 3] = 255; };
  const horizon = Math.round(H * 0.86);
  for (let y = 0; y < H; y++) {
    const t = Math.min(0.999, y / (H * 0.74)) * (T.sky.length - 1), k = Math.floor(t), fr = t - k;
    for (let x = 0; x < W; x++) set(x, y, fr > bayer[(x & 1) + (y & 1) * 2] ? T.sky[k + 1] : T.sky[k]);
  }
  if (T.sun) { // striped sun sinking behind the hills
    const sx = W / 2, sy = Math.round(H * 0.64), sr = 36;
    for (let y = sy - sr; y <= sy; y++) for (let x = sx - sr; x <= sx + sr; x++) {
      if ((x - sx) ** 2 + (y - sy) ** 2 > sr * sr) continue;
      const gap = y > sy - 16 && (y % 4 === 0 || (y > sy - 7 && y % 2 === 0));
      if (!gap) set(x, y, y < sy - 20 ? T.sun[0] : T.sun[1]);
    }
  }
  if (T.moon) {
    const mx = Math.round(W * 0.72), my = 40, mr = 14;
    for (let y = my - mr; y <= my + mr; y++) for (let x = mx - mr; x <= mx + mr; x++) {
      if ((x - mx) ** 2 + (y - my) ** 2 > mr * mr) continue;
      if ((x - mx - 6) ** 2 + (y - my + 3) ** 2 < 70) continue;
      set(x, y, hash(x, y) > 0.85 ? T.moon[1] : T.moon[0]);
    }
    for (let i = 0; i < 70; i++) set(Math.floor(hash(i, 3) * W), Math.floor(hash(7, i) * H * 0.5), [200, 220, 200]);
  }
  const layer = (base, amp, f1, f2, col) => {
    for (let x = 0; x < W; x++) {
      const top = Math.round(base - amp * (Math.sin(x * f1) * 0.6 + Math.sin(x * f2 + 1.7) * 0.4 + 0.3));
      for (let y = Math.max(0, top); y < H; y++) set(x, y, col);
    }
  };
  layer(horizon - 32, 18, 0.027, 0.071, T.hills[0]);
  layer(horizon - 16, 13, 0.041, 0.11, T.hills[1]);
  const [lit, dark] = T.decoCol;
  const spots = [0.13, 0.2, 0.27, 0.73, 0.8, 0.87].map(f => Math.round(W * f));
  spots.forEach((x, i) => {
    const h = 38 + Math.floor(hash(i, 9) * 22), top = horizon - h;
    if (T.deco === 'columns' || T.deco === 'pillars') {
      const broken = i % 3 === 1, wdt = T.deco === 'pillars' ? 9 : 7;
      for (let y = top; y < H; y++) for (let j = 0; j < wdt; j++) {
        if (broken && y < top + 6 && j > 3 + ((y - top) % 3)) continue;
        set(x + j, y, j < 2 ? lit : dark);
      }
      if (!broken) for (let y = top - 3; y < top; y++) for (let j = -2; j < wdt + 2; j++) set(x + j, y, dark);
      if (T.deco === 'pillars') for (let y = top - 7; y < top - 3; y++) for (let j = 0; j < wdt; j++) if ((y + j) % 3) set(x + j, y, lit);
    } else if (T.deco === 'trees') {
      for (let y = top; y < H; y++) {
        const half = Math.min(10, Math.floor((y - top) / 2.2) + 1) - ((y - top) % 9 === 0 ? 2 : 0);
        for (let j = -half; j <= half; j++) set(x + j, y, j < -half / 2 ? lit : dark);
      }
    } else if (T.deco === 'peaks') {
      for (let y = top; y < H; y++) {
        const half = Math.floor((y - top) * 0.9);
        for (let j = -half; j <= half; j++) set(x + j, y, y - top < 7 ? [240, 246, 255] : j < 0 ? lit : dark);
      }
    }
  });
  for (let y = horizon; y < H; y++) for (let x = 0; x < W; x++) set(x, y, T.ground);
  g.putImageData(img, 0, 0);

  // Flat stone: bricks are told apart by tone, not by dark mortar lines.
  for (let ty = 0; ty < ROWS; ty++) for (let tx = 0; tx < COLS; tx++) {
    const X = tx * TILE, Y = ty * TILE;
    if (isSolid(tx, ty)) {
      const off = (tx + ty) & 1 ? 3 : 0;
      for (let half = 0; half < 2; half++) {
        const yy = Y + half * 4, split = (off + half * 4) % 8;
        g.fillStyle = T.stone[Math.floor(hash(tx * 2 + half, ty) * 3)]; g.fillRect(X, yy, 8, 4);
        g.fillStyle = T.stone[Math.floor(hash(tx * 2 + half + 7, ty + 3) * 3)]; g.fillRect(X + split, yy, 8 - split, 4);
        g.fillStyle = T.fleck; g.fillRect(X + split, yy, 1, 1);
      }
      if (!isSolid(tx, ty - 1)) {
        g.fillStyle = T.top[0]; g.fillRect(X, Y, 8, 1);
        g.fillStyle = T.top[1]; g.fillRect(X, Y + 1, 8, 1);
        if (hash(tx, ty) > 0.7) { g.fillStyle = T.moss; g.fillRect(X + Math.floor(hash(ty, tx) * 6), Y, 2, 1); }
      }
      if (!isSolid(tx, ty + 1)) { g.fillStyle = T.under; g.fillRect(X, Y + 7, 8, 1); }
    } else if (isPlat(tx, ty)) {
      g.fillStyle = T.plat[0]; g.fillRect(X, Y, 8, 1);
      g.fillStyle = T.plat[1]; g.fillRect(X, Y + 1, 8, 2);
      g.fillStyle = T.plat[2];
      if (!isPlat(tx - 1, ty)) g.fillRect(X + 1, Y + 3, 1, 2);
      if (!isPlat(tx + 1, ty)) g.fillRect(X + 6, Y + 3, 1, 2);
    }
  }
  return c;
}

// Bushes are drawn in front of the players, so anyone inside them disappears into the leaves.
function buildForeground(map) {
  const T = THEMES[MAPS[map].theme] || THEMES.dusk;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  for (let ty = 0; ty < ROWS; ty++) for (let tx = 0; tx < COLS; tx++) {
    if (!isBush(tx, ty)) continue;
    const X = tx * TILE, Y = ty * TILE;
    for (let y = -6; y < 8; y++) for (let x = -2; x < 10; x++) {
      const fx = x - 4, fy = y - 2, top = isBush(tx, ty - 1);
      const lumps = 5 + Math.sin((X + x) * 0.9) * 1.5 + Math.sin((X + x) * 0.37 + 1) * 1.2;
      if (!top && -fy > lumps) continue;
      if (!isBush(tx - 1, ty) && x < 0 && Math.abs(fy) + (-x) * 2 > 5) continue;
      if (!isBush(tx + 1, ty) && x > 7 && Math.abs(fy) + (x - 7) * 2 > 5) continue;
      if (y >= 8) continue;
      const hsh = hash(X + x, Y + y);
      g.fillStyle = hsh > 0.82 ? T.bush[2] : hsh > 0.35 ? T.bush[1] : T.bush[0];
      g.fillRect(X + x, Y + y, 1, 1);
    }
  }
  return c;
}

const OX = 16, OY = 14; // where the sprite's local (0,0) sits inside the scratch canvas
const BUSY = new Set(['windup', 'strike', 'twind', 'dash']);

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.k = 1;
    this.mapKey = -1;
    this.bodies = new Map();
    this.shield = COLORS.map(c => makeSprite(SHIELD, c));
    this.cracks = makeSprite(CRACKS);
    this.weapons = {};
    for (const [k, v] of Object.entries(WEAPON_ART)) this.weapons[k] = { ...v, img: makeSprite(v.art) };
    this.scratch = document.createElement('canvas'); this.scratch.width = 48; this.scratch.height = 44;
    this.sctx = this.scratch.getContext('2d');
    this.sctx.imageSmoothingEnabled = false;
    this.particles = [];
    this.rings = [];
    this.texts = [];
    this.lastEv = 0;
    this.shake = 0;
  }

  setScale(k) {
    k = Math.max(1, Math.min(8, k | 0));
    if (k === this.k && this.canvas.width === W * k) return;
    this.k = k;
    this.canvas.width = W * k; this.canvas.height = H * k;
  }

  body(ch, c) {
    const key = ch + c;
    if (!this.bodies.has(key)) this.bodies.set(key, makeSprite(bodyGrid(ch), COLORS[c]));
    return this.bodies.get(key);
  }

  text(x, y, txt, col) { this.texts.push({ x, y, txt: String(txt), col, l: 50 }); }

  handleEvents(evs, myId) {
    for (const e of evs) {
      if (e.id <= this.lastEv) continue;
      this.lastEv = e.id;
      const burst = (n, cols, spd, up = 1, life = 20) => {
        for (let i = 0; i < n; i++) this.particles.push({
          x: e.x, y: e.y, vx: (Math.random() - 0.5) * spd, vy: -Math.random() * spd * up,
          l: life + Math.random() * 25, c: cols[i % cols.length], gr: 0.12,
        });
      };
      switch (e.k) {
        case 'hit': burst(12, ['#c02828', '#e04848', '#8a1818'], 2.4); this.shake = Math.max(this.shake, 3); sfx.hit(); break;
        case 'death': burst(24, ['#c02828', '#e04848', '#8a1818'], 3); this.shake = 6; sfx.death(); break;
        case 'clang': burst(10, ['#fff4c0', '#f6d27a', '#ffffff'], 3); this.shake = Math.max(this.shake, 2); sfx.clang(); break;
        case 'sbreak': burst(16, ['#a36d22', '#d49a3a', '#7a5018', '#eef0f6'], 3.2); this.shake = 5; sfx.shatter(); this.text(e.x - 10, e.y - 8, 'BREAK', '#ffb070'); break;
        case 'dmg': this.text(e.x, e.y, e.v, e.v >= 30 ? '#ff6a4a' : e.v >= 18 ? '#ffd27a' : '#ffffff'); break;
        case 'sdmg': this.text(e.x, e.y, e.v, '#9cc8ff'); break;
        case 'heal':
          if (e.v > 0) this.text(e.x, e.y - 4, '+' + e.v, '#7dff8a');
          for (let i = 0; i < 14; i++) this.particles.push({ x: e.x + (Math.random() - 0.5) * 10, y: e.y + 10, vx: 0, vy: -0.4 - Math.random() * 0.6, l: 30, c: i & 1 ? '#7dff8a' : '#e8ffe0', gr: 0 });
          sfx.heal(); break;
        case 'jump': burst(4, ['#bdb3a2'], 1, 0.3); sfx.jump(); break;
        case 'land': burst(6, ['#bdb3a2', '#e2d9c8'], 1.5, 0.3); sfx.land(); break;
        case 'thunk': burst(5, ['#bdb3a2', '#9a6e40'], 1.5); sfx.thunk(); break;
        case 'clatter': burst(4, ['#eef0f6', '#a8aec0'], 1.5); sfx.clatter(); break;
        case 'spawn':
          for (let i = 0; i < 14; i++) {
            const a = i / 14 * Math.PI * 2;
            this.particles.push({ x: e.x, y: e.y, vx: Math.cos(a) * 1.2, vy: Math.sin(a) * 1.2, l: 24, c: i & 1 ? '#fff4c0' : '#f2c66a', gr: 0 });
          }
          sfx.spawn(); break;
        case 'ability': burst(10, ['#ffffff', '#f6d27a'], 2, 0.5); sfx.charge(); break;
        case 'blink':
          for (let i = 0; i < 16; i++) {
            const a = i / 16 * Math.PI * 2;
            this.particles.push({ x: e.x, y: e.y, vx: Math.cos(a) * 0.9, vy: Math.sin(a) * 0.9, l: 18, c: i & 1 ? '#b98cff' : '#e8d8ff', gr: 0 });
          }
          sfx.blink(); break;
        case 'rage': burst(18, ['#ff4a3a', '#ff9a4a', '#ffd27a'], 2.6); sfx.rage(); break;
        case 'wave': this.rings.push({ x: e.x, y: e.y, r: 4, max: 34, c: '#e8f4ff' }); this.shake = Math.max(this.shake, 4); sfx.wave(); break;
        case 'vanish': burst(16, ['#5a5068', '#8a809a', '#3a3248'], 1.6, 0.6); sfx.vanish(); break;
        case 'swing': sfx.swing(); break;
        case 'throw': sfx.throw(); break;
        case 'shoot': sfx.shoot(); break;
        case 'pick': sfx.pick(); break;
        case 'round': sfx.round(); break;
      }
    }
  }

  // Draws a weapon into the scratch canvas, rotated about its grip, held at local (hx, hy).
  drawHeld(name, hx, hy, ang) {
    const wp = this.weapons[name], S = this.sctx;
    S.save();
    S.translate(OX + hx + 0.5, OY + hy + 0.5);
    S.rotate(ang);
    S.drawImage(wp.img, -wp.g[0] - 0.5, -wp.g[1] - 0.5);
    S.restore();
  }

  // Renders the player facing right into the scratch canvas; it is mirrored when blitted.
  drawPlayerSprite(p) {
    const S = this.sctx, ci = p.c;
    S.clearRect(0, 0, this.scratch.width, this.scratch.height);
    const px = (lx, ly, w, h, col) => { S.fillStyle = col; S.fillRect(OX + lx, OY + ly, w, h); };
    const s = p.s === 'dead' ? 'stagger' : p.s, blocking = p.b;
    const w = p.w || 'fists';
    const poses = POSES[w] || POSES.fists;
    let pose = poses[blocking ? 'idle' : s] || poses.idle;
    if (s === 'trec' || (w === 'fists' && s === 'twind')) pose = POSES.fists[s];
    // aim relative to facing right (mirror when facing left)
    let aim = p.aim === null || p.aim === undefined ? -0.1 : p.aim;
    if (p.f < 0) aim = Math.PI - aim;
    aim = Math.atan2(Math.sin(aim), Math.cos(aim));
    const hasShield = p.sh > 0;

    if (hasShield && !blocking) { S.drawImage(this.shield[ci], OX + 0, OY + 7); if (p.sh < 35) S.drawImage(this.cracks, OX, OY + 7); }

    let legs;
    if (!p.g && p.s !== 'dead') legs = [[3, 2], [7, 1]];
    else if (Math.abs(p.vx) > 0.2 && p.s !== 'dead') {
      legs = [[[2, 0], [7, 0]], [[4, 1], [5, 0]], [[3, 0], [6, 0]], [[4, 0], [5, 1]]][Math.floor(p.x / 5) & 3];
    } else legs = [[3, 0], [6, 0]];
    for (const [lx, lift] of legs) { px(lx, 12, 2, 3 - lift, PAL.S); px(lx, 15 - lift, 2, 1, SANDAL); }

    S.drawImage(this.body(p.ch, ci), OX, OY);

    const [hx, hy, a] = pose;
    if (w !== 'fists' && s !== 'trec') this.drawHeld(w, hx, hy, a === 'aim' ? aim : a);
    px(hx, hy, 2, 2, PAL.s);

    if (blocking && hasShield) { // shield held out toward the aim
      S.save();
      S.translate(OX + 6 + Math.cos(aim) * 6, OY + 8 + Math.sin(aim) * 6);
      S.rotate(aim);
      S.drawImage(this.shield[ci], -2.5, -3.5);
      if (p.sh < 35) S.drawImage(this.cracks, -2.5, -3.5);
      S.restore();
    }
  }

  drawItem(it) {
    const g = this.ctx, wp = this.weapons[it.w];
    if (!wp) return;
    for (const [dx, dy] of wrapOffsets(it.x, it.y, 14)) {
      g.save();
      g.translate(Math.round(it.x + dx) + 0.5, Math.round(it.y + dy) + 0.5);
      g.rotate(it.a);
      g.drawImage(wp.img, -wp.c[0] - 0.5, -wp.c[1] - 0.5);
      g.restore();
    }
  }

  drawText(t) {
    const g = this.ctx, a = Math.min(1, t.l / 15);
    const x0 = Math.round(t.x - t.txt.length * 2), y0 = Math.round(t.y);
    g.globalAlpha = a;
    for (const pass of [0, 1]) {
      g.fillStyle = pass ? t.col : '#1b1424';
      let x = x0 + (pass ? 0 : 1);
      for (const ch of t.txt) {
        const d = DIGITS[ch];
        if (d) for (let i = 0; i < 15; i++) if (d[i] === '1') g.fillRect(x + (i % 3), y0 + Math.floor(i / 3) + (pass ? 0 : 1), 1, 1);
        x += 4;
      }
    }
    g.globalAlpha = 1;
  }

  draw(view, myId) {
    const g = this.ctx;
    if (this.mapKey !== mapIndex) {
      this.mapKey = mapIndex;
      this.bg = buildBackground(mapIndex);
      this.fg = buildForeground(mapIndex);
    }
    g.setTransform(this.k, 0, 0, this.k, 0, 0);
    g.imageSmoothingEnabled = false;
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    if (this.shake > 0.3) {
      g.translate(Math.round((Math.random() - 0.5) * this.shake), Math.round((Math.random() - 0.5) * this.shake));
      this.shake *= 0.85;
    } else this.shake = 0;
    g.drawImage(this.bg, 0, 0);
    if (!view) return;
    this.handleEvents(view.ev || [], myId);

    for (const it of view.it || []) this.drawItem(it);

    const inBush = p => isBush(Math.floor((p.x + PW / 2) / TILE), Math.floor((p.y + PH / 2) / TILE));
    const hidden = p => p.i !== myId && p.s !== 'dead' && (p.hid || (inBush(p) && !BUSY.has(p.s) && !(p.inv > 10)));
    const players = view.p.filter(p => p.s !== 'wait' && !hidden(p))
      .sort((a, b) => (a.s === 'dead' ? -1 : 0) - (b.s === 'dead' ? -1 : 0));
    for (const p of players) {
      if (p.s !== 'dead' && p.inv > 0 && p.inv < 18 && Math.floor(p.inv / 3) % 2) continue;
      if (p.rg && Math.random() < 0.5) this.particles.push({ x: p.x + Math.random() * PW, y: p.y + PH, vx: 0, vy: -0.6, l: 14, c: Math.random() < 0.5 ? '#ff4a3a' : '#ff9a4a', gr: 0 });
      if (p.s === 'dash') this.particles.push({ x: p.x + PW / 2 - p.f * 4, y: p.y + 4 + Math.random() * 10, vx: -p.f * 0.5, vy: 0, l: 10, c: COLORS[p.c], gr: 0 });
      this.drawPlayerSprite(p);
      const ghost = p.i === myId && (p.hid || inBush(p));
      if (ghost) g.globalAlpha = 0.5;
      const X = Math.round(p.x), Y = Math.round(p.y);
      for (const [dx, dy] of wrapOffsets(p.x, p.y, 28)) {
        g.save();
        if (p.s === 'dead') {
          g.translate(X + PW / 2 + dx, Y + PH - 5 + dy);
          g.rotate(-p.f * Math.PI / 2);
          if (p.f < 0) g.scale(-1, 1);
          g.drawImage(this.scratch, -(OX + 6), -(OY + 8));
        } else if (p.f > 0) {
          g.drawImage(this.scratch, X - 3 - OX + dx, Y - 2 - OY + dy);
        } else {
          g.translate(X + 9 + OX + dx, Y - 2 - OY + dy);
          g.scale(-1, 1);
          g.drawImage(this.scratch, 0, 0);
        }
        g.restore();
      }
      g.globalAlpha = 1;
    }

    this.particles = this.particles.filter(q => (q.l -= 1) > 0);
    for (const q of this.particles) {
      q.vy += q.gr; q.vx *= 0.98; q.x += q.vx; q.y += q.vy;
      g.fillStyle = q.c; g.fillRect(Math.round(mod(q.x, W)), Math.round(mod(q.y, H)), 1, 1);
    }
    this.rings = this.rings.filter(r => (r.r += 2.2) < r.max);
    for (const r of this.rings) {
      g.fillStyle = r.c; g.globalAlpha = 1 - r.r / r.max;
      for (let i = 0; i < 48; i++) {
        const a = i / 48 * Math.PI * 2;
        g.fillRect(Math.round(r.x + Math.cos(a) * r.r), Math.round(r.y + Math.sin(a) * r.r), 1, 1);
      }
      g.globalAlpha = 1;
    }

    g.drawImage(this.fg, 0, 0);

    // health bar / ammo pips and own-player marker
    for (const p of players) {
      if (p.s === 'dead') continue;
      const cx = Math.round(p.x + PW / 2), top = Math.round(p.y) - 6;
      for (const [dx, dy] of wrapOffsets(p.x, p.y, 28)) {
        const bx = cx - 6 + dx, by = top + dy, hpw = Math.ceil(12 * p.hp / MAX_HP);
        g.fillStyle = '#1b1424'; g.fillRect(bx - 1, by - 1, 14, 4);
        g.fillStyle = '#5a1e24'; g.fillRect(bx, by, 12, 2);
        g.fillStyle = p.hp > 50 ? '#5fd35a' : p.hp > 25 ? '#e8c23a' : '#e04848'; g.fillRect(bx, by, hpw, 2);
        if (p.w === 'bow' || p.w === 'jav') {
          g.fillStyle = PAL.H;
          for (let i = 0; i < p.am; i++) g.fillRect(bx + i * 2, by + 4, 1, 2);
        }
        if (p.i === myId) {
          g.fillStyle = '#ffffff';
          g.fillRect(cx - 1 + dx, top - 5 + dy, 3, 1); g.fillRect(cx + dx, top - 4 + dy, 1, 1);
        }
      }
    }

    this.texts = this.texts.filter(t => (t.l -= 1) > 0);
    for (const t of this.texts) { t.y -= 0.35; this.drawText(t); }
  }
}
