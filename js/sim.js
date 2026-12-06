// Authoritative game simulation. Runs on the host; clients run it only for their own player (prediction).
import { TILE, W, H, SPAWNS, ITEM_SPOTS, isSolid, isPlat, mod, wdelta, setMap, mapIndex } from './level.js';

export const B = { left: 1, right: 2, up: 4, down: 8, jump: 16, attack: 32, throw: 64, block: 128, interact: 256, ability: 512 };
export const NCOUNT = 5; // press counters: jump, attack, throw, interact, ability
export const PW = 6, PH = 14;
export const MAX_PLAYERS = 8;
export const MAX_HP = 100, MAX_SHIELD = 100, START_SHIELD = 50;
export const COLORS = ['#d84a3a', '#3f6fe0', '#46b04a', '#e8c23a', '#a455d6', '#ee8a2e', '#3cc4c4', '#e46fb0'];
export const COLOR_NAMES = ['Red', 'Blue', 'Green', 'Gold', 'Purple', 'Orange', 'Teal', 'Pink'];

// Characters: same body, different headgear and one ability each (cd in ticks, 60 per second).
export const CHARACTERS = {
  knight: { name: 'Knight', ability: 'Charge', desc: 'Dash forward and ram the first enemy in your way.', cd: 360 },
  ranger: { name: 'Ranger', ability: 'Blink', desc: 'Teleport a short distance toward your aim.', cd: 300 },
  brute: { name: 'Brute', ability: 'Rage', desc: 'For 4 seconds, deal 50% more damage.', cd: 720 },
  monk: { name: 'Monk', ability: 'Shockwave', desc: 'Blast nearby enemies away from you.', cd: 480 },
  rogue: { name: 'Rogue', ability: 'Vanish', desc: 'Turn invisible for 3 seconds. Attacking reveals you.', cd: 600 },
  cleric: { name: 'Cleric', ability: 'Mend', desc: 'Heal 35 HP and repair your shield.', cd: 840 },
};
export const CHAR_IDS = Object.keys(CHARACTERS);

// Movement: responsive, but fights stay deliberate through weapon windups.
const GRAV = 0.22, MAXFALL = 4.2, RUN = 1.35, ACC_G = 0.35, ACC_A = 0.2, JUMP_V = -4.3;
const WALL_SLIDE = 1.2, WALLJUMP_VX = 1.9, WALLJUMP_VY = -3.9;
const INVULN = 18, BLOCK_STAGGER = 32, GUARD_BREAK = 36, HURT_STAGGER = 14;
const THROW_WINDUP = 10, THROW_RECOVER = 10;
const BLOCK_ARC = 1.25; // radians either side of the aim that the shield covers
const STOMP_DMG = 15;

// melee: wind/act/rec = windup, active and recovery ticks; reach/h/dy = hitbox; kb = knockback.
// Heavy weapons hit harder; light, fast ones less.
export const WEAPONS = {
  fists: { melee: { wind: 6, act: 5, rec: 10, reach: 8, h: 6, dy: 0, dmg: 8, kb: 1.4, lunge: 0.6 } },
  sword: { melee: { wind: 7, act: 6, rec: 11, reach: 12, h: 10, dy: -1, dmg: 20, kb: 2.0, lunge: 1.0 }, thr: { v: 4.6, dmg: 26 } },
  spear: { melee: { wind: 11, act: 8, rec: 13, reach: 18, h: 5, dy: 1, dmg: 24, kb: 2.3, lunge: 1.6 }, thr: { v: 5.6, dmg: 30 } },
  axe: { melee: { wind: 17, act: 7, rec: 18, reach: 13, h: 16, dy: -3, dmg: 36, kb: 3.0, lunge: 0.8, breaker: true }, thr: { v: 4.2, dmg: 40 } },
  bow: { ranged: { wind: 14, rec: 8, shot: 'arrow', v: 5.6, dmg: 12 }, max: 6, start: 4, thr: { v: 4.2, dmg: 8 } },
  jav: { ranged: { wind: 12, rec: 10, shot: 'jav', v: 4.8, dmg: 22 }, max: 4, start: 3 },
};
// Flying / lying item shapes. Pointy items stick into walls; the rest tumble and clatter.
// art = [width, height, centreX, centreY] of the sprite, used to rest items on top of floors.
export const ITEMS = {
  spear: { half: 10, pointy: true, grav: 0.03, art: [20, 3, 10, 1] },
  jav: { half: 7, pointy: true, grav: 0.05, art: [14, 3, 7, 1] },
  arrow: { half: 4, pointy: true, grav: 0.025, art: [9, 3, 4, 1] },
  sword: { half: 6, grav: 0.09, art: [12, 3, 6, 1] },
  axe: { half: 6, grav: 0.1, art: [13, 7, 6, 3] },
  bow: { half: 6, grav: 0.09, art: [5, 13, 2, 6] },
  shield: { half: 4, grav: 0.1, art: [5, 7, 2, 3] },
};
const SPAWN_TABLE = ['sword', 'sword', 'sword', 'spear', 'spear', 'spear', 'axe', 'axe', 'bow', 'bow', 'jav', 'jav', 'shield', 'shield'];
const MAX_ITEMS = 40;

