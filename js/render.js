// Pixel-art renderer. Everything is drawn at native resolution (W x H game pixels) into an offscreen
// buffer, then scaled up to fill the window ("sharp bilinear": integer nearest-neighbour upscale, then a
// tiny smooth resample), so pixels stay square and crisp at any window size. Rotated sprites (weapons,
// shields) are rotated pixel by pixel instead of by the canvas, which would smear them.
import { TILE, W, H, COLS, ROWS, tile, isSolid, isSlope, isPlat, isBush, isWater, mod, wdelta, mapKey, mapTheme, BS, state as tileState } from './level.js';
import { COLORS, PW, PH, MAX_HP, MAX_SHIELD, CHARACTERS, WEAPONS, eruptAt } from './sim.js';
import { sfx } from './sfx.js';

// ---------------------------------------------------------------- palette & sprites
const PAL = {
  s: '#93ad78', S: '#64824e', e: '#2a2026', // s/S: rotting zombie flesh
  E: '#ff3b2f', m: '#3e4f30', q: '#7a1e1e', f: '#6e6a60', // glowing eye, sunken socket/mouth, dried blood, grimy rag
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

function makeSprite(grid, color = '#8a93a8', skin = null) {
  const [c, g] = canvas(Math.max(...grid.map(r => r.length)), grid.length);
  grid.forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch === '.' || ch === ' ') return;
    g.fillStyle = ch === 'c' ? color : ch === 'C' ? shade(color, 0.68) : ch === 'T' ? shade(color, 0.45) : (skin && skin[ch]) || PAL[ch];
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
// animated. c/C/T = team colour light/mid/dark. Everyone is undead: green rotting skin (s/S), a glowing
// eye (E), sunken sockets and gaping mouths (m/K, teeth n), dried blood (q) and torn, holed clothes.
const CLASSES = {
  knight: { sleeve: 'V', hand: 's', leg: 'V', boot: 'v', body: [
    '..c.c.......',
    '...cC.......',
    '....cVWWV...',
    '...VWWWVWV..',
    '...VWWWWVv..',
    '...VWVsmEs..',
    '...VVsssmn..',
    '....vVSSV...',
    '..WWVcKcVW..',
    '..VVvcnKcv..',
    '...vcqCccv..',
    '...lLHLLl...',
    '....cC.C....',
  ] },
  ranger: { sleeve: 'g', hand: 's', leg: 'G', boot: 'l', body: [
    '............',
    '.....GG.....',
    '....GggGG...',
    '...GggGgGG..',
    '...GgGsssG..',
    '...GgSmEsg..',
    '..cGgSsKn...',
    '..cGGgSq....',
    '.ncCgfggg...',
    '.lcClgLgg...',
    '.lcCgLg.g...',
    '..cClLHLl...',
    '..c..G.GG...',
  ] },
  brute: { sleeve: 's', hand: 's', leg: 's', boot: 'b', wide: true, body: [
    '.n..........',
    '.Nn......N..',
    '..NVVVVVN...',
    '...VWWVWV...',
    '...vssssss..',
    '...sSsmEss..',
    '...SzzKnzs..',
    '..bz.zzqz...',
    'bbBsnKnKss..',
    'bBsSnKnSqs..',
    '..sSsqsSs...',
    '..lcCcCcl...',
    '..bB.BbB....',
  ] },
  monk: { sleeve: 'c', hand: 's', robe: 'c', robeDark: 'C', boot: 'l', body: [
    '............',
    '............',
    '....SSnn....',
    '...SsKsKss..',
    '...Sssssss..',
    '...SSsmEss..',
    '...SSssKnK..',
    '....SSsKs...',
    '...cHcqcc...',
    '..cCcHc.cc..',
    '..cCccHcfc..',
    '..CTllllcC..',
    '..cC.cc.c...',
  ] },
  rogue: { sleeve: 'k', hand: 's', leg: 'k', boot: 'K', body: [
    '............',
    '....kkk.....',
    '...kKkkk....',
    '..kKkk.kk...',
    '..kKkkkkkk..',
    '..kKkksEsE..',
    '..kKcccKn...',
    'cc.KKcSs....',
    '.c.kKkqkk...',
    '...kKlk.k...',
    '...kKklkk...',
    '...lLHLLl...',
    '...kK.Kk....',
  ] },
  cleric: { sleeve: 'w', hand: 's', robe: 'w', robeDark: 'x', boot: 'l', body: [
    '......H.....',
    '....xwH.....',
    '....xcw.....',
    '...xwcww....',
    '...HhHhH....',
    '...SssmEs...',
    '...SssKn....',
    '...wSSqw....',
    '..xwcwqwc...',
    '..xwcHwqc...',
    '..xwcwwwc...',
    '..xwchHhc...',
    '..x.cw.wc...',
  ] },
};
CLASSES.pyro = { sleeve: 'c', hand: 's', robe: 'c', robeDark: 'C', boot: 'K', body: [
  '.....C......',
  '....cC......',
  '...cc.C.....',
  '..cccccC....',
  '..ccCsssc...',
  '..cCSsmEsS..',
  '..cCSsKnK...',
  '...CSzkz....',
  '..cCzcqcc...',
  '..cCccHcc...',
  '..cCc.cHc...',
  '..CTcccccC..',
  '..cC.cc.c...',
] };
CLASSES.valkyrie = { sleeve: 'V', hand: 's', leg: 'V', boot: 'l', body: [
  '............',
  'W...........',
  '.W..VWWV....',
  '.WWVWWVWV...',
  '..HVVVVVVV..',
  '..HhSsmEss..',
  '..HhSsKnKs..',
  '..H..SSss...',
  '..hHVcqcV...',
  '..h.VcCKVV..',
  '...VccqcCV..',
  '...lLHLLl...',
  '....cC.C....',
] };
CLASSES.trapper = { sleeve: 'b', hand: 's', leg: 'B', boot: 'l', body: [
  '............',
  '....Nn.N....',
  '...NnnnnN...',
  '...bBB.BBb..',
  '...bsssss...',
  '...SSssmEs..',
  '...SSssKnK..',
  '..cc.SsKs...',
  '.cCccbqbb...',
  '..CcbBLbb...',
  '...bb.bbb...',
  '...lLHLLl...',
  '...bB.Bb....',
] };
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
// Weapon skins per culture: the same shapes, re-coloured. Greek bronze, Roman steel, dark Norse iron
// on dark wood, glassy arcane crystal on violet wood.
const SKINS = {
  greece: { W: '#ffe7a8', V: '#e0a850', v: '#9a6424' },
  rome: {},
  norse: { W: '#c4c8d0', V: '#7c828e', v: '#40444e', L: '#5e4430', l: '#3a2818', b: '#4a3420', B: '#6e5236' },
  arcane: { W: '#f0fcff', V: '#a8e8f8', v: '#6a78e0', L: '#7a5a9a', l: '#4e3470', H: '#ffd86a', h: '#e0a030' },
  egypt: { W: '#fff0b8', V: '#e8b850', v: '#a07020', L: '#2fa8a8', l: '#1e6a70' },                       // gold with turquoise grips
  volcano: { W: '#ffb060', V: '#4a3a42', v: '#221a20', L: '#4a3030', l: '#2a1a1a', H: '#ff8a3a', h: '#c84a1a' }, // obsidian, glowing edge
  caves: { W: '#e0dcd4', V: '#948a80', v: '#5a524a', L: '#7a5638', l: '#4a3220' },                       // dwarven steel
};
const weaponSprite = (w, theme) => cached('w' + theme + w, () => makeSprite(WEAPON_ART[w].art, undefined, SKINS[theme]));
// Where a burning weapon's flame sits: the torch's own tip, otherwise the far end of the blade.
const tipOf = wp => wp.tip || [wp.art[0].length - 1, wp.g[1]];
// The magic staff (wood with a crystal head) and its bolt.
WEAPON_ART.staff = { g: [5, 1], c: [8, 1], art: ['............jIi.', 'LLLLLLLLLLLljIiW', '............jIi.'] };
WEAPON_ART.khopesh = { g: [1, 2], c: [5, 2], art: ['......WWWV.', '.....WVVVVv', 'llLVVV...Vv', '.........v.', '...........'] };
WEAPON_ART.pickaxe = { g: [2, 3], c: [6, 3], art: ['........vV..', '.........VW.', '.........VV.', 'lLLLLLLLLVVv', '.........VV.', '.........VW.', '........vV..'] };
WEAPON_ART.trap = { g: [3, 1], c: [3, 1], art: ['V.V.V.V', 'VVVVVVV', 'vvvvvvv'] };
WEAPON_ART.bolt = { g: [2, 1], c: [2, 1], art: ['.iIi.', 'iWWWi', '.iIi.'] };
// Greek amphora: terracotta with a black-figure band.
const AMPHORA = ['..pp..', '..pP..', '.pppP.', 'pkkkkP', 'pkukkP', '.pppP.', '..pP..', '.pppp.'];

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
  egypt: ['..hhh..', '.hwwwh.', 'hwwkwwd', 'hwkwwwd', 'hwwwkwd', 'hwkwwwd', 'hwwwkwd', '.hwwwd.', '..ddd..'],   // tall cowhide shield
  volcano: ['...V...', '.kKkKk.', 'kKzZzKk', 'VkZHZkV', 'kKzZzKk', 'kKkzkKk', '.kKkKk.', '..kKk..', '...V...'], // spiked black iron
  caves: ['.......', '..vVv..', '.vVWVv.', 'vVhHhVv', 'VWHHHWV', 'vVhHhVv', '.vVWVv.', '..vVv..', '.......'],   // riveted dwarven round
  arcane: ['.hhhhh.', 'hcccccd', 'hccWccd', 'hcWHWcd', 'hccWccd', '.hcccd.', '.hcccd.', '..hcd..', '...d...'], // a kite shield with a rune
};
const CRACKS = ['.......', '.......', '...e...', '....e..', '...e...', '..e....', '...e...', '.......', '.......'];

