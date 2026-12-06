// Arena layout. Each row is the left half (20 tiles); it is mirrored to make a fair, symmetric map.
// '#' stone  '=' one-way platform  'S' player spawn  '.' air
// Open edges wrap around: walk off the side or fall through the floor gap to come out the other side.
// Every surface is at most 4 tiles above the next one, so everything is reachable with a normal jump.
export const TILE = 8, COLS = 40, ROWS = 22, W = COLS * TILE, H = ROWS * TILE;

const HALF = [
  '###############.....',
  '#...................',
  '#...................',
  '#..S...........S....',
  '#####......########.',
  '#...................',
  '#...................',
  '#...................',
  '.......====.........',
  '....................',
  '....................',
  '..S.................',
  '####.........=======',
  '#...................',
  '#...................',
  '#..=====....###.....',
  '#...................',
  '#...................',
  '#.......====........',
  '#...................',
  '#.......S...........',
  '###############.....',
];

export const MAP = HALF.map(r => {
  r = r.padEnd(20, '.').slice(0, 20);
  return r + [...r].reverse().join('');
});

export const mod = (a, n) => ((a % n) + n) % n;
export const tile = (cx, cy) => MAP[mod(cy, ROWS)][mod(cx, COLS)];
export const isSolid = (cx, cy) => tile(cx, cy) === '#';
export const isPlat = (cx, cy) => tile(cx, cy) === '=';
// Shortest signed distance from a to b on a wrapping axis of size n.
export const wdelta = (a, b, n) => mod(b - a + n / 2, n) - n / 2;

export const SPAWNS = [];
// Every open cell with a floor beneath it: candidate spots for random weapon drops.
export const ITEM_SPOTS = [];
MAP.forEach((row, y) => [...row].forEach((ch, x) => {
  if (ch === 'S') SPAWNS.push({ x: x * TILE + 1, y: (y + 1) * TILE - 14 });
  const below = tile(x, y + 1);
  if (ch !== '#' && ch !== '=' && (below === '#' || below === '=') && !isSolid(x, y - 1)) {
    ITEM_SPOTS.push({ x: x * TILE + 4, y: y * TILE + 2 });
  }
}));
