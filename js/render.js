// Pixel-art renderer, flat "no outline" style: shapes are read from colour and shading only.
// Draws a snapshot "view" (same shape on host and clients).
import { TILE, W, H, COLS, ROWS, isSolid, isPlat, mod } from './level.js';
import { COLORS, PW, PH, ITEMS } from './sim.js';
import { sfx } from './sfx.js';

const PAL = {
  s: '#e8b48a', S: '#c48a62', e: '#3a2a3e',
  h: '#d49a3a', H: '#f2c66a', d: '#a36d22', D: '#7a5018',
  l: '#6b4428', L: '#9a6a3a', W: '#eef0f6', V: '#a8aec0', w: '#efe6d4',
};
const SANDAL = '#6b4428';

// Warrior facing right; torso spans columns 3..8. c/C = team colour light/dark.
const BODY = [
  '....ccc.....',
  '...cccCc....',
  '...HHHHhh...',
  '..HHhhhhhh..',
  '..hhhhdsss..',
  '..dhhhdses..',
  '...dhhhss...',
  '....dSss....',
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
};
// [handX, handY, angle] per weapon and state, facing right. 'aim' = follow the player's aim.
const POSES = {
  fists: { idle: [8, 9], windup: [4, 8], strike: [11, 8], recover: [8, 8], twind: [4, 4], trec: [10, 6], stagger: [6, 9] },
  sword: { idle: [8, 9, -1.1], windup: [4, 4, -2.4], strike: [9, 9, 0.5], recover: [8, 10, 1.0], twind: [3, 2, -2.4], stagger: [7, 9, -0.6] },
  spear: { idle: [8, 9, -1.5708], windup: [3, 8, 0], strike: [11, 8, 0], recover: [7, 8, 0], twind: [2, 4, 'aim'], stagger: [6, 9, -1.0] },
  axe: { idle: [8, 9, -1.9], windup: [6, 2, -2.6], strike: [10, 9, 0.9], recover: [8, 10, 1.3], twind: [3, 2, -2.4], stagger: [6, 9, -1.2] },
  bow: { idle: [9, 8, 'aim'], windup: [10, 8, 'aim'], strike: [9, 8, 'aim'], recover: [9, 8, 'aim'], twind: [3, 2, -1.0], stagger: [7, 9, 0.4] },
  jav: { idle: [8, 9, -1.5708], windup: [2, 4, 'aim'], strike: [10, 7, 'aim'], recover: [10, 7, 'aim'], twind: [2, 4, 'aim'], stagger: [6, 9, -1.0] },
};

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map(v => Math.max(0, Math.min(255, Math.round(v * f))));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}
function makeSprite(grid, color) {
  const c = document.createElement('canvas'); c.width = grid[0].length; c.height = grid.length;
  const g = c.getContext('2d');
  grid.forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch === '.') return;
    g.fillStyle = ch === 'c' ? color : ch === 'C' ? shade(color, 0.68) : PAL[ch];
    g.fillRect(x, y, 1, 1);
  }));
  return c;
}
function hash(x, y) { let n = x * 374761393 + y * 668265263; n = (n ^ (n >> 13)) * 1274126177; return ((n ^ (n >> 16)) >>> 0) / 4294967296; }
function wrapOffsets(x, y, m) {
  const xs = [0], ys = [0];
  if (x < m) xs.push(W); if (x > W - m) xs.push(-W);
  if (y < m) ys.push(H); if (y > H - m) ys.push(-H);
  const out = [];
  for (const a of xs) for (const b of ys) out.push([a, b]);
  return out;
}