// Hand position and weapon angle at rest, facing right: [handX, handY, angle].
const REST = {
  fists: [8, 10, 0], xiphos: [8, 10, -1.1], gladius: [8, 10, -1.1], dory: [8, 10, -1.5708], trident: [8, 10, -1.5708],
  daneaxe: [8, 10, -1.9], handaxe: [8, 10, -1.3], hammer: [8, 10, -1.9], torch: [8, 10, -1.2], bow: [9, 9, 'aim'],
  jav: [8, 10, -1.5708], pilum: [8, 10, -1.5708], staff: [8, 10, -1.5708], khopesh: [8, 10, -1.1], pickaxe: [8, 10, -1.9], stone: [8, 10, 0], firepot: [8, 10, 0], frost: [8, 10, 0], boulder: [6, -3, 0],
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
  pyro: { col: '#ff8a3a', art: ['...#...', '..##...', '.###.#.', '.#####.', '#######', '.#####.', '..###..'] },
  valkyrie: { col: '#ffe08a', art: ['...#...', '...#...', '...#...', '#..#..#', '.#.#.#.', '..###..', '...#...'] },
  trapper: { col: '#d0a070', art: ['#.#.#.#', '#######', '.......', '.......', '#######', '#.#.#.#', '.......'] },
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
    bush: ['#1f2e16', '#3d5a26', '#5b7d34', '#86a64a', '#c2d97e'],
    water: [[40, 150, 200], [120, 210, 235]], waterA: 0.62,
    shadow: 'rgba(20,40,80,0.30)', glow: [255, 200, 120],
  },
  rome: {
    letter: '#3a2a1c',
    stone: ['#dcc49c', '#d3ba90', '#e3cca6'], fleck: '#c9ad82', vein: '#c4a67a', lit: '#f0dcb4', dark: '#ad8f66',
    top: ['#f3e2b8', '#d9c18f'], under: ['#a88a62', '#8e7250'], brick: ['#b05a3c', '#94462e', '#c46a48'],
    plat: ['#c4905a', '#9c6a3c', '#7a5030', '#5a3a22'], bolt: '#3a383e',
    col: ['#ecd6ae', '#d6bc90', '#bea078', '#a08260'], banner: ['#b0282a', '#80181c', '#f0c050'],
    bush: ['#16260f', '#2c4a1e', '#42682a', '#66903c', '#a6c464'],
    water: [[60, 120, 150], [140, 190, 200]], waterA: 0.6,
    shadow: 'rgba(80,40,10,0.28)', glow: [255, 190, 110],
  },
  norse: {
    letter: '#08101c',
    stone: ['#4b5668', '#444e5f', '#535f72'], fleck: '#5e6a7e', vein: '#3a4352', lit: '#64718a', dark: '#323a48',
    top: ['#f4f8fd', '#d6e2f0'], under: ['#2c3441', '#252c37'], icicle: ['#d8f4ff', '#9fd8f2'],
    plat: ['#8a6040', '#6e4a2e', '#563820', '#3e2816'], ring: '#c49a62',
    col: ['#7a5636', '#5e4028', '#4a3220', '#e0b060'],
    bush: ['#0a1a14', '#16382c', '#22503c', '#33694b', '#eef4fb'],
    water: [[20, 60, 100], [110, 170, 210]], waterA: 0.7,
    shadow: 'rgba(0,5,15,0.40)', glow: [255, 170, 90],
  },
  arcane: { // dusky violet rock, glowing moss, crystal columns, enchanted water
    letter: '#120e24',
    stone: ['#4e4a66', '#48445e', '#56526e'], fleck: '#6a6688', vein: '#3e3a54', lit: '#7a76a0', dark: '#34304a',
    top: ['#9af0d0', '#4fc0a0'], under: ['#2e2a40', '#262236'], grass: ['#5fe0b0', '#38a888'], flower: '#ffd86a',
    plat: ['#b89060', '#8a6a40', '#6a4c2c', '#4a3420'],
    col: ['#e4dcff', '#bcb0f0', '#9488d0', '#6a5eaa'],
    bush: ['#141a2e', '#1e3a4a', '#2a5a5e', '#3e8a7a', '#b8f8e0'],
    water: [[90, 70, 200], [170, 150, 255]], waterA: 0.6,
    shadow: 'rgba(20,10,40,0.38)', glow: [180, 140, 255],
  },
};
THEMES.egypt = { // warm sandstone, turquoise oasis
  letter: '#3a2410',
  stone: ['#e2b878', '#d9ae6e', '#e8c084'], fleck: '#c89a5a', vein: '#c08e50', lit: '#f4d49c', dark: '#b08048',
  top: ['#f6deac', '#e4c48c'], under: ['#a87c48', '#8e6638'], sand: ['#e8c890', '#d4ae70', '#f6e0b0', '#b88c50'],
  plat: ['#d8b070', '#b08848', '#8a6430', '#6a4820'],
  col: ['#f0d8a8', '#d8b880', '#bc9860', '#9a7a48'],
  bush: ['#1c2a10', '#3a5a20', '#5a8030', '#8cac48', '#d8e090'],
  water: [[40, 150, 160], [130, 225, 215]], waterA: 0.62,
  shadow: 'rgba(90,50,10,0.30)', glow: [255, 200, 120],
};
THEMES.volcano = { // black basalt with glowing cracks, lava instead of water
  letter: '#1a0806',
  stone: ['#3a3236', '#342c30', '#40383c'], fleck: '#52484c', vein: '#ff6a20', lit: '#5e5458', dark: '#221c20',
  top: ['#6a5a58', '#4a3e3e'], under: ['#241c1e', '#1a1416'],
  plat: ['#5a4a48', '#423634', '#2e2424', '#1e1818'],
  col: ['#5a4e50', '#4a3e40', '#3a3032', '#2a2224'],
  bush: ['#100a08', '#2a2018', '#3e3020', '#5a4628', '#ff9a40'],
  water: [[240, 80, 16], [255, 214, 100]], waterA: 0.97,
  shadow: 'rgba(0,0,0,0.45)', glow: [255, 140, 60],
};
THEMES.caves = { // dark rock, timbered tunnels, an underground lake
  letter: '#06060c',
  stone: ['#4a4440', '#433d3a', '#514a46'], fleck: '#5e5650', vein: '#6a5e8a', lit: '#6a625c', dark: '#2e2a28',
  top: ['#6e665e', '#57504a'], under: ['#2a2624', '#221e1c'],
  plat: ['#8a6440', '#6e4c2e', '#563a22', '#3e2816'], ring: '#a0805a',
  col: ['#7a5636', '#5e4028', '#4a3220', '#a0805a'],
  bush: ['#0a120e', '#1a2a24', '#264036', '#3a5e4a', '#9ae0c0'],
  water: [[30, 60, 90], [90, 150, 190]], waterA: 0.7,
  shadow: 'rgba(0,0,0,0.4)', glow: [255, 170, 90],
};
const CRATER = [330, 150]; // the volcano's crater in the background
const CRYSTAL_COLS = [['#7ff0f0', '#c8ffff', '#3aa8c0'], ['#d090ff', '#f0d0ff', '#8a50c8']];
// Teleporter colours, in cycle order 1 -> 2 -> 3.
const PORTAL_COLS = ['#5ff0d0', '#ffb84a', '#e070ff'];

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

// ---------------------------------------------------------------- day and night
// One full day lasts DAY_TICKS game ticks and runs off the host's clock, so everyone sees the same time.
// The phase goes 0 (sunrise) -> 0.25 (noon) -> 0.5 (sunset) -> 0.75 (midnight).
export const DAY_TICKS = 60 * 240;
const HORIZON = { greece: 214, rome: 236, norse: 250, arcane: 232, egypt: 238, volcano: 228, caves: 200 };
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function daylight(ph) {
  const e = Math.sin(ph * Math.PI * 2);           // height of the sun
  const day = smooth(-0.12, 0.22, e);
  return { e, day, night: 1 - day, dusk: Math.max(0, 1 - Math.abs(e) / 0.3) };
}
function disc(g, x, y, r) {
  for (let dy = -r; dy <= r; dy++) { const w = Math.round(Math.sqrt(r * r - dy * dy)); g.fillRect(Math.round(x) - w, Math.round(y) + dy, w * 2 + 1, 1); }
}
// Sun by day, moon by night, each on an arc from one side of the sky to the other.
function drawCelestial(g, theme, ph) {
  const hz = HORIZON[theme], L = daylight(ph), sunUp = ph < 0.5, u = sunUp ? ph * 2 : (ph - 0.5) * 2;
  const x = 40 + u * (W - 80), y = hz + 6 - Math.sin(Math.PI * u) * (hz - 34);
  if (sunUp) {
    const warm = L.dusk;
    g.globalAlpha = 0.25; g.fillStyle = css(mix([255, 236, 170], [255, 150, 90], warm)); disc(g, x, y, 18);
    g.globalAlpha = 0.45; disc(g, x, y, 14);
    g.globalAlpha = 1; g.fillStyle = css(mix([255, 250, 226], [255, 196, 120], warm)); disc(g, x, y, 11);
  } else {
    g.globalAlpha = 0.18; g.fillStyle = '#c8d4f0'; disc(g, x, y, 14);
    g.globalAlpha = 1; g.fillStyle = '#e8ecf8'; disc(g, x, y, 9);
    g.fillStyle = '#c4cadc'; g.fillRect(Math.round(x) - 4, Math.round(y) - 3, 2, 2); g.fillRect(Math.round(x) + 2, Math.round(y) + 2, 3, 2); g.fillRect(Math.round(x) - 1, Math.round(y) + 4, 1, 1);
  }
  g.globalAlpha = 1;
}
const STARS = Array.from({ length: 150 }, (_, i) => [Math.floor(hash(i, 1) * W), Math.floor(hash(2, i) ** 1.4 * 200), hash(i, i)]);

