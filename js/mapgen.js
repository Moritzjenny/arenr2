// Procedural arenas. A map is identified by "theme:seed"; the same key always generates the same
// map, so the host only ever sends the key. Maps are built across the full width (not mirrored); the
// right edge meets the left one seamlessly, since players walk around the world.
//
// The terrain is a run of columns: flat ground, 45-degree slopes ('/' rising to the right, '\' falling
// to the right) and the odd 2-tile ledge you can jump. On top go themed buildings, towers, walls and
// plants; underneath, sometimes a tunnel. Every surface is reachable: ground steps are at most 2 tiles
// (a jump), and every roof or platform has a ladder.

export const THEMES = {
  greece: {
    name: 'Ancient Greece', base: 28, water: 'edge',
    places: ['Delphi', 'Corinth', 'Argos', 'Olympia', 'Thebes', 'Ithaca', 'Rhodes', 'Mycenae', 'Eleusis', 'Naxos'],
    weapons: ['xiphos', 'xiphos', 'dory', 'dory', 'trident', 'trident', 'bow', 'bow', 'jav', 'jav',
      'stone', 'stone', 'stone', 'firepot', 'firepot', 'boulder', 'shield', 'shield', 'shield'],
  },
  rome: {
    name: 'Ancient Rome', base: 28, water: 'pool',
    places: ['Ostia', 'Pompeii', 'Capua', 'Verona', 'Tarraco', 'Nemausus', 'Aquileia', 'Herculaneum', 'Arelate', 'Lugdunum'],
    weapons: ['gladius', 'gladius', 'gladius', 'dory', 'pilum', 'pilum', 'pilum', 'stone', 'stone',
      'firepot', 'firepot', 'torch', 'torch', 'boulder', 'boulder', 'shield', 'shield', 'shield'],
  },
  norse: {
    name: 'The North', base: 27, water: 'center',
    places: ['Hedeby', 'Birka', 'Kaupang', 'Uppsala', 'Jorvik', 'Ribe', 'Skagen', 'Trondheim', 'Lofoten', 'Borg'],
    weapons: ['handaxe', 'handaxe', 'daneaxe', 'daneaxe', 'hammer', 'dory', 'dory', 'bow', 'bow', 'torch', 'torch',
      'frost', 'frost', 'frost', 'firepot', 'boulder', 'shield', 'shield', 'shield'],
  },
  arcane: {
    name: 'Arcane Wilds', base: 27, water: 'center',
    places: ['Eldmere', 'Starfall', 'Mistvale', 'Thornkeep', 'Glimmerdeep', 'Moonharrow', 'Silverfen', 'Runehollow', 'Wyrmrest', 'Duskmoor'],
    weapons: ['xiphos', 'staff', 'staff', 'staff', 'dory', 'firepot', 'bow', 'jav', 'frost', 'frost', 'frost', 'firepot', 'firepot', 'firepot',
      'torch', 'stone', 'boulder', 'shield', 'shield', 'shield'],
  },
  egypt: { // quicksand pits, sandstorms that push everyone, pyramids
    name: 'Sands of Kemet', base: 28, water: 'center',
    places: ['Thebes', 'Memphis', 'Abydos', 'Karnak', 'Giza', 'Saqqara', 'Amarna', 'Edfu', 'Philae', 'Buhen'],
    weapons: ['khopesh', 'khopesh', 'khopesh', 'dory', 'dory', 'bow', 'bow', 'bow', 'jav', 'jav', 'stone', 'stone',
      'firepot', 'torch', 'boulder', 'shield', 'shield', 'shield'],
  },
  volcano: { // lava lakes that burn and bounce you, eruptions raining embers
    name: 'Ember Peaks', base: 28, water: 'center',
    places: ['Cinderhold', 'Ashfall', 'Emberdeep', 'Slagmoor', 'Brimstone', 'Pyre Gate', 'Obsidia', 'Scorchvale', 'Moltenreach', 'Smoulder'],
    weapons: ['hammer', 'hammer', 'daneaxe', 'handaxe', 'handaxe', 'dory', 'firepot', 'firepot', 'firepot', 'torch', 'torch',
      'frost', 'frost', 'frost', 'boulder', 'boulder', 'stone', 'shield', 'shield', 'shield'],
  },
  caves: { // underground and dark: only fire, crystals and your own lantern give light; pickaxes dig
    name: 'Deep Mines', base: 31, water: 'center',
    places: ['Khazad Ul', 'Ironvein', 'Glitterhall', 'Deepdelve', 'Copperhollow', 'Gloomshaft', 'Stonebarrow', 'Undermarch', 'Silverpit', 'Darkholm'],
    weapons: ['pickaxe', 'pickaxe', 'pickaxe', 'handaxe', 'hammer', 'torch', 'torch', 'torch', 'bow', 'stone', 'stone',
      'frost', 'firepot', 'boulder', 'shield', 'shield', 'shield'],
  },
};
export const THEME_IDS = Object.keys(THEMES);

