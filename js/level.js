// Arenas. Each map is built on its left half (40 x 45 tiles), then mirrored so it's fair and symmetric.
// Tiles:  '#' stone   '=' one-way platform   '*' bush (players inside are hidden, it burns)
//         '~' water (swim; puts out fire)   'I' ice (solid, slippery, melts near fire)
//         '|' column / post (decoration)    'f' brazier (decoration)   'S' spawn   '.' air
// Open edges wrap around: walk off a side or fall through a floor gap to come out on the other side.
// Every surface is at most 4 tiles above the next one, so everything is reachable with a normal jump.
export const TILE = 8, COLS = 80, ROWS = 45, W = COLS * TILE, H = ROWS * TILE;
const HALF = COLS / 2;

// Tiny builder so layouts stay exact: rect(x0, y0, x1, y1, ch) with inclusive tile coordinates.
function build(fn) {
  const g = Array.from({ length: ROWS }, () => Array(HALF).fill('.'));
  const rect = (x0, y0, x1, y1, ch = '#') => {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (g[y] && x >= 0 && x < HALF) g[y][x] = ch;
  };
  fn({
    rect,
    plat: (x0, x1, y) => rect(x0, y, x1, y, '='),
    bush: (x0, x1, y) => rect(x0, y, x1, y, '*'),
    water: (x0, y0, x1, y1) => rect(x0, y0, x1, y1, '~'),
    ice: (x0, y0, x1, y1) => rect(x0, y0, x1, y1, 'I'),
    spawn: (x, y) => rect(x, y, x, y, 'S'),
    col: (x, y0, y1, ch = '|') => rect(x, y0, x, y1, ch),
    brazier: (x, y) => rect(x, y, x, y, 'f'),
  });
  return g.map(r => r.join(''));
}

export const MAPS = [
  { name: 'Acropolis', theme: 'greece', sub: 'Ancient Greece',
    weapons: ['xiphos', 'xiphos', 'dory', 'dory', 'trident', 'trident', 'bow', 'bow', 'jav', 'jav',
      'stone', 'stone', 'stone', 'firepot', 'firepot', 'boulder', 'shield', 'shield', 'shield'],
    half: build(({ rect, plat, bush, water, spawn, col, brazier }) => {
      rect(0, 0, 21, 0);                                        // ceiling, open in the middle (wraps)
      rect(0, 1, 0, 8); rect(0, 14, 0, 25); rect(0, 32, 0, 44); // outer wall with two wrap openings
      // the temple: pediment, roof, columns, stylobate
      rect(36, 6, 39, 6); rect(33, 7, 39, 7); rect(29, 8, 39, 8); rect(26, 9, 39, 9);
      for (const x of [27, 31, 35, 39]) col(x, 10, 12);
      rect(24, 13, 39, 14); brazier(25, 12);
      // upper left
      rect(1, 5, 8, 5); spawn(3, 4); plat(13, 21, 6);
      plat(14, 20, 11); bush(16, 18, 10);
      rect(1, 14, 6, 14); spawn(2, 13);
      // middle band
      plat(10, 17, 17); plat(26, 33, 18);
      rect(17, 21, 24, 22); bush(19, 21, 20); brazier(23, 20);
      plat(3, 10, 22); spawn(5, 21);
      plat(30, 39, 23);
      rect(1, 26, 9, 26); plat(12, 18, 27); col(4, 23, 25);
      plat(24, 31, 28);
      // lower
      rect(13, 31, 22, 32); spawn(15, 30); bush(20, 22, 30); col(14, 28, 30);
      plat(30, 39, 33);
      plat(3, 9, 33);
      rect(10, 37, 18, 37); plat(22, 28, 37);
      // the shore: a sea pool in each corner, a beach between them
      water(1, 41, 10, 43); rect(0, 44, 21, 44); rect(11, 41, 21, 43); spawn(14, 40); bush(18, 21, 40);
      plat(32, 39, 40);
    }) },
  { name: 'Colosseum', theme: 'rome', sub: 'Ancient Rome',
    weapons: ['gladius', 'gladius', 'gladius', 'dory', 'pilum', 'pilum', 'pilum', 'stone', 'stone',
      'firepot', 'firepot', 'torch', 'torch', 'boulder', 'boulder', 'shield', 'shield', 'shield'],
    half: build(({ rect, plat, bush, spawn, col, brazier }) => {
      rect(0, 0, 25, 1);                                          // the stands overhead
      rect(0, 2, 0, 10); rect(0, 17, 0, 31); rect(0, 38, 0, 44);
      // spectator tiers stepping down from the outer wall
      rect(1, 6, 9, 6); spawn(4, 5); col(8, 2, 5);
      rect(1, 11, 4, 11);
      plat(13, 22, 8); brazier(17, 7);
      // the emperor's box in the middle
      rect(30, 10, 39, 10); col(31, 6, 9); col(35, 6, 9); col(39, 6, 9); rect(30, 5, 39, 5);
      plat(24, 29, 14); bush(26, 28, 13);
      rect(1, 17, 8, 17); spawn(3, 16); brazier(7, 16);
      plat(11, 19, 19);
      rect(26, 18, 33, 18);
      plat(33, 39, 22); bush(36, 39, 21);
      plat(4, 11, 23);
      rect(14, 24, 22, 25); spawn(17, 23); bush(14, 16, 23);
      plat(26, 32, 27);
      rect(1, 31, 7, 31); col(6, 27, 30);
      plat(10, 17, 30);
      plat(21, 27, 32); rect(31, 32, 39, 32); brazier(39, 31); spawn(33, 31);
      // the arena floor: sand, with the gate pits at the edges
      rect(4, 36, 14, 36); bush(5, 7, 35);
      plat(19, 26, 36);
      rect(0, 40, 22, 44); spawn(10, 39); rect(23, 44, 26, 44);
      plat(30, 39, 39);
    }) },
  { name: 'Fjord', theme: 'norse', sub: 'The North',
    weapons: ['handaxe', 'handaxe', 'daneaxe', 'daneaxe', 'hammer', 'dory', 'dory', 'bow', 'bow', 'torch', 'torch',
      'frost', 'frost', 'frost', 'firepot', 'boulder', 'shield', 'shield', 'shield'],
    half: build(({ rect, plat, bush, water, ice, spawn, col, brazier }) => {
      rect(0, 0, 39, 0);                                          // closed: the fjord has no floor gap
      rect(0, 1, 0, 12); rect(0, 19, 0, 27); rect(0, 34, 0, 44);
      // cliffs and a longhouse on the left
      rect(1, 6, 10, 7); spawn(4, 5); bush(8, 10, 5);
      plat(14, 21, 8); ice(24, 9, 31, 9);
      rect(33, 5, 39, 5); col(34, 2, 4); spawn(37, 4);
      rect(1, 13, 5, 13);
      plat(9, 16, 13); bush(10, 12, 12); brazier(15, 12);
      rect(20, 14, 28, 15); spawn(24, 13);
      ice(34, 13, 39, 13);
      plat(3, 10, 18);
      plat(30, 37, 18);
      ice(13, 20, 19, 20);
      rect(22, 21, 30, 21); bush(27, 30, 20); col(23, 18, 20);
      rect(1, 23, 7, 23); spawn(3, 22);
      plat(34, 39, 24);
      plat(11, 18, 25);
      rect(22, 27, 30, 28); brazier(29, 26);
      rect(1, 28, 6, 28); plat(8, 14, 29);
      ice(33, 30, 39, 30);
      plat(17, 25, 32); bush(17, 19, 31);
      // the frozen fjord: a shore, icy water in the middle, floes to stand on
      rect(1, 34, 10, 35); spawn(4, 33);
      plat(13, 20, 36);
      rect(0, 40, 16, 44); bush(1, 4, 39); spawn(10, 39);
      water(17, 41, 39, 43); rect(17, 44, 39, 44);
      ice(22, 40, 26, 40); ice(33, 40, 39, 40);
    }) },
];