// Sky (opaque) and scenery (transparent where the sky shows through) for a theme.
function buildScenery(theme) {
  const sky = painter(W, H), sc = painter(W, H);
  if (theme === 'greece') {
    sky.grad(['#1a4b94', '#2a66b6', '#4a8ad0', '#7cb4e2', '#b6daee', '#e4f2f4'], 0, 214);
    const sea = (x, y) => mix([84, 150, 206], [22, 74, 132], Math.min(1, (y - 214) / 146 * 1.3));
    sc.ridge(x => 214, (x, y) => (hash(x >> 2, y) > 0.93 && (y & 1) ? [150, 200, 236] : sea(x, y)));
    // hazy islands with a little temple
    sc.ridge(x => 214 - Math.max(0, 16 - Math.abs(x - 110) * 0.28 + wave(x, [0.11, 2, 0])), [126, 160, 196], 215, 40, 190);
    const isle = x => 214 - Math.max(0, 22 - Math.abs(x - 470) * 0.22 + wave(x, [0.09, 2, 1]));
    sc.ridge(isle, [112, 148, 188], 215, 360, 590);
    // the temple stands on the island: put its floor at the hilltop under it and fill the ground below
    let floor = 999; for (let x = 449; x < 476; x++) floor = Math.min(floor, Math.round(isle(x)));
    const dy = floor - 194, stone = [150, 180, 210];
    for (let x = 447; x < 478; x++) for (let y = floor + 1; y <= Math.round(isle(x)) + 1; y++) sc.set(x, y, [112, 148, 188]);
    for (let i = 0; i < 6; i++) for (let y = 186; y < 194; y++) sc.set(452 + i * 4, y + dy, stone);
    for (let x = 449; x < 476; x++) { sc.set(x, 185 + dy, stone); sc.set(x, 194 + dy, stone); if (Math.abs(x - 462) < 13 - (x < 462 ? 462 - x : x - 462) / 2) sc.set(x, 182 + dy + Math.abs(x - 462) / 4.5, stone); }
    for (let x = 451; x < 474; x++) for (let y = 182 + Math.round(Math.abs(x - 462) / 4); y < 185; y++) sc.set(x, y + dy, stone);
    // coastal hills with cypresses and olive trees
    const hill = (x0, x1, base, amp) => sc.ridge(x => base - amp * Math.sin(Math.PI * (x - x0) / (x1 - x0)) + wave(x, [0.07, 2, 0.5]),
      (x, y, top) => y - top < 2 ? [176, 186, 110] : hash(x, y) > 0.9 ? [122, 140, 72] : [138, 152, 86], H, x0, x1);
    hill(-40, 240, 300, 70); hill(400, 680, 300, 70);
    for (const [x, h] of [[30, 34], [44, 28], [176, 30], [606, 34], [592, 26], [470, 30]]) cypress(sc, x, 262 + (x % 7), h, [40, 70, 40], [58, 92, 52]);
    for (const x of [70, 100, 140, 520, 556]) roundTree(sc, x, 268 + (x % 5), 5, [104, 128, 72], [140, 160, 100], [90, 70, 50]);
  } else if (theme === 'rome') {
    sky.grad(['#2a5e92', '#4a84b2', '#86b0c8', '#b8d0d8', '#e4e0c4'], 0, 236);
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
    // the ends aren't cut off straight: the left end is the famous ruined, stepped-down wall,
    // the right end curves away out of sight
    const ruin = x => {
      const e = hw - Math.abs(x - cx);
      if (x < cx) return e < 46 ? (Math.floor((46 - e) / 9) + 1) * 12 + Math.round(hash(x >> 2, 7) * 3) : 0;
      return e < 16 ? Math.round((16 - e) ** 2 / 5) : 0;
    };
    for (let x = cx - hw; x <= cx + hw; x++) {
      const t0 = Math.round(top(x)), cut = t0 + ruin(x);
      for (let y = cut; y < 300; y++) {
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
        if (y < cut + 2 && ruin(x) > 0) col = y === cut ? [236, 206, 162] : [196, 158, 116]; // the broken top edge catches the light
        sc.set(x, y, mix(col, [236, 196, 140], edge * edge * 0.35));
      }
    }
    for (let i = -5; i <= 5; i++) { const x = cx + i * 40; if (ruin(x)) continue; for (let y = Math.round(top(x)) - 10; y < Math.round(top(x)); y++) sc.set(x, y, [120, 90, 60]); }
    sc.ridge(x => 296 + wave(x, [0.05, 2, 0]), (x, y, t) => y - t < 2 ? [240, 214, 160] : hash(x, y) > 0.9 ? [200, 170, 120] : [222, 192, 140]);
    for (const [x, h] of [[24, 40], [40, 30], [210, 34], [432, 36], [600, 42], [616, 30]]) cypress(sc, x, 298, h, [52, 66, 40], [74, 90, 56]);
    for (const x of [90, 556]) { for (let y = 270; y < 298; y++) sc.set(x, y, [90, 66, 44]); for (let j = -14; j <= 14; j++) for (let y = 0; y < 7 - Math.abs(j) / 3; y++) sc.set(x + j, 268 + y - (7 - Math.abs(j) / 3), y < 2 ? [92, 112, 60] : [66, 84, 44]); }
  } else if (theme === 'arcane') {
    sky.grad(['#1a1440', '#2e2466', '#4a3a8a', '#6a5aa8', '#9a8ac0', '#d4c4e4'], 0, 232);
    // far jagged peaks
    sc.ridge(x => 232 - 60 * Math.abs(Math.sin(x * 0.011 + 1)) - wave(x, [0.05, 10, 0], [0.17, 3, 2]), (x, y, t) => y - t < 3 ? [150, 130, 200] : [84, 70, 140]);
    // floating islands with crystals on them
    const island = (cx, cy, w) => {
      for (let x = cx - w; x <= cx + w; x++) {
        const d = Math.abs(x - cx), top = cy - Math.round(wave(x, [0.3, 1, cx])), bot = cy + Math.round((w - d) * 0.9);
        for (let y = top; y <= bot; y++) sc.set(x, y, y - top < 2 ? [120, 220, 180] : hash(x, y) > 0.85 ? [70, 58, 110] : [94, 80, 140]);
      }
    };
    const crystal = (x, base, h, c) => { for (let k = 0; k < h; k++) { const hw = Math.round((1 - Math.abs(k / h * 2 - 1.2) / 1.2) * 2); for (let i = -hw; i <= hw; i++) sc.set(x + i, base - k, i < 0 ? c : mix(c, [255, 255, 255], 0.4)); } };
    island(120, 120, 22); crystal(114, 118, 12, [120, 230, 240]); crystal(126, 118, 8, [200, 140, 255]);
    island(300, 80, 14); crystal(300, 78, 10, [255, 200, 120]);
    island(520, 140, 28);
    // a wizard's tower on the big island, with lit windows
    for (let y = 70; y < 140; y++) for (let x = 512; x < 526; x++) sc.set(x, y, (x === 518 || x === 519) && (y % 18 > 8 && y % 18 < 13) ? [255, 210, 120] : x < 515 ? [72, 60, 110] : [92, 78, 136]);
    for (let k = 0; k < 22; k++) for (let x = 519 - Math.round(k * 0.45) - 1; x <= 519 + Math.round(k * 0.45); x++) sc.set(x, 48 + k, k < 2 ? [200, 120, 255] : [110, 70, 170]);
    island(610, 100, 10);
    // near hills with glowing crystal shards
    sc.ridge(x => 262 + wave(x, [0.025, 10, 1], [0.08, 3, 0]), (x, y, t) => y - t < 2 ? [110, 210, 170] : [44, 38, 80]);
    for (let x = 12; x < W; x += 30 + Math.floor(hash(x, 3) * 40)) crystal(x, 268 + Math.round(wave(x, [0.025, 10, 1])), 8 + Math.floor(hash(x, 9) * 12), hash(x, 1) > 0.5 ? [110, 230, 230] : [200, 130, 255]);
    sc.ridge(x => 292 + wave(x, [0.04, 4, 2]), (x, y, t) => y - t < 2 ? [90, 190, 150] : [30, 26, 58]);
  } else if (theme === 'egypt') {
    sky.grad(['#2a6cb0', '#4a90cc', '#86b8dc', '#c8dce0', '#f2e4c0'], 0, 238);
    sc.ridge(x => 234 + wave(x, [0.012, 8, 0], [0.04, 3, 1]), (x, y, t) => y - t < 2 ? [240, 216, 168] : [226, 194, 140]);
    // pyramids in the haze, lit from the left, gold capstones
    const pyr = (cx, base, h) => {
      for (let y = 0; y < h; y++) { const w = Math.round(y * 1.05); for (let x = cx - w; x <= cx + w; x++) sc.set(x, base - h + y, y < 3 ? [255, 222, 130] : x < cx ? [236, 204, 148] : [196, 160, 108]); }
    };
    pyr(150, 236, 60); pyr(236, 236, 40); pyr(500, 236, 88);
    for (let y = 186; y < 236; y++) for (let x = 382; x < 387; x++) sc.set(x, y, x < 384 ? [236, 206, 150] : [196, 160, 110]); // an obelisk
    for (let k = 0; k < 4; k++) for (let x = 382 + k; x < 387 - k; x++) sc.set(x, 182 + k, [255, 222, 130]);
    sc.ridge(x => 270 + wave(x, [0.018, 9, 2], [0.05, 3, 0]), (x, y, t) => y - t < 2 ? [244, 214, 160] : (y - t) % 9 === 4 && hash(x >> 3, y) > 0.4 ? [212, 172, 110] : [228, 188, 126]);
    const palm = (x, base, h) => {
      for (let k = 0; k < h; k++) { const px = x + Math.round(Math.sin(k / h * 1.3) * 3); sc.set(px, base - k, k % 3 ? [130, 92, 54] : [100, 70, 40]); sc.set(px + 1, base - k, [110, 78, 44]); }
      const tx = x + Math.round(Math.sin(1.3) * 3), ty = base - h;
      for (const [dir, len, lift] of [[-1, 10, 0], [1, 10, 0], [-1, 7, 3], [1, 7, 3], [-1, 5, -2], [1, 6, -2]]) for (let i = 0; i < len; i++) {
        const yy = ty - lift + Math.round(i * i * 0.07) - (lift > 0 ? Math.round(i * 0.3) : 0);
        sc.set(tx + dir * i, yy, i > len - 3 ? [96, 140, 60] : [64, 110, 46]); sc.set(tx + dir * i, yy + 1, [44, 84, 36]);
      }
    };
    for (const [x, h] of [[44, 30], [70, 24], [560, 32], [596, 26], [612, 20]]) palm(x, 282 + (x % 5), h);
    sc.ridge(x => 300 + wave(x, [0.03, 4, 1]), (x, y, t) => y - t < 2 ? [236, 200, 140] : [214, 174, 112]);
  } else if (theme === 'volcano') {
    sky.grad(['#1a0a0a', '#3a1410', '#6a2416', '#a8401e', '#d8783a', '#e8a060'], 0, 228);
    // the plume of smoke over the crater
    for (let i = 0; i < 46; i++) sc.disc(CRATER[0] + wave(i, [0.3, 6, 0]) + i * 1.2, CRATER[1] - i * 3, 6 + i * 0.7, i < 4 ? [120, 60, 40] : [52, 38, 40], 0.75);
    sc.ridge(x => 228 - 34 * Math.abs(Math.sin(x * 0.012 + 0.6)) - wave(x, [0.06, 6, 0], [0.2, 2, 1]), (x, y, t) => y - t < 2 ? [110, 60, 50] : [70, 40, 38]);
    // the volcano, with lava running down from the crater
    const [cx, cy] = CRATER;
    sc.ridge(x => Math.max(cy, cy + (Math.abs(x - cx) - 16) * 0.5) + wave(x, [0.2, 1, 0]), (x, y, t) => {
      const lava = Math.abs(x - (cx + 10 + Math.sin(y * 0.07) * 5 + (y - cy) * 0.35)) < 1.2 || Math.abs(x - (cx - 14 + Math.sin(y * 0.09 + 1) * 4 - (y - cy) * 0.25)) < 1 && y < 230;
      if (lava) return y - cy < 40 ? [255, 170, 60] : [230, 90, 30];
      if (y === Math.round(cy) && Math.abs(x - cx) < 16) return [255, 190, 80];
      return y - t < 2 ? [92, 64, 60] : x < cx ? [62, 46, 48] : [48, 36, 38];
    }, H, cx - 260, cx + 260);
    for (let x = cx - 15; x <= cx + 15; x++) for (let y = cy - 2; y < cy; y++) if (hash(x, y) > 0.3) sc.set(x, y, [255, 140, 50]);
    sc.ridge(x => 272 + wave(x, [0.03, 8, 1], [0.11, 3, 0]), (x, y, t) => y - t < 2 ? [96, 62, 56] : hash(x, y) > 0.97 ? [200, 70, 30] : [40, 28, 30]);
    sc.ridge(x => 300 + wave(x, [0.05, 4, 2]), (x, y, t) => y - t < 1 ? [70, 46, 42] : [26, 18, 20]);
  } else if (theme === 'caves') {
    sky.grad(['#0c0a10', '#16131c', '#1e1a24', '#221e2a', '#1a1620'], 0, H);
    const rock = (x, y, top) => (y - top < 2 ? [46, 40, 50] : hash(x >> 1, y >> 1) > 0.94 ? [38, 34, 42] : [28, 25, 32]);
    // far wall: hanging stalactites and stalagmites rising
    for (let x = 0; x < W; x += 6 + Math.floor(hash(x, 4) * 14)) {
      const len = 20 + Math.floor(hash(x, 8) * 70), w = 3 + Math.floor(hash(x, 2) * 5);
      for (let y = 0; y < len; y++) { const hw = Math.round(w * (1 - y / len)); for (let i = -hw; i <= hw; i++) sc.set(x + i, y, i < 0 ? [30, 27, 34] : [24, 21, 28]); }
    }
    sc.ridge(x => 250 + wave(x, [0.02, 14, 0], [0.09, 4, 1]), rock);
    for (let x = 10; x < W; x += 10 + Math.floor(hash(x, 6) * 26)) {
      const len = 10 + Math.floor(hash(x, 9) * 40), w = 2 + Math.floor(hash(x, 3) * 4), base = 252 + Math.round(wave(x, [0.02, 14, 0]));
      for (let y = 0; y < len; y++) { const hw = Math.round(w * (y / len)); for (let i = -hw; i <= hw; i++) sc.set(x + i, base - len + y, i < 0 ? [40, 35, 44] : [30, 27, 34]); }
    }
    // great rock columns joining floor and roof
    for (const [cx, w] of [[110, 14], [470, 20]]) for (let y = 0; y < H; y++) {
      const hw = Math.round(w * (0.55 + 0.45 * Math.abs(y / H * 2 - 1)) + wave(y, [0.2, 1.5, cx]));
      for (let i = -hw; i <= hw; i++) sc.set(cx + i, y, i < -hw + 2 ? [52, 46, 56] : [34, 30, 38]);
    }
    // old mine timbering in the back
    for (let x = 230; x < 350; x++) { sc.set(x, 214, [70, 50, 34]); sc.set(x, 215, [52, 36, 24]); }
    for (const x of [234, 290, 346]) for (let y = 216; y < 262; y++) { sc.set(x, y, [70, 50, 34]); sc.set(x + 1, y, [52, 36, 24]); }
    // glowing crystals in the far wall
    const crystal = (x, base, h, c) => { for (let k = 0; k < h; k++) { const hw = Math.round((1 - k / h) * 2); for (let i = -hw; i <= hw; i++) sc.set(x + i, base - k, i < 0 ? c : mix(c, [255, 255, 255], 0.35)); } };
    for (let x = 30; x < W; x += 50 + Math.floor(hash(x, 5) * 60)) crystal(x, 256 + Math.round(wave(x, [0.02, 14, 0])), 6 + Math.floor(hash(x, 7) * 10), hash(x, 1) > 0.5 ? [80, 200, 210] : [150, 100, 210]);
    sc.ridge(x => 292 + wave(x, [0.04, 5, 2]), (x, y, t) => (y - t < 2 ? [40, 36, 44] : [20, 18, 24]));
    const sk = sky.done(), scene = sc.done();
    return { sky: sk, skyDusk: sk, skyNight: sk, scene };
  } else { // norse
    sky.grad(['#3a5f8c', '#5a82ad', '#86a8c8', '#b4cade', '#d8e4ee'], 0, 250);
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
  // the same sky at dusk and at night, cross-faded over the day sky as the day goes by
  const hz = HORIZON[theme], dusk = painter(W, H), night = painter(W, H);
  dusk.grad(['#1e2a5a', '#4a3a72', '#a04a6a', '#e0704a', '#f4a860', '#f8d090'], 0, hz);
  night.grad(['#03060e', '#081226', '#0f2140', '#183352', '#22445f'], 0, hz);
  return { sky: sky.done(), skyDusk: dusk.done(), skyNight: night.done(), scene: sc.done() };
}

// Tiles, shadows and decorations (columns, braziers) for the current state of the map.
// Cells that get a back wall drawn behind them: interiors and tunnels ('b'), plus the ladders,
// columns, braziers and water inside them (a ladder in a shaft through rock counts too).
function wantsBack(tx, ty) {
  const t = tile(tx, ty), back = (x, y) => tile(x, y) === 'b';
  if (t === 'b') return true;
  if (t === '~') { let y = ty; while (tile(tx, y) === '~' && y > ty - ROWS) y--; return back(tx, y) || back(tx - 1, ty) || back(tx + 1, ty); }
  if (t === 'H' || t === '|' || t === 'f') return back(tx - 1, ty) || back(tx + 1, ty) || (t === 'H' && isSolid(tx - 1, ty) && isSolid(tx + 1, ty));
  return false;
}
const DEEP = { greece: [70, 48, 28], rome: [80, 44, 22], norse: [8, 14, 30], arcane: [18, 14, 32], egypt: [110, 60, 20], volcano: [10, 4, 4], caves: [6, 6, 12] };

function buildTiles(T, theme) {
  const [tc, g] = canvas(W, H), [dc, dg] = canvas(W, H), [sc, sg] = canvas(W, H), [wc, wg] = canvas(W, H);
  const px = (gg, x, y, w, h, col) => { gg.fillStyle = col; gg.fillRect(x, y, w, h); };
  const solid = (x, y) => (isSolid(x, y) && tile(x, y) !== 'I') || isSlope(x, y);
  const covered = (x, y) => isSolid(x, y) || isSlope(x, y);
  for (let ty = 0; ty < ROWS; ty++) for (let tx = 0; tx < COLS; tx++) {
    const X = tx * TILE, Y = ty * TILE, t = tile(tx, ty);
    if (wantsBack(tx, ty)) {
      if (theme === 'norse' || theme === 'caves') { // plank wall / mine timbering
        px(wg, X, Y, 8, 8, '#3e2a1a'); px(wg, X + 3, Y, 1, 8, '#2e1f13'); px(wg, X + 7, Y, 1, 8, '#2e1f13');
        if (hash(tx, ty) > 0.8) px(wg, X + 5, Y + 3, 1, 1, '#2a1c10');
      } else { // dressed stone, darker than the outside
        const base = shade(T.stone[0], theme === 'rome' ? 0.5 : 0.58), line = shade(T.stone[0], theme === 'rome' ? 0.4 : 0.47);
        px(wg, X, Y, 8, 8, base); px(wg, X, Y + 3, 8, 1, line); px(wg, X, Y + 7, 8, 1, line);
        px(wg, X + ((tx + ty) & 1 ? 2 : 6), Y, 1, 3, line); px(wg, X + ((tx + ty) & 1 ? 6 : 2), Y + 4, 1, 3, line);
      }
    }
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
      let depth = 0; while (depth < 6 && solid(tx, ty - depth - 1)) depth++;
      if (depth >= 2) { const D = DEEP[theme]; px(g, X, Y, 8, 8, `rgba(${D[0]},${D[1]},${D[2]},${Math.min(0.55, (depth - 1) * 0.11)})`); }
      if (!solid(tx - 1, ty)) px(g, X, Y, 1, 8, T.lit);
      if (!solid(tx + 1, ty)) px(g, X + 7, Y, 1, 8, T.dark);
      if (!covered(tx, ty - 1)) {
        px(g, X, Y, 8, 1, T.top[0]); px(g, X, Y + 1, 8, 1, T.top[1]);
        if (theme === 'greece' && tile(tx, ty - 1) !== '~') {
          for (let i = 0; i < 8; i++) if (hash(X + i, Y) > 0.72) { px(g, X + i, Y - 1, 1, 1, T.grass[hash(i, X) > 0.5 ? 0 : 1]); if (hash(X + i, Y + 9) > 0.92) px(g, X + i, Y - 2, 1, 1, T.flower); }
        } else if (theme === 'volcano') { // embers glowing in the cinders
          for (let i = 0; i < 8; i++) if (hash(X + i, Y + 4) > 0.9) px(g, X + i, Y + 1, 1, 1, '#ff7a2a');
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
    } else if (t === '/' || t === BS) { // a 45-degree slope: earth under the diagonal, a surface band along it
      const wet = isWater(tx, ty - 1) || isWater(tx - 1, ty) || isWater(tx + 1, ty);
      for (let i = 0; i < 8; i++) {
        const top = t === '/' ? 7 - i : i; // first filled pixel row in this column
        for (let j = top; j < 8; j++) {
          const d = j - top;
          let col = T.stone[Math.floor(hash(X + i, Y + j) * 3)];
          if (hash(X + i, Y + j + 5) > 0.93) col = T.fleck;
          if (d === 0) col = T.top[0]; else if (d === 1) col = T.top[1];
          px(g, X + i, Y + j, 1, 1, col);
        }
        if (wet) continue;
        if (theme === 'greece' && hash(X + i, Y) > 0.6) px(g, X + i, Y + top - 1, 1, 1, T.grass[hash(i, X) > 0.5 ? 0 : 1]);
        if (theme === 'norse' && hash(X + i, Y + 2) > 0.5) px(g, X + i, Y + top - 1, 1, 1, T.top[0]);
      }
    } else if (t === 'a') {
      g.drawImage(cached('amphora', () => makeSprite(AMPHORA)), X + 1, Y);
    } else if (t === 'c') { // a cluster of glowing crystals
      const C = CRYSTAL_COLS[Math.floor(hash(tx, ty) * 2)];
      for (const [cx, h] of [[2, 4], [4, 7], [6, 3]]) for (let k = 0; k < h; k++) { const hw = k < h - 1 ? 1 : 0; for (let i = -hw; i <= hw; i++) px(dg, X + cx + i, Y + 7 - k, 1, 1, i < 0 ? C[1] : i > 0 ? C[2] : C[0]); }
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
      if (theme === 'norse' || theme === 'caves') { // carved wooden post / pit prop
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
    } else if (t === 'H') { // ladder: two rails and rungs
      const [rail, rung] = theme === 'greece' ? ['#8e5e34', '#b0804a'] : [T.plat[1], T.plat[0]];
      px(dg, X + 1, Y, 1, 8, rail); px(dg, X + 6, Y, 1, 8, rail);
      px(dg, X + 2, Y + 7, 1, 1, '#00000040');
      for (let k = 1; k < 8; k += 3) px(dg, X + 2, Y + k, 4, 1, rung);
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
  bg.globalCompositeOperation = 'destination-over'; bg.drawImage(wc, 0, 0); // back walls behind the shadows
  bg.globalCompositeOperation = 'source-over'; bg.drawImage(dc, 0, 0);
  return { tiles: tc, deco: bc };
}

// Bushes are drawn in front of the players, so anyone inside them disappears into the leaves.
// Bushes: one rounded, unoutlined shrub per clump of bush tiles (1-3 tiles wide), shaded from the top left,
// with darker seams between the leaf clusters. Same shape everywhere, coloured per theme (snow caps up north).
function bushClumps() {
  const out = [];
  for (let ty = 0; ty < ROWS; ty++) for (let tx = 0; tx < COLS; tx++) {
    if (!isBush(tx, ty) || isBush(tx - 1, ty)) continue;
    let n = 1; while (n < COLS && isBush(tx + n, ty)) n++;
    out.push({ tx, ty, n });
  }
  return out;
}
function paintBush(theme, T, n, seed) {
  const cw = n * 8 + 8, ch = 14, [c, g] = canvas(cw, ch); // overhangs its tiles by 3px each side
  const [, DARK, MID, LIGHT, ACC] = T.bush;
  const px = (g, x, y, w, h, col) => { g.fillStyle = col; g.fillRect(x, y, w, h); };
  const rnd = k => hash(seed * 7 + k, seed + k * 13);
  // a wide base plus a row of round bumps, the middle ones taller
  const blobs = [{ cx: cw / 2, cy: ch - 4.5, rx: cw / 2 - 0.2, ry: 4.5 }], k = n + 2;
  for (let i = 0; i < k; i++) {
    const u = k === 1 ? 0.5 : i / (k - 1), mid = 1 - Math.abs(u - 0.5) * 2;
    const r = 3.8 + mid * 1.1 + rnd(i) * 0.5;
    blobs.push({ cx: r + 0.2 + u * (cw - 2 * r - 0.4), cy: ch - 6 - mid * 2 - rnd(i + 5) * 0.8, rx: r, ry: r });
  }
  const own = (x, y) => { // the front-most blob covering a pixel: bumps over the base, lower bumps in front
    let best = -1;
    for (let i = 0; i < blobs.length; i++) {
      const b = blobs[i], nx = (x + 0.5 - b.cx) / b.rx, ny = (y + 0.5 - b.cy) / b.ry;
      if (nx * nx + ny * ny > 1) continue;
      if (best < 0 || (i > 0 && (best === 0 || b.cy > blobs[best].cy))) best = i;
    }
    return best;
  };
  const O = []; for (let y = 0; y < ch; y++) { O.push([]); for (let x = 0; x < cw; x++) O[y].push(own(x, y)); }
  const at = (x, y) => (x < 0 || x >= cw || y < 0 || y >= ch ? -1 : O[y][x]);
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const o = O[y][x]; if (o < 0) continue;
    const bl = blobs[o], nx = (x + 0.5 - bl.cx) / bl.rx, ny = (y + 0.5 - bl.cy) / bl.ry;
    const light = -(nx * 0.55 + ny * 0.8);
    let col = light > 0.5 ? LIGHT : light > -0.25 ? MID : DARK;
    if (y < ch - 1 && at(x, y - 1) >= 0 && at(x, y - 1) !== o) col = DARK; // seam under the cluster in front
    // no outline: the silhouette is read from the shading alone (dark lower edge, light top)
    if (theme === 'norse' && at(x, y - 1) < 0 && y < ch - 4) col = ACC; // snow on top
    else if (theme === 'norse' && at(x, y - 2) < 0 && at(x, y - 1) >= 0 && y < ch - 4 && light > -0.2) col = '#c4d8e6';
    px(g, x, y, 1, 1, col);
  }
  if (theme !== 'norse') for (let i = 1; i < blobs.length; i++) { // a couple of bright leaf glints per cluster
    const b = blobs[i], x = Math.round(b.cx - b.rx * 0.35), y = Math.round(b.cy - b.ry * 0.45);
    if (at(x, y) === i) px(g, x, y, 1, 1, ACC);
    if (rnd(i + 20) > 0.5 && at(x + 1, y + 1) === i) px(g, x + 1, y + 1, 1, 1, LIGHT);
  }
  return c;
}
function buildBushes(T, theme) {
  return bushClumps().map(b => ({ img: paintBush(theme, T, b.n, b.tx * 31 + b.ty), x: b.tx * TILE - 4, y: b.ty * TILE + 8 - 14 }));
}
// Static version for map previews.
function bushLayer(T, theme) {
  const [c, g] = canvas(W, H);
  for (const b of buildBushes(T, theme)) g.drawImage(b.img, b.x, b.y);
  return c;
}

// Static previews for the menu.
const sandCells = () => { const out = []; for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) if (tile(x, y) === 'q') out.push([x, y, tile(x, y - 1) !== 'q']); return out; };
export function mapPreview() {
  const theme = mapTheme, T = THEMES[theme];
  const { sky, scene } = buildScenery(theme), { tiles, deco } = buildTiles(T, theme);
  const [c, g] = canvas(W, H);
  g.drawImage(sky, 0, 0); if (theme !== 'caves') drawCelestial(g, theme, 0.16);
  for (const l of [scene, deco, tiles, bushLayer(T, theme)]) g.drawImage(l, 0, 0);
  // same water as in the game (wave line, slopes filled), frozen at one moment
  const water = [], wetSlopes = [];
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    if (isWater(x, y)) water.push([x, y, !isWater(x, y - 1)]);
    if (isSlope(x, y) && (isWater(x, y - 1) || isWater(x - 1, y) || isWater(x + 1, y))) wetSlopes.push([x, y, !isWater(x, y - 1), tile(x, y) === '/']);
  }
  Renderer.prototype.drawWater.call({ t: 0, T, water, wetSlopes }, g);
  const portals = [];
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) { const c = tile(x, y); if (c === '1' || c === '2' || c === '3') portals.push([x, y, +c - 1]); }
  Renderer.prototype.drawPortals.call({ t: 0, dt: 0, T, portals, particles: [], glow() {} }, g);
  Renderer.prototype.drawSand.call({ t: 0, T, sand: sandCells() }, g);
  if (theme === 'caves') { g.fillStyle = 'rgba(8,8,20,0.5)'; g.fillRect(0, 0, W, H); }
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
  if (p.cl) return { h: [6, (Math.floor((p.y || 0) / 3) & 1) ? 0 : 3], a: null };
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
  if (w === 'fists') return { h: [11, 8 + (p.bob || 0)], a: null, reach: true }; // zombie arms stretched out in front
  return { h: [rest[0], rest[1] + (p.bob || 0)], a: rest[2] === 'aim' ? aim : rest[2] };
}

function line(S, x0, y0, x1, y1, col) {
  S.fillStyle = col;
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  for (let i = 0; i <= n; i++) { const t = n ? i / n : 0; S.fillRect(Math.round(x0 + (x1 - x0) * t), Math.round(y0 + (y1 - y0) * t), 1, 1); }
}

// Fire animates in steps at ~10 frames a second (like hand-drawn pixel fire), not every display frame.
const FIRE_STEP = 6;
function flame(g, x, y, size, t, seed = 0) {
  const ft = Math.floor(t / FIRE_STEP);
  for (let i = -1; i <= 1; i++) {
    const h = size + Math.round(Math.sin(ft * 1.7 + seed + i * 2.1) * 1.2) - Math.abs(i) * 2;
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
  // idle: a slow sway; walking: a lurching, shambling 1-pixel dip on every other step
  p.bob = st === 'idle' && p.g && (moving ? Math.floor(p.x / 6) & 1 : Math.floor((t + p.c * 13) / 36) % 2) ? 1 : 0;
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

  const pose = poseFor(p, aim), [hx, hy] = pose.h, w = p.w || 'fists';
  if (pose.reach) { // the far arm reaches forward too, a pixel higher, half hidden behind the body
    const sl = cls.sleeve === 'c' ? team : PAL[cls.sleeve];
    line(S, ox + SHOULDER[0] - 1, oy + SHOULDER[1] - 1 + bob, ox + hx - 1, oy + hy - 1, shade(sl, 0.7));
    P(hx - 1, hy - 1, 2, 1, 'S');
  }

  S.drawImage(bodySprite(p.ch, p.c), ox, oy + bob);

  const wp = WEAPON_ART[w];
  const drawWeapon = () => {
    if (!wp || pose.a === null || pose.a === undefined) return;
    const img = weaponSprite(w, theme);
    const r = rotate(img, pose.a, wp.g[0], wp.g[1]);
    S.drawImage(r.img, ox + hx - r.o, oy + hy - r.o);
    if (wp.tip || p.lt) { // the flame stays upright: a torch, a fire pot's wick, or a weapon lit at a brazier
      const tp = tipOf(wp), dx = tp[0] - wp.g[0], dy = tp[1] - wp.g[1], c = Math.cos(pose.a), s = Math.sin(pose.a);
      flame(S, ox + hx + Math.round(dx * c - dy * s), oy + hy + Math.round(dx * s + dy * c), w === 'torch' || (p.lt && !wp.tip) ? 4 : 2, t, p.c);
    }
    if (w === 'staff' && p.am > 0 && (t >> 3) % 3 === 0) { // the crystal twinkles while charged
      const dx = 14 - wp.g[0], c = Math.cos(pose.a), s = Math.sin(pose.a);
      S.fillStyle = '#ffffff'; S.fillRect(ox + hx + Math.round(dx * c), oy + hy + Math.round(dx * s) - 1, 1, 1);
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
    const img = weaponSprite('arrow', theme);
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
    this.portals = [];
  }

  reset() { this.lastEv = 0; this.particles = []; this.rings = []; this.texts = []; this.shake = 0; }

  // Size the canvas to the window (device pixels) and fit the world inside it.
  resize(cssW, cssH, dpr) {
    const cw = Math.max(1, Math.round(cssW * dpr)), ch = Math.max(1, Math.round(cssH * dpr));
    if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; }
    this.canvas.style.width = cssW + 'px'; this.canvas.style.height = cssH + 'px';
    this.dims = { cw, ch, dpr };
    this.relayout();
  }

  relayout() {
    if (!this.dims) return;
    const { cw, ch, dpr } = this.dims;
    const s = Math.max(0.1, Math.min(cw / W, ch / H));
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
          for (let i = 0; i < 12; i++) { const s = 0.8 + Math.random() * 2, d = a + (Math.random() - 0.5) * 1.4; this.particles.push({ x: e.x, y: e.y, vx: Math.cos(d) * s, vy: Math.sin(d) * s - 0.6, l: 20 + Math.random() * 20, c: ['#86a83c', '#7a1a1a', '#4e6a24'][i % 3], gr: 0.12 }); }
          this.flashes.push({ x: e.x, y: e.y, l: 4 });
          this.shake = Math.max(this.shake, 3); sfx.hit(); break;
        }
        case 'death': B(26, ['#86a83c', '#7a1a1a', '#4e6a24'], 3); this.shake = 6; sfx.death(); break;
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
        case 'ignite': for (let i = 0; i < 10; i++) this.particles.push({ x: e.x + (Math.random() - 0.5) * 6, y: e.y, vx: (Math.random() - 0.5) * 0.6, vy: -0.6 - Math.random(), l: 22, c: i & 1 ? '#ffc23a' : '#ff7a1a', gr: -0.01 }); sfx.sizzle(); break;
        case 'bath': for (let i = 0; i < 4; i++) this.particles.push({ x: e.x + (Math.random() - 0.5) * 8, y: e.y, vx: 0, vy: -0.35, l: 30, c: i & 1 ? '#8dff9a' : '#e8fff0', gr: 0 }); break;
        case 'pot': for (let i = 0; i < 14; i++) { const a = Math.random() * Math.PI * 2, v = 0.6 + Math.random() * 1.6; this.particles.push({ x: e.x, y: e.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1, l: 26, c: ['#c8683a', '#8a4020', '#34313b'][i % 3], gr: 0.12 }); } sfx.shatter(); break;
        case 'zap': for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; this.particles.push({ x: e.x, y: e.y, vx: Math.cos(a) * 1, vy: Math.sin(a) * 1, l: 14, c: i & 1 ? '#c8f8ff' : '#e070ff', gr: 0 }); } break;
        case 'zapshot': sfx.blink(); break;
        case 'fireball': B(8, ['#ffd27a', '#ff7a1a'], 1.2); sfx.throw(); break;
        case 'leap': B(12, [this.dust, '#ffffff'], 1.4, 0.3); sfx.jump(); break;
        case 'slam': B(22, [this.dust, '#ffe08a', '#ffffff'], 2.4, 0.6); this.ring(e.x, e.y, 2, 36, '#ffe08a'); this.shake = Math.max(this.shake, 5); sfx.wave(); break;
        case 'trapset': sfx.clatter(); break;
        case 'snap': B(10, ['#a9b0c0', '#ffffff'], 1.6); sfx.clang(); break;
        case 'dig': B(16, [this.T.stone[0], this.T.dark, this.T.fleck], 1.8, 0.8); sfx.thud(); break;
        case 'ember': B(8, ['#ffd27a', '#ff7a1a', '#ff4a1a'], 1.4, 0.6); sfx.sizzle(); break;
        case 'lava': B(12, ['#ffd27a', '#ff7a1a', '#ff4a1a'], 2, 1); sfx.sizzle(); break;
        case 'tele': for (let i = 0; i < 18; i++) { const a = i / 18 * Math.PI * 2; this.particles.push({ x: e.x + Math.cos(a) * 4, y: e.y + Math.sin(a) * 7, vx: Math.cos(a) * 0.8, vy: Math.sin(a) * 0.8, l: 20, c: i & 1 ? '#ffffff' : PORTAL_COLS[e.v || 0], gr: 0 }); } if (e.v !== undefined && this._teleT !== this.t) { this._teleT = this.t; sfx.tele(); } break;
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
    this.tiles = tiles; this.deco = deco; this.bushes = buildBushes(T, theme);
    this.water = []; this.braziers = []; this.wetSlopes = []; this.sand = sandCells(); this.crystals = [];
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
      if (isWater(x, y)) this.water.push([x, y, !isWater(x, y - 1)]);
      if (isSlope(x, y) && (isWater(x, y - 1) || isWater(x - 1, y) || isWater(x + 1, y))) this.wetSlopes.push([x, y, !isWater(x, y - 1), tile(x, y) === '/']);
      if (tile(x, y) === 'f') this.braziers.push([x, y]);
      if (tile(x, y) === 'c') this.crystals.push([x, y]);
    }
  }

  setMap() {
    const theme = mapTheme, T = THEMES[theme];
    this.theme = theme; this.T = T;
    Object.assign(this, buildScenery(theme));
    this.waterCols = [css(T.water[0]), css(T.water[1])];
    this.dust = theme === 'norse' ? '#e8f0fa' : theme === 'rome' || theme === 'egypt' ? '#e6d0a0' : theme === 'arcane' ? '#d8c8ff' : theme === 'volcano' ? '#5a4a48' : theme === 'caves' ? '#6a625c' : '#e8e2d2';
    this.letter = T.letter;
    this.weather = [];
    this.portals = [];
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) { const c = tile(x, y); if (c === '1' || c === '2' || c === '3') this.portals.push([x, y, +c - 1]); }
    const n = { norse: 140, rome: 40, arcane: 50, egypt: 70, volcano: 120 }[theme] || 0;
    for (let i = 0; i < n; i++) this.weather.push({ x: Math.random() * W, y: Math.random() * H, s: 0.2 + Math.random() * 0.5, p: Math.random() * 6 });
    this.clouds = theme === 'greece' ? Array.from({ length: 6 }, (_, i) => ({ x: Math.random() * W, y: 18 + i * 22 + Math.random() * 10, s: 0.03 + Math.random() * 0.05, img: makeCloud(18 + Math.floor(Math.random() * 26), i) })) : [];
  }

  // Sky layers that move: clouds, aurora, twinkling stars.
  drawSky(g, ph) {
    const t = this.t, L = daylight(ph);
    g.drawImage(this.sky, 0, 0);
    if (L.dusk > 0.01) { g.globalAlpha = L.dusk * 0.85; g.drawImage(this.skyDusk, 0, 0); }
    if (L.night > 0.01) { g.globalAlpha = L.night; g.drawImage(this.skyNight, 0, 0); }
    g.globalAlpha = 1;
    if (L.night > 0.05 && this.theme !== 'caves') for (const [x, y, k] of STARS) {
      if (Math.sin(t * 0.04 + k * 40) > 0.85) continue; // twinkle
      g.globalAlpha = L.night * (k > 0.8 ? 1 : 0.55); g.fillStyle = k > 0.8 ? '#f0f4ff' : '#a8b8d8'; g.fillRect(x, y, 1, 1);
    }
    g.globalAlpha = 1;
    if (this.theme !== 'caves') drawCelestial(g, this.theme, ph);
    if (this.theme === 'greece') {
      for (const c of this.clouds) { const x = Math.round(mod(c.x + t * c.s, W + 80) - 60); g.drawImage(c.img, x, Math.round(c.y)); }
    } else if (this.theme === 'norse' && L.night > 0.05) { // the aurora only shows in the dark
      const k0 = L.night;
      g.globalCompositeOperation = 'lighter';
      for (let x = 0; x < W; x += 2) {
        const yc = 36 + Math.sin(x * 0.012 + t * 0.006) * 16 + Math.sin(x * 0.04 - t * 0.011) * 6;
        const k = (Math.sin(x * 0.021 + t * 0.017) + Math.sin(x * 0.057 - t * 0.009)) * 0.25 + 0.5;
        if (k < 0.2) continue;
        const len = 18 + k * 46;
        g.fillStyle = `rgba(60,230,160,${0.12 * k * k0})`; g.fillRect(x, yc, 2, len);
        g.fillStyle = `rgba(90,255,190,${0.16 * k * k0})`; g.fillRect(x, yc + len * 0.6, 2, len * 0.25);
        g.fillStyle = `rgba(80,140,255,${0.06 * k * k0})`; g.fillRect(x, yc - 10, 2, 10);
      }
      g.globalCompositeOperation = 'source-over';
    }
    g.drawImage(this.scene, 0, 0);
    if (this.theme === 'greece' && L.day > 0.3) { // sparkles on the sea
      g.fillStyle = '#e8f6ff';
      for (let i = 0; i < 26; i++) { const k = Math.floor(t / 9) + i * 31; if (hash(k, i) > 0.5) g.fillRect(Math.floor(hash(i, k) * W), 216 + Math.floor(hash(k, 3) * 60), 2, 1); }
    }
  }

  // Night (and the warm light at dusk) darkens everything that's been drawn; fires, braziers and
  // torches then shine through it. The HUD is drawn afterwards so it stays readable.
  drawNight(g, ph) {
    if (this.theme === 'caves') return this.drawDark(g);
    const L = daylight(ph);
    if (L.night < 0.02 && L.dusk < 0.02) return;
    let tint = mix([255, 255, 255], [70, 88, 150], L.night * 0.75);
    tint = mix(tint, [255, 186, 150], L.dusk * 0.4 * (1 - L.night * 0.5));
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'multiply'; g.fillStyle = css(tint); g.fillRect(0, 0, W, H);
    if (L.night > 0.05) {
      g.globalCompositeOperation = 'lighter';
      // warm firelight: many faint rings stacked, so it fades out softly
      for (const [x, y, r] of this.lights) for (let k = 1; k <= 7; k++) {
        g.fillStyle = `rgba(255,${120 + k * 12},${40 + k * 6},${0.03 * L.night})`;
        disc(g, x, y, Math.round(r * (2.4 - k * 0.3)));
      }
    }
    g.restore();
  }

  // Underground it's always dark: only fires, lava, crystals, glowing things and each fighter's own
  // little light cut through it; your own light reaches furthest.
  drawDark(g) {
    if (!this.darkC) [this.darkC, this.darkG] = canvas(W, H);
    const dg = this.darkG;
    dg.globalCompositeOperation = 'source-over'; dg.globalAlpha = 1;
    dg.clearRect(0, 0, W, H); dg.fillStyle = 'rgb(5,5,12)'; dg.fillRect(0, 0, W, H);
    dg.globalCompositeOperation = 'destination-out'; dg.fillStyle = '#000';
    for (const [x0, y, r] of this.lights) for (const x of [x0, x0 - W, x0 + W]) {
      if (x < -r * 2.4 || x > W + r * 2.4) continue;
      for (const k of [2.3, 2, 1.7, 1.45, 1.2, 0.95, 0.7]) { dg.globalAlpha = 0.24; disc(dg, x, y, Math.round(r * k)); }
    }
    g.globalAlpha = 0.93; g.drawImage(this.darkC, 0, 0); g.globalAlpha = 1;
    g.globalCompositeOperation = 'lighter';
    for (const [x, y, r] of this.lights) { g.fillStyle = 'rgba(255,150,60,0.035)'; disc(g, x, y, Math.round(r * 1.4)); }
    g.globalCompositeOperation = 'source-over';
  }

  // Quicksand: drawn over anyone in it, so they look sunk in; the surface slowly churns.
  drawSand(g) {
    if (!this.sand || !this.sand.length) return;
    const S = this.T.sand, t = this.t;
    for (const [x, y, top] of this.sand) {
      const X = x * TILE, Y = y * TILE;
      for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
        let col = S[Math.floor(hash(X + i, Y + j) * 2)];
        if (hash(X + i, Y + j + (t >> 5)) > 0.9) col = S[3]; // loose grains, slowly shifting
        if (top && j === 0) col = S[2];
        if (top && j === 1 && Math.sin((X + i) * 0.6 + t * 0.02) > 0.3) col = S[3]; // a sagging, rippling surface
        g.fillStyle = col; g.fillRect(X + i, Y + j, 1, 1);
      }
    }
  }

  // Teleporters: a glowing ring on a stone plinth, pips above showing its place in the cycle.
  drawPortals(g) {
    const t = this.t, n = this.portals.length;
    if (n < 2) return;
    for (const [x, y, i] of this.portals) {
      const cx = x * TILE + 4, by = (y + 1) * TILE, cy = by - 8, col = PORTAL_COLS[i];
      g.fillStyle = this.T.stone[2]; g.fillRect(cx - 4, by - 2, 9, 2); g.fillStyle = this.T.lit; g.fillRect(cx - 4, by - 2, 9, 1);
      g.globalAlpha = 0.3 + 0.1 * Math.sin(t * 0.1 + i); g.fillStyle = col;
      for (let dy = -6; dy <= 6; dy++) { const w = Math.round(3 * Math.sqrt(Math.max(0, 1 - (dy / 6.5) ** 2))); g.fillRect(cx - w, cy + dy, w * 2 + 1, 1); }
      g.globalAlpha = 1;
      const spin = Math.floor(t / 3);
      for (let k = 0; k < 28; k++) {
        const a = k / 28 * Math.PI * 2;
        g.fillStyle = mod(k - spin, 28) < 5 ? '#ffffff' : col;
        g.fillRect(Math.round(cx + Math.cos(a) * 3.6), Math.round(cy + Math.sin(a) * 6.6), 1, 1);
      }
      for (let k = 0; k < 3; k++) { const a = t * 0.09 + k * 2.1 + i; g.fillStyle = '#ffffff'; g.fillRect(Math.round(cx + Math.cos(a) * 1.8), Math.round(cy + Math.sin(a) * 4), 1, 1); }
      for (let k = 0; k <= i; k++) { g.fillStyle = col; g.fillRect(cx - i + k * 2, cy - 10, 1, 1); } // 1, 2 or 3 pips
      this.glow(g, cx, cy, 16, 0.05);
      if (this.dt && Math.random() < 0.12) this.particles.push({ x: cx + (Math.random() - 0.5) * 6, y: cy + 5, vx: 0, vy: -0.3 - Math.random() * 0.3, l: 30, c: col, gr: 0 });
    }
  }

  drawBushes(g) { for (const b of this.bushes) g.drawImage(b.img, b.x, b.y); }

  drawWeather(g) {
    const t = this.t;
    for (const w of this.weather) {
      const k = this.dt;
      if (this.theme === 'norse') { w.y += w.s * k; w.x += (Math.sin(t * 0.02 + w.p) * 0.25 + 0.1) * k; g.fillStyle = w.s > 0.5 ? '#ffffff' : '#c8d6ea'; }
      else if (this.theme === 'egypt') { // drifting sand, whipped along in a storm
        const wind = this.wind || 0;
        w.x += (0.25 + Math.abs(wind) * 6) * Math.sign(wind || 1) * w.s * k; w.y += Math.sin(t * 0.02 + w.p) * 0.1 * k;
        g.fillStyle = (t + w.p * 40) % 120 < 60 ? '#f4dca0' : '#d8b070';
        if (wind) { w.x = mod(w.x, W); w.y = mod(w.y, H); g.fillRect(Math.round(w.x) - (wind > 0 ? 3 : 0), Math.round(w.y), 4, 1); continue; }
      }
      else if (this.theme === 'volcano') { // ash drifting down, the odd ember rising
        const ember = w.p > 5;
        w.y += (ember ? -0.4 : 0.25) * w.s * k * 2; w.x += Math.sin(t * 0.02 + w.p) * 0.2 * k;
        g.fillStyle = ember ? ((t + w.p * 30) % 40 < 20 ? '#ffb040' : '#ff6a20') : w.s > 0.45 ? '#8a7e7c' : '#5e5452';
      }
      else if (this.theme === 'caves') { w.y += Math.sin(t * 0.01 + w.p) * 0.05 * k; w.x += Math.cos(t * 0.008 + w.p) * 0.05 * k; g.fillStyle = '#8a8078'; }
      else if (this.theme === 'arcane') { w.y -= w.s * 0.3 * k; w.x += Math.sin(t * 0.03 + w.p) * 0.2 * k; g.fillStyle = (t + w.p * 40) % 90 < 45 ? '#c8f8ff' : '#e4c8ff'; }
      else { w.y += Math.sin(t * 0.01 + w.p) * 0.08 * this.dt; w.x += w.s * 0.4 * this.dt; g.fillStyle = (t + w.p * 40) % 120 < 60 ? '#fff0c0' : '#e8c890'; }
      w.x = mod(w.x, W); w.y = mod(w.y, H);
      g.fillRect(Math.round(w.x), Math.round(w.y), 1, 1);
    }
  }

  glow(g, x, y, r, a) {
    if (this.lights) this.lights.push([x, y, r]);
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
    if (it.w === 'fireball' || it.w === 'ember') {
      const big = it.w === 'fireball', g = this.g;
      for (const [dx, dy] of wrapOffsets(it.x, it.y, 10)) {
        const X = Math.round(it.x + dx), Y = Math.round(it.y + dy);
        g.fillStyle = '#ff7a1a'; disc(g, X, Y, big ? 3 : 2);
        g.fillStyle = '#ffd27a'; disc(g, X, Y, big ? 2 : 1);
        g.fillStyle = '#ffffff'; g.fillRect(X, Y, 1, 1);
        flame(g, X, Y - 1, big ? 4 : 2, this.t, it.i);
        this.glow(g, X, Y, big ? 14 : 9, 0.06);
      }
      if (this.dt && Math.random() < (big ? 0.9 : 0.5)) this.particles.push({ x: it.x, y: it.y, vx: (Math.random() - 0.5) * 0.3, vy: -0.2, l: 14, c: ['#ffd27a', '#ff7a1a', '#7a6a66'][Math.floor(Math.random() * 3)], gr: -0.01 });
      return;
    }
    if (it.w === 'trap') { this.g.globalAlpha = it.o === this.myId ? 0.9 : 0.4; this.drawItemImg(it); this.g.globalAlpha = 1; return; }
    this.drawItemImg(it);
  }

  drawItemImg(it) {
    const g = this.g, wp = it.w === 'shield' ? null : WEAPON_ART[it.w];
    const img = it.w === 'shield' ? cached('shItem' + this.theme, () => makeSprite(SHIELD_ART[this.theme] || SHIELD_ART.greece, '#8a7a66')) : wp && weaponSprite(it.w, this.theme);
    if (!img) return;
    const c = it.w === 'shield' ? [3, 4] : wp.c;
    const r = rotate(img, it.a, c[0], c[1]);
    for (const [dx, dy] of wrapOffsets(it.x, it.y, 14)) {
      const X = Math.round(it.x + dx), Y = Math.round(it.y + dy);
      g.drawImage(r.img, X - r.o, Y - r.o);
      if (wp && (wp.tip || it.f)) {
        const tp = tipOf(wp), tx = tp[0] - c[0], ty = tp[1] - c[1], co = Math.cos(it.a), si = Math.sin(it.a);
        const fx = X + Math.round(tx * co - ty * si), fy = Y + Math.round(tx * si + ty * co);
        flame(g, fx, fy, it.w === 'torch' || it.f ? 4 : 2, this.t, it.i);
        if (it.w === 'torch' || it.f) this.glow(g, fx, fy - 2, 10, 0.05);
      }
      if (it.w === 'bolt') {
        this.glow(g, X, Y, 10, 0.06);
        if (this.dt && Math.random() < 0.6) this.particles.push({ x: X, y: Y, vx: 0, vy: 0, l: 10, c: Math.random() < 0.5 ? '#c8f8ff' : '#e070ff', gr: 0 });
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
    const t = Math.floor(this.t / FIRE_STEP);
    for (const k of keys) {
      const cx = k % COLS, cy = Math.floor(k / COLS), X = cx * TILE, Y = cy * TILE;
      const bush = isBush(cx, cy);
      for (let i = 0; i < 8; i++) {
        const n = Math.sin(t * 1.5 + i * 1.9 + cx * 3.1) + Math.sin(t * 0.8 + i * 0.7 + cy);
        const h = Math.max(1, Math.round((bush ? 8 : 5) + n * 2 - Math.abs(i - 3.5) * 0.6));
        for (let j = 0; j < h; j++) {
          const f = j / h;
          g.fillStyle = f > 0.8 ? '#fff3b0' : f > 0.5 ? '#ffc23a' : f > 0.2 ? '#ff7a1a' : '#d8401a';
          if (f > 0.8 && (i + j + t) % 3 === 0) continue;
          g.fillRect(X + i, Y + 8 - j - (bush ? 2 : 0), 1, 1);
        }
      }
      if (this.dt && Math.random() < 0.08) this.particles.push({ x: X + Math.random() * 8, y: Y + 2, vx: (Math.random() - 0.5) * 0.3, vy: -0.4 - Math.random() * 0.5, l: 30, c: Math.random() < 0.5 ? '#ffc23a' : '#ff7a1a', gr: -0.005 });
      if (this.dt && Math.random() < 0.03) this.particles.push({ x: X + Math.random() * 8, y: Y, vx: 0.1, vy: -0.3, l: 50, c: '#4a4440', gr: -0.002 });
      if ((cx + cy) % 2 === 0) this.glow(g, X + 4, Y + 4, 14, 0.035);
    }
  }

  drawWater(g) {
    const t = this.t, T = this.T, [a, b] = T.water;
    g.globalAlpha = T.waterA;
    g.fillStyle = css(a);
    for (const [x, y, top] of this.water) if (!top) g.fillRect(x * TILE, y * TILE, TILE, TILE);
    for (const [x, y, top, up] of this.wetSlopes) for (let i = 0; i < TILE; i++) { // the water above a submerged slope
      const X = x * TILE + i, s = top ? 1 + Math.round(Math.sin(X * 0.35 + t * 0.07) * 0.8 + Math.sin(X * 0.13 - t * 0.04) * 0.7) : 0;
      const bottom = up ? 7 - i : i;
      if (bottom > s) { g.fillStyle = css(a); g.fillRect(X, y * TILE + s, 1, bottom - s); if (top) { g.globalAlpha = 0.9; g.fillStyle = css(b); g.fillRect(X, y * TILE + s, 1, 1); g.globalAlpha = T.waterA; } }
    }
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
    // animation clock in 60ths of a second of real time, so high-refresh screens don't speed things up
    const now = performance.now();
    if (this.t0 === undefined) this.t0 = now;
    this.t = Math.floor((now - this.t0) * 0.06);
    this.dt = Math.min(4, this.t - (this.prevT ?? this.t)); this.prevT = this.t; // 60 Hz ticks since the last frame
    const g = this.g;
    if (this.mapKey !== mapKey) { this.mapKey = mapKey; this.setMap(); this.tileKey = -1; }
    if (this.tileKey !== tileState.ver) { this.tileKey = tileState.ver; this.rebuild(this.theme); }
    g.setTransform(1, 0, 0, 1, 0, 0);
    if (this.shake > 0.3) {
      g.translate(Math.round((Math.random() - 0.5) * this.shake), Math.round((Math.random() - 0.5) * this.shake));
      this.shake *= 0.85;
    } else this.shake = 0;
    const ph = mod(0.08 + (view ? view.t : this.t) / DAY_TICKS, 1); // start the match in the morning
    this.lights = [];
    this.drawSky(g, ph);
    g.drawImage(this.deco, 0, 0);
    g.drawImage(this.tiles, 0, 0);
    for (const [x, y] of this.braziers) {
      const X = x * TILE + 4, Y = y * TILE + (this.theme === 'norse' ? 6 : 3);
      flame(g, X, Y, 6, this.t, x * 7); flame(g, X - 2, Y, 3, this.t + 9, x); flame(g, X + 2, Y, 4, this.t + 4, y);
      this.glow(g, X, Y - 3, 20, 0.05);
      if (this.dt && Math.random() < 0.15) this.particles.push({ x: X + (Math.random() - 0.5) * 4, y: Y - 6, vx: (Math.random() - 0.5) * 0.2, vy: -0.5, l: 30, c: '#ffc23a', gr: -0.004 });
    }
    this.drawPortals(g);
    this.wind = view ? view.wd || 0 : 0;
    this.myId = myId;
    for (const [x, y] of this.crystals) { // crystals glow and now and then twinkle
      this.glow(g, x * TILE + 4, y * TILE + 4, 12, 0.03);
      if (this.dt && Math.random() < 0.02) this.particles.push({ x: x * TILE + 2 + Math.random() * 4, y: y * TILE + 2 + Math.random() * 4, vx: 0, vy: -0.1, l: 18, c: '#ffffff', gr: 0 });
    }
    if (this.theme === 'volcano') {
      for (let i = 0; i < this.water.length; i += 3) { const [x, y, top] = this.water[i]; if (top) this.lights.push([x * TILE + 4, y * TILE, 16]); }
      if (this.dt) for (const [x, y, top] of this.water) if (top && Math.random() < 0.004 * this.dt) this.particles.push({ x: x * TILE + Math.random() * 8, y: y * TILE, vx: (Math.random() - 0.5) * 0.4, vy: -0.8 - Math.random(), l: 24, c: Math.random() < 0.5 ? '#ffd27a' : '#ff7a2a', gr: 0.05 });
      if (view && eruptAt(view.t)) { // the volcano erupts: the crater flares, the ground trembles
        if (!this.erupting) { this.erupting = true; this.shake = Math.max(this.shake, 6); sfx.boom(); }
        this.glow(g, CRATER[0], CRATER[1], 40, 0.08); this.shake = Math.max(this.shake, 1.2);
        if (this.dt) for (let i = 0; i < 3; i++) this.particles.push({ x: CRATER[0] + (Math.random() - 0.5) * 20, y: CRATER[1], vx: (Math.random() - 0.5) * 1.6, vy: -1.5 - Math.random() * 2, l: 40, c: ['#ffe08a', '#ffa040', '#ff5a1a'][i], gr: 0.06 });
      } else this.erupting = false;
    }
    if (view) {
      this.handleEvents(view.ev || []);
      for (const it of view.it || []) this.drawItem(it);

      const inBush = p => isBush(Math.floor((p.x + PW / 2) / TILE), Math.floor((p.y + PH / 2) / TILE));
      // Vanish hides enemies completely; a bush only makes them see-through and hides their health bar.
      const hidden = p => p.i !== myId && p.s !== 'dead' && p.hid;
      const covered = p => p.s !== 'dead' && inBush(p) && !BUSY.has(p.s) && !(p.inv > 10);
      const players = view.p.filter(p => p.s !== 'wait' && !hidden(p))
        .sort((a, b) => (a.s === 'dead' ? -1 : 0) - (b.s === 'dead' ? -1 : 0));
      for (const p of players) this.drawPlayer(g, p, myId, covered);
      this.drawFire(g, view.fi || []);
      this.drawWater(g);
      this.drawSand(g);
      this.drawBushes(g);
      this.drawEffects(g);
      for (const p of players) if (p.s !== 'dead' && (p.bn || p.w === 'torch' || p.lt)) this.lights.push([p.x + PW / 2, p.y + 4, p.bn ? 14 : 12]);
      const me = players.find(p => p.i === myId);
      const inDark = p => this.theme === 'caves' && p.i !== myId && !(p.bn || p.w === 'torch' || p.lt) && (!me || Math.hypot(wdelta(me.x, p.x, W), me.y - p.y) > 44);
      if (this.theme === 'caves') for (const p of players) if (p.s !== 'dead') this.lights.push([p.x + PW / 2, p.y + 7, p.i === myId ? 34 : 8]);
      this.drawNight(g, ph);
      for (const p of players) if (p.s !== 'dead' && (p.i === myId || (!covered(p) && !inDark(p)))) this.drawHud(g, p, p.i === myId);
      this.texts = this.texts.filter(t => (t.l -= this.dt) > 0);
      for (const t of this.texts) { t.y -= 0.35 * this.dt; this.drawText(t); }
    } else {
      this.drawWater(g);
      this.drawSand(g);
      this.drawBushes(g);
      if (this.theme === 'caves') this.drawDark(g);
    }
    this.drawWeather(g);
    if (this.wind) { // sandstorm haze
      g.fillStyle = 'rgba(214,170,104,0.16)'; g.fillRect(0, 0, W, H);
      g.fillStyle = 'rgba(244,220,170,0.5)';
      for (let i = 0; i < 30; i++) { const y = Math.floor(Math.random() * H), x = Math.floor(Math.random() * W); g.fillRect(x, y, 6 + Math.floor(Math.random() * 10), 1); }
    }
    this.present();
  }

  drawPlayer(g, p, myId, covered) {
    if (p.s !== 'dead' && p.inv > 4 && p.inv < 14 && Math.floor(p.inv / 3) % 2 && !p.fz) return;
    const t = this.t;
    if (this.dt && p.rg && Math.random() < 0.5) this.particles.push({ x: p.x + Math.random() * PW, y: p.y + PH, vx: 0, vy: -0.6, l: 14, c: Math.random() < 0.5 ? '#ff4a3a' : '#ff9a4a', gr: 0 });
    if (this.dt && p.s === 'dash') this.particles.push({ x: p.x + PW / 2 - p.f * 4, y: p.y + 4 + Math.random() * 10, vx: -p.f * 0.5, vy: 0, l: 10, c: COLORS[p.c], gr: 0 });
    if (this.dt && p.bn && Math.random() < 0.7) this.particles.push({ x: p.x + Math.random() * PW, y: p.y + 4 + Math.random() * 10, vx: (Math.random() - 0.5) * 0.3, vy: -0.6 - Math.random() * 0.5, l: 14, c: ['#fff3b0', '#ffc23a', '#ff7a1a'][Math.floor(Math.random() * 3)], gr: -0.01 });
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
    if (p.i === myId && (p.hid || covered(p))) g.globalAlpha = 0.5;
    else if (covered(p)) g.globalAlpha = 0.35;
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
    this.particles = this.particles.filter(q => (q.l -= this.dt) > 0);
    for (const q of this.particles) {
      for (let k = 0; k < this.dt; k++) { q.vy += q.gr; q.vx *= 0.98; q.x += q.vx; q.y += q.vy; }
      g.fillStyle = q.c; g.fillRect(Math.round(mod(q.x, W)), Math.round(mod(q.y, H)), 1, 1);
    }
    this.rings = this.rings.filter(r => (r.r += 2.2 * this.dt) < r.max);
    for (const r of this.rings) {
      g.fillStyle = r.c; g.globalAlpha = 1 - r.r / r.max;
      for (let i = 0; i < r.n; i++) { const a = i / r.n * Math.PI * 2; g.fillRect(Math.round(r.x + Math.cos(a) * r.r), Math.round(r.y + Math.sin(a) * r.r), 1, 1); }
      g.globalAlpha = 1;
    }
    this.flashes = this.flashes.filter(f => (f.l -= this.dt) > 0);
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
    o.fillStyle = '#0b0a09'; o.fillRect(0, 0, cw, ch);
    o.imageSmoothingEnabled = true; o.imageSmoothingQuality = 'high';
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
