// Pixel-art renderer. Everything is drawn at native resolution (W x H game pixels) into an offscreen
// buffer, then scaled up to fill the window ("sharp bilinear": integer nearest-neighbour upscale, then a
// tiny smooth resample), so pixels stay square and crisp at any window size. Rotated sprites (weapons,
// shields) are rotated pixel by pixel instead of by the canvas, which would smear them.
import { TILE, W, H, COLS, ROWS, MAPS, tile, isSolid, isPlat, isBush, isWater, mod, mapIndex, state as tileState } from './level.js';
import { COLORS, PW, PH, MAX_HP, MAX_SHIELD, CHARACTERS, WEAPONS } from './sim.js';
import { sfx } from './sfx.js';

// ---------------------------------------------------------------- palette & sprites
const PAL = {
  s: '#e8b48a', S: '#c08860', e: '#2a2026',
  W: '#eef1f6', V: '#a9b0c0', v: '#6c7286',
  H: '#f4cc6c', h: '#d49a3a', d: '#a36d22', D: '#6e4818',
  l: '#5a3a22', L: '#8e5e34',
  w: '#f1ebdd', x: '#bdb3a0',
  k: '#34313b', K: '#1f1d24',
  b: '#6b4a2e', B: '#9a7448',
  n: '#efe4c8', N: '#c4b48e',
  z: '#b8562a', Z: '#82381a',
  g: '#55803c', G: '#35552a',
  p: '#c8683a', P: '#8a4020', u: '#e89a5a',
  i: '#d8f6ff', I: '#7fd0f0', j: '#2f80b8',
  r: '#b8433a', o: '#ff9a3a',
};
const B4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(v => (v + 0.5) / 16);
const hex = h => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const css = c => `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
function shade(h, f) { const c = hex(h); return css(c.map(v => Math.max(0, Math.min(255, v * f)))); }
function hash(x, y) { let n = x * 374761393 + y * 668265263; n = (n ^ (n >> 13)) * 1274126177; return ((n ^ (n >> 16)) >>> 0) / 4294967296; }
function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.imageSmoothingEnabled = false; return [c, g]; }

function makeSprite(grid, color = '#8a93a8') {
  const [c, g] = canvas(Math.max(...grid.map(r => r.length)), grid.length);
  grid.forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch === '.' || ch === ' ') return;
    g.fillStyle = ch === 'c' ? color : ch === 'C' ? shade(color, 0.68) : ch === 'T' ? shade(color, 0.45) : PAL[ch];
    g.fillRect(x, y, 1, 1);
  }));
  return c;
}

// Crisp rotation: nearest-neighbour inverse mapping, cached per sprite and 64 angle steps.
// Returns the rotated image and the offset of the pivot pixel inside it.
const rotCache = new Map(), imgIds = new WeakMap(), pixCache = new WeakMap();
let nextImg = 1;
function rotate(img, ang, px, py) {
  const STEPS = 64;
  const q = mod(Math.round(ang / (Math.PI * 2) * STEPS), STEPS);
  if (!imgIds.has(img)) imgIds.set(img, nextImg++);
  const key = imgIds.get(img) + ':' + q + ':' + px + ':' + py;
  let r = rotCache.get(key);
  if (r) return r;
  let src = pixCache.get(img);
  if (!src) { src = img.getContext('2d').getImageData(0, 0, img.width, img.height); pixCache.set(img, src); }
  const a = q / STEPS * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), w = img.width, h = img.height;
  const R = Math.ceil(Math.hypot(Math.max(px, w - 1 - px), Math.max(py, h - 1 - py))) + 1, size = R * 2 + 1;
  const [out, g] = canvas(size, size);
  const dst = g.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = x - R, dy = y - R;
    const sx = Math.round(px + c * dx + s * dy), sy = Math.round(py - s * dx + c * dy);
    if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
    const si = (sy * w + sx) * 4;
    if (!src.data[si + 3]) continue;
    const di = (y * size + x) * 4;
    dst.data[di] = src.data[si]; dst.data[di + 1] = src.data[si + 1]; dst.data[di + 2] = src.data[si + 2]; dst.data[di + 3] = 255;
  }
  g.putImageData(dst, 0, 0);
  r = { img: out, o: R };
  rotCache.set(key, r);
  return r;
}

// ---------------------------------------------------------------- characters
// Full-body outfits, 12 x 13, facing right. Legs (rows 12-15) and the front arm are drawn on top,
// animated. c/C/T = team colour light/mid/dark.
const CLASSES = {
  knight: { sleeve: 'V', hand: 'W', leg: 'V', boot: 'v', body: [
    '..cc........',
    '...cCc......',
    '....cVWWV...',
    '...VWWWWWV..',
    '...VWWWWWW..',
    '...VWWkkkk..',
    '...VVWWWWW..',
    '....vVVVV...',
    '..WWVcccVW..',
    '..VVvcCccv..',
    '...vccCccv..',
    '...lLHLLl...',
    '....cCcC....',
  ] },
  ranger: { sleeve: 'g', hand: 's', leg: 'G', boot: 'l', body: [
    '............',
    '.....GGG....',
    '....GggGG...',
    '...GggggGG..',
    '...GgGsssG..',
    '...GgSsesg..',
    '..cGgSsss...',
    '..cGGgSs....',
    '.ncCggggg...',
    '.lcClgLgg...',
    '.lcCgLggg...',
    '..cClLHLl...',
    '..c..GgGG...',
  ] },
  brute: { sleeve: 's', hand: 's', leg: 's', boot: 'b', wide: true, body: [
    '.n.......n..',
    '.Nn.....nN..',
    '..NVVVVVN...',
    '...VWWWWV...',
    '...vssssss..',
    '...sSssess..',
    '...SzzZzss..',
    '..bzzzzzz...',
    'bbBsszzzss..',
    'bBssSzsSss..',
    '..sSsssSs...',
    '..lcCcCcl...',
    '..bBbBbBb...',
  ] },
  monk: { sleeve: 'c', hand: 's', robe: 'c', robeDark: 'C', boot: 'l', body: [
    '............',
    '............',
    '....SSss....',
    '...Sssssss..',
    '...Sssssss..',
    '...SSssess..',
    '...SSsssss..',
    '....SSsss...',
    '...cHcccc...',
    '..cCcHcccc..',
    '..cCccHccc..',
    '..CTllllcC..',
    '..cCccccc...',
  ] },
  rogue: { sleeve: 'k', hand: 'K', leg: 'k', boot: 'K', body: [
    '............',
    '....kkk.....',
    '...kKkkk....',
    '..kKkkkkk...',
    '..kKkkkkkk..',
    '..kKkksese..',
    '..kKccccc...',
    'cc.KKccc....',
    '.c.kKkkkk...',
    '...kKlkkk...',
    '...kKklkk...',
    '...lLHLLl...',
    '...kKkKk....',
  ] },
  cleric: { sleeve: 'w', hand: 's', robe: 'w', robeDark: 'x', boot: 'l', body: [
    '.....H......',
    '....xwH.....',
    '....xcw.....',
    '...xwcww....',
    '...HhHhH....',
    '...Sssses...',
    '...Sssss....',
    '...wSSsw....',
    '..xwcwwwc...',
    '..xwcHwwc...',
    '..xwcwwwc...',
    '..xwchHhc...',
    '..xwcwwwc...',
  ] },
};
const SHOULDER = [6, 8];
const spriteCache = new Map();
function cached(key, make) { let v = spriteCache.get(key); if (!v) spriteCache.set(key, v = make()); return v; }
const bodySprite = (ch, c) => cached('body' + ch + c, () => makeSprite((CLASSES[ch] || CLASSES.knight).body, COLORS[c] || COLORS[0]));

// ---------------------------------------------------------------- weapons & shields
// Drawn pointing right. g = grip pixel (where the hand holds it), c = centre (flying/lying items,
// must match ITEMS[].art in sim.js), tip = where a flame sits.
const WEAPON_ART = {
  xiphos: { g: [1, 1], c: [5, 1], art: [
    '..d..HHH...',
    'lldHHHHHHHh',
    '..d..hhh...'] },
  gladius: { g: [1, 1], c: [5, 1], art: [
    '..h.......',
    'HlhWWWWWWW',
    '..hVVVVVV.'] },
  dory: { g: [8, 1], c: [11, 1], art: [
    '.................HH...',
    'dLLLLLLLLLLLLLLLHHHHHh',
    '.................dd...'] },
  trident: { g: [6, 2], c: [9, 2], art: [
    '.............hHHH.',
    '.............h....',
    'LLLLLLLLLLLLLhHHHH',
    '.............h....',
    '.............hHHH.'] },
  jav: { g: [5, 1], c: [7, 1], art: [
    '...........V..',
    'wLLLLLLLLLLVWW',
    '...........v..'] },
  pilum: { g: [5, 1], c: [8, 1], art: [
    '..............V.',
    'LLLLLLLdvvvvvvVW',
    '..............V.'] },
  arrow: { g: [1, 1], c: [4, 1], art: [
    'w........',
    '.wLLLLLVW',
    'w........'] },
  daneaxe: { g: [3, 3], c: [8, 3], art: [
    '..............WW.',
    '.............WWWV',
    '.............VWWV',
    'LLLLLLLLLLLLLlLWV',
    '.............VWWV',
    '.............WWWV',
    '..............WW.'] },
  handaxe: { g: [1, 1], c: [5, 2], art: [
    '.......WW.',
    'LLLLLLlWWV',
    '......VWWV',
    '......VWWV',
    '.......WWV',
    '........W.'] },
  hammer: { g: [2, 3], c: [6, 3], art: [
    '........VWWV',
    '........VWWV',
    '........hHHd',
    'lLLLLLLLhHHd',
    '........hHHd',
    '........VWWV',
    '........VWWV'] },
  torch: { g: [2, 1], c: [5, 1], tip: [10, 0], art: [
    '........bBb',
    'lLLLLLLLbBb',
    '........bBb'] },
  bow: { g: [4, 6], c: [2, 6], art: [
    'wL...', 'w.L..', 'w..L.', 'w..L.', 'w...L', 'w...L', 'w...l', 'w...L', 'w...L', 'w..L.', 'w..L.', 'w.L..', 'wL...'] },
  stone: { g: [2, 1], c: [2, 1], art: [
    '.VV.',
    'VWVv',
    '.vv.'] },
  firepot: { g: [2, 3], c: [2, 3], tip: [2, 0], art: [
    '..x..',
    '.PpP.',
    'puupP',
    'puppP',
    'ppppP',
    '.PPP.'] },
  frost: { g: [2, 3], c: [2, 3], art: [
    '..l..',
    '..i..',
    '.iIi.',
    'iIIIj',
    'iIIjj',
    '.jjj.'] },
};
// Round boulder, shaded from the top-left.
WEAPON_ART.boulder = { g: [5, 5], c: [5, 5], art: Array.from({ length: 10 }, (_, y) => Array.from({ length: 10 }, (_, x) => {
  const dx = x - 4.5, dy = y - 4.5, d = Math.hypot(dx, dy);
  if (d > 4.9) return '.';
  const l = -dx * 0.5 - dy * 0.7 + (hash(x, y) - 0.5) * 2.2;
  return l > 2 ? 'W' : l > -0.5 ? 'V' : l > -2.6 ? 'v' : 'k';
}).join('')) };
// Shields per culture, 7 x 9: Greek bronze aspis, Roman scutum, Norse round board.
const SHIELD_ART = {
  greece: ['.......', '..hHh..', '.hcccd.', 'hccHccd', 'hcHHHcd', 'hccHccd', '.dcccD.', '..dDD..', '.......'],
  rome: ['.hhhhd.', 'hcccccd', 'hcHcHcd', 'hccHccd', 'hcHWHcd', 'hccHccd', 'hcHcHcd', 'hcccccd', '.dddDD.'],
  norse: ['.......', '..vVv..', '.vcLcv.', 'vLcLcLv', 'VccWccV', 'vLcLcLv', '.vcLcv.', '..vvv..', '.......'],
};
const CRACKS = ['.......', '.......', '...e...', '....e..', '...e...', '..e....', '...e...', '.......', '.......'];

// Hand position and weapon angle at rest, facing right: [handX, handY, angle].
const REST = {
  fists: [8, 10, 0], xiphos: [8, 10, -1.1], gladius: [8, 10, -1.1], dory: [8, 10, -1.5708], trident: [8, 10, -1.5708],
  daneaxe: [8, 10, -1.9], handaxe: [8, 10, -1.3], hammer: [8, 10, -1.9], torch: [8, 10, -1.2], bow: [9, 9, 'aim'],
  jav: [8, 10, -1.5708], pilum: [8, 10, -1.5708], stone: [8, 10, 0], firepot: [8, 10, 0], frost: [8, 10, 0], boulder: [6, -3, 0],
};
const POINTY = new Set(['dory', 'trident', 'jav', 'pilum']);

// Ability icons (7 x 7) drawn in a little round badge with a clockwise cooldown sweep.
const ABILITY_ICONS = {
  knight: { col: '#e6ecf6', art: ['.......', '#..#...', '.#..#..', '..#..#.', '.#..#..', '#..#...', '.......'] },
  ranger: { col: '#7fe8d8', art: ['...#...', '...#...', '..###..', '#######', '..###..', '...#...', '...#...'] },
  brute: { col: '#ff7040', art: ['...#...', '..##.#.', '.###.#.', '.#####.', '##+#+##', '#+++++#', '.#####.'] },
  monk: { col: '#bfe0ff', art: ['..###..', '.#...#.', '#..#..#', '#.###.#', '#..#..#', '.#...#.', '..###..'] },
  rogue: { col: '#c6ccd8', art: ['.......', '.#####.', '#######', '#..#..#', '.#####.', '.......', '.......'] },
  cleric: { col: '#8dff9a', art: ['.......', '.##.##.', '#######', '#######', '.#####.', '..###..', '...#...'] },
};

// 3x5 pixel digits for damage numbers.
const DIGITS = {
  0: '111101101101111', 1: '010110010010111', 2: '111001111100111', 3: '111001111001111', 4: '101101111001001',
  5: '111100111001111', 6: '111100111101111', 7: '111001010010010', 8: '111101111101111', 9: '111101111001111',
  '+': '000010111010000',
  B: '110101110101110', R: '110101110101101', E: '111100110100111', A: '010101111101101', K: '101101110101101',
};

// ---------------------------------------------------------------- themes
const THEMES = {
  greece: {
    letter: '#173a63',
    stone: ['#e9e3d3', '#e2dbca', '#efe9db'], fleck: '#d2c9b5', vein: '#cfc4ae', lit: '#fbf8f0', dark: '#bfb59f',
    top: ['#fffbf1', '#ddd5c2'], under: ['#c9c0aa', '#a9a08a'], grass: ['#7aa04a', '#5f8a3a'], flower: '#e84a5a',
    plat: ['#fbf7ec', '#e0d8c4', '#cfc6b0', '#ada38c'],
    col: ['#f4efe3', '#dcd4c0', '#c2b8a2', '#a99f88'],
    bush: ['#4f6e34', '#6a8a44', '#8aa858', '#a9c06c'], bloom: '#f08ab0',
    water: [[40, 150, 200], [120, 210, 235]], waterA: 0.62,
    shadow: 'rgba(20,40,80,0.30)', glow: [255, 200, 120],
  },
  rome: {
    letter: '#3a2a1c',
    stone: ['#dcc49c', '#d3ba90', '#e3cca6'], fleck: '#c9ad82', vein: '#c4a67a', lit: '#f0dcb4', dark: '#ad8f66',
    top: ['#f3e2b8', '#d9c18f'], under: ['#a88a62', '#8e7250'], brick: ['#b05a3c', '#94462e', '#c46a48'],
    plat: ['#c4905a', '#9c6a3c', '#7a5030', '#5a3a22'], bolt: '#3a383e',
    col: ['#ecd6ae', '#d6bc90', '#bea078', '#a08260'], banner: ['#b0282a', '#80181c', '#f0c050'],
    bush: ['#b08a30', '#d0a840', '#e6c45e', '#f4dc86'], hay: true,
    water: [[60, 120, 150], [140, 190, 200]], waterA: 0.6,
    shadow: 'rgba(80,40,10,0.28)', glow: [255, 190, 110],
  },
  norse: {
    letter: '#08101c',
    stone: ['#4b5668', '#444e5f', '#535f72'], fleck: '#5e6a7e', vein: '#3a4352', lit: '#64718a', dark: '#323a48',
    top: ['#f4f8fd', '#d6e2f0'], under: ['#2c3441', '#252c37'], icicle: ['#d8f4ff', '#9fd8f2'],
    plat: ['#8a6040', '#6e4a2e', '#563820', '#3e2816'], ring: '#c49a62',
    col: ['#7a5636', '#5e4028', '#4a3220', '#e0b060'],
    bush: ['#173c30', '#24553e', '#33694b', '#eef4fb'], snowy: true,
    water: [[20, 60, 100], [110, 170, 210]], waterA: 0.7,
    shadow: 'rgba(0,5,15,0.40)', glow: [255, 170, 90],
  },
};

// ---------------------------------------------------------------- backgrounds
function painter(w, h) {
  const [c, g] = canvas(w, h);
  const img = g.createImageData(w, h), d = img.data;
  const set = (x, y, col, a = 255) => {
    x |= 0; y |= 0;
    if (x < 0 || x >= w || y < 0 || y >= h) return;
    const i = (y * w + x) * 4;
    if (a < 255 && d[i + 3]) { const t = a / 255; d[i] += (col[0] - d[i]) * t; d[i + 1] += (col[1] - d[i + 1]) * t; d[i + 2] += (col[2] - d[i + 2]) * t; return; }
    d[i] = col[0]; d[i + 1] = col[1]; d[i + 2] = col[2]; d[i + 3] = a;
  };
  const get = (x, y) => { const i = ((y | 0) * w + (x | 0)) * 4; return [d[i], d[i + 1], d[i + 2], d[i + 3]]; };
  const grad = (stops, y0, y1, x0 = 0, x1 = w, yEnd = y1) => {
    stops = stops.map(s => typeof s === 'string' ? hex(s) : s);
    for (let y = y0; y < yEnd; y++) {
      const t = Math.max(0, Math.min(0.999, (y - y0) / (y1 - y0))) * (stops.length - 1), k = Math.floor(t), fr = t - k;
      for (let x = x0; x < x1; x++) set(x, y, fr > B4[(y & 3) * 4 + (x & 3)] ? stops[Math.min(k + 1, stops.length - 1)] : stops[k]);
    }
  };
  const disc = (cx, cy, r, col, dither = 1) => {
    for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
      if (dither < 1 && B4[(y & 3) * 4 + (x & 3)] > dither) continue;
      set(x, y, col);
    }
  };
  // A silhouette whose top edge is y = f(x), filled down to yEnd.
  const ridge = (f, col, yEnd = h, x0 = 0, x1 = w) => {
    for (let x = x0; x < x1; x++) { const top = Math.round(f(x)); for (let y = Math.max(0, top); y < yEnd; y++) set(x, y, typeof col === 'function' ? col(x, y, top) : col); }
  };
  return { c, g, set, get, grad, disc, ridge, done: () => { g.putImageData(img, 0, 0); return c; } };
}
const wave = (x, ...fs) => fs.reduce((s, [f, a, p]) => s + Math.sin(x * f + p) * a, 0);

function cypress(P, x, base, h, col, lit) {
  for (let y = 0; y < h; y++) {
    const t = y / h, half = Math.max(0.5, Math.sin(Math.min(1, t * 1.15) * Math.PI) * 2.6 + t * 0.8);
    for (let j = -Math.ceil(half); j <= Math.ceil(half); j++) if (Math.abs(j) <= half) P.set(x + j, base - h + y, j < 0 && lit ? lit : col);
  }
}
function pine(P, x, base, h, col, snow) {
  for (let y = 0; y < h; y++) {
    const half = Math.floor((y % Math.max(3, Math.floor(h / 4))) * 0.7 + y * 0.28);
    for (let j = -half; j <= half; j++) P.set(x + j, base - h + y, snow && y % Math.max(3, Math.floor(h / 4)) === 0 && Math.abs(j) < half ? snow : col);
  }
  P.set(x, base, col); P.set(x, base + 1, col);
}
function roundTree(P, x, base, r, col, lit, trunk) {
  for (let y = 0; y < 4; y++) P.set(x, base - y, trunk);
  for (let y = -r; y <= r; y++) for (let j = -r - 2; j <= r + 2; j++) {
    const d = (j / (r + 2)) ** 2 + (y / r) ** 2;
    if (d > 1 - hash(x + j, y) * 0.15) continue;
    P.set(x + j, base - 3 - r + y, y < 0 && j < 1 && hash(j, y + x) > 0.4 ? lit : col);
  }
}

// Sky (opaque) and scenery (transparent where the sky shows through) for a theme.
function buildScenery(theme) {
  const sky = painter(W, H), sc = painter(W, H);
  if (theme === 'greece') {
    sky.grad(['#1a4b94', '#2a66b6', '#4a8ad0', '#7cb4e2', '#b6daee', '#e4f2f4'], 0, 214);
    sky.disc(508, 52, 26, [250, 248, 220], 0.25); sky.disc(508, 52, 20, [252, 246, 214], 0.5); sky.disc(508, 52, 14, [255, 252, 232]);
    const sea = (x, y) => mix([84, 150, 206], [22, 74, 132], Math.min(1, (y - 214) / 146 * 1.3));
    sc.ridge(x => 214, (x, y) => (hash(x >> 2, y) > 0.93 && (y & 1) ? [150, 200, 236] : sea(x, y)));
    // hazy islands with a little temple
    sc.ridge(x => 214 - Math.max(0, 16 - Math.abs(x - 110) * 0.28 + wave(x, [0.11, 2, 0])), [126, 160, 196], 215, 40, 190);
    sc.ridge(x => 214 - Math.max(0, 22 - Math.abs(x - 470) * 0.22 + wave(x, [0.09, 2, 1])), [112, 148, 188], 215, 360, 590);
    for (let i = 0; i < 6; i++) for (let y = 186; y < 194; y++) sc.set(452 + i * 4, y, [150, 180, 210]);
    for (let x = 449; x < 476; x++) { sc.set(x, 185, [150, 180, 210]); sc.set(x, 194, [150, 180, 210]); if (Math.abs(x - 462) < 13 - (x < 462 ? 462 - x : x - 462) / 2) sc.set(x, 182 + Math.abs(x - 462) / 4.5, [150, 180, 210]); }
    for (let x = 451; x < 474; x++) for (let y = 182 + Math.round(Math.abs(x - 462) / 4); y < 185; y++) sc.set(x, y, [150, 180, 210]);
    // coastal hills with cypresses and olive trees
    const hill = (x0, x1, base, amp) => sc.ridge(x => base - amp * Math.sin(Math.PI * (x - x0) / (x1 - x0)) + wave(x, [0.07, 2, 0.5]),
      (x, y, top) => y - top < 2 ? [176, 186, 110] : hash(x, y) > 0.9 ? [122, 140, 72] : [138, 152, 86], H, x0, x1);
    hill(-40, 240, 300, 70); hill(400, 680, 300, 70);
    for (const [x, h] of [[30, 34], [44, 28], [176, 30], [606, 34], [592, 26], [470, 30]]) cypress(sc, x, 262 + (x % 7), h, [40, 70, 40], [58, 92, 52]);
    for (const x of [70, 100, 140, 520, 556]) roundTree(sc, x, 268 + (x % 5), 5, [104, 128, 72], [140, 160, 100], [90, 70, 50]);
  } else if (theme === 'rome') {
    sky.grad(['#2a5e92', '#4a84b2', '#86b0c8', '#d8d6b6', '#f4c486', '#f0a060'], 0, 236);
    sky.disc(320, 214, 34, [255, 226, 150], 0.3); sky.disc(320, 214, 28, [255, 232, 170], 0.6); sky.disc(320, 214, 22, [255, 244, 206]);
    sc.ridge(x => 246 + wave(x, [0.02, 8, 0], [0.07, 3, 1]), [196, 160, 126]);
    // aqueduct on the left
    for (let x = 0; x < 190; x++) {
      for (let y = 222; y < 228; y++) sc.set(x, y, y === 222 ? [222, 188, 150] : [190, 150, 112]);
      const k = x % 16;
      if (k < 4) for (let y = 228; y < 262; y++) sc.set(x, y, k === 0 ? [212, 176, 136] : [184, 144, 106]);
      else { const r = 6, ax = x - Math.floor(x / 16) * 16 - 10; const yt = 228 + Math.round(Math.sqrt(Math.max(0, r * r - ax * ax)) * -1 + r); for (let y = 228; y < Math.min(262, yt + 1); y++) sc.set(x, y, [184, 144, 106]); }
    }
    // the Colosseum
    const cx = 320, hw = 214, top = x => 140 + ((x - cx) / hw) ** 2 * 28;
    for (let x = cx - hw; x <= cx + hw; x++) {
      const t0 = Math.round(top(x));
      for (let y = t0; y < 300; y++) {
        const ty = y - t0, tier = Math.floor((ty - 10) / 38), iy = (ty - 10) % 38, ax = mod(x - cx + 4, 18);
        let col = [214, 176, 132];
        if (ty < 10) col = ty === 0 ? [236, 204, 160] : (x & 7) === 0 && ty > 3 && ty < 8 ? [140, 100, 70] : [204, 166, 122];
        else if (tier < 3) {
          if (iy < 3) col = iy === 0 ? [236, 206, 162] : [190, 150, 110];
          else if (ax >= 4 && ax <= 15) {
            const r = 6, dx = ax - 9.5, archTop = 3 + 2 + r - Math.sqrt(Math.max(0, r * r - dx * dx));
            col = iy > archTop + 2 ? (tier === 2 ? [120, 84, 58] : [96, 64, 44]) : iy > archTop ? [176, 136, 96] : [214, 176, 132];
          } else col = ax === 3 ? [232, 200, 156] : [204, 166, 122];
        }
        const edge = Math.abs(x - cx) / hw;
        sc.set(x, y, mix(col, [236, 196, 140], edge * edge * 0.35));
      }
    }
    for (let i = -5; i <= 5; i++) { const x = cx + i * 40; for (let y = Math.round(top(x)) - 10; y < Math.round(top(x)); y++) sc.set(x, y, [120, 90, 60]); }
    sc.ridge(x => 296 + wave(x, [0.05, 2, 0]), (x, y, t) => y - t < 2 ? [240, 214, 160] : hash(x, y) > 0.9 ? [200, 170, 120] : [222, 192, 140]);
    for (const [x, h] of [[24, 40], [40, 30], [210, 34], [432, 36], [600, 42], [616, 30]]) cypress(sc, x, 298, h, [52, 66, 40], [74, 90, 56]);
    for (const x of [90, 556]) { for (let y = 270; y < 298; y++) sc.set(x, y, [90, 66, 44]); for (let j = -14; j <= 14; j++) for (let y = 0; y < 7 - Math.abs(j) / 3; y++) sc.set(x + j, 268 + y - (7 - Math.abs(j) / 3), y < 2 ? [92, 112, 60] : [66, 84, 44]); }
  } else { // norse
    sky.grad(['#040914', '#0a1630', '#122a4a', '#1d3c5e', '#2a5070'], 0, 250);
    for (let i = 0; i < 160; i++) { const x = Math.floor(hash(i, 1) * W), y = Math.floor(hash(2, i) ** 1.4 * 220); sky.set(x, y, hash(i, i) > 0.8 ? [230, 240, 255] : [130, 150, 190]); }
    sky.disc(116, 44, 11, [236, 240, 252]); sky.disc(112, 41, 2, [200, 208, 228]); sky.disc(120, 49, 1.5, [210, 216, 232]);
    const peak = (x, p, h, w) => Math.max(0, h - Math.abs(x - p) * (h / w) + wave(x, [0.21, 1.5, p]));
    sc.ridge(x => 250 - Math.max(peak(x, 70, 120, 110), peak(x, 230, 90, 100), peak(x, 400, 130, 120), peak(x, 580, 100, 100), peak(x, 700, 90, 100), peak(x, -60, 90, 100)),
      (x, y, t) => y - t < 16 + hash(x, 3) * 8 ? (hash(x, y) > 0.2 ? [206, 218, 236] : [170, 186, 210]) : (x + y) % 9 < 2 && y - t < 40 ? [60, 78, 104] : [44, 60, 86]);
    sc.ridge(x => 268 + wave(x, [0.03, 6, 0], [0.09, 2, 2]), [22, 36, 54]);
    for (let x = 4; x < W; x += 9 + Math.floor(hash(x, 5) * 9)) pine(sc, x, 270 + Math.round(wave(x, [0.03, 6, 0])), 14 + Math.floor(hash(x, 7) * 16), [14, 26, 40], [170, 190, 214]);
    sc.ridge(x => 290, (x, y) => (Math.abs(x - 116) < 5 - (y - 290) / 20 && (y % 3) === 0 ? [180, 196, 220] : hash(x >> 3, y) > 0.94 ? [44, 72, 104] : mix([20, 42, 66], [10, 22, 38], (y - 290) / 70)));
    // longhouse with a warm window
    for (let x = 20; x < 96; x++) for (let y = 270; y < 290; y++) {
      const roof = 262 + Math.abs(x - 58) * 0.28;
      if (y < roof) continue;
      sc.set(x, y, y < roof + 3 ? [200, 214, 232] : (x === 40 || x === 41 || x === 72 || x === 73) && y > 279 && y < 284 ? [255, 176, 80] : [30, 24, 22]);
    }
    for (let y = 252; y < 262; y++) { sc.set(36, y, [30, 24, 22]); sc.set(80, y, [30, 24, 22]); }
  }
  return { sky: sky.done(), scene: sc.done() };
}

// Tiles, shadows and decorations (columns, braziers) for the current state of the map.
function buildTiles(T, theme) {
  const [tc, g] = canvas(W, H), [dc, dg] = canvas(W, H), [sc, sg] = canvas(W, H);
  const px = (gg, x, y, w, h, col) => { gg.fillStyle = col; gg.fillRect(x, y, w, h); };
  const solid = (x, y) => isSolid(x, y) && tile(x, y) !== 'I';
  for (let ty = 0; ty < ROWS; ty++) for (let tx = 0; tx < COLS; tx++) {
    const X = tx * TILE, Y = ty * TILE, t = tile(tx, ty);
    if (t === '#' || t === 'I' || t === '=') { sg.fillStyle = '#000'; sg.fillRect(X + 2, Y + 2, 8, t === '=' ? 3 : 8); }
    if (t === '#') {
      const off = (tx + ty) & 1 ? 3 : 0;
      for (let half = 0; half < 2; half++) {
        const yy = Y + half * 4, split = (off + half * 4) % 8;
        px(g, X, yy, 8, 4, T.stone[Math.floor(hash(tx * 2 + half, ty) * 3)]);
        px(g, X + split, yy, 8 - split, 4, T.stone[Math.floor(hash(tx * 2 + half + 7, ty + 3) * 3)]);
        px(g, X + split, yy, 1, 1, T.fleck);
      }
      if (hash(tx, ty * 3) > 0.7) { const vx = X + Math.floor(hash(ty, tx) * 6); px(g, vx, Y + 2, 1, 1, T.vein); px(g, vx + 1, Y + 3, 1, 1, T.vein); px(g, vx + 1, Y + 4, 1, 1, T.vein); }
      if (theme === 'rome' && mod(ty, 3) === 1) { // opus mixtum: courses of red brick
        for (let i = 0; i < 8; i++) { px(g, X + i, Y + 3, 1, 1, T.brick[(i + tx * 8) % 4 === 0 ? 1 : 0]); px(g, X + i, Y + 4, 1, 1, T.brick[(i + tx * 8 + 2) % 4 === 0 ? 1 : 2]); }
      }
      if (!solid(tx - 1, ty)) px(g, X, Y, 1, 8, T.lit);
      if (!solid(tx + 1, ty)) px(g, X + 7, Y, 1, 8, T.dark);
      if (!isSolid(tx, ty - 1)) {
        px(g, X, Y, 8, 1, T.top[0]); px(g, X, Y + 1, 8, 1, T.top[1]);
        if (theme === 'greece' && tile(tx, ty - 1) !== '~') {
          for (let i = 0; i < 8; i++) if (hash(X + i, Y) > 0.72) { px(g, X + i, Y - 1, 1, 1, T.grass[hash(i, X) > 0.5 ? 0 : 1]); if (hash(X + i, Y + 9) > 0.92) px(g, X + i, Y - 2, 1, 1, T.flower); }
        } else if (theme === 'norse') {
          px(g, X, Y + 2, 8, 1, T.top[1]);
          for (let i = 0; i < 8; i++) { if (hash(X + i, Y) > 0.55) px(g, X + i, Y + 3, 1, 1, T.top[1]); if (hash(X + i, Y + 1) > 0.6) px(g, X + i, Y - 1, 1, 1, T.top[0]); }
        }
      }
      if (!isSolid(tx, ty + 1)) {
        if (theme === 'greece') { for (let i = 0; i < 8; i += 2) px(g, X + i, Y + 6, 1, 1, T.under[0]); px(g, X, Y + 7, 8, 1, T.under[1]); }
        else px(g, X, Y + 7, 8, 1, T.under[0]);
        if (theme === 'norse' && tile(tx, ty + 1) !== '~') for (let i = 0; i < 8; i++) {
          const r = hash(X + i, Y + 7);
          if (r > 0.72) { const len = 1 + Math.floor(hash(i, X) * 3.5); for (let k = 0; k < len; k++) px(g, X + i, Y + 8 + k, 1, 1, T.icicle[k === len - 1 ? 1 : 0]); }
        }
      }
    } else if (t === 'I') {
      px(g, X, Y, 8, 8, '#8fd3f0');
      for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) if ((i + j + tx * 3) % 7 === 0) px(g, X + i, Y + j, 1, 1, '#d8f6ff');
      px(g, X + 1, Y + 1, 2, 1, '#ffffff'); px(g, X + 1, Y + 2, 1, 1, '#ffffff');
      if (!isSolid(tx, ty - 1)) px(g, X, Y, 8, 1, '#f0fcff');
      if (!isSolid(tx, ty + 1)) px(g, X, Y + 7, 8, 1, '#5aa8d0');
      if (!isSolid(tx + 1, ty)) px(g, X + 7, Y, 1, 8, '#6cb8de');
      if (!isSolid(tx - 1, ty)) px(g, X, Y, 1, 8, '#c4ecfc');
    } else if (t === '=') {
      const P = T.plat, l = !isPlat(tx - 1, ty), r = !isPlat(tx + 1, ty);
      if (theme === 'norse') { // snowy logs
        px(g, X, Y, 8, 1, P[0]); px(g, X, Y + 1, 8, 2, P[1]); px(g, X, Y + 3, 8, 1, P[3]);
        for (let i = 0; i < 8; i++) { if (hash(X + i, Y) > 0.6) px(g, X + i, Y + 2, 1, 1, P[2]); if (hash(X + i, Y + 3) > 0.35) px(g, X + i, Y - 1, 1, 1, '#f4f8fd'); }
        if (l) { px(g, X, Y, 1, 4, T.ring); px(g, X + 1, Y + 1, 1, 2, P[2]); }
        if (r) { px(g, X + 7, Y, 1, 4, T.ring); px(g, X + 6, Y + 1, 1, 2, P[2]); }
      } else if (theme === 'rome') { // timber beams with iron bolts
        px(g, X, Y, 8, 1, P[0]); px(g, X, Y + 1, 8, 2, P[1]); px(g, X, Y + 3, 8, 1, P[3]);
        px(g, X + 3, Y + 1, 1, 1, T.bolt);
        if (hash(tx, ty) > 0.5) px(g, X + 6, Y + 2, 2, 1, P[2]);
        if (l) px(g, X + 1, Y + 4, 2, 2, P[2]);
        if (r) px(g, X + 5, Y + 4, 2, 2, P[2]);
      } else { // marble ledges on little corbels
        px(g, X, Y, 8, 1, P[0]); px(g, X, Y + 1, 8, 2, P[1]); px(g, X, Y + 3, 8, 1, P[3]);
        if (l) { px(g, X + 1, Y + 4, 3, 1, P[2]); px(g, X + 1, Y + 5, 2, 1, P[3]); }
        if (r) { px(g, X + 4, Y + 4, 3, 1, P[2]); px(g, X + 5, Y + 5, 2, 1, P[3]); }
      }
    } else if (t === ',') { // ash where a bush burnt down
      for (let i = 0; i < 8; i++) { const h = 1 + Math.floor(hash(X + i, Y) * 2.5); px(g, X + i, Y + 8 - h, 1, h, hash(i, X) > 0.6 ? '#4a4440' : '#2e2a28'); }
    } else if (t === '|') {
      const C = T.col, cap = tile(tx, ty - 1) !== '|', base = tile(tx, ty + 1) !== '|';
      if (theme === 'norse') { // carved wooden post with runes
        px(dg, X + 3, Y, 3, 8, C[0]); px(dg, X + 5, Y, 1, 8, C[1]); px(dg, X + 3, Y, 1, 8, '#94704a');
        if (hash(tx, ty) > 0.3) { px(dg, X + 4, Y + 2, 1, 1, C[3]); px(dg, X + 4, Y + 4, 1, 2, C[3]); }
        if (cap) { px(dg, X + 2, Y, 5, 2, C[1]); px(dg, X + 3, Y - 2, 3, 2, C[0]); px(dg, X + 5, Y - 3, 2, 1, C[0]); }
      } else {
        px(dg, X + 2, Y, 5, 8, C[0]); px(dg, X + 3, Y, 1, 8, C[1]); px(dg, X + 5, Y, 1, 8, C[1]); px(dg, X + 6, Y, 1, 8, C[2]);
        if (cap) { px(dg, X + 1, Y, 7, 1, C[0]); px(dg, X + 1, Y + 1, 7, 1, C[2]); px(dg, X + 2, Y + 2, 5, 1, C[1]); }
        if (base) { px(dg, X + 1, Y + 6, 7, 1, C[1]); px(dg, X + 1, Y + 7, 7, 1, C[3]); }
        if (theme === 'rome' && cap && tx % 2 === 0) { // hanging banners
          const Bn = T.banner;
          px(dg, X + 2, Y + 2, 5, 12, Bn[0]); px(dg, X + 6, Y + 2, 1, 12, Bn[1]);
          px(dg, X + 2, Y + 2, 5, 1, Bn[2]); px(dg, X + 4, Y + 6, 1, 3, Bn[2]); px(dg, X + 3, Y + 7, 3, 1, Bn[2]);
          px(dg, X + 2, Y + 14, 1, 1, Bn[0]); px(dg, X + 4, Y + 14, 1, 1, Bn[0]); px(dg, X + 6, Y + 14, 1, 1, Bn[1]);
        }
      }
    } else if (t === 'f') {
      if (theme === 'norse') { // stone ring fire pit
        for (let i = 0; i < 8; i++) px(dg, X + i, Y + 6, 1, 2, ['#5a6070', '#6c7484', '#4a505e'][i % 3]);
        px(dg, X + 1, Y + 5, 6, 1, '#4a321e');
      } else { // bronze tripod
        px(dg, X, Y + 3, 8, 1, '#f0c060'); px(dg, X + 1, Y + 4, 6, 1, '#c8922e'); px(dg, X + 2, Y + 5, 4, 1, '#a36d22');
        px(dg, X + 2, Y + 6, 1, 2, '#6e4818'); px(dg, X + 5, Y + 6, 1, 2, '#6e4818'); px(dg, X + 3, Y + 6, 2, 1, '#6e4818');
      }
    }
  }
  // shadows go under the decorations, decorations under the tiles
  const [bc, bg] = canvas(W, H);
  bg.globalAlpha = 1; bg.drawImage(sc, 0, 0);
  bg.globalCompositeOperation = 'source-in'; bg.fillStyle = T.shadow; bg.fillRect(0, 0, W, H);
  bg.globalCompositeOperation = 'source-over'; bg.drawImage(dc, 0, 0);
  return { tiles: tc, deco: bc };
}

// Bushes are drawn in front of the players, so anyone inside them disappears into the leaves.
function buildBushes(T) {
  const [c, g] = canvas(W, H);
  for (let ty = 0; ty < ROWS; ty++) for (let tx = 0; tx < COLS; tx++) {
    if (!isBush(tx, ty)) continue;
    const X = tx * TILE, Y = ty * TILE, top = isBush(tx, ty - 1);
    for (let y = -6; y < 8; y++) for (let x = -2; x < 10; x++) {
      const fy = y - 2;
      const lumps = T.hay ? 4 + (((X + x) >> 2) & 1) : 5 + Math.sin((X + x) * 0.9) * 1.5 + Math.sin((X + x) * 0.37 + 1) * 1.2;
      if (!top && -fy > lumps) continue;
      if (!isBush(tx - 1, ty) && x < 0 && Math.abs(fy) + (-x) * 2 > 5) continue;
      if (!isBush(tx + 1, ty) && x > 7 && Math.abs(fy) + (x - 7) * 2 > 5) continue;
      const h = hash(X + x, Y + y);
      let col = h > 0.86 ? T.bush[2] : h > 0.4 ? T.bush[1] : T.bush[0];
      if (T.hay) { col = (X + x + (y >> 1)) % 3 === 0 ? T.bush[0] : h > 0.7 ? T.bush[2] : T.bush[1]; if ((y & 3) === 0 && h > 0.5) col = T.bush[3]; }
      else if (T.snowy && !top && -fy > lumps - 2) col = T.bush[3];
      else if (T.bloom && h > 0.965) col = T.bloom;
      else if (!T.snowy && h > 0.95) col = T.bush[3];
      g.fillStyle = col; g.fillRect(X + x, Y + y, 1, 1);
    }
  }
  return c;
}

// Static previews for the menu.
export function mapPreview(i) {
  const theme = MAPS[i].theme, T = THEMES[theme];
  const { sky, scene } = buildScenery(theme), { tiles, deco } = buildTiles(T, theme);
  const [c, g] = canvas(W, H);
  for (const l of [sky, scene, deco, tiles, buildBushes(T)]) g.drawImage(l, 0, 0);
  g.globalAlpha = T.waterA; g.fillStyle = css(T.water[0]);
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) if (isWater(x, y)) g.fillRect(x * TILE, y * TILE, TILE, TILE);
  return c;
}

// ---------------------------------------------------------------- characters: drawing
const OX = 24, OY = 22; // where a sprite's local (0,0) sits inside the scratch canvas
const ease = t => 1 - (1 - t) * (1 - t);

// Hand position, weapon angle and swing trail for the current state. Local coords, facing right.
function poseFor(p, aim) {
  const w = p.w || 'fists', wd = WEAPONS[w] || WEAPONS.fists, st = p.s === 'dead' ? 'stagger' : p.s;
  const [sx, sy] = SHOULDER;
  const at = (a, r) => [Math.round(sx + Math.cos(a) * r), Math.round(sy + Math.sin(a) * r)];
  const ranged = wd.ranged && p.am > 0;
  const m = wd.melee || WEAPONS.fists.melee;
  const rest = REST[w] || REST.fists;
  if (p.b) return { h: [4, 10], a: w === 'boulder' ? 0 : -1.3, behind: true };
  if (st === 'dash') return { h: [10, 8], a: 0 };
  if (st === 'stagger') return { h: [7, 11], a: 0.7 };
  if (st === 'twind') return { h: [2, 3], a: POINTY.has(w) ? aim : -2.4 };
  if (st === 'trec') return { h: at(aim, 5), a: null };
  if (w === 'boulder') return st === 'recover' ? { h: at(aim, 5), a: null } : { h: [6, -2], a: 0, two: true };
  if (ranged) {
    if (w === 'bow') return { h: at(aim, 4), a: aim, nock: st === 'windup' ? 1 - p.tm / wd.ranged.wind : st === 'idle' ? 0 : -1 };
    if (st === 'windup') { const k = 1 - p.tm / wd.ranged.wind; return { h: at(aim + Math.PI * (0.7 + 0.25 * k), 3 + k), a: POINTY.has(w) ? aim : 0 }; }
    if (st === 'recover') return { h: at(aim, 5), a: POINTY.has(w) ? aim : null };
    return { h: [rest[0], rest[1]], a: rest[2] === 'aim' ? aim : rest[2] };
  }
  const swing = m.style === 'swing';
  if (st === 'windup') {
    const k = ease(1 - Math.max(0, p.tm) / m.wind);
    if (swing) { const a = aim - 1.5 - 0.9 * k; return { h: at(a, 3), a }; }
    return { h: at(aim, 2 - 3 * k), a: aim };
  }
  if (st === 'strike') {
    const k = ease(1 - Math.max(0, p.tm - 1) / m.act);
    if (swing) { const a0 = aim - 2.4, a = a0 + 3.5 * k; return { h: at(a, 4), a, arc: [a0, a] }; }
    return { h: at(aim, 3 + 4 * k), a: aim, thrust: true };
  }
  if (st === 'recover') {
    if (swing) { const a = aim + 1.1; return { h: at(a, 3), a }; }
    return { h: at(aim, 4), a: aim };
  }
  if (w === 'fists') return { h: [8, 10 + (p.bob || 0)], a: null };
  return { h: [rest[0], rest[1] + (p.bob || 0)], a: rest[2] === 'aim' ? aim : rest[2] };
}

function line(S, x0, y0, x1, y1, col) {
  S.fillStyle = col;
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  for (let i = 0; i <= n; i++) { const t = n ? i / n : 0; S.fillRect(Math.round(x0 + (x1 - x0) * t), Math.round(y0 + (y1 - y0) * t), 1, 1); }
}

function flame(g, x, y, size, t, seed = 0) {
  for (let i = -1; i <= 1; i++) {
    const h = size + Math.round(Math.sin(t * 0.4 + seed + i * 2.1) * 1.2) - Math.abs(i) * 2;
    for (let k = 0; k < h; k++) {
      const f = k / h + (i ? 0.3 : 0);
      g.fillStyle = f < 0.3 ? '#fff3b0' : f < 0.6 ? '#ffc23a' : f < 0.85 ? '#ff7a1a' : '#d8401a';
      g.fillRect(x + i, y - k, 1, 1);
    }
  }
}

// Paints a full character into S with local (0,0) at (ox, oy), facing right.
function paintFigure(S, p, theme, t, ox, oy) {
  const cls = CLASSES[p.ch] || CLASSES.knight, st = p.s === 'dead' ? 'stagger' : p.s;
  const P = (x, y, w, h, col) => { S.fillStyle = PAL[col] || col; S.fillRect(ox + x, oy + y, w, h); };
  const team = COLORS[p.c] || COLORS[0];
  let aim = p.aim === null || p.aim === undefined ? -0.1 : p.aim;
  if (p.f < 0) aim = Math.PI - aim;
  aim = Math.atan2(Math.sin(aim), Math.cos(aim));
  aim = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, aim));
  const moving = Math.abs(p.vx) > 0.2 && p.s !== 'dead';
  p.bob = st === 'idle' && p.g && !moving && Math.floor((t + p.c * 13) / 36) % 2 ? 1 : 0;
  const bob = p.bob;
  const shield = makeShield(theme, p.c);

  if (p.sh > 0 && !p.b) { S.drawImage(shield, ox - 2, oy + 5 + bob); if (p.sh < 35) S.drawImage(makeCracks(), ox - 2, oy + 5 + bob); }

  // legs, or a robe hem
  let legs;
  if (!p.g && p.s !== 'dead') legs = p.wt ? [[3, Math.floor(t / 8) % 2], [6, 1 - Math.floor(t / 8) % 2]] : [[3, 2], [7, 1]];
  else if (moving) legs = [[[2, 0], [7, 0]], [[4, 1], [5, 0]], [[3, 0], [6, 0]], [[4, 0], [5, 1]]][Math.floor(p.x / 5) & 3];
  else legs = [[3, 0], [6, 0]];
  if (cls.robe) {
    const sway = moving ? (Math.floor(p.x / 5) & 1) : 0;
    const L = cls.robe === 'c' ? team : PAL[cls.robe], D = cls.robeDark === 'C' ? shade(team, 0.68) : PAL[cls.robeDark];
    for (const [lx, lift] of legs) P(lx, 15 - lift, 2, 1, cls.boot);
    P(2 + sway, 13, 7, 1, L); P(2 + sway, 14, 7, 1, L); P(2 + sway, 13, 1, 2, D); P(8 + sway, 14, 1, 1, D);
    if (!p.g) P(3, 15, 5, 1, L);
  } else for (const [lx, lift] of legs) { P(lx, 12, 2, 3 - lift, cls.leg); P(lx, 15 - lift, 2, 1, cls.boot); }

  S.drawImage(bodySprite(p.ch, p.c), ox, oy + bob);

  const pose = poseFor(p, aim), [hx, hy] = pose.h, w = p.w || 'fists';
  const wp = WEAPON_ART[w];
  const drawWeapon = () => {
    if (!wp || pose.a === null || pose.a === undefined) return;
    const img = cached('w' + w, () => makeSprite(wp.art));
    const r = rotate(img, pose.a, wp.g[0], wp.g[1]);
    S.drawImage(r.img, ox + hx - r.o, oy + hy - r.o);
    if (wp.tip) { // torch flame stays upright
      const dx = wp.tip[0] - wp.g[0], dy = wp.tip[1] - wp.g[1], c = Math.cos(pose.a), s = Math.sin(pose.a);
      flame(S, ox + hx + Math.round(dx * c - dy * s), oy + hy + Math.round(dx * s + dy * c), w === 'torch' ? 4 : 2, t, p.c);
    }
  };
  if (pose.behind) drawWeapon();
  // swing trail: a bright crescent behind the blade
  if (pose.arc && wp) {
    const len = wp.art[0].length - wp.g[0];
    const [a0, a1] = pose.arc, n = Math.ceil(Math.abs(a1 - a0) * len);
    for (let i = 0; i < n; i++) {
      const a = a0 + (a1 - a0) * i / n, f = i / n;
      for (const rr of [len - 1, len, len + 1]) {
        if (f < 0.35 && rr !== len) continue;
        S.fillStyle = f > 0.7 ? '#ffffff' : f > 0.4 ? '#e8eef8' : '#9aa6bc';
        S.fillRect(ox + Math.round(SHOULDER[0] + Math.cos(a) * rr), oy + Math.round(SHOULDER[1] + Math.sin(a) * rr), 1, 1);
      }
    }
  }
  if (pose.thrust) {
    const len = wp ? wp.art[0].length - wp.g[0] : 3, c = Math.cos(aim), s = Math.sin(aim);
    for (let k = 0; k < 3; k++) { S.fillStyle = k ? '#c8d2e4' : '#ffffff'; S.fillRect(ox + Math.round(hx + c * (len - 3 - k * 3) + s * (k - 1) * 2), oy + Math.round(hy + s * (len - 3 - k * 3) - c * (k - 1) * 2), 1, 1); }
  }
  // the front arm, from the shoulder to the hand
  line(S, ox + SHOULDER[0], oy + SHOULDER[1] + bob, ox + hx, oy + hy, cls.sleeve === 'c' ? team : PAL[cls.sleeve]);
  if (!pose.behind) drawWeapon();
  if (pose.nock !== undefined && pose.nock >= 0) { // arrow on the string
    const img = cached('warrow', () => makeSprite(WEAPON_ART.arrow.art));
    const back = Math.round(pose.nock * 3), r = rotate(img, aim, 1 + back, 1);
    S.drawImage(r.img, ox + hx - r.o, oy + hy - r.o);
  }
  if (pose.two) P(hx - 4, hy + 2, 2, 2, cls.hand);
  P(hx, hy, 2, 2, cls.hand);

  if (p.b && p.sh > 0) { // shield held out toward the aim
    const r = rotate(shield, aim, 3, 4);
    const cx = Math.round(SHOULDER[0] + Math.cos(aim) * 6), cy = Math.round(SHOULDER[1] + Math.sin(aim) * 6);
    S.drawImage(r.img, ox + cx - r.o, oy + cy - r.o);
    if (p.sh < 35) { const k = rotate(makeCracks(), aim, 3, 4); S.drawImage(k.img, ox + cx - k.o, oy + cy - k.o); }
  }
}
const makeShield = (theme, c) => cached('sh' + theme + c, () => makeSprite(SHIELD_ART[theme] || SHIELD_ART.greece, COLORS[c] || COLORS[0]));
const makeCracks = () => cached('cracks', () => makeSprite(CRACKS));

// Full-body portrait for menus, as an image URL.
export function portrait(ch, colorIndex, scale = 3) {
  return cached(`portrait${ch}${colorIndex}:${scale}`, () => {
    const [c, g] = canvas(14, 17);
    paintFigure(g, { ch, c: colorIndex, s: 'idle', f: 1, g: 1, vx: 0, w: 'fists', sh: 0, aim: 0, x: 0 }, 'greece', 0, 1, 1);
    const [o, og] = canvas(14 * scale, 17 * scale);
    og.drawImage(c, 0, 0, 14 * scale, 17 * scale);
    return o.toDataURL();
  });
}

// ---------------------------------------------------------------- renderer
function wrapOffsets(x, y, m) {
  const xs = [0], ys = [0];
  if (x < m) xs.push(W); if (x > W - m) xs.push(-W);
  if (y < m) ys.push(H); if (y > H - m) ys.push(-H);
  const out = [];
  for (const a of xs) for (const b of ys) out.push([a, b]);
  return out;
}
const BUSY = new Set(['windup', 'strike', 'twind', 'dash']);

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.out = canvas.getContext('2d');
    [this.buf, this.g] = canvasPair(W, H);
    this.up = null; this.n = 0;
    this.layout = { s: 1, x: 0, y: 0 };
    this.mapKey = -1; this.tileKey = -1;
    this.scratch = document.createElement('canvas'); this.scratch.width = 72; this.scratch.height = 64;
    this.sctx = this.scratch.getContext('2d'); this.sctx.imageSmoothingEnabled = false;
    this.particles = []; this.rings = []; this.texts = []; this.flashes = [];
    this.lastEv = 0; this.shake = 0; this.t = 0;
    this.weather = [];
  }

  reset() { this.lastEv = 0; this.particles = []; this.rings = []; this.texts = []; this.shake = 0; }

  // Size the canvas to the window (device pixels) and fit the world inside it.
  resize(cssW, cssH, dpr) {
    const cw = Math.max(1, Math.round(cssW * dpr)), ch = Math.max(1, Math.round(cssH * dpr));
    if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; }
    this.canvas.style.width = cssW + 'px'; this.canvas.style.height = cssH + 'px';
    const s = Math.min(cw / W, ch / H);
    this.layout = { s, x: (cw - W * s) / 2, y: (ch - H * s) / 2, dpr };
    const n = Math.max(1, Math.ceil(s - 0.01));
    if (n !== this.n) { this.n = n; [this.up, this.upg] = canvasPair(W * n, H * n); }
  }

  // Window (client) coordinates to world pixels. May be outside 0..W / 0..H in the margins.
  toWorld(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect(), L = this.layout, dpr = L.dpr || 1;
    return { x: ((clientX - r.left) * dpr - L.x) / L.s, y: ((clientY - r.top) * dpr - L.y) / L.s };
  }

  text(x, y, txt, col) { this.texts.push({ x, y, txt: String(txt), col, l: 50 }); }

  burst(x, y, n, cols, spd, up = 1, life = 20, gr = 0.12) {
    for (let i = 0; i < n; i++) this.particles.push({
      x, y, vx: (Math.random() - 0.5) * spd, vy: -Math.random() * spd * up, l: life + Math.random() * 25, c: cols[i % cols.length], gr,
    });
  }
  ring(x, y, r, max, c, n = 48) { this.rings.push({ x, y, r, max, c, n }); }

  handleEvents(evs) {
    for (const e of evs) {
      if (e.id <= this.lastEv) continue;
      this.lastEv = e.id;
      const B = (...a) => this.burst(e.x, e.y, ...a);
      switch (e.k) {
        case 'hit': {
          const a = Number.isFinite(e.v) ? e.v : -Math.PI / 2;
          for (let i = 0; i < 12; i++) { const s = 0.8 + Math.random() * 2, d = a + (Math.random() - 0.5) * 1.4; this.particles.push({ x: e.x, y: e.y, vx: Math.cos(d) * s, vy: Math.sin(d) * s - 0.6, l: 20 + Math.random() * 20, c: ['#c02828', '#e04848', '#8a1818'][i % 3], gr: 0.12 }); }
          this.flashes.push({ x: e.x, y: e.y, l: 4 });
          this.shake = Math.max(this.shake, 3); sfx.hit(); break;
        }
        case 'death': B(26, ['#c02828', '#e04848', '#8a1818'], 3); this.shake = 6; sfx.death(); break;
        case 'clang': B(10, ['#fff4c0', '#f6d27a', '#ffffff'], 3); this.flashes.push({ x: e.x, y: e.y, l: 3 }); this.shake = Math.max(this.shake, 2); sfx.clang(); break;
        case 'sbreak': B(16, ['#a36d22', '#d49a3a', '#7a5018', '#eef0f6'], 3.2); this.shake = 5; sfx.shatter(); this.text(e.x - 10, e.y - 8, 'BREAK', '#ffb070'); break;
        case 'dmg': this.text(e.x, e.y, e.v, e.v >= 30 ? '#ff6a4a' : e.v >= 18 ? '#ffd27a' : '#ffffff'); break;
        case 'bdmg': this.text(e.x + (Math.random() * 6 - 3), e.y, e.v, '#ff9a3a'); break;
        case 'sdmg': this.text(e.x, e.y, e.v, '#9cc8ff'); break;
        case 'heal':
          if (e.v > 0) this.text(e.x, e.y - 4, '+' + e.v, '#7dff8a');
          for (let i = 0; i < 16; i++) this.particles.push({ x: e.x + (Math.random() - 0.5) * 10, y: e.y + 12, vx: 0, vy: -0.4 - Math.random() * 0.6, l: 30, c: i & 1 ? '#7dff8a' : '#e8ffe0', gr: 0 });
          sfx.heal(); break;
        case 'jump': B(4, [this.dust], 1, 0.3); sfx.jump(); break;
        case 'land': B(6, [this.dust, '#ffffff'], 1.5, 0.3); sfx.land(); break;
        case 'thunk': B(5, [this.dust, '#9a6e40'], 1.5); sfx.thunk(); break;
        case 'clatter': B(4, ['#eef0f6', '#a8aec0'], 1.5); sfx.clatter(); break;
        case 'thud': B(10, [this.dust, '#8a8070'], 2, 0.5); this.shake = Math.max(this.shake, 3); sfx.thud(); break;
        case 'spawn':
          for (let i = 0; i < 14; i++) { const a = i / 14 * Math.PI * 2; this.particles.push({ x: e.x, y: e.y, vx: Math.cos(a) * 1.2, vy: Math.sin(a) * 1.2, l: 24, c: i & 1 ? '#fff4c0' : '#f2c66a', gr: 0 }); }
          sfx.spawn(); break;
        case 'ability': B(10, ['#ffffff', '#f6d27a'], 2, 0.5); sfx.charge(); break;
        case 'blinkout': case 'blinkin': {
          const col = COLORS[e.v] || '#ffffff';
          for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2, s = e.k === 'blinkout' ? 0.9 : -0.9; this.particles.push({ x: e.x - Math.cos(a) * (e.k === 'blinkin' ? 14 : 0), y: e.y - Math.sin(a) * (e.k === 'blinkin' ? 14 : 0), vx: Math.cos(a) * Math.abs(s), vy: Math.sin(a) * Math.abs(s), l: 16, c: i & 1 ? '#7fe8d8' : col, gr: 0 }); }
          if (e.k === 'blinkout') sfx.blink(); break;
        }
        case 'rage': B(18, ['#ff4a3a', '#ff9a4a', '#ffd27a'], 2.6); sfx.rage(); break;
        case 'wave': this.ring(e.x, e.y, 4, 40, '#e8f4ff'); this.ring(e.x, e.y, 0, 30, '#bfe0ff'); this.shake = Math.max(this.shake, 4); sfx.wave(); break;
        case 'vanish': B(16, ['#5a5068', '#8a809a', '#3a3248'], 1.6, 0.6); sfx.vanish(); break;
        case 'boom':
          B(30, ['#fff3b0', '#ffc23a', '#ff7a1a', '#d8401a'], 4, 1, 18, 0.06);
          B(14, ['#5a5048', '#3a3430', '#7a6e64'], 1.6, 0.8, 40, -0.02);
          this.ring(e.x, e.y, 2, 26, '#ffd27a'); this.flashes.push({ x: e.x, y: e.y, l: 6, big: 1 });
          this.shake = 7; sfx.boom(); break;
        case 'frost':
          B(26, ['#ffffff', '#d8f6ff', '#7fd0f0'], 3.4, 0.9, 22, 0.05);
          this.ring(e.x, e.y, 2, 24, '#d8f6ff'); this.shake = Math.max(this.shake, 3); sfx.freeze(); break;
        case 'freeze': B(10, ['#ffffff', '#bfeaff'], 1.4, 0.6, 16, 0); break;
        case 'melt': B(6, ['#9fd8f2', '#d8f6ff'], 0.8, 0.2, 30, 0.1); B(4, ['#d0d8e0', '#aab4c0'], 0.6, 1, 30, -0.03); sfx.sizzle(); break;
        case 'fizzle': B(8, ['#d0d8e0', '#ffffff', '#aab4c0'], 0.8, 1, 26, -0.03); sfx.sizzle(); break;
        case 'splash': {
          const [a, b] = this.waterCols;
          for (let i = 0; i < 12; i++) this.particles.push({ x: e.x + (Math.random() - 0.5) * 6, y: e.y, vx: (Math.random() - 0.5) * 1.6, vy: -1 - Math.random() * 1.8, l: 24, c: i & 1 ? b : a, gr: 0.14 });
          sfx.splash(); break;
        }
        case 'swim': this.particles.push({ x: e.x, y: e.y, vx: 0, vy: -0.4, l: 30, c: '#d8f6ff', gr: -0.004 }); break;
        case 'swing': sfx.swing(); break;
        case 'throw': sfx.throw(); break;
        case 'shoot': sfx.shoot(); break;
        case 'pick': sfx.pick(); break;
        case 'round': sfx.round(); break;
      }
    }
  }

  rebuild(theme) {
    const T = THEMES[theme];
    const { tiles, deco } = buildTiles(T, theme);
    this.tiles = tiles; this.deco = deco; this.fg = buildBushes(T);
    this.water = []; this.braziers = [];
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
      if (isWater(x, y)) this.water.push([x, y, !isWater(x, y - 1)]);
      if (tile(x, y) === 'f') this.braziers.push([x, y]);
    }
  }

  setMap(i) {
    const theme = MAPS[i].theme, T = THEMES[theme];
    this.theme = theme; this.T = T;
    Object.assign(this, buildScenery(theme));
    this.waterCols = [css(T.water[0]), css(T.water[1])];
    this.dust = theme === 'norse' ? '#e8f0fa' : theme === 'rome' ? '#e6d0a0' : '#e8e2d2';
    this.letter = T.letter;
    this.weather = [];
    const n = theme === 'norse' ? 140 : theme === 'rome' ? 40 : 0;
    for (let i = 0; i < n; i++) this.weather.push({ x: Math.random() * W, y: Math.random() * H, s: 0.2 + Math.random() * 0.5, p: Math.random() * 6 });
    this.clouds = theme === 'greece' ? Array.from({ length: 6 }, (_, i) => ({ x: Math.random() * W, y: 18 + i * 22 + Math.random() * 10, s: 0.03 + Math.random() * 0.05, img: makeCloud(18 + Math.floor(Math.random() * 26), i) })) : [];
  }

  // Sky layers that move: clouds, aurora, twinkling stars.
  drawSky(g) {
    const t = this.t;
    g.drawImage(this.sky, 0, 0);
    if (this.theme === 'greece') {
      for (const c of this.clouds) { const x = Math.round(mod(c.x + t * c.s, W + 80) - 60); g.drawImage(c.img, x, Math.round(c.y)); }
    } else if (this.theme === 'norse') {
      g.globalCompositeOperation = 'lighter';
      for (let x = 0; x < W; x += 2) {
        const yc = 36 + Math.sin(x * 0.012 + t * 0.006) * 16 + Math.sin(x * 0.04 - t * 0.011) * 6;
        const k = (Math.sin(x * 0.021 + t * 0.017) + Math.sin(x * 0.057 - t * 0.009)) * 0.25 + 0.5;
        if (k < 0.2) continue;
        const len = 18 + k * 46;
        g.fillStyle = `rgba(60,230,160,${0.12 * k})`; g.fillRect(x, yc, 2, len);
        g.fillStyle = `rgba(90,255,190,${0.16 * k})`; g.fillRect(x, yc + len * 0.6, 2, len * 0.25);
        g.fillStyle = `rgba(80,140,255,${0.06 * k})`; g.fillRect(x, yc - 10, 2, 10);
      }
      g.globalCompositeOperation = 'source-over';
      for (let i = 0; i < 12; i++) { if (Math.sin(t * 0.05 + i * 7) > 0.6) { g.fillStyle = '#ffffff'; g.fillRect(Math.floor(hash(i, 1) * W), Math.floor(hash(2, i) ** 1.4 * 220), 1, 1); } }
    }
    g.drawImage(this.scene, 0, 0);
    if (this.theme === 'greece') { // sparkles on the sea
      g.fillStyle = '#e8f6ff';
      for (let i = 0; i < 26; i++) { const k = Math.floor(t / 9) + i * 31; if (hash(k, i) > 0.5) g.fillRect(Math.floor(hash(i, k) * W), 216 + Math.floor(hash(k, 3) * 60), 2, 1); }
    }
  }

  drawWeather(g) {
    const t = this.t;
    for (const w of this.weather) {
      if (this.theme === 'norse') { w.y += w.s; w.x += Math.sin(t * 0.02 + w.p) * 0.25 + 0.1; g.fillStyle = w.s > 0.5 ? '#ffffff' : '#c8d6ea'; }
      else { w.y += Math.sin(t * 0.01 + w.p) * 0.08; w.x += w.s * 0.4; g.fillStyle = (t + w.p * 40) % 120 < 60 ? '#fff0c0' : '#e8c890'; }
      w.x = mod(w.x, W); w.y = mod(w.y, H);
      g.fillRect(Math.round(w.x), Math.round(w.y), 1, 1);
    }
  }

  glow(g, x, y, r, a) {
    const c = this.T.glow;
    g.globalCompositeOperation = 'lighter';
    for (const [rr, aa] of [[r, a * 0.5], [r * 0.6, a]]) {
      g.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},${aa})`;
      const R = Math.round(rr);
      for (let dy = -R; dy <= R; dy++) { const w = Math.round(Math.sqrt(R * R - dy * dy)); g.fillRect(Math.round(x) - w, Math.round(y) + dy, w * 2 + 1, 1); }
    }
    g.globalCompositeOperation = 'source-over';
  }

  drawItem(it) {
    const g = this.g, wp = it.w === 'shield' ? null : WEAPON_ART[it.w];
    const img = it.w === 'shield' ? cached('shItem' + this.theme, () => makeSprite(SHIELD_ART[this.theme], '#8a7a66')) : wp && cached('w' + it.w, () => makeSprite(wp.art));
    if (!img) return;
    const c = it.w === 'shield' ? [3, 4] : wp.c;
    const r = rotate(img, it.a, c[0], c[1]);
    for (const [dx, dy] of wrapOffsets(it.x, it.y, 14)) {
      const X = Math.round(it.x + dx), Y = Math.round(it.y + dy);
      g.drawImage(r.img, X - r.o, Y - r.o);
      if (wp && wp.tip) {
        const tx = wp.tip[0] - c[0], ty = wp.tip[1] - c[1], co = Math.cos(it.a), si = Math.sin(it.a);
        const fx = X + Math.round(tx * co - ty * si), fy = Y + Math.round(tx * si + ty * co);
        flame(g, fx, fy, it.w === 'torch' ? 4 : 2, this.t, it.i);
        if (it.w === 'torch') this.glow(g, fx, fy - 2, 10, 0.05);
      }
      if (it.w === 'frost' && (this.t + it.i * 7) % 40 < 20) { g.fillStyle = '#ffffff'; g.fillRect(X, Y, 1, 1); }
    }
  }

  drawText(t) {
    const g = this.g, a = Math.min(1, t.l / 15);
    const x0 = Math.round(t.x - t.txt.length * 2), y0 = Math.round(t.y);
    g.globalAlpha = a;
    for (const pass of [0, 1]) {
      g.fillStyle = pass ? t.col : '#14110e';
      let x = x0 + (pass ? 0 : 1);
      for (const ch of t.txt) {
        const d = DIGITS[ch];
        if (d) for (let i = 0; i < 15; i++) if (d[i] === '1') g.fillRect(x + (i % 3), y0 + Math.floor(i / 3) + (pass ? 0 : 1), 1, 1);
        x += 4;
      }
    }
    g.globalAlpha = 1;
  }

  drawFire(g, keys) {
    const t = this.t;
    for (const k of keys) {
      const cx = k % COLS, cy = Math.floor(k / COLS), X = cx * TILE, Y = cy * TILE;
      const bush = isBush(cx, cy);
      for (let i = 0; i < 8; i++) {
        const n = Math.sin(t * 0.31 + i * 1.9 + cx * 3.1) + Math.sin(t * 0.17 + i * 0.7 + cy);
        const h = Math.max(1, Math.round((bush ? 8 : 5) + n * 2 - Math.abs(i - 3.5) * 0.6));
        for (let j = 0; j < h; j++) {
          const f = j / h;
          g.fillStyle = f > 0.8 ? '#fff3b0' : f > 0.5 ? '#ffc23a' : f > 0.2 ? '#ff7a1a' : '#d8401a';
          if (f > 0.8 && (i + j + t) % 3 === 0) continue;
          g.fillRect(X + i, Y + 8 - j - (bush ? 2 : 0), 1, 1);
        }
      }
      if (Math.random() < 0.08) this.particles.push({ x: X + Math.random() * 8, y: Y + 2, vx: (Math.random() - 0.5) * 0.3, vy: -0.4 - Math.random() * 0.5, l: 30, c: Math.random() < 0.5 ? '#ffc23a' : '#ff7a1a', gr: -0.005 });
      if (Math.random() < 0.03) this.particles.push({ x: X + Math.random() * 8, y: Y, vx: 0.1, vy: -0.3, l: 50, c: '#4a4440', gr: -0.002 });
      if ((cx + cy) % 2 === 0) this.glow(g, X + 4, Y + 4, 14, 0.035);
    }
  }

  drawWater(g) {
    const t = this.t, T = this.T, [a, b] = T.water;
    g.globalAlpha = T.waterA;
    g.fillStyle = css(a);
    for (const [x, y, top] of this.water) if (!top) g.fillRect(x * TILE, y * TILE, TILE, TILE);
    for (const [x, y, top] of this.water) {
      if (!top) continue;
      for (let i = 0; i < TILE; i++) {
        const X = x * TILE + i, s = Math.round(Math.sin(X * 0.35 + t * 0.07) * 0.8 + Math.sin(X * 0.13 - t * 0.04) * 0.7);
        g.fillStyle = css(a); g.fillRect(X, y * TILE + 1 + s, 1, TILE - 1 - s);
        g.globalAlpha = 0.9; g.fillStyle = css(b); g.fillRect(X, y * TILE + 1 + s, 1, 1); g.globalAlpha = T.waterA;
      }
    }
    g.globalAlpha = 1;
    g.fillStyle = css(b);
    for (let i = 0; i < this.water.length; i += 3) {
      const [x, y] = this.water[i], k = Math.floor(t / 12) + i;
      if (hash(k, i) > 0.85) g.fillRect(x * TILE + Math.floor(hash(i, k) * 7), y * TILE + 3 + Math.floor(hash(k, 1) * 4), 2, 1);
    }
  }

  // Health, shield and ammo above a player, with the ability badge beside them. No outlines.
  drawHud(g, p, isMe) {
    const cx = Math.round(p.x + PW / 2), top = Math.round(p.y) - 7;
    for (const [dx, dy] of wrapOffsets(p.x, p.y, 30)) {
      const bx = cx - 6 + dx, by = top + dy;
      g.fillStyle = 'rgba(30,14,16,0.7)'; g.fillRect(bx, by, 12, 2);
      g.fillStyle = p.hp > 50 ? '#5fd35a' : p.hp > 25 ? '#e8c23a' : '#e04848'; g.fillRect(bx, by, Math.ceil(12 * p.hp / MAX_HP), 2);
      if (p.sh > 0) { g.fillStyle = '#8cc0ff'; g.fillRect(bx, by - 2, Math.max(1, Math.ceil(12 * p.sh / MAX_SHIELD)), 1); }
      const wd = WEAPONS[p.w];
      if (wd && (wd.ranged) && p.am > 0) {
        g.fillStyle = '#f4cc6c';
        for (let i = 0; i < p.am; i++) g.fillRect(bx + 13 + (i % 3) * 2, by - 2 + Math.floor(i / 3) * 3, 1, 2);
      }
      this.drawBadge(g, p, bx - 10, by - 4);
      if (isMe) { g.fillStyle = '#ffffff'; g.fillRect(cx - 1 + dx, by - 6, 3, 1); g.fillRect(cx + dx, by - 5, 1, 1); }
    }
  }

  drawBadge(g, p, x, y) {
    const ab = ABILITY_ICONS[p.ch] || ABILITY_ICONS.knight, max = CHARACTERS[p.ch] ? CHARACTERS[p.ch].cd : 1;
    const frac = Math.max(0, Math.min(1, (p.cd || 0) / max)), ready = frac <= 0;
    const key = `${p.ch}:${ready ? 'r' : Math.round(frac * 24)}`;
    const img = cached('badge' + key, () => {
      const [c, gg] = canvas(9, 9);
      const glyph = hex(ab.col), dim = mix(glyph, [40, 36, 32], 0.55);
      for (let y = 0; y < 9; y++) for (let x = 0; x < 9; x++) {
        const dx = x - 4, dy = y - 4, d = dx * dx + dy * dy;
        if (d > 20) continue;
        // clockwise from 12 o'clock; the part still on cooldown is darkened
        const ang = mod(Math.atan2(dx, -dy) / (Math.PI * 2), 1);
        const pending = !ready && ang < Math.round(frac * 24) / 24;
        let col = d > 12 ? (ready ? glyph : [70, 64, 56]) : pending ? [22, 20, 18] : [46, 40, 34];
        const gx = x - 1, gy = y - 1, ch = gx >= 0 && gx < 7 && gy >= 0 && gy < 7 ? ab.art[gy][gx] : '.';
        if (ch !== '.') col = pending ? mix(dim, [0, 0, 0], 0.5) : ch === '+' ? mix(glyph, [255, 255, 255], 0.6) : ready ? glyph : dim;
        gg.fillStyle = css(col); gg.fillRect(x, y, 1, 1);
      }
      return c;
    });
    g.drawImage(img, x, y);
    if (ready && (this.t + p.c * 9) % 90 < 6) { g.globalAlpha = 0.6; g.fillStyle = '#ffffff'; g.fillRect(x + 2, y + 2, 5, 5); g.globalAlpha = 1; }
  }

  draw(view, myId) {
    this.t++;
    const g = this.g;
    if (this.mapKey !== mapIndex) { this.mapKey = mapIndex; this.setMap(mapIndex); this.tileKey = -1; }
    if (this.tileKey !== tileState.ver) { this.tileKey = tileState.ver; this.rebuild(this.theme); }
    g.setTransform(1, 0, 0, 1, 0, 0);
    if (this.shake > 0.3) {
      g.translate(Math.round((Math.random() - 0.5) * this.shake), Math.round((Math.random() - 0.5) * this.shake));
      this.shake *= 0.85;
    } else this.shake = 0;
    this.drawSky(g);
    g.drawImage(this.deco, 0, 0);
    g.drawImage(this.tiles, 0, 0);
    for (const [x, y] of this.braziers) {
      const X = x * TILE + 4, Y = y * TILE + (this.theme === 'norse' ? 6 : 3);
      flame(g, X, Y, 6, this.t, x * 7); flame(g, X - 2, Y, 3, this.t + 9, x); flame(g, X + 2, Y, 4, this.t + 4, y);
      this.glow(g, X, Y - 3, 20, 0.05);
      if (Math.random() < 0.15) this.particles.push({ x: X + (Math.random() - 0.5) * 4, y: Y - 6, vx: (Math.random() - 0.5) * 0.2, vy: -0.5, l: 30, c: '#ffc23a', gr: -0.004 });
    }
    if (view) {
      this.handleEvents(view.ev || []);
      for (const it of view.it || []) this.drawItem(it);

      const inBush = p => isBush(Math.floor((p.x + PW / 2) / TILE), Math.floor((p.y + PH / 2) / TILE));
      const hidden = p => p.i !== myId && p.s !== 'dead' && (p.hid || (inBush(p) && !BUSY.has(p.s) && !(p.inv > 10)));
      const players = view.p.filter(p => p.s !== 'wait' && !hidden(p))
        .sort((a, b) => (a.s === 'dead' ? -1 : 0) - (b.s === 'dead' ? -1 : 0));
      for (const p of players) this.drawPlayer(g, p, myId, inBush);
      this.drawFire(g, view.fi || []);
      this.drawWater(g);
      g.drawImage(this.fg, 0, 0);
      this.drawEffects(g);
      for (const p of players) if (p.s !== 'dead') this.drawHud(g, p, p.i === myId);
      this.texts = this.texts.filter(t => (t.l -= 1) > 0);
      for (const t of this.texts) { t.y -= 0.35; this.drawText(t); }
    } else {
      this.drawWater(g);
      g.drawImage(this.fg, 0, 0);
    }
    this.drawWeather(g);
    this.present();
  }

  drawPlayer(g, p, myId, inBush) {
    if (p.s !== 'dead' && p.inv > 4 && p.inv < 14 && Math.floor(p.inv / 3) % 2 && !p.fz) return;
    const t = this.t;
    if (p.rg && Math.random() < 0.5) this.particles.push({ x: p.x + Math.random() * PW, y: p.y + PH, vx: 0, vy: -0.6, l: 14, c: Math.random() < 0.5 ? '#ff4a3a' : '#ff9a4a', gr: 0 });
    if (p.s === 'dash') this.particles.push({ x: p.x + PW / 2 - p.f * 4, y: p.y + 4 + Math.random() * 10, vx: -p.f * 0.5, vy: 0, l: 10, c: COLORS[p.c], gr: 0 });
    if (p.bn && Math.random() < 0.7) this.particles.push({ x: p.x + Math.random() * PW, y: p.y + 4 + Math.random() * 10, vx: (Math.random() - 0.5) * 0.3, vy: -0.6 - Math.random() * 0.5, l: 14, c: ['#fff3b0', '#ffc23a', '#ff7a1a'][Math.floor(Math.random() * 3)], gr: -0.01 });
    const S = this.sctx;
    S.clearRect(0, 0, this.scratch.width, this.scratch.height);
    paintFigure(S, p, this.theme, t, OX, OY);
    // status tints: frozen solid, burning, raging, just hit
    let tint = null, ta = 0;
    if (p.fz) { tint = '#bfeaff'; ta = 0.6; }
    else if (p.s === 'stagger' && p.inv >= 14 && p.inv <= 18) { tint = '#ffffff'; ta = 0.85; }
    else if (p.bn && t % 8 < 4) { tint = '#ff8a3a'; ta = 0.3; }
    else if (p.rg) { tint = '#ff3a2a'; ta = 0.15 + Math.sin(t * 0.3) * 0.1; }
    if (tint) {
      S.globalCompositeOperation = 'source-atop'; S.globalAlpha = ta; S.fillStyle = tint;
      S.fillRect(0, 0, this.scratch.width, this.scratch.height);
      S.globalAlpha = 1; S.globalCompositeOperation = 'source-over';
    }
    if (p.fz) { // an ice crust around the frozen fighter
      S.fillStyle = 'rgba(216,246,255,0.55)'; S.fillRect(OX + 1, OY + 1, 10, 15);
      S.fillStyle = '#ffffff'; S.fillRect(OX + 2, OY + 2, 1, 3); S.fillRect(OX + 3, OY + 2, 2, 1); S.fillRect(OX + 9, OY + 10, 1, 4);
    }
    const ghost = p.i === myId && (p.hid || inBush(p));
    if (ghost) g.globalAlpha = 0.5;
    const X = Math.round(p.x), Y = Math.round(p.y);
    for (const [dx, dy] of wrapOffsets(p.x, p.y, 30)) {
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

  drawEffects(g) {
    this.particles = this.particles.filter(q => (q.l -= 1) > 0);
    for (const q of this.particles) {
      q.vy += q.gr; q.vx *= 0.98; q.x += q.vx; q.y += q.vy;
      g.fillStyle = q.c; g.fillRect(Math.round(mod(q.x, W)), Math.round(mod(q.y, H)), 1, 1);
    }
    this.rings = this.rings.filter(r => (r.r += 2.2) < r.max);
    for (const r of this.rings) {
      g.fillStyle = r.c; g.globalAlpha = 1 - r.r / r.max;
      for (let i = 0; i < r.n; i++) { const a = i / r.n * Math.PI * 2; g.fillRect(Math.round(r.x + Math.cos(a) * r.r), Math.round(r.y + Math.sin(a) * r.r), 1, 1); }
      g.globalAlpha = 1;
    }
    this.flashes = this.flashes.filter(f => (f.l -= 1) > 0);
    for (const f of this.flashes) {
      g.fillStyle = '#ffffff';
      const r = f.big ? f.l + 2 : f.l;
      g.fillRect(f.x - r, f.y, r * 2 + 1, 1); g.fillRect(f.x, f.y - r, 1, r * 2 + 1);
      if (f.big) this.glow(g, f.x, f.y, 26, 0.08 * f.l / 6);
    }
  }

  // Native buffer -> integer upscale (crisp) -> window (smooth, tiny factor). Margins show the
  // wrapped-around arena, dimmed, so the whole screen is used at any aspect ratio.
  present() {
    const L = this.layout, n = this.n, o = this.out;
    if (!this.up) return;
    this.upg.imageSmoothingEnabled = false;
    this.upg.drawImage(this.buf, 0, 0, W * n, H * n);
    const cw = this.canvas.width, ch = this.canvas.height, w = W * L.s, h = H * L.s;
    o.setTransform(1, 0, 0, 1, 0, 0);
    o.imageSmoothingEnabled = true; o.imageSmoothingQuality = 'high';
    if (L.x > 0.5 || L.y > 0.5) {
      for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) {
        if ((i && L.x < 0.5) || (j && L.y < 0.5) || (!i && !j)) continue;
        o.drawImage(this.up, L.x + i * w, L.y + j * h, w, h);
      }
      o.fillStyle = 'rgba(6,5,4,0.62)';
      if (L.x > 0.5) { o.fillRect(0, 0, Math.ceil(L.x), ch); o.fillRect(Math.floor(L.x + w), 0, cw, ch); }
      if (L.y > 0.5) { o.fillRect(Math.ceil(L.x), 0, Math.floor(w), Math.ceil(L.y)); o.fillRect(Math.ceil(L.x), Math.floor(L.y + h), Math.floor(w), ch); }
    }
    o.imageSmoothingEnabled = Math.abs(L.s - Math.round(L.s)) > 0.01;
    o.drawImage(this.up, Math.round(L.x), Math.round(L.y), Math.round(w), Math.round(h));
  }
}

function canvasPair(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.imageSmoothingEnabled = false; return [c, g]; }

function makeCloud(w, seed) {
  const h = Math.ceil(w / 3);
  const [c, g] = canvas(w + 4, h + 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const bump = Math.sin(x / w * Math.PI) * h * 0.9 + Math.sin(x * 0.6 + seed) * 1.5;
    const yy = h - y;
    if (yy > bump) continue;
    g.fillStyle = yy < 2 ? '#d6e6f2' : yy > bump - 2 ? '#ffffff' : '#f0f6fa';
    g.fillRect(x + 2, y + 2, 1, 1);
  }
  return c;
}