function mulberry32(a) {
  return () => {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export function mapName(theme, seed) {
  const def = THEMES[theme] || THEMES.greece;
  return def.places[(seed >>> 0) % def.places.length];
}

// Returns the map as an array of strings (rows x width).
export function generate(theme, seed, rows, half) { // half: the full width in tiles
  const def = THEMES[theme] || THEMES.greece;
  const R = mulberry32(seed * 2654435761 ^ theme.length * 97);
  const ri = (a, b) => a + Math.floor(R() * (b - a + 1));
  const chance = p => R() < p;
  const pick = a => a[Math.floor(R() * a.length)];

  const g = Array.from({ length: rows }, () => Array(half).fill('.'));
  const get = (x, y) => (x >= 0 && x < half && y >= 0 && y < rows ? g[y][x] : '#');
  const set = (x, y, ch) => { if (x >= 0 && x < half && y >= 0 && y < rows) g[y][x] = ch; };
  const rect = (x0, y0, x1, y1, ch) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) set(x, y, ch); };

  // ---------------- 1. terrain columns ----------------
  // col = { k: 'flat' | '/' | '\\', h }: for flat, h is the top solid row; for a slope, h is the slope tile's row.
  const LO = 16, HI = 35;
  const cols = [];
  let cur = def.base + ri(-2, 2);
  const flat = n => { for (let i = 0; i < n && cols.length < half; i++) cols.push({ k: 'flat', h: cur }); };
  const slope = (dir, n) => { // dir -1: going up (rising to the right), +1: going down
    for (let i = 0; i < n && cols.length < half; i++) {
      if (dir < 0) { if (cur - 1 < LO) break; cur--; cols.push({ k: '/', h: cur }); }
      else { if (cur + 1 > HI) break; cols.push({ k: '\\', h: cur }); cur++; }
    }
  };
  let wl = null; // water level (top water row), if any
  // The world either wraps around left/right (open edges) or is closed in by cliffs on both sides.
  const wx = chance(0.65);
  // Per-map character: long flat plateaus or rolling hills.
  const flatLo = ri(3, 6), flatHi = flatLo + ri(3, 8), slopeP = 0.6 + R() * 0.35, slopeMax = ri(3, 8);
  const bay = wx && def.water === 'edge' && chance(0.8);
  const basin = (def.water === 'center' || (def.water === 'edge' && !wx)) && chance(def.water === 'center' ? 0.85 : 0.6);
  const seeds = []; // where the bay / fjord water starts filling from
  if (bay) { // a bay across the wrap seam: low shore at both edges
    cur = HI - ri(0, 1);
    flat(ri(2, 4));
    const depth = ri(3, 4);
    wl = cur - depth;
    slope(-1, depth + ri(1, 2));
    seeds.push(0, half - 1);
  }
  const h0 = cols.length ? cols[0].h : cur; // the height to come back to at the right edge
  let lots = ri(1, 2); // wide plateaus kept for large buildings
  const basinAt = basin ? ri(Math.floor(half * 0.25), Math.floor(half * 0.6)) : -1;
  let basinDone = false, basinTop = null, basinX0 = 0, basinX1 = -1;
  // Alternate plateaus (room to build on) with transitions: a slope, or now and then a 2-tile ledge.
  while (cols.length < half - 24) {
    const lot = lots > 0 && cols.length > 4 && chance(0.35); if (lot) lots--;
    flat(Math.min(half - 24 - cols.length, lot ? ri(15, 20) : ri(flatLo, flatHi)));
    if (cols.length >= half - 24) break; // leave room to get back to the starting height
    if (basin && !basinDone && (cols.length >= basinAt || cols.length >= half - 44)) { // a fjord / lake
      basinDone = true;
      const depth = ri(3, 4), top = cur;
      basinTop = top; basinX0 = cols.length;
      slope(1, depth + ri(0, 1));
      wl = Math.max(top + 1, cur - depth);
      flat(ri(3, 6)); seeds.push(cols.length - 2);
      slope(-1, cur - top + pick([-1, 0, 1]));
      basinX1 = cols.length - 1;
      continue;
    }
    if (R() < slopeP) {
      // drift back toward the base height so maps don't run off to the top or bottom
      const dir = cur < def.base - 6 ? 1 : cur > def.base + 4 ? -1 : pick([-1, 1]);
      slope(dir, ri(2, slopeMax));
    } else {
      const d = pick([-2, 2]);
      if (cur + d >= LO && cur + d <= HI && (!bay || cur + d <= wl)) cur += d;
    }
    if (bay && cur > wl) slope(-1, cur - wl + 1); // keep the land above the bay's water
  }
  // close the loop: end at the starting height (with the other shore of the bay, if any)
  const tail = bay ? ri(2, 4) : 0;
  flat(half - cols.length - Math.abs(cur - h0) - tail);
  while (cur !== h0 && cols.length < half) slope(cur < h0 ? 1 : -1, 1);
  while (cols.length < half) cols.push({ k: 'flat', h: cur });

  cols.forEach((c, x) => {
    if (c.k === 'flat') rect(x, c.h, x, rows - 1, '#');
    else { set(x, c.h, c.k); rect(x, c.h + 1, x, rows - 1, '#'); }
  });
  // Roman towns sometimes have a bath / fountain pool in a dip
  if (def.water === 'pool' && chance(0.5)) {
    const dips = [];
    for (let x = 2; x < half - 4; x++) if (cols[x].k === 'flat' && cols.slice(x, x + 4).every(c => c.k === 'flat' && c.h === cols[x].h) && !(bay && cols[x].h > wl)) dips.push(x);
    if (dips.length) {
      const x0 = pick(dips), h = cols[x0].h, w = ri(3, 4);
      rect(x0, h, x0 + w - 1, h + 1, '~');
      for (let x = x0; x < x0 + w; x++) cols[x] = { k: 'pool', h: h + 2 };
    }
  }
  // the bay / fjord
  const wet = Array(half).fill(false);
  if (wl !== null) for (const x0 of seeds) for (const step of [-1, 1]) { // fill outward from each seed, only while below the water line
    for (let x = x0; x >= 0 && x < half && cols[x].h > wl && cols[x].k !== 'pool'; x += step) {
      if (!wet[x]) { rect(x, wl, x, cols[x].h - 1, '~'); wet[x] = true; }
    }
  }
  const dry = x => cols[x].k === 'flat' && !wet[x];
  if (theme === 'norse' && wl !== null) { // ice floes on the fjord
    const open = x => [-2, -1, 0, 1, 2, 3].every(d => get(x + d, wl) === '~' && get(x + d, wl + 1) === '~'); // never against the bank
    for (let x = 0; x < half; x++) if (open(x) && chance(0.18)) { set(x, wl, 'I'); if (chance(0.5)) set(x + 1, wl, 'I'); x += 3; }
  }

  if (theme === 'volcano' && basinTop !== null && wl !== null && chance(0.8)) { // a stone bridge over the lava lake
    for (let x = basinX0; x <= basinX1; x++) if (cols[x].h > basinTop && get(x, basinTop) === '.') set(x, basinTop, '=');
  }

  // closed left/right edges: a rock cliff up to the top of the world on each side
  // closed edges: rock faces that lean back as they rise, in uneven steps of 3-5 rows (too tall to climb)
  let cliffL = 0, cliffR = 0;
  if (!wx) for (const side of [0, 1]) {
    const ground = side ? cols[half - 1].h : cols[0].h;
    let w = ri(1, 2), y = 0, maxW = 1;
    const widths = [];
    while (y < rows) {
      const run = ri(3, 5);
      for (let k = 0; k < run && y < rows; k++, y++) widths[y] = w;
      if (y < ground) w = Math.min(w + (chance(0.6) ? 1 : 0), 5); // wider towards the bottom
    }
    for (let yy = 0; yy < rows; yy++) {
      const ww = widths[yy];
      maxW = Math.max(maxW, yy < ground ? ww : 0);
      if (side) rect(half - ww, yy, half - 1, yy, '#'); else rect(0, yy, ww - 1, yy, '#');
    }
    if (side) cliffR = maxW; else cliffL = maxW;
  }
  for (let x = 0; x < half; x++) if (!wx && (x < cliffL + 1 || x >= half - cliffR - 1)) { cols[x] = { ...cols[x], k: 'cliff' }; wet[x] = false; }

  // ---------------- 2. what's free to build on ----------------
  const used = Array(half).fill(false); // columns taken by a structure or ladder
  const runs = [];
  for (let x = 0; x < half;) {
    if (!dry(x)) { x++; continue; }
    let e = x;
    while (e + 1 < half && dry(e + 1) && cols[e + 1].h === cols[x].h) e++;
    runs.push({ x0: x, x1: e, h: cols[x].h });
    x = e + 1;
  }
  const free = (x0, x1) => { for (let x = x0; x <= x1; x++) if (x < 0 || x >= half || used[x]) return false; return true; };
  const take = (x0, x1) => { for (let x = Math.max(0, x0); x <= Math.min(half - 1, x1); x++) used[x] = true; };

  // ---------------- 3. a tunnel under the ground between two points, with a ladder down at each end ----------------
  const tunnelChance = { greece: 0.6, rome: 0.7, norse: 0.45, arcane: 0.5, egypt: 0.6, volcano: 0.35, caves: 0.8 }[theme];
  if (chance(tunnelChance)) {
    const starts = [];
    for (const r of runs) for (let x = r.x0 + 1; x <= r.x1 - 1; x++) if (x >= 2 && x <= half - 3) starts.push(x);
    const xa = starts.length ? pick(starts) : -1, ends = starts.filter(x => x - xa >= 12 && x - xa <= 32);
    if (ends.length) {
      const xb = pick(ends);
      let deepest = 0;
      for (let x = xa; x <= xb; x++) deepest = Math.max(deepest, cols[x].h + (cols[x].k === 'flat' ? 0 : 1));
      const tr = deepest + 3;
      if (tr + 1 <= rows - 3) {
        rect(xa, tr, xb, tr + 1, 'b');
        rect(xa, cols[xa].h, xa, tr + 1, 'H'); rect(xb, cols[xb].h, xb, tr + 1, 'H');
        take(xa - 1, xa + 1); take(xb - 1, xb + 1);
        if (theme === 'rome') { // a sewer: a shallow channel of water along the floor
          for (let x = xa + 2; x < xb - 1; x++) if (get(x, tr + 1) === 'b' && chance(0.5)) set(x, tr + 2, '~');
        }
      }
    }
  }

  const back = (x0, y0, x1, y1) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (get(x, y) === '.') set(x, y, 'b'); };
  const ladder = (x, y0, y1) => rect(x, y0, x, y1, 'H');

  // ---------------- 3b. something only this theme has ----------------
  if (theme === 'greece' && bay) { // a wooden pier out over the bay
    const side = pick([0, 1]);
    let x = side ? half - 1 : 0; const step = side ? -1 : 1;
    while (x >= 0 && x < half && wet[x]) x += step;
    if (x >= 0 && x < half) {
      const hs = wl - 1; // just above the water, a jump up from the beach
      for (let i = 1, n = ri(4, 6); i <= n; i++) {
        const px = x - step * i; if (px < 0 || px >= half || !wet[px]) break;
        set(px, hs, '=');
      }
      take(x - 1, x + 1);
    }
  }
  if (theme === 'rome' && chance(0.75)) { // an aqueduct: a stone walkway on arches, ladders at both ends
    const spans = [];
    for (let x = 3; x < half - 14; x++) {
      const len = ri(9, 14); let ok = true, hi = 99;
      for (let k = x - 1; k <= x + len; k++) { if (k < 0 || k >= half || used[k] || wet[k] || cols[k].k === 'cliff' || cols[k].k === 'pool') ok = false; else hi = Math.min(hi, cols[k].h); }
      if (ok && hi - 7 >= 6) spans.push([x, x + len - 1, hi - 7]);
    }
    if (spans.length) {
      const [a, b, y] = pick(spans);
      rect(a, y, b, y, '#');
      for (let x = a + 2; x < b - 1; x += 4) for (let yy = y + 1; yy < cols[x].h && get(x, yy) === '.'; yy++) set(x, yy, '|');
      ladder(a, y, cols[a].h - 1 + (cols[a].k === 'flat' ? 0 : 0)); ladder(b, y, cols[b].h - 1);
      take(a - 1, b + 1);
    }
  }
  if (theme === 'egypt') { // quicksand pits: you sink in slowly and wade out at a crawl
    for (let i = ri(1, 3), tries = 0; i > 0 && tries < 40; tries++) {
      const r = pick(runs); if (!r || r.x1 - r.x0 < 8) continue;
      const w = ri(3, 5), x0 = ri(r.x0 + 2, r.x1 - w - 1);
      if (!free(x0 - 1, x0 + w) || wet[x0]) continue;
      rect(x0, r.h, x0 + w - 1, r.h + 1, 'q');
      for (let x = x0; x < x0 + w; x++) cols[x] = { k: 'pool', h: r.h + 2 };
      take(x0 - 1, x0 + w); i--;
    }
  }
  if (theme === 'norse') { // patches of slick ice on the ground
    for (let i = ri(1, 3), tries = 0; i > 0 && tries < 40; tries++) {
      const r = pick(runs); if (!r || r.x1 - r.x0 < 4) continue;
      const x0 = ri(r.x0, r.x1 - 3), n = Math.min(r.x1 - x0 + 1, ri(3, 6));
      if (wet[x0]) continue;
      for (let x = x0; x < x0 + n; x++) if (get(x, r.h) === '#') set(x, r.h, 'I');
      i--;
    }
  }

  // ---------------- 4. buildings ----------------

  // A hall: columns or walls, a roof you can reach by a ladder inside, and a gable / pediment on top.
  const roofs = []; // walkable roof tops: { a, b, y } (columns a..b, standing on row y)
  function hall(x0, x1, h, toCenter) {
    const H = ri(6, 8), roof = h - H - 1; // roof row (interior is roof+1 .. h-1)
    if (roof - 5 < 4) return false;
    const walls = theme === 'norse' || theme === 'volcano' || theme === 'caves';
    back(x0 + (walls ? 1 : 0), roof + 1, x1 - (walls && !toCenter ? 1 : 0), h - 1);
    if (walls) { // longhouse: plank walls with doorways
      rect(x0, roof + 1, x0, h - 3, '#');
      if (!toCenter) rect(x1, roof + 1, x1, h - 3, '#');
    } else { // colonnade
      for (let x = x0; x <= x1; x += 3) rect(x, roof + 1, x, h - 1, '|');
      if (!toCenter) rect(x1, roof + 1, x1, h - 1, '|');
    }
    rect(x0 - 1, roof, x1 + (toCenter ? 0 : 1), roof, '#');
    if (theme !== 'norse') rect(x0 - 1, roof - 1, x1 + (toCenter ? 0 : 1), roof - 1, '#'); // entablature
    const top = theme === 'norse' ? roof : roof - 1;
    // gable / pediment: steps in by 1 (norse, steep) or 2 (classical, shallow); the ladder column stays open
    const stepIn = theme === 'norse' ? 1 : 2;
    for (let k = 1; ; k++) {
      const a = x0 + 1 + k * stepIn, b = toCenter ? x1 : x1 - 1 - k * stepIn, y = top - k;
      if (a > b || y < 3) break;
      rect(a, y, b, y, '#');
      if (theme === 'norse' && k >= 3) break;
      if (theme !== 'norse' && k >= 2) break;
    }
    ladder(x0 + 1, top, h - 1);
    if (theme === 'norse') set(Math.round((x0 + x1) / 2), h - 1, 'f'); // fire pit
    else if (chance(0.6)) set(x0 + 2 + ri(0, 1), h - 1, 'f');
    roofs.push({ a: x0 - 1, b: x1 + 1, y: top });
    take(x0 - 1, x1 + 1);
    return true;
  }

  // A house: walls with doorways, a flat roof (gabled up north), a ladder inside to the roof.
  function house(x0, x1, h) {
    const H = ri(4, 5), roof = h - H - 1;
    if (roof < 6) return false;
    back(x0 + 1, roof + 1, x1 - 1, h - 1);
    rect(x0, roof + 1, x0, h - 3, '#'); rect(x1, roof + 1, x1, h - 3, '#');
    rect(x0 - (theme === 'rome' ? 1 : 0), roof, x1 + (theme === 'rome' ? 1 : 0), roof, '#');
    if (theme === 'norse') rect(x0 + 3, roof - 1, x1 - 1, roof - 1, '#');
    ladder(x0 + 1, roof, h - 1);
    if (chance(0.4)) set(x1 - 1, h - 1, 'f');
    roofs.push({ a: x0 - (theme === 'rome' ? 1 : 0), b: x1 + (theme === 'rome' ? 1 : 0), y: roof });
    take(x0 - 1, x1 + 1);
    return true;
  }

  // A tower: posts, a lookout platform and a ladder.
  function tower(x0, x1, h) {
    const top = h - ri(7, 9);
    if (top < 5) return false;
    rect(x0, top, x1, top, '=');
    rect(x0, top + 1, x0, h - 1, '|'); rect(x1, top + 1, x1, h - 1, '|');
    ladder(x0 + 1, top, h - 1);
    roofs.push({ a: x0, b: x1, y: top });
    take(x0 - 1, x1 + 1);
    return true;
  }

  // A low wall to take cover behind: 1 tile high and 2-3 wide, hopped with a jump.
  function wall(x0, x1, h) { rect(x0, h - 1, x1, h - 1, '#'); take(x0, x1); return true; }

  // A large building: several floors joined by ladders that alternate sides, doors at ground level,
  // windows upstairs, a walkable roof. Greece: a stoa with a colonnade below and a pediment;
  // Rome: an insula with a walled flat roof; North: a two-storey longhouse with a steep gable;
  // magic: a narrow mage tower with a spire.
  function big(x0, x1, h) {
    if (theme === 'egypt') return pyramid(x0, x1, h);
    const stories = theme === 'rome' ? ri(2, 3) : theme === 'arcane' ? ri(3, 4) : 2, SH = 4; // interior rows per floor
    const roof = h - stories * (SH + 1);
    if (roof < 6) return false;
    back(x0 + 1, roof + 1, x1 - 1, h - 1);
    for (let st = 0; st < stories; st++) {
      const fl = h - st * (SH + 1), ceil = fl - SH - 1; // floor row under this storey, ceiling row above it
      const colonnade = theme === 'greece' && st === 0;
      for (const wx of [x0, x1]) {
        if (colonnade) rect(wx, ceil + 1, wx, fl - 1, '|');
        else {
          rect(wx, ceil + 1, wx, fl - 1, '#');
          if (st === 0) rect(wx, fl - 2, wx, fl - 1, 'b'); // doorway
          else if (chance(0.7)) { // window, often with a balcony outside it
            rect(wx, fl - 3, wx, fl - 2, 'b');
            if (chance(0.6)) {
              const dir = wx === x0 ? -1 : 1;
              for (let k = 1, n = ri(2, 3); k <= n; k++) { const bx = wx + dir * k; if (get(bx, fl) !== '.' || get(bx, fl - 1) !== '.') break; set(bx, fl, '='); take(bx, bx); }
            }
          }
        }
      }
      if (colonnade) for (let x = x0 + 3; x < x1 - 1; x += 3) rect(x, ceil + 1, x, fl - 1, '|');
      const ledge = (theme === 'rome' || theme === 'caves' || theme === 'volcano') && st === stories - 1 ? 1 : 0;
      rect(x0 - ledge, ceil, x1 + ledge, ceil, '#');
      ladder(st % 2 ? x1 - 1 : x0 + 1, ceil, fl - 1);
      if (st === 0 && chance(0.6)) set(Math.round((x0 + x1) / 2), fl - 1, 'f');
    }
    // a cellar under the ground floor, down a ladder
    if (chance(0.6) && h + 5 < rows - 1) {
      let solid = true;
      for (let y = h; y <= h + 4 && solid; y++) for (let x = x0; x <= x1; x++) if (get(x, y) !== '#') { solid = false; break; }
      if (solid) { rect(x0 + 1, h + 1, x1 - 1, h + 3, 'b'); ladder(x1 - 2, h, h + 3); if (chance(0.5)) set(x0 + 2, h + 3, 'f'); }
    }
    const flatTop = theme === 'rome' || theme === 'caves' || theme === 'volcano';
    roofs.push(theme === 'greece' ? { a: x0 - 1, b: x1 + 1, y: roof - 1 } : flatTop ? { a: x0 - 1, b: x1 + 1, y: roof } : { a: x0, b: x1, y: roof });
    if (flatTop) { set(x0 - 1, roof - 1, '#'); set(x1 + 1, roof - 1, '#'); } // parapet
    else {
      const step = theme === 'greece' ? 2 : 1, maxK = theme === 'greece' ? 2 : theme === 'norse' ? 4 : 99;
      if (theme === 'greece') { // entablature, with the top ladder carried up through it
        rect(x0 - 1, roof - 1, x1 + 1, roof - 1, '#');
        set((stories - 1) % 2 ? x1 - 1 : x0 + 1, roof - 1, 'H');
      }
      const top = theme === 'greece' ? roof - 1 : roof;
      for (let k = 1; k <= maxK; k++) {
        const a = x0 + 1 + k * step, b = x1 - 1 - k * step, y = top - k;
        if (a > b || y < 2) break;
        rect(a, y, b, y, '#');
      }
    }
    take(x0 - 1, x1 + 1);
    return true;
  }
  // A stepped pyramid: every step is one jump up. Inside, a passage at ground level and a burial chamber
  // above it, reached by a ladder; a shaft leads up to the flat top.
  function pyramid(x0, x1, h) {
    const n = Math.floor((x1 - x0) / 2), apex = h - n;
    if (apex < 6) return false;
    for (let k = 0; k < n; k++) rect(x0 + k, h - 1 - k, x1 - k, h - 1 - k, '#');
    // a passage through the base, a doorway at each end; the outer steps are reached from the top
    rect(x0, h - 2, x1, h - 1, 'b');
    const mid = Math.round((x0 + x1) / 2), cw = Math.max(2, Math.floor(n / 3));
    const ch = h - 4 - 3; // the chamber's top row
    if (apex < ch - 2) {
      rect(mid - cw, ch, mid + cw, ch + 2, 'b');
      ladder(mid, ch, h - 1);
      set(mid - cw, ch + 2, 'f'); set(mid + cw, ch + 2, 'f');
      ladder(mid + cw - 1 < mid + 1 ? mid + 1 : mid + cw - 1, apex, ch); // the shaft up to the top
    } else ladder(mid, apex, h - 1);
    roofs.push({ a: mid - 1, b: mid + 1, y: apex });
    take(x0 - 1, x1 + 1);
    return true;
  }
  const bigW = { greece: [13, 17], rome: [11, 15], norse: [13, 18], arcane: [7, 9], egypt: [11, 19], volcano: [9, 13], caves: [10, 14] }[theme];
  let bigs = 0;
  for (const r of runs.slice().sort((a, b) => (b.x1 - b.x0) - (a.x1 - a.x0))) {
    if (bigs >= 2) break;
    const room = r.x1 - r.x0 - 2; // keep a free column at each end
    if (room < bigW[0]) continue;
    const w = ri(bigW[0], Math.min(bigW[1], room)), x0 = r.x0 + 1 + ri(0, room - w), x1 = x0 + w - 1;
    if (free(x0 - 1, x1 + 1) && big(x0, x1, r.h)) bigs++;
  }

  const counts = { hall: 0, house: 0, tower: 0, wall: 0 };
  const order = runs.slice().sort(() => R() - 0.5);
  for (const r of order) {
    let x = r.x0 + 1;
    while (x <= r.x1 - 1) {
      const room = r.x1 - x; // columns left in this run (keeping 1 free at the end)
      const opts = [];
      if (room >= 9 && counts.hall < 3) opts.push('hall');
      if (room >= 6 && counts.house < 7) opts.push('house');
      if (room >= 5 && counts.tower < 3) opts.push('tower');
      if (room >= 4 && counts.wall < 2 && chance(0.3)) opts.push('wall');
      if (!opts.length || chance(0.05)) { x += 2; continue; }
      const kind = pick(opts);
      let w = kind === 'hall' ? ri(8, Math.min(11, room)) : kind === 'house' ? ri(5, Math.min(7, room)) : kind === 'tower' ? ri(4, 5) : ri(2, 3);
      const x1 = x + w - 1;
      if (!free(x - 1, x1 + 1)) { x++; continue; }
      const ok = kind === 'hall' ? hall(x, x1, r.h, false) : kind === 'house' ? house(x, x1, r.h) : kind === 'tower' ? tower(x, x1, r.h) : wall(x, x1, r.h);
      if (ok) { counts[kind]++; x = x1 + 3; } else x++;
    }
  }

  // ---------------- 4a. plank bridges between neighbouring roofs of about the same height ----------------
  roofs.sort((p, q) => p.a - q.a);
  for (let i = 0; i + 1 < roofs.length; i++) {
    const L = roofs[i], Rr = roofs[i + 1], gap = Rr.a - L.b - 1;
    if (gap < 2 || gap > 14 || Math.abs(L.y - Rr.y) > 1 || !chance(0.8)) continue;
    const y = Math.max(L.y, Rr.y);
    let clear = true;
    for (let x = L.b + 1; x < Rr.a && clear; x++) for (let k = 0; k <= 2; k++) if (get(x, y - k) !== '.') { clear = false; break; }
    if (clear) for (let x = L.b - 1; x <= Rr.a + 1; x++) if (get(x, y) === '.') set(x, y, '='); // reaches right up to both roofs
  }

  // ---------------- 4b. teleporters (magic theme): 2 or 3, spread across the map ----------------
  if (theme === 'arcane') {
    const n = chance(0.5) ? 2 : 3, spots = [];
    for (let x = 2; x < half - 2; x++) if (dry(x) && !used[x] && get(x, cols[x].h - 1) === '.' && get(x, cols[x].h - 2) === '.' && cols[x].k === 'flat') spots.push(x);
    const placed = [];
    for (let i = 0; i < n; i++) {
      const lo = Math.floor(half * i / n), hiX = Math.floor(half * (i + 1) / n);
      const opts = spots.filter(x => x >= lo + 2 && x < hiX - 2 && placed.every(p => Math.abs(p - x) > 10));
      if (!opts.length) continue;
      const x = pick(opts); placed.push(x);
      set(x, cols[x].h - 1, String(placed.length)); take(x - 1, x + 1);
    }
  }

  // ---------------- 4c. caves: a rock ceiling over everything, with stalactites ----------------
  if (theme === 'caves') {
    const p1 = R() * 6, p2 = R() * 6;
    for (let x = 0; x < half; x++) {
      let top = 0; while (top < rows && get(x, top) === '.') top++; // highest thing in this column
      const want = 10 + Math.round(4 * Math.sin(x * 0.11 + p1) + 2 * Math.sin(x * 0.37 + p2));
      const c = Math.max(1, Math.min(want, top - 5));
      rect(x, 0, x, c - 1, '#');
      if (chance(0.12) && top - c >= 8) { set(x, c, '#'); if (chance(0.4)) set(x, c + 1, '#'); } // a stalactite
    }
  }

  // ---------------- 5. plants, braziers, spawns ----------------
  const ground = [];
  for (let x = 0; x < half; x++) if (dry(x) && get(x, cols[x].h - 1) === '.') ground.push(x);
  // Not every map has bushes; those that do get a few separate clumps, 1-3 tiles wide.
  const clumps = chance(0.4) ? 0 : ri(2, 5);
  const okBush = xx => xx >= 0 && xx < half && dry(xx) && !used[xx] && get(xx, cols[xx].h - 1) === '.';
  for (let tries = 0, placed = 0; placed < clumps && tries < 60; tries++) {
    const x = pick(ground), n = ri(1, 3);
    let ok = x > 1;
    for (let i = -2; i < n + 2 && ok; i++) if (!okBush(x + i) && (i >= 0 && i < n || get(x + i, cols[Math.max(0, Math.min(half - 1, x + i))].h - 1) === '*')) ok = false;
    for (let i = 0; i < n && ok; i++) if (cols[x + i].h !== cols[x].h) ok = false;
    if (!ok) continue;
    for (let i = 0; i < n; i++) { set(x + i, cols[x].h - 1, '*'); used[x + i] = true; }
    placed++;
  }
  if (theme === 'greece') { // amphorae: smash them for a weapon
    for (let i = ri(3, 5), tries = 0; i > 0 && tries < 80; tries++) {
      const x = pick(ground); if (x === undefined) break;
      if (used[x] || get(x, cols[x].h - 1) !== '.') continue;
      set(x, cols[x].h - 1, 'a'); used[x] = true; i--;
    }
  }
  if (theme === 'caves') { // glowing crystal clusters
    for (let i = ri(5, 9), tries = 0; i > 0 && tries < 80; tries++) {
      const x = pick(ground); if (x === undefined) break;
      if (used[x] || get(x, cols[x].h - 1) !== '.') continue;
      set(x, cols[x].h - 1, 'c'); used[x] = true; i--;
    }
  }
  const fireP = theme === 'caves' ? 0.07 : 0.04;
  if (theme !== 'norse') for (const x of ground) if (!used[x] && get(x, cols[x].h - 1) === '.' && chance(fireP)) { set(x, cols[x].h - 1, 'f'); used[x] = true; }

  // spawn points spread over the map: outdoors on the ground and indoors
  const spots = [];
  for (let x = 1; x < half; x++) {
    if (!dry(x)) continue;
    const y = cols[x].h - 1, t = get(x, y);
    if ((t === '.' || t === 'b') && get(x, y - 1) !== '#') spots.push(x);
  }
  if (spots.length < 3) for (let x = 1; x < half; x++) if (!wet[x] && get(x, cols[x].h - 1) === '.' && cols[x].k === 'flat') spots.push(x);
  const want = 12;
  for (let i = 0; i < want && spots.length; i++) {
    const x = spots[Math.min(spots.length - 1, Math.floor((i + 0.5) / want * spots.length))];
    set(x, cols[x].h - 1, 'S');
  }
  return g.map(r => r.join(''));
}