const r1 = v => Math.round(v * 10) / 10;
const r2 = v => Math.round(v * 100) / 100;
const rnd = n => Math.floor(Math.random() * n);

function hitsSolid(x, y, w, h) {
  const x0 = Math.floor(x / TILE), x1 = Math.floor((x + w - 0.01) / TILE);
  const y0 = Math.floor(y / TILE), y1 = Math.floor((y + h - 0.01) / TILE);
  for (let cy = y0; cy <= y1; cy++)
    for (let cx = x0; cx <= x1; cx++) if (isSolid(cx, cy)) return true;
  return false;
}
function rowHas(x, cy, fn) {
  const a = Math.floor(x / TILE), b = Math.floor((x + PW - 0.01) / TILE);
  for (let cx = a; cx <= b; cx++) if (fn(cx, cy)) return true;
  return false;
}
const solidPt = (x, y) => isSolid(Math.floor(x / TILE), Math.floor(y / TILE));
const platPt = (x, y) => isPlat(Math.floor(x / TILE), Math.floor(y / TILE)) && mod(y, TILE) < 2.5;
function overlap(ax, ay, aw, ah, bx, by, bw, bh) {
  const dx = wdelta(ax + aw / 2, bx + bw / 2, W), dy = wdelta(ay + ah / 2, by + bh / 2, H);
  return Math.abs(dx) < (aw + bw) / 2 && Math.abs(dy) < (ah + bh) / 2;
}
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const near = (p, it) => Math.abs(wdelta(p.x + PW / 2, it.x, W)) < 8 && Math.abs(wdelta(p.y + PH / 2, it.y, H)) < 10;
// How far below its centre an item's sprite reaches when drawn at angle a.
function bottomExtent(w, a) {
  const [aw, ah, cx, cy] = ITEMS[w].art, s = Math.sin(a), c = Math.cos(a);
  let m = 0;
  for (const x of [-cx, aw - cx]) for (const y of [-cy, ah - cy]) m = Math.max(m, x * s + y * c);
  return m;
}

export class Game {
  constructor(map = 0) {
    setMap(map);
    this.map = mapIndex;
    this.players = [];
    this.items = [];
    this.events = [];
    this.inputs = new Map();
    this.evId = 0; this.iid = 0; this.t = 0;
    this.phase = 'play'; this.timer = 0; this.msg = '';
    this.spawnT = 0;
  }

  emit(k, x, y, v) {
    const e = { id: ++this.evId, k, x: Math.round(x), y: Math.round(y), t: this.t };
    if (v !== undefined) e.v = v;
    this.events.push(e);
  }

  addPlayer(id, name, ch) {
    const used = new Set(this.players.map(p => p.c));
    let c = 0; while (used.has(c)) c++;
    const p = { id, c, ch: CHARACTERS[ch] ? ch : 'knight', name: String(name || COLOR_NAMES[c]).slice(0, 12), score: 0 };
    const before = this.players.length;
    this.resetPlayer(p, SPAWNS[rnd(SPAWNS.length)]);
    this.players.push(p);
    if (before <= 1) this.newRound();                        // first player, or a fresh duel
    else { p.s = 'wait'; p.alive = false; }                  // others join at the next round
  }

  removePlayer(id) {
    const p = this.players.find(q => q.id === id);
    if (p && p.alive) { this.dropWeapon(p); this.dropShield(p); }
    this.players = this.players.filter(q => q.id !== id);
    this.inputs.delete(id);
  }