function buildBackground() {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  const img = g.createImageData(W, H), d = img.data;
  const sky = [[24, 18, 44], [44, 30, 72], [92, 46, 92], [168, 74, 84], [222, 128, 88], [240, 176, 110]];
  const bayer = [0.1, 0.6, 0.85, 0.35];
  const set = (x, y, rgb) => { const i = (y * W + x) * 4; d[i] = rgb[0]; d[i + 1] = rgb[1]; d[i + 2] = rgb[2]; d[i + 3] = 255; };
  for (let y = 0; y < H; y++) {
    const t = Math.min(0.999, y / 130) * (sky.length - 1), k = Math.floor(t), fr = t - k;
    for (let x = 0; x < W; x++) set(x, y, fr > bayer[(x & 1) + (y & 1) * 2] ? sky[k + 1] : sky[k]);
  }
  const sx = 160, sy = 112, sr = 30;
  for (let y = sy - sr; y <= sy; y++) for (let x = sx - sr; x <= sx + sr; x++) {
    if ((x - sx) ** 2 + (y - sy) ** 2 > sr * sr) continue;
    const gap = y > sy - 14 && (y % 4 === 0 || (y > sy - 6 && y % 2 === 0));
    if (!gap) set(x, y, y < sy - 18 ? [252, 226, 150] : [248, 200, 120]);
  }
  const layer = (base, amp, f1, f2, col) => {
    for (let x = 0; x < W; x++) {
      const top = Math.round(base - amp * (Math.sin(x * f1) * 0.6 + Math.sin(x * f2 + 1.7) * 0.4 + 0.3));
      for (let y = Math.max(0, top); y < H; y++) set(x, y, col);
    }
  };
  layer(118, 16, 0.031, 0.083, [86, 46, 82]);
  layer(132, 12, 0.045, 0.12, [58, 34, 64]);
  const colCol = [44, 28, 54], colLit = [52, 34, 64];
  for (const [x, h, broken] of [[52, 52, 0], [76, 40, 1], [100, 48, 0], [214, 46, 0], [238, 38, 1], [262, 54, 0]]) {
    const top = 150 - h;
    for (let y = top; y < H; y++) for (let i = 0; i < 7; i++) {
      if (broken && y < top + 6 && i > 3 + ((y - top) % 3)) continue;
      set(x + i, y, i < 2 ? colLit : colCol);
    }
    if (!broken) for (let y = top - 3; y < top; y++) for (let i = -2; i < 9; i++) set(x + i, y, colCol);
  }
  for (let y = 150; y < H; y++) for (let x = 0; x < W; x++) set(x, y, [34, 22, 44]);
  g.putImageData(img, 0, 0);

  // Flat stone: bricks are told apart by tone, not by dark mortar lines.
  const stone = ['#6e6584', '#675e7c', '#766d8d'];
  for (let ty = 0; ty < ROWS; ty++) for (let tx = 0; tx < COLS; tx++) {
    const X = tx * TILE, Y = ty * TILE;
    if (isSolid(tx, ty)) {
      const off = (tx + ty) & 1 ? 3 : 0;
      for (let half = 0; half < 2; half++) {
        const yy = Y + half * 4, split = (off + half * 4) % 8;
        g.fillStyle = stone[Math.floor(hash(tx * 2 + half, ty) * 3)]; g.fillRect(X, yy, 8, 4);
        g.fillStyle = stone[Math.floor(hash(tx * 2 + half + 7, ty + 3) * 3)]; g.fillRect(X + split, yy, 8 - split, 4);
        g.fillStyle = '#7f7697'; g.fillRect(X + split, yy, 1, 1);
      }
      if (!isSolid(tx, ty - 1)) {
        g.fillStyle = '#e2d9c8'; g.fillRect(X, Y, 8, 1);
        g.fillStyle = '#bdb3a2'; g.fillRect(X, Y + 1, 8, 1);
        if (hash(tx, ty) > 0.7) { g.fillStyle = '#6f9a58'; g.fillRect(X + Math.floor(hash(ty, tx) * 6), Y, 2, 1); }
      }
      if (!isSolid(tx, ty + 1)) { g.fillStyle = '#5a5270'; g.fillRect(X, Y + 7, 8, 1); }
    } else if (isPlat(tx, ty)) {
      g.fillStyle = '#e6c18a'; g.fillRect(X, Y, 8, 1);
      g.fillStyle = '#c0925a'; g.fillRect(X, Y + 1, 8, 2);
      g.fillStyle = '#9a6e40';
      if (!isPlat(tx - 1, ty)) g.fillRect(X + 1, Y + 3, 1, 2);
      if (!isPlat(tx + 1, ty)) g.fillRect(X + 6, Y + 3, 1, 2);
    }
  }
  return c;
}

const OX = 16, OY = 14; // where the sprite's local (0,0) sits inside the scratch canvas

export class Renderer {
  constructor(canvas) {
    this.ctx = canvas.getContext('2d');
    this.ctx.imageSmoothingEnabled = false;
    this.bg = buildBackground();
    this.body = COLORS.map(c => makeSprite(BODY, c));
    this.shield = COLORS.map(c => makeSprite(SHIELD, c));
    this.weapons = {};
    for (const [k, v] of Object.entries(WEAPON_ART)) this.weapons[k] = { ...v, img: makeSprite(v.art) };
    this.scratch = document.createElement('canvas'); this.scratch.width = 48; this.scratch.height = 44;
    this.sctx = this.scratch.getContext('2d');
    this.sctx.imageSmoothingEnabled = false;
    this.particles = [];
    this.lastEv = 0;
    this.shake = 0;
  }

