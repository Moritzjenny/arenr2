// Arenas are generated per theme (see mapgen.js), built on their left half (40 x 45 tiles) and mirrored
// so they're fair and symmetric. A map is identified by its key "theme:seed".
// Tiles:  '#' stone / earth   '/' '\' 45-degree slopes   '=' one-way platform
//         '*' bush (players inside turn see-through, it burns)   '~' water (swim; puts out fire)
//         'I' ice (solid, slippery, melts near fire)   'H' ladder (climb with up / down; its top can be stood on)
//         'b' back wall (air with a wall behind it: building interiors, tunnels)
//         '|' column / post (decoration)    'f' brazier (lights weapons)   'a' amphora (breakable, drops a weapon)
//         'q' quicksand (sink in slowly, wade out)   'c' crystal (decoration, glows)   'S' spawn   '.' air
// A normal jump clears 2 tiles; slopes are walked; anything higher has a ladder.
import { generate, THEMES, mapName } from './mapgen.js';
export { THEMES, THEME_IDS, mapName } from './mapgen.js';
export const TILE = 8, COLS = 80, ROWS = 45, W = COLS * TILE, H = ROWS * TILE;
export const BS = '\\'; // the backslash slope tile

export const mapKeyOf = (theme, seed) => `${THEMES[theme] ? theme : 'greece'}:${seed >>> 0}`;
export const parseKey = key => {
  const [t, n] = String(key || '').split(':');
  return { theme: THEMES[t] ? t : 'greece', seed: (+n >>> 0) || 1 };
};
export const randomSeed = () => (Math.random() * 1e9) >>> 0;

let BASE = [], CUR = [];
export let mapKey = '', mapTheme = 'greece';
// Which edges wrap in a way you can actually travel through (and so are drawn repeating).
export const wrap = { x: true, y: false };
export const SPAWNS = [];
// Every open cell with a floor beneath it: candidate spots for random weapon drops.
export const ITEM_SPOTS = [];
// Cells changed during a round (burnt bushes, melted ice, frozen water): key -> new tile.
export const changes = new Map();
export const state = { ver: 0 }; // bumps whenever a tile changes, so the renderer can redraw

export const mod = (a, n) => ((a % n) + n) % n;
export const cellKey = (cx, cy) => mod(cy, ROWS) * COLS + mod(cx, COLS);
// The world wraps left/right only: above the map is open sky, below it is solid ground.
export const tile = (cx, cy) => (cy < 0 ? '.' : cy >= ROWS ? '#' : CUR[cy][mod(cx, COLS)]);
export const baseTile = (cx, cy) => (cy < 0 ? '.' : cy >= ROWS ? '#' : BASE[cy][mod(cx, COLS)]);
// Teleporters are the tiles '1', '2', '3': stepping into one takes you to the next (1 -> 2 -> 3 -> 1).
export const PORTALS = [];
export const portalAt = (cx, cy) => { const t = tile(cx, cy); return t === '1' || t === '2' || t === '3' ? +t - 1 : -1; };
export const isSolid = (cx, cy) => { const t = tile(cx, cy); return t === '#' || t === 'I'; };
export const isSlope = (cx, cy) => { const t = tile(cx, cy); return t === '/' || t === BS; };
// Height (in pixels) of a slope's surface at pixel column px inside slope cell (cx, cy).
export function slopeY(cx, cy, px) {
  const fx = Math.max(0, Math.min(TILE, px - cx * TILE));
  return cy * TILE + (tile(cx, cy) === '/' ? TILE - fx : fx);
}
export const isPlat = (cx, cy) => tile(cx, cy) === '=';
export const isBush = (cx, cy) => tile(cx, cy) === '*';
export const isWater = (cx, cy) => tile(cx, cy) === '~';
export const isIce = (cx, cy) => tile(cx, cy) === 'I';
export const isLadder = (cx, cy) => tile(cx, cy) === 'H';
// The top rung of a ladder works like a one-way platform.
export const isLadderTop = (cx, cy) => isLadder(cx, cy) && !isLadder(cx, cy - 1);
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

export function setMap(key) {
  key = String(key);
  if (key === mapKey) return;
  const { theme, seed } = parseKey(key);
  mapKey = key; mapTheme = theme;
  BASE = generate(theme, seed, ROWS, COLS).map(r => [...r.padEnd(COLS, '.').slice(0, COLS)]);
  SPAWNS.length = 0; ITEM_SPOTS.length = 0; PORTALS.length = 0;
  BASE.forEach((row, y) => row.forEach((ch, x) => { if (ch === '1' || ch === '2' || ch === '3') PORTALS[+ch - 1] = { x, y }; }));
  for (let i = PORTALS.length - 1; i >= 0; i--) if (!PORTALS[i]) PORTALS.splice(i, 1);
  BASE.forEach((row, y) => row.forEach((ch, x) => {
    if (ch === 'S') { SPAWNS.push({ x: x * TILE + 1, y: (y + 1) * TILE - 14 }); row[x] = row[x - 1] === 'b' || row[x + 1] === 'b' ? 'b' : '.'; }
  }));
  lastSync = '';
  resetTiles();
  BASE.forEach((row, y) => row.forEach((ch, x) => {
    const below = tile(x, y + 1);
    if ((ch === '.' || ch === 'b' || ch === '|' || ch === '*') && (below === '#' || below === '=' || below === 'I') && !isSolid(x, y - 1)) {
      ITEM_SPOTS.push({ x: x * TILE + 4, y: y * TILE + 2 });
    }
  }));
  // An edge wraps if something can pass through it: open cells on both sides of the seam.
  const open = (x, y) => !isSolid(x, y) && !isSlope(x, y);
  wrap.x = BASE.some((_, y) => open(0, y) && open(COLS - 1, y));
  wrap.y = false;
}
export const mapTitle = () => mapName(mapTheme, parseKey(mapKey).seed);
setMap(mapKeyOf('greece', 1));