  resetPlayer(p, sp) {
    Object.assign(p, {
      x: sp.x, y: sp.y, vx: 0, vy: 0, f: sp.x < W / 2 ? 1 : -1, hp: MAX_HP, sh: START_SHIELD, w: 'fists', n: 0,
      s: 'idle', tm: 0, alive: true, inv: 60, g: false, onPlat: false, blk: false,
      coyote: 0, jbuf: 0, drop: 0, lock: 0, hitSet: null, aimA: null, act: null, mel: null,
      cd: 0, rg: 0, hid: 0,
    });
  }

  newRound() {
    const spawns = shuffle(SPAWNS.slice());
    this.players.forEach((p, i) => this.resetPlayer(p, spawns[i % spawns.length]));
    this.items = [];
    for (let i = 0; i < this.players.length + 1; i++) this.spawnRandom();
    this.spawnT = 300;
    this.phase = 'play'; this.msg = '';
  }

  tick() {
    this.t++;
    for (const p of this.players) {
      // An input, or a list of inputs to apply in order (remote players: each input exactly once,
      // so client-side prediction matches; an empty list means "no input arrived, wait a tick").
      const inp = this.inputs.get(p.id) || { h: 0, c: [0, 0, 0, 0, 0] };
      for (const i of Array.isArray(inp) ? inp : [inp]) this.applyInput(p, i);
    }
    this.stomps();
    this.stepItems();
    for (const p of this.players) this.autoPickup(p);
    if (--this.spawnT <= 0) {
      this.spawnT = 300 + rnd(240);
      const lying = this.items.filter(i => i.w !== 'arrow' && i.m !== 'fly').length;
      if (lying < this.players.length + 2) this.spawnRandom();
    }
    this.stepRound();
    this.events = this.events.filter(e => e.t > this.t - 30);
  }

  // ---------------- players ----------------
  applyInput(p, inp) {
    if (!p.lc) p.lc = inp.c.slice();
    const pressed = [];
    for (let i = 0; i < NCOUNT; i++) pressed.push((inp.c[i] | 0) !== (p.lc[i] | 0));
    p.lc = inp.c.slice();
    this.stepPlayer(p, inp.h, pressed, Number.isFinite(inp.a) ? inp.a : null);
  }

  stepPlayer(p, h, pr, aim) {
    if (p.s === 'wait') return;
    if (p.inv > 0) p.inv--;
    if (p.cd > 0) p.cd--;
    if (p.rg > 0) p.rg--;
    if (p.hid > 0) p.hid--;
    if (!p.alive) { // corpse just slides and falls
      p.vy = Math.min(p.vy + GRAV, MAXFALL);
      p.vx *= p.g ? 0.8 : 0.98;
      this.move(p);
      return;
    }

    p.jbuf = pr[0] ? 8 : Math.max(0, p.jbuf - 1);
    p.coyote = p.g ? 6 : Math.max(0, p.coyote - 1);
    if (p.drop > 0) p.drop--;
    if (p.lock > 0) p.lock--;

    const free = p.s === 'idle';
    p.blk = free && !!(h & B.block) && p.sh > 0;
    const dir = (h & B.right ? 1 : 0) - (h & B.left ? 1 : 0);
    p.aimA = aim;
    if (free) {
      // Face the aim (mouse / right stick) if there is one, otherwise the walking direction.
      if (aim !== null && Math.abs(Math.cos(aim)) > 0.05) p.f = Math.cos(aim) > 0 ? 1 : -1;
      else if (dir) p.f = dir;
    }

    if (p.s === 'dash') { // knight charge: straight line, no gravity
      p.vx = p.f * 3.3; p.vy = 0;
      this.chargeHits(p);
      if (p.s === 'dash' && --p.tm <= 0) { p.s = 'recover'; p.tm = 8; p.vx *= 0.4; }
      this.move(p);
      return;
    }

    const wallR = !p.g && hitsSolid(p.x + 1, p.y, PW, PH);
    const wallL = !p.g && hitsSolid(p.x - 1, p.y, PW, PH);

    if (p.s === 'stagger') {
      p.vx *= p.g ? 0.85 : 0.97;
    } else if (!p.lock) {
      const mul = p.blk ? 0.45 : free ? 1 : 0.3;
      const target = dir * RUN * mul, a = p.g ? ACC_G : ACC_A;
      if (p.vx < target) p.vx = Math.min(target, p.vx + a);
      else if (p.vx > target) p.vx = Math.max(target, p.vx - a);
    }

    if (free && (h & B.down) && p.onPlat) { // hold down to drop through a platform
      p.drop = 14; p.y += 1; p.g = false; p.coyote = 0;
    }
    if (p.jbuf > 0 && free) {
      if (p.coyote > 0) {
        p.vy = JUMP_V; p.jbuf = 0; p.coyote = 0; p.g = false;
        this.emit('jump', p.x + PW / 2, p.y + PH);
      } else if (wallL || wallR) {
        const away = wallR ? -1 : 1;
        p.vy = WALLJUMP_VY; p.vx = away * WALLJUMP_VX; p.lock = 9; p.jbuf = 0;
        if (aim === null) p.f = away;
        this.emit('jump', p.x + PW / 2 - away * 3, p.y + 8);
      }
    }
    if (p.vy < 0 && !(h & B.jump)) p.vy += GRAV * 0.8; // short hop when jump released early
    p.vy = Math.min(p.vy + GRAV, MAXFALL);
    if (((wallR && dir > 0) || (wallL && dir < 0)) && p.vy > WALL_SLIDE) p.vy = WALL_SLIDE;

    if (free && !p.blk) {
      if (pr[4] && p.cd <= 0) this.useAbility(p);
      else if (pr[1]) this.startAttack(p);
      else if (pr[2]) this.startThrow(p);
      else if (pr[3]) this.swap(p);
    }

    if (p.s !== 'idle' && p.s !== 'dash') {
      p.tm--;
      if (p.s === 'strike') this.meleeHits(p);
      if (p.tm <= 0 && p.alive) this.advance(p);
    }

    this.move(p);
  }