  handleEvents(evs) {
    for (const e of evs) {
      if (e.id <= this.lastEv) continue;
      this.lastEv = e.id;
      const burst = (n, cols, spd, up = 1) => {
        for (let i = 0; i < n; i++) this.particles.push({
          x: e.x, y: e.y, vx: (Math.random() - 0.5) * spd, vy: -Math.random() * spd * up,
          l: 20 + Math.random() * 25, c: cols[i % cols.length], gr: 0.12,
        });
      };
      switch (e.k) {
        case 'hit': burst(12, ['#c02828', '#e04848', '#8a1818'], 2.4); this.shake = Math.max(this.shake, 3); sfx.hit(); break;
        case 'death': burst(24, ['#c02828', '#e04848', '#8a1818'], 3); this.shake = 6; sfx.death(); break;
        case 'clang': burst(10, ['#fff4c0', '#f6d27a', '#ffffff'], 3); this.shake = Math.max(this.shake, 2); sfx.clang(); break;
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

    if (!blocking) S.drawImage(this.shield[ci], OX + 0, OY + 7);

    let legs;
    if (!p.g && p.s !== 'dead') legs = [[3, 2], [7, 1]];
    else if (Math.abs(p.vx) > 0.2 && p.s !== 'dead') {
      legs = [[[2, 0], [7, 0]], [[4, 1], [5, 0]], [[3, 0], [6, 0]], [[4, 0], [5, 1]]][Math.floor(p.x / 5) & 3];
    } else legs = [[3, 0], [6, 0]];
    for (const [lx, lift] of legs) { px(lx, 12, 2, 3 - lift, PAL.S); px(lx, 15 - lift, 2, 1, SANDAL); }

    S.drawImage(this.body[ci], OX, OY);

    const [hx, hy, a] = pose;
    if (w !== 'fists' && s !== 'trec') this.drawHeld(w, hx, hy, a === 'aim' ? aim : a);
    px(hx, hy, 2, 2, PAL.s);

    if (blocking) S.drawImage(this.shield[ci], OX + 7, OY + 4);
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

  draw(view, myId) {
    const g = this.ctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    if (this.shake > 0.3) {
      g.translate(Math.round((Math.random() - 0.5) * this.shake), Math.round((Math.random() - 0.5) * this.shake));
      this.shake *= 0.85;
    } else this.shake = 0;
    g.drawImage(this.bg, 0, 0);
    if (!view) return;
    this.handleEvents(view.ev || []);

    for (const it of view.it || []) this.drawItem(it);

    const players = view.p.filter(p => p.s !== 'wait').sort((a, b) => (a.s === 'dead' ? -1 : 0) - (b.s === 'dead' ? -1 : 0));
    for (const p of players) {
      if (p.s !== 'dead' && p.inv > 0 && Math.floor(p.inv / 3) % 2) continue;
      this.drawPlayerSprite(p);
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
    }

    this.particles = this.particles.filter(q => (q.l -= 1) > 0);
    for (const q of this.particles) {
      q.vy += q.gr; q.vx *= 0.98; q.x += q.vx; q.y += q.vy;
      g.fillStyle = q.c; g.fillRect(Math.round(mod(q.x, W)), Math.round(mod(q.y, H)), 1, 1);
    }

    // health / ammo pips and own-player marker
    for (const p of players) {
      if (p.s === 'dead') continue;
      const cx = Math.round(p.x + PW / 2), top = Math.round(p.y) - 7;
      for (const [dx, dy] of wrapOffsets(p.x, p.y, 28)) {
        g.fillStyle = '#e04848';
        for (let i = 0; i < p.hp; i++) g.fillRect(cx - 4 + i * 3 + dx, top + dy, 2, 2);
        if (p.w === 'bow' || p.w === 'jav') {
          g.fillStyle = PAL.H;
          for (let i = 0; i < p.am; i++) g.fillRect(cx - 4 + i * 2 + dx, top + 3 + dy, 1, 2);
        }
        if (p.i === myId) {
          g.fillStyle = '#ffffff';
          g.fillRect(cx - 1 + dx, top - 4 + dy, 3, 1); g.fillRect(cx + dx, top - 3 + dy, 1, 1);
        }
      }
    }
  }
}