let BASE = [], CUR = [];
export let mapIndex = -1;
export const SPAWNS = [];
// Every open cell with a floor beneath it: candidate spots for random weapon drops.
export const ITEM_SPOTS = [];
// Cells changed during a round (burnt bushes, melted ice, frozen water): key -> new tile.
export const changes = new Map();
export const state = { ver: 0 }; // bumps whenever a tile changes, so the renderer can redraw

export const mod = (a, n) => ((a % n) + n) % n;
export const cellKey = (cx, cy) => mod(cy, ROWS) * COLS + mod(cx, COLS);
export const tile = (cx, cy) => CUR[mod(cy, ROWS)][mod(cx, COLS)];
export const baseTile = (cx, cy) => BASE[mod(cy, ROWS)][mod(cx, COLS)];
export const isSolid = (cx, cy) => { const t = tile(cx, cy); return t === '#' || t === 'I'; };
export const isPlat = (cx, cy) => tile(cx, cy) === '=';
export const isBush = (cx, cy) => tile(cx, cy) === '*';
export const isWater = (cx, cy) => tile(cx, cy) === '~';
export const isIce = (cx, cy) => tile(cx, cy) === 'I';
// Shortest signed distance from a to b on a wrapping axis of size n.
export const wdelta = (a, b, n) => mod(b - a + n / 2, n) - n / 2;

export function setTile(cx, cy, ch) {
  cx = mod(cx, COLS); cy = mod(cy, ROWS);
  if (CUR[cy][cx] === ch) return;
  CUR[cy][cx] = ch;
  const k = cy * COLS + cx;
  if (ch === BASE[cy][cx]) changes.delete(k); else changes.set(k, ch);
  state.ver++;
}

export function resetTiles() {
  CUR = BASE.map(r => r.slice());
  changes.clear();
  state.ver++;
}

// Clients mirror the host's tile changes from a flat [key, tile, key, tile, ...] list.
let lastSync = '';
export function syncTiles(list) {
  const key = (list || []).join();
  if (key === lastSync) return;
  lastSync = key;
  resetTiles();
  for (let i = 0; i + 1 < list.length; i += 2) setTile(list[i] % COLS, Math.floor(list[i] / COLS), list[i + 1]);
}

export function setMap(i) {
  i = MAPS[i] ? i | 0 : 0;
  if (i === mapIndex) return;
  mapIndex = i;
  BASE = MAPS[i].half.map(r => {
    const row = [...r.padEnd(HALF, '.').slice(0, HALF)];
    return [...row, ...row.slice().reverse()];
  });
  SPAWNS.length = 0; ITEM_SPOTS.length = 0;
  BASE.forEach((row, y) => row.forEach((ch, x) => {
    if (ch === 'S') { SPAWNS.push({ x: x * TILE + 1, y: (y + 1) * TILE - 14 }); row[x] = '.'; }
  }));
  lastSync = '';
  resetTiles();
  BASE.forEach((row, y) => row.forEach((ch, x) => {
    const below = tile(x, y + 1);
    if ((ch === '.' || ch === '|' || ch === '*') && (below === '#' || below === '=' || below === 'I') && !isSolid(x, y - 1)) {
      ITEM_SPOTS.push({ x: x * TILE + 4, y: y * TILE + 2 });
    }
  }));
}
setMap(0);