  // ---------------- abilities ----------------
  useAbility(p) {
    p.cd = CHARACTERS[p.ch].cd;
    const cx = p.x + PW / 2, cy = p.y + PH / 2;
    switch (p.ch) {
      case 'knight':
        p.s = 'dash'; p.tm = 16; p.hitSet = new Set(); p.hid = 0;
        this.emit('ability', cx, cy);
        break;
      case 'ranger': {
        const a = p.aimA !== null ? p.aimA : (p.f > 0 ? 0 : Math.PI);
        const dx = Math.cos(a), dy = Math.sin(a);
        let bx = p.x, by = p.y;
        for (let d = 2; d <= 48; d += 2) {
          const nx = mod(p.x + dx * d, W), ny = mod(p.y + dy * d, H);
          if (!hitsSolid(nx, ny, PW, PH)) { bx = nx; by = ny; }
        }
        this.emit('blink', cx, cy);
        p.x = bx; p.y = by; p.vy = Math.min(p.vy, 0) * 0.3; p.g = false;
        this.emit('blink', p.x + PW / 2, p.y + PH / 2);
        break;
      }
      case 'brute': p.rg = 240; this.emit('rage', cx, cy); break;
      case 'monk':
        this.emit('wave', cx, cy);
        for (const q of this.players) {
          if (q === p || !q.alive) continue;
          const dx = wdelta(cx, q.x + PW / 2, W), dy = wdelta(cy, q.y + PH / 2, H);
          if (dx * dx + dy * dy > 34 * 34) continue;
          const dir = Math.sign(dx) || p.f;
          if (this.blocks(q, cx, cy)) { this.shieldHit(q, 12, false); q.vx = dir * 2; continue; }
          this.hurt(q, dir, this.dmgOf(p, 12), 3.4, p);
          q.vy = -2.6;
        }
        break;
      case 'rogue': p.hid = 180; this.emit('vanish', cx, cy); break;
      case 'cleric': {
        const heal = Math.min(35, MAX_HP - p.hp);
        p.hp += heal;
        if (p.sh > 0) p.sh = Math.min(MAX_SHIELD, p.sh + 25);
        this.emit('heal', cx, p.y, heal);
        break;
      }
    }
  }

  chargeHits(p) {
    for (const q of this.players) {
      if (q === p || !q.alive || p.hitSet.has(q.id)) continue;
      if (!overlap(p.x - 1, p.y, PW + 2, PH, q.x, q.y, PW, PH)) continue;
      p.hitSet.add(q.id);
      if (this.blocks(q, p.x + PW / 2, p.y + PH / 2)) {
        this.shieldHit(q, 15, false);
        q.vx = p.f * 2.5;
      } else {
        this.hurt(q, p.f, this.dmgOf(p, 15), 3.6, p);
      }
      p.s = 'recover'; p.tm = 12; p.vx = -p.f * 1;
      return;
    }
  }

  dmgOf(p, base) { return Math.round(base * (p.rg > 0 ? 1.5 : 1)); }

  startAttack(p) {
    p.hid = 0;
    const wd = WEAPONS[p.w];
    if (wd.ranged && p.n > 0) { p.act = 'shoot'; p.s = 'windup'; p.tm = wd.ranged.wind; }
    else { p.act = 'melee'; p.mel = wd.melee || WEAPONS.fists.melee; p.s = 'windup'; p.tm = p.mel.wind; }
  }

  startThrow(p) {
    if (p.w === 'jav') return this.startAttack(p);
    if (!WEAPONS[p.w].thr) return;
    p.hid = 0;
    p.s = 'twind'; p.tm = THROW_WINDUP;
  }

  advance(p) {
    switch (p.s) {
      case 'windup':
        if (p.act === 'shoot') {
          const rec = WEAPONS[p.w].ranged.rec;
          this.fire(p);
          p.s = 'recover'; p.tm = rec;
        } else {
          p.s = 'strike'; p.tm = p.mel.act; p.hitSet = new Set();
          if (p.g) p.vx += p.f * p.mel.lunge;
          this.emit('swing', p.x + PW / 2, p.y + 8);
        }
        break;
      case 'strike': p.s = 'recover'; p.tm = p.mel.rec; break;
      case 'twind': this.throwWeapon(p); p.s = 'trec'; p.tm = THROW_RECOVER; break;
      default: p.s = 'idle';
    }
  }

  // Direction toward the aim, but always on the side the player faces.
  aimVec(p, speed) {
    const a = p.aimA !== null ? p.aimA : (p.f > 0 ? -0.1 : Math.PI + 0.1);
    return [p.f * Math.abs(Math.cos(a)) * speed, Math.sin(a) * speed];
  }

  fire(p) {
    const R = WEAPONS[p.w].ranged, [vx, vy] = this.aimVec(p, R.v);
    this.spawnItem({ w: R.shot, n: 1, x: p.x + PW / 2 + p.f * 4, y: p.y + 5, vx, vy, m: 'fly', o: p.id, dmg: this.dmgOf(p, R.dmg) });
    p.n--;
    this.emit(p.w === 'bow' ? 'shoot' : 'throw', p.x + PW / 2, p.y + 5);
    if (p.w === 'jav' && p.n <= 0) { p.w = 'fists'; p.n = 0; }
  }

  throwWeapon(p) {
    const T = WEAPONS[p.w].thr;
    if (!T) return;
    const [vx, vy] = this.aimVec(p, T.v);
    this.spawnItem({ w: p.w, n: p.n, x: p.x + PW / 2 + p.f * 4, y: p.y + 4, vx, vy, m: 'fly', o: p.id, dmg: this.dmgOf(p, T.dmg) });
    p.w = 'fists'; p.n = 0;
    this.emit('throw', p.x + PW / 2, p.y + 4);
  }

  dropWeapon(p) {
    if (p.w === 'fists') return;
    this.spawnItem({ w: p.w, n: p.n, x: p.x + PW / 2, y: p.y + 6, vx: (Math.random() - 0.5) * 1.5, vy: -2, m: 'drop', o: null });
    p.w = 'fists'; p.n = 0;
  }

  dropShield(p) {
    if (p.sh <= 0) return;
    this.spawnItem({ w: 'shield', n: p.sh, x: p.x + PW / 2, y: p.y + 6, vx: (Math.random() - 0.5) * 1.5, vy: -2.2, m: 'drop', o: null });
    p.sh = 0; p.blk = false;
  }

  swap(p) {
    let best = null, bd = 1e9;
    for (const it of this.items) {
      if (it.m !== 'rest' || it.w === 'arrow' || !near(p, it)) continue;
      const d = Math.abs(wdelta(p.x + PW / 2, it.x, W));
      if (d < bd) { bd = d; best = it; }
    }
    if (!best) return;
    if (best.w === 'shield') this.dropShield(p); else this.dropWeapon(p);
    this.take(p, best);
  }

  take(p, it) {
    if (it.w === 'shield') p.sh = Math.max(1, it.n || 0);
    else {
      p.w = it.w;
      p.n = it.w === 'jav' ? Math.max(1, it.n || 1) : it.w === 'bow' ? (it.n || 0) : 0;
    }
    it.dead = true;
    this.emit('pick', it.x, it.y);
  }

  autoPickup(p) {
    if (!p.alive || p.s === 'wait') return;
    for (const it of this.items) {
      if (it.dead || it.m !== 'rest' || !near(p, it)) continue;
      if (it.w === 'arrow') {
        if (p.w === 'bow' && p.n < WEAPONS.bow.max) { p.n++; it.dead = true; this.emit('pick', it.x, it.y); }
      } else if (it.w === 'jav' && p.w === 'jav') {
        if (p.n < WEAPONS.jav.max) { p.n = Math.min(WEAPONS.jav.max, p.n + (it.n || 1)); it.dead = true; this.emit('pick', it.x, it.y); }
      } else if (it.w === 'shield') {
        if (p.sh <= 0) this.take(p, it);
      } else if (p.w === 'fists') {
        this.take(p, it);
      }
    }
    this.items = this.items.filter(i => !i.dead);
  }

  move(p) {
    p.x += p.vx;
    if (hitsSolid(p.x, p.y, PW, PH)) {
      if (p.vx > 0) p.x = Math.floor((p.x + PW - 0.01) / TILE) * TILE - PW;
      else p.x = (Math.floor(p.x / TILE) + 1) * TILE;
      p.vx = 0;
    }

    const prevBottom = p.y + PH, fallSpeed = p.vy;
    let landed = false;
    p.y += p.vy;
    if (p.vy < 0) {
      if (hitsSolid(p.x, p.y, PW, PH)) { p.y = (Math.floor(p.y / TILE) + 1) * TILE; p.vy = 0; }
    } else if (hitsSolid(p.x, p.y, PW, PH)) {
      p.y = Math.floor((p.y + PH - 0.01) / TILE) * TILE - PH; p.vy = 0; landed = true;
    } else if (!p.drop) {
      const b = p.y + PH, cy = Math.floor((b - 0.01) / TILE), top = cy * TILE;
      if (prevBottom <= top + 0.01 && b > top && rowHas(p.x, cy, isPlat)) { p.y = top - PH; p.vy = 0; landed = true; }
    }

    p.x = mod(p.x, W); p.y = mod(p.y, H);

    const b = p.y + PH, cy = Math.round(b / TILE), exact = Math.abs(b - cy * TILE) < 0.02;
    p.onPlat = exact && !p.drop && rowHas(p.x, cy, isPlat);
    p.g = exact && (rowHas(p.x, cy, isSolid) || p.onPlat);
    if (landed && fallSpeed > 2.8 && p.alive) this.emit('land', p.x + PW / 2, p.y + PH);
  }

  // Shields are directional: they cover an arc around the blocker's aim (or facing).
  blocks(q, fx, fy) {
    if (!q.blk || q.sh <= 0) return false;
    const a = q.aimA !== null ? q.aimA : (q.f > 0 ? 0 : Math.PI);
    const d = Math.atan2(wdelta(q.y + PH / 2 - 2, fy, H), wdelta(q.x + PW / 2, fx, W));
    let diff = Math.abs(d - a) % (Math.PI * 2);
    if (diff > Math.PI) diff = Math.PI * 2 - diff;
    return diff < BLOCK_ARC;
  }

  // Damage soaked by a shield; returns true if it broke.
  shieldHit(q, dmg, breaker) {
    const d = breaker ? dmg * 2 : dmg;
    q.sh -= d;
    this.emit('sdmg', q.x + PW / 2 + q.f * 5, q.y + 2, Math.round(d));
    if (q.sh <= 0) {
      q.sh = 0; q.blk = false;
      q.s = 'stagger'; q.tm = GUARD_BREAK;
      this.emit('sbreak', q.x + PW / 2 + q.f * 5, q.y + 7);
      return true;
    }
    this.emit('clang', q.x + PW / 2 + q.f * 5, q.y + 7);
    return false;
  }

  meleeHits(p) {
    const m = p.mel, cx = p.x + PW / 2;
    const hx = p.f > 0 ? cx + 1 : cx - 1 - m.reach, hy = p.y + 8 + m.dy - m.h / 2;
    for (const q of this.players) {
      if (q === p || !q.alive || p.hitSet.has(q.id)) continue;
      if (!overlap(hx, hy, m.reach, m.h, q.x, q.y, PW, PH)) continue;
      p.hitSet.add(q.id);
      if (this.blocks(q, cx, p.y + 7)) {
        const broke = this.shieldHit(q, this.dmgOf(p, m.dmg), m.breaker);
        if (m.breaker) { // the axe smashes the guard aside instead of bouncing off it
          if (!broke) { q.s = 'stagger'; q.tm = GUARD_BREAK; q.blk = false; }
          q.vx = p.f * 2;
          continue;
        }
        if (!broke) { p.s = 'stagger'; p.tm = BLOCK_STAGGER; p.vx = -p.f * 1.6; }
        q.vx += p.f * 1.2;
        return; // the strike ends here
      }
      this.hurt(q, p.f, this.dmgOf(p, m.dmg), m.kb * (p.rg > 0 ? 1.25 : 1), p);
    }
  }

  hurt(q, dir, dmg, kb = 2.2) {
    if (q.inv > 0 || !q.alive) return;
    dmg = Math.min(dmg, q.hp);
    q.hp -= dmg; q.inv = INVULN; q.hid = 0;
    q.vx = dir * kb; q.vy = -1.8; q.g = false;
    if (q.s === 'dash') q.s = 'idle';
    this.emit('hit', q.x + PW / 2, q.y + 6);
    this.emit('dmg', q.x + PW / 2, q.y - 2, dmg);
    if (q.hp <= 0) {
      q.hp = 0; q.alive = false; q.s = 'dead'; q.blk = false;
      this.emit('death', q.x + PW / 2, q.y + 6);
      this.dropWeapon(q); this.dropShield(q);
    } else {
      q.s = 'stagger'; q.tm = HURT_STAGGER;
    }
  }

  stomps() {
    for (const a of this.players) {
      if (!a.alive || a.vy < 0.5) continue;
      for (const b of this.players) {
        if (b === a || !b.alive) continue;
        const dx = wdelta(a.x, b.x, W), dy = wdelta(b.y, a.y + PH, H);
        if (Math.abs(dx) < PW - 1 && dy >= -1 && dy <= 5) {
          a.vy = -3.2;
          if (this.blocks(b, a.x + PW / 2, a.y + PH)) this.shieldHit(b, 8, false);
          else this.hurt(b, Math.sign(dx) || 1, this.dmgOf(a, STOMP_DMG), 1.5);
        }
      }
    }
  }

  // ---------------- items (weapons and shields on the ground and in flight) ----------------
  spawnItem(o) {
    this.items.push({ i: ++this.iid, a: Math.atan2(o.vy, o.vx || 0.001), age: 0, dmg: 1, ...o });
    if (this.items.length > MAX_ITEMS) {
      let k = this.items.findIndex(i => i.m === 'rest' && i.w === 'arrow');
      if (k < 0) k = this.items.findIndex(i => i.m === 'rest');
      if (k >= 0) this.items.splice(k, 1);
    }
  }

  spawnRandom() {
    let spot = null;
    for (let t = 0; t < 12 && !spot; t++) {
      const s = ITEM_SPOTS[rnd(ITEM_SPOTS.length)];
      const clear = this.items.every(i => Math.abs(wdelta(i.x, s.x, W)) > 16 || Math.abs(wdelta(i.y, s.y, H)) > 16)
        && this.players.every(p => !p.alive || Math.abs(wdelta(p.x, s.x, W)) > 24 || Math.abs(wdelta(p.y, s.y, H)) > 24);
      if (clear) spot = s;
    }
    if (!spot) return;
    const w = SPAWN_TABLE[rnd(SPAWN_TABLE.length)];
    const n = w === 'shield' ? 80 : WEAPONS[w].start || 0;
    this.spawnItem({ w, n, x: spot.x, y: spot.y, vx: 0, vy: 0, m: 'drop', o: null, a: 0 });
    this.emit('spawn', spot.x, spot.y);
  }

  // Lay an item flat on the floor whose top is at floorY, with its sprite resting on the surface.
  rest(it, floorY) {
    it.m = 'rest'; it.vx = 0; it.vy = 0;
    it.a = it.w === 'bow' ? Math.PI / 2 : it.w === 'shield' ? 0 : Math.cos(it.a) >= 0 ? 0 : Math.PI;
    it.y = floorY - bottomExtent(it.w, it.a);
  }

  stepItems() {
    for (const it of this.items) {
      if (it.m === 'rest') continue;
      it.age++;
      const P = ITEMS[it.w];
      it.vy = Math.min(it.vy + (it.m === 'fly' ? P.grav : 0.2), 4.5);
      const n = Math.ceil(Math.max(Math.abs(it.vx), Math.abs(it.vy))) || 1;
      for (let s = 0; s < n; s++) {
        const ox = it.x, oy = it.y;
        it.x = mod(it.x + it.vx / n, W); it.y = mod(it.y + it.vy / n, H);

        if (it.m === 'fly' && P.pointy) {
          const tx = it.x + Math.cos(it.a) * P.half, ty = it.y + Math.sin(it.a) * P.half;
          if (solidPt(tx, ty) || (it.vy > 0 && platPt(tx, ty))) { it.m = 'rest'; this.emit('thunk', tx, ty); break; }
        } else if (solidPt(it.x, it.y) || (it.vy > 0 && platPt(it.x, it.y))) {
          it.x = ox; it.y = oy;
          if (it.vy > 0 && (solidPt(ox, oy + 1.5) || platPt(ox, oy + 1.5))) { // landed on a floor
            if (it.m === 'fly') this.emit('clatter', ox, oy);
            this.rest(it, Math.floor((oy + 1.5) / TILE) * TILE);
            break;
          }
          if (solidPt(ox + Math.sign(it.vx) * 1.5, oy)) it.vx = -it.vx * 0.3; // wall
          else it.vy = 0.5;                                                     // ceiling
          if (it.m === 'fly') { it.m = 'drop'; this.emit('clatter', ox, oy); }
          break;
        }

        if (it.m === 'fly' && this.itemHits(it, P)) break;
      }
      if (it.m === 'fly') it.a = P.pointy ? Math.atan2(it.vy, it.vx) : it.a + 0.45 * (Math.sign(it.vx) || 1);
      else if (it.m === 'drop') it.a += 0.2;
    }
  }

  itemHits(it, P) {
    const hx = P.pointy ? it.x + Math.cos(it.a) * P.half : it.x;
    const hy = P.pointy ? it.y + Math.sin(it.a) * P.half : it.y;
    const pad = P.pointy ? 1 : 3;
    for (const q of this.players) {
      if (!q.alive || (q.id === it.o && it.age < 15)) continue;
      if (Math.abs(wdelta(q.x + PW / 2, hx, W)) > PW / 2 + pad || Math.abs(wdelta(q.y + PH / 2, hy, H)) > PH / 2 + pad) continue;
      if (this.blocks(q, hx - it.vx * 4, hy - it.vy * 4)) {
        this.shieldHit(q, it.dmg, it.w === 'axe');
        it.vx = -it.vx * 0.25; it.vy = -1.5;
      } else {
        this.hurt(q, Math.sign(it.vx) || 1, it.dmg, 2);
        it.vx *= -0.2; it.vy = -1.5;
      }
      it.m = 'drop';
      return true;
    }
    return false;
  }

  stepRound() {
    if (this.phase === 'play') {
      const n = this.players.length;
      if (n >= 2) {
        const alive = this.players.filter(p => p.alive);
        if (alive.length <= 1) {
          this.phase = 'end'; this.timer = 180;
          if (alive[0]) { alive[0].score++; this.msg = `${alive[0].name} wins the round!`; }
          else this.msg = 'Nobody survives!';
          this.emit('round', W / 2, H / 2);
        }
      } else if (n === 1 && !this.players[0].alive) {
        this.phase = 'end'; this.timer = 90; this.msg = 'You fell...';
      }
    } else if (--this.timer <= 0) {
      this.newRound();
    }
  }

  snapshot() {
    return {
      t: this.t, m: this.map, ph: this.phase, msg: this.msg,
      p: this.players.map(p => ({
        i: p.id, n: p.name, c: p.c, ch: p.ch, x: r1(p.x), y: r1(p.y), vx: r2(p.vx), vy: r2(p.vy), f: p.f,
        hp: p.hp, sh: Math.ceil(p.sh), s: p.s, w: p.w, am: p.n, sc: p.score, b: p.blk ? 1 : 0, inv: p.inv, g: p.g ? 1 : 0,
        aim: p.aimA === null ? null : r2(p.aimA), cd: p.cd, rg: p.rg > 0 ? 1 : 0, hid: p.hid > 0 ? 1 : 0,
      })),
      it: this.items.map(i => ({ i: i.i, w: i.w, x: r1(i.x), y: r1(i.y), a: r2(i.a) })),
      ev: this.events,
    };
  }
}
