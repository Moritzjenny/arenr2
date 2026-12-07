// Authoritative game simulation. Runs on the host; clients run it only for their own player (prediction).
import { TILE, W, H, COLS, ROWS, SPAWNS, ITEM_SPOTS, THEMES, tile, isSolid, isSlope, slopeY, isPlat, isBush, isWater, isIce, isLadder, isLadderTop, baseTile, setTile,
  resetTiles, changes, cellKey, mod, wdelta, setMap, mapKey, mapTheme, PORTALS, portalAt } from './level.js';

export const B = { left: 1, right: 2, up: 4, down: 8, jump: 16, attack: 32, throw: 64, block: 128, interact: 256, ability: 512 };
export const NCOUNT = 5; // press counters: jump, attack, throw, interact, ability
export const PW = 6, PH = 14;
export const MAX_PLAYERS = 8;
export const MAX_HP = 100, MAX_SHIELD = 100, START_SHIELD = 50;
const LIT_TICKS = 600; // a weapon dipped in a brazier burns for 10 seconds
export const COLORS = ['#d84a3a', '#3f6fe0', '#46b04a', '#e8c23a', '#e9e4d8', '#ee8a2e', '#3cc4c4', '#e46fb0'];
export const COLOR_NAMES = ['Red', 'Blue', 'Green', 'Gold', 'White', 'Orange', 'Teal', 'Pink'];

// Characters: each has its own look and one ability (cd in ticks, 60 per second).
export const CHARACTERS = {
  knight: { name: 'Knight', ability: 'Charge', desc: 'Dash forward behind your shield and ram the first enemy.', cd: 360 },
  ranger: { name: 'Ranger', ability: 'Blink', desc: 'Teleport a short distance toward your aim.', cd: 300 },
  brute: { name: 'Brute', ability: 'Rage', desc: 'For 4 seconds, deal 50% more damage and knock harder.', cd: 720 },
  monk: { name: 'Monk', ability: 'Shockwave', desc: 'Blast nearby enemies away from you.', cd: 480 },
  rogue: { name: 'Rogue', ability: 'Vanish', desc: 'Turn invisible for 3 seconds. Attacking reveals you.', cd: 600 },
  cleric: { name: 'Cleric', ability: 'Mend', desc: 'Heal 35 HP, repair your shield and shake off fire and frost.', cd: 840 },
  pyro: { name: 'Pyromancer', ability: 'Fireball', desc: 'Hurl a fireball that bursts into flames where it lands.', cd: 480 },
  valkyrie: { name: 'Valkyrie', ability: 'Skyfall', desc: 'Leap high, then crash down and throw nearby enemies off their feet.', cd: 540 },
  trapper: { name: 'Trapper', ability: 'Snare', desc: 'Hide a trap at your feet. The next enemy to step on it is caught. Up to 2 at once.', cd: 420 },
};
export const CHAR_IDS = Object.keys(CHARACTERS);

// Movement: grounded and deliberate. A jump clears about 2 tiles, any step up needs a jump; walking climbs slopes on its
// own, there is little steering in the air and no wall jumping; higher ground is reached by ladders.
const GRAV = 0.22, MAXFALL = 4.2, RUN = 1.15, ACC_G = 0.3, ACC_A = 0.1, ACC_ICE = 0.045, JUMP_V = -3.0;
const CLIMB = 0.85;
const SWIM_GRAV = 0.07, SWIM_FALL = 1.2, SWIM_UP = -2.3, SWIM_LEAP = -4;
const INVULN = 18, BLOCK_STAGGER = 32, GUARD_BREAK = 36, HURT_STAGGER = 14;
const THROW_WINDUP = 10, THROW_RECOVER = 10;
const BLOCK_ARC = 1.25; // radians either side of the aim that the shield covers
const STOMP_DMG = 15;
const BURN_TICKS = 120, BURN_EVERY = 20, BURN_DMG = 3;
const FREEZE_TICKS = 75, ICE_MELT = 45, FROZEN_TTL = 600;

// melee: wind/act/rec = windup, active and recovery ticks; reach/h = hitbox length/thickness along the aim.
// style: 'thrust' stabs along the aim, 'swing' sweeps through it. Heavy weapons hit harder and slow you.
// ranged: attack throws or shoots one from the stack. thr: what happens when you throw the weapon itself.
export const WEAPONS = {
  fists: { name: 'Fists', melee: { wind: 6, act: 5, rec: 10, reach: 9, h: 6, dmg: 8, kb: 1.4, lunge: 0.6, style: 'thrust' } },
  xiphos: { name: 'Xiphos', melee: { wind: 6, act: 6, rec: 10, reach: 13, h: 10, dmg: 19, kb: 2.0, lunge: 1.0, style: 'swing' }, thr: { v: 4.6, dmg: 24 } },
  gladius: { name: 'Gladius', melee: { wind: 5, act: 5, rec: 9, reach: 12, h: 7, dmg: 18, kb: 1.8, lunge: 1.4, style: 'thrust' }, thr: { v: 4.6, dmg: 24 } },
  dory: { name: 'Spear', melee: { wind: 11, act: 8, rec: 13, reach: 20, h: 5, dmg: 24, kb: 2.3, lunge: 1.6, style: 'thrust' }, thr: { v: 5.6, dmg: 30 } },
  trident: { name: 'Trident', melee: { wind: 10, act: 8, rec: 13, reach: 17, h: 10, dmg: 22, kb: 2.4, lunge: 1.4, style: 'thrust' }, thr: { v: 5.2, dmg: 28 } },
  daneaxe: { name: 'Dane axe', melee: { wind: 17, act: 7, rec: 18, reach: 15, h: 13, dmg: 36, kb: 3.0, lunge: 0.8, style: 'swing', breaker: true }, thr: { v: 4.0, dmg: 38 } },
  handaxe: { name: 'Hand axe', melee: { wind: 9, act: 6, rec: 12, reach: 11, h: 10, dmg: 22, kb: 2.2, lunge: 0.8, style: 'swing' }, thr: { v: 5.0, dmg: 32 } },
  hammer: { name: 'Hammer', melee: { wind: 20, act: 7, rec: 20, reach: 13, h: 14, dmg: 30, kb: 4.2, lunge: 0.6, style: 'swing', breaker: true, stun: 34 }, thr: { v: 3.8, dmg: 34 }, heavy: true },
  torch: { name: 'Torch', melee: { wind: 6, act: 6, rec: 10, reach: 12, h: 8, dmg: 12, kb: 1.6, lunge: 0.8, style: 'swing', fire: true }, thr: { v: 4.4, dmg: 10 } },
  bow: { name: 'Bow', ranged: { wind: 14, rec: 8, shot: 'arrow', v: 5.6, dmg: 12 }, max: 6, start: 4, thr: { v: 4.2, dmg: 8 } },
  jav: { name: 'Javelins', ranged: { wind: 12, rec: 10, shot: 'jav', v: 4.8, dmg: 22 }, max: 4, start: 3, stack: true },
  pilum: { name: 'Pila', ranged: { wind: 14, rec: 12, shot: 'pilum', v: 4.6, dmg: 26 }, max: 3, start: 2, stack: true },
  stone: { name: 'Sling stones', ranged: { wind: 7, rec: 6, shot: 'stone', v: 5.2, dmg: 10 }, max: 6, start: 4, stack: true },
  firepot: { name: 'Greek fire', ranged: { wind: 12, rec: 10, shot: 'firepot', v: 4.4, dmg: 12 }, max: 3, start: 2, stack: true },
  frost: { name: 'Frost flask', ranged: { wind: 12, rec: 10, shot: 'frost', v: 4.4, dmg: 8 }, max: 3, start: 2, stack: true },
  khopesh: { name: 'Khopesh', melee: { wind: 7, act: 6, rec: 11, reach: 13, h: 10, dmg: 18, kb: 2.0, lunge: 1.0, style: 'swing', hook: true }, thr: { v: 4.8, dmg: 24 } }, // hooks shields aside
  pickaxe: { name: 'Pickaxe', melee: { wind: 12, act: 6, rec: 14, reach: 13, h: 11, dmg: 24, kb: 2.4, lunge: 0.6, style: 'swing', breaker: true, dig: true }, thr: { v: 4.2, dmg: 28 } }, // digs through rock
  staff: { name: 'Staff', ranged: { wind: 10, rec: 8, shot: 'bolt', v: 5.2, dmg: 13 }, max: 5, start: 5, recharge: 150, thr: { v: 4.2, dmg: 10 } }, // magic: refills itself
  boulder: { name: 'Boulder', ranged: { wind: 20, rec: 14, shot: 'boulder', v: 3.8, dmg: 45 }, max: 1, start: 1, stack: true, heavy: true },
};
// Flying / lying item shapes. Pointy items stick into walls; the rest tumble and clatter.
// art = [width, height, centreX, centreY] of the sprite (must match render.js), used to rest items on floors.
export const ITEMS = {
  dory: { half: 11, pointy: true, grav: 0.03, art: [22, 3, 11, 1] },
  trident: { half: 9, pointy: true, grav: 0.035, art: [18, 5, 9, 2] },
  jav: { half: 7, pointy: true, grav: 0.05, art: [14, 3, 7, 1] },
  pilum: { half: 8, pointy: true, grav: 0.05, art: [16, 3, 8, 1], breaker: true },
  arrow: { half: 4, pointy: true, grav: 0.025, art: [9, 3, 4, 1] },
  xiphos: { half: 5, grav: 0.09, art: [11, 3, 5, 1] },
  gladius: { half: 5, grav: 0.09, art: [10, 3, 5, 1] },
  daneaxe: { half: 8, grav: 0.1, art: [17, 7, 8, 3], breaker: true },
  handaxe: { half: 5, grav: 0.1, art: [10, 6, 5, 2] },
  hammer: { half: 6, grav: 0.14, art: [12, 7, 6, 3], breaker: true },
  torch: { half: 5, grav: 0.1, art: [11, 3, 5, 1], fire: true },
  bow: { half: 6, grav: 0.09, art: [5, 13, 2, 6] },
  shield: { half: 4, grav: 0.1, art: [7, 9, 3, 4] },
  stone: { half: 2, grav: 0.16, art: [4, 3, 2, 1], round: true },
  firepot: { half: 3, grav: 0.14, art: [5, 6, 2, 3], round: true, explode: true },
  frost: { half: 3, grav: 0.14, art: [5, 6, 2, 3], round: true, frost: true },
  boulder: { half: 5, grav: 0.2, art: [10, 10, 5, 5], round: true, roll: true, breaker: true },
  staff: { half: 8, grav: 0.08, art: [16, 3, 8, 1] },
  khopesh: { half: 5, grav: 0.09, art: [11, 5, 5, 2] },
  pickaxe: { half: 6, grav: 0.12, art: [12, 7, 6, 3], breaker: true },
  fireball: { half: 3, grav: 0.015, art: [6, 6, 3, 3], round: true, explode: true, fire: true, fx: true }, // fx: never lies around or gets picked up
  ember: { half: 2, grav: 0.05, art: [4, 4, 2, 2], round: true, fire: true, burst: true, fx: true },
  trap: { half: 3, grav: 0.2, art: [7, 3, 3, 1], round: true, fx: true },
  bolt: { half: 2, grav: 0, art: [5, 3, 2, 1], round: true, magic: true }, // a magic bolt: flies straight, gone on impact
};
const MAX_ITEMS = 48;

const r1 = v => Math.round(v * 10) / 10;
const r2 = v => Math.round(v * 100) / 100;
const rnd = n => Math.floor(Math.random() * n);
const isSand = (cx, cy) => tile(cx, cy) === 'q';
// Desert sandstorms: every 30 seconds a 6-second gust, blowing the other way each time.
export const windAt = t => (t % 1800 >= 1440 ? (Math.floor(t / 1800) % 2 ? 0.55 : -0.55) : 0);
// Volcano: every 25 seconds it erupts for 4 seconds and embers rain down.
export const eruptAt = t => t % 1500 >= 1260;

// Player collisions. The earth directly under a slope tile doesn't count: on a slope only the point
// under the player's feet touches the ground, so their box may dip into the hillside a little.
const wallCell = (cx, cy) => isSolid(cx, cy) && !isSlope(cx, cy - 1);
function hitsSolid(x, y, w, h) {
  const x0 = Math.floor(x / TILE), x1 = Math.floor((x + w - 0.01) / TILE);
  const y0 = Math.floor(y / TILE), y1 = Math.floor((y + h - 0.01) / TILE);
  for (let cy = y0; cy <= y1; cy++)
    for (let cx = x0; cx <= x1; cx++) if (wallCell(cx, cy)) return true;
  return false;
}
function rowHas(x, cy, fn) {
  const a = Math.floor(x / TILE), b = Math.floor((x + PW - 0.01) / TILE);
  for (let cx = a; cx <= b; cx++) if (fn(cx, cy)) return true;
  return false;
}
const cellOf = v => Math.floor(v / TILE);
const solidPt = (x, y) => {
  if (y < 0) return false;
  const cx = cellOf(x), cy = cellOf(y);
  return isSolid(cx, cy) || (isSlope(cx, cy) && y >= slopeY(cx, cy, x));
};
// The floor surface (pixel y) at or below point (x, y), looking down at most maxD pixels; null if none.
function groundY(x, y, maxD) {
  for (let d = 0; d <= maxD; d++) {
    const yy = y + d, cx = cellOf(x), cy = cellOf(yy);
    if (isSlope(cx, cy)) { const s = slopeY(cx, cy, x); if (yy >= s) return s; }
    else if (isSolid(cx, cy)) return isSlope(cx, cy - 1) ? slopeY(cx, cy - 1, x) : cy * TILE;
    else if ((isPlat(cx, cy) || isLadderTop(cx, cy)) && yy - cy * TILE < 1) return cy * TILE;
  }
  return null;
}
// The slope surface under the player's feet (centre point), if they're on or in one.
function slopeUnder(p) {
  const fx = p.x + PW / 2, foot = p.y + PH, cx = cellOf(fx), cy0 = cellOf(foot - 0.01);
  let best = null;
  for (const cy of [cy0 - 1, cy0, cy0 + 1]) {
    if (!isSlope(cx, cy)) continue;
    const sy = slopeY(cx, cy, fx);
    if (best === null || Math.abs(sy - foot) < Math.abs(best - foot)) best = sy;
  }
  return best;
}
// Above the top of the map is open sky (not the wrapped-around bottom), so thrown things fly up and come back.
const platPt = (x, y) => y >= 0 && isPlat(cellOf(x), cellOf(y)) && mod(y, TILE) < 2.5;
// Things you can stand on from above: platforms and the top rung of a ladder.
const standable = (cx, cy) => isPlat(cx, cy) || isLadderTop(cx, cy);
// Is the player's centre column on a ladder anywhere along their body?
function onLadder(p) {
  const cx = cellOf(p.x + PW / 2);
  for (let cy = cellOf(p.y); cy <= cellOf(p.y + PH - 0.01); cy++) if (isLadder(cx, cy)) return true;
  return false;
}
const floorPt = (x, y) => solidPt(x, y) || platPt(x, y);
const waterPt = (x, y) => isWater(cellOf(x), cellOf(y));
function overlap(ax, ay, aw, ah, bx, by, bw, bh) {
  const dx = wdelta(ax + aw / 2, bx + bw / 2, W), dy = ((ay + ah / 2) - (by + bh / 2));
  return Math.abs(dx) < (aw + bw) / 2 && Math.abs(dy) < (ah + bh) / 2;
}
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const near = (p, it) => Math.abs(wdelta(p.x + PW / 2, it.x, W)) < 8 && Math.abs(((p.y + PH / 2) - (it.y))) < 10;
// How far below its centre an item's sprite reaches when drawn at angle a.
function bottomExtent(w, a) {
  const [aw, ah, cx, cy] = ITEMS[w].art, s = Math.sin(a), c = Math.cos(a);
  let m = 0;
  for (const x of [-cx, aw - cx]) for (const y of [-cy, ah - cy]) m = Math.max(m, x * s + y * c);
  return m;
}
// Unit vector toward the aim, but always on the side the player faces.
export function aimDir(f, aimA) {
  const a = aimA !== null && aimA !== undefined ? aimA : (f > 0 ? 0 : Math.PI);
  return [f * Math.abs(Math.cos(a)), Math.sin(a)];
}

export class Game {
  constructor(map = 0) {
    setMap(map);
    this.map = mapKey;
    this.players = [];
    this.items = [];
    this.events = [];
    this.flames = new Map(); // burning cells: key -> ticks left
    this.melting = new Map(); // ice cells next to fire: key -> heat
    this.frozen = new Map();  // water frozen by frost flasks: key -> ticks until it thaws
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
      s: 'idle', tm: 0, alive: true, inv: 60, g: false, onPlat: false, onIce: false, wet: false, blk: false,
      coyote: 0, jbuf: 0, lit: 0, tp: 0, slam: 0, sand: false, dug: false, drop: 0, lock: 0, cl: false, hitSet: null, aimA: null, act: null, mel: null,
      cd: 0, rg: 0, hid: 0, burn: 0, frz: 0,
    });
  }

  newRound() {
    const spawns = shuffle(SPAWNS.slice());
    this.players.forEach((p, i) => this.resetPlayer(p, spawns[i % spawns.length]));
    this.items = [];
    this.flames.clear(); this.melting.clear(); this.frozen.clear();
    resetTiles();
    for (let i = 0; i < this.players.length + 3; i++) this.spawnRandom();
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
    this.stepWorld();
    this.stepItems();
    this.stepFire();
    this.stepIce();
    for (const p of this.players) this.autoPickup(p);
    if (--this.spawnT <= 0) {
      this.spawnT = 240 + rnd(200);
      const lying = this.items.filter(i => i.w !== 'arrow' && i.m !== 'fly').length;
      if (lying < this.players.length + 4) this.spawnRandom();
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
    if (p.frz > 0) p.frz--;
    const wasWet = p.wet;
    p.wet = waterPt(p.x + PW / 2, p.y + PH * 0.55);
    if (mapTheme === 'volcano' && (p.wet || waterPt(p.x + PW / 2, p.y + PH - 1))) { // lava: it burns and throws you back out
      p.wet = false;
      if (p.alive) {
        if (!p.inv) this.emit('lava', p.x + PW / 2, p.y + PH);
        const vx = p.vx, st = p.s, tm = p.tm;
        this.hurt(p, 0, 10, 0, true);
        if (p.alive) { p.vx = vx; p.s = st; p.tm = tm; } // a burn, not a blow: keep moving
        p.vy = -4.4; p.g = false; p.cl = false;
        if (p.w !== 'fists' && p.w !== 'torch') p.lit = LIT_TICKS;
      }
    }
    p.sand = isSand(cellOf(p.x + PW / 2), cellOf(p.y + PH * 0.55)) || isSand(cellOf(p.x + PW / 2), cellOf(p.y + PH - 1));
    if (p.wet && !wasWet && p.vy > 1) this.emit('splash', p.x + PW / 2, Math.floor((p.y + PH * 0.55) / TILE) * TILE);
    if (p.wet && p.burn > 0) { p.burn = 0; this.emit('fizzle', p.x + PW / 2, p.y + 4); }
    // Braziers: walk your weapon through the flames and it burns for a while (water puts it out).
    if (p.w === 'fists' || p.w === 'torch' || p.wet || !p.alive) { if (p.lit > 0 && p.wet) this.emit('fizzle', p.x + PW / 2, p.y + 4); p.lit = 0; }
    else {
      if (p.lit > 0) p.lit--;
      const bx = cellOf(p.x + PW / 2);
      if (tile(bx, cellOf(p.y + PH - 2)) === 'f' || tile(bx, cellOf(p.y + 6)) === 'f') { if (!p.lit) this.emit('ignite', p.x + PW / 2, p.y + 4); p.lit = LIT_TICKS; }
    }
    // Roman baths: soaking in the water slowly heals.
    if (mapTheme === 'rome' && p.wet && p.alive && p.hp < MAX_HP && this.t % 12 === 0) { p.hp++; if (this.t % 48 === 0) this.emit('bath', p.x + PW / 2, p.y + 2); }
    // The magic staff refills its charges by itself.
    const Wd = WEAPONS[p.w];
    if (Wd && Wd.recharge && p.n < Wd.max && this.t % Wd.recharge === 0) p.n++;
    const grav = p.wet ? SWIM_GRAV : GRAV, maxFall = p.wet ? SWIM_FALL : p.sand ? 0.3 : MAXFALL; // quicksand: you sink in slowly
    // Valkyrie skyfall: up to the top of the leap, then straight down; the landing throws enemies away.
    if (p.slam) {
      if (p.slam === 1 && p.vy > -0.6) { p.slam = 2; p.vy = MAXFALL; }
      if ((p.g && p.slam === 2) || p.wet || p.cl || !p.alive) { if (p.g && p.alive) this.slam(p); p.slam = 0; }
    }

    if (!p.alive) { // corpse just slides and falls
      p.vy = Math.min(p.vy + grav, maxFall);
      p.vx *= p.g ? (p.onIce ? 0.97 : 0.8) : 0.98;
      this.move(p);
      return;
    }

    p.jbuf = pr[0] ? 8 : Math.max(0, p.jbuf - 1);
    p.coyote = p.g || p.sand ? 6 : Math.max(0, p.coyote - 1); // you can always struggle out of quicksand
    if (p.drop > 0) p.drop--;
    if (p.lock > 0) p.lock--;

    const free = p.s === 'idle';
    const heavy = !!WEAPONS[p.w].heavy;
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

    // ladders: hold W to climb up, S to climb down; walking sideways steps off
    const up = !!(h & B.up), down = !!(h & B.down); // up climbs, jump (Space) jumps: never mixed
    const ladderTopBelow = p.g && isLadderTop(cellOf(p.x + PW / 2), cellOf(p.y + PH + 1));
    if (p.s === 'stagger' || p.wet || !p.alive) p.cl = false;
    else if (!p.cl && free && ((up && onLadder(p)) || (down && ladderTopBelow))) {
      p.cl = true; p.vx = 0;
      p.x = cellOf(p.x + PW / 2) * TILE + (TILE - PW) / 2; // centre on the rungs
      if (down && ladderTopBelow) { p.y += 1; p.g = false; p.drop = 4; }
    }
    if (p.cl && !onLadder(p)) p.cl = false;
    if (p.cl) {
      p.blk = false; p.jbuf = 0;
      p.vy = ((down ? 1 : 0) - (up ? 1 : 0)) * CLIMB * (heavy ? 0.7 : 1);
      p.vx = dir * 0.6;
      if (dir) p.f = dir;
      if (pr[4] && p.cd <= 0 && free) this.useAbility(p);
      if (p.s !== 'idle' && p.s !== 'dash') { p.tm--; if (p.tm <= 0 && p.alive) this.advance(p); }
      this.move(p);
      if (p.g && !up) p.cl = false; // reached the bottom
      return;
    }

    if (p.s === 'stagger') {
      p.vx *= p.g ? (p.onIce ? 0.985 : 0.85) : p.wet ? 0.9 : 0.97;
    } else if (!p.lock) {
      const mul = (p.blk ? 0.45 : free ? 1 : 0.3) * (heavy ? 0.65 : 1) * (p.wet ? 0.6 : 1) * (p.sand ? 0.35 : 1);
      const target = dir * RUN * mul, a = p.g ? (p.onIce ? ACC_ICE : ACC_G) : ACC_A;
      if (p.vx < target) p.vx = Math.min(target, p.vx + a);
      else if (p.vx > target) p.vx = Math.max(target, p.vx - a);
    }

    if (free && (h & B.down) && p.onPlat) { // hold down to drop through a platform
      p.drop = 14; p.y += 1; p.g = false; p.coyote = 0;
    }
    if (p.jbuf > 0 && free) {
      if (p.wet) { // swim strokes; a stroke at the surface leaps out
        const surface = !waterPt(p.x + PW / 2, p.y - 2);
        p.vy = surface ? SWIM_LEAP * (heavy ? 0.85 : 1) : SWIM_UP;
        p.jbuf = 0;
        this.emit(surface ? 'splash' : 'swim', p.x + PW / 2, surface ? Math.floor((p.y + PH * 0.55) / TILE) * TILE : p.y + 4);
      } else if (p.coyote > 0) {
        p.vy = JUMP_V * (heavy ? 0.93 : 1); p.jbuf = 0; p.coyote = 0; p.g = false;
        this.emit('jump', p.x + PW / 2, p.y + PH);
      }
    }
    if (p.vy < 0 && !(h & B.jump) && !p.wet) p.vy += GRAV * 0.8; // short hop when jump released early
    p.vy = Math.min(p.vy + grav, maxFall);
    if (p.wet && p.vy < -3.2 && waterPt(p.x + PW / 2, p.y - 2)) p.vy = -3.2;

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
    if (this.wind && !p.wet) p.vx += this.wind * (p.g ? 0.22 : 0.4); // sandstorm gusts push everyone

    this.move(p);
  }

  // ---------------- abilities ----------------
  useAbility(p) {
    p.cd = CHARACTERS[p.ch].cd;
    const cx = p.x + PW / 2, cy = p.y + PH / 2;
    switch (p.ch) {
      case 'knight':
        p.s = 'dash'; p.tm = 16; p.hitSet = new Set(); p.hid = 0;
        this.emit('ability', cx, cy, p.f);
        break;
      case 'ranger': {
        const a = p.aimA !== null ? p.aimA : (p.f > 0 ? 0 : Math.PI);
        const dx = Math.cos(a), dy = Math.sin(a);
        let bx = p.x, by = p.y;
        for (let d = 2; d <= 52; d += 2) {
          const nx = mod(p.x + dx * d, W), ny = p.y + dy * d;
          if (!hitsSolid(nx, ny, PW, PH)) { bx = nx; by = ny; }
        }
        this.emit('blinkout', cx, cy, p.c);
        p.x = bx; p.y = by; p.vy = Math.min(p.vy, 0) * 0.3; p.g = false;
        this.emit('blinkin', p.x + PW / 2, p.y + PH / 2, p.c);
        break;
      }
      case 'brute': p.rg = 240; this.emit('rage', cx, cy); break;
      case 'monk':
        this.emit('wave', cx, cy);
        for (const q of this.players) {
          if (q === p || !q.alive) continue;
          const dx = wdelta(cx, q.x + PW / 2, W), dy = ((cy) - (q.y + PH / 2));
          if (dx * dx + dy * dy > 38 * 38) continue;
          const dir = Math.sign(dx) || p.f;
          if (this.blocks(q, cx, cy)) { this.shieldHit(q, 12, false); q.vx = dir * 2; continue; }
          this.hurt(q, dir, this.dmgOf(p, 12), 3.4);
          q.vy = -2.6;
        }
        break;
      case 'rogue': p.hid = 180; this.emit('vanish', cx, cy); break;
      case 'pyro': {
        const [vx, vy] = this.aimVec(p, 4.2);
        this.spawnItem({ w: 'fireball', n: 0, x: cx + p.f * 5, y: p.y + 5, vx, vy, m: 'fly', o: p.id, dmg: this.dmgOf(p, 14), a: 0 });
        this.emit('fireball', cx, p.y + 5);
        break;
      }
      case 'valkyrie':
        if (p.wet) { p.cd = 30; break; }
        p.vy = -5.6; p.g = false; p.coyote = 0; p.slam = 1; p.hid = 0;
        this.emit('leap', cx, p.y + PH);
        break;
      case 'trapper': {
        const mine = this.items.filter(i => i.w === 'trap' && i.o === p.id);
        if (mine.length >= 2) mine[0].dead = true;
        this.spawnItem({ w: 'trap', n: 0, x: cx, y: p.y + PH - 3, vx: 0, vy: 0.5, m: 'drop', o: p.id, a: 0, born: this.t });
        this.emit('trapset', cx, p.y + PH);
        break;
      }
      case 'cleric': {
        const heal = Math.min(35, MAX_HP - p.hp);
        p.hp += heal; p.burn = 0; p.frz = 0;
        if (p.sh > 0) p.sh = Math.min(MAX_SHIELD, p.sh + 25);
        this.emit('heal', cx, p.y, heal);
        break;
      }
    }
  }

  slam(p) {
    const cx = p.x + PW / 2, cy = p.y + PH;
    this.emit('slam', cx, cy);
    for (const q of this.players) {
      if (q === p || !q.alive) continue;
      const dx = wdelta(cx, q.x + PW / 2, W), dy = cy - (q.y + PH);
      if (Math.abs(dx) > 34 || Math.abs(dy) > 14) continue;
      const dir = Math.sign(dx) || p.f;
      if (this.blocks(q, cx, cy - 6)) { this.shieldHit(q, 14, true); q.vx = dir * 2.4; continue; }
      this.hurt(q, dir, this.dmgOf(p, 18), 3.2);
      q.vy = -3;
    }
  }

  // Map-wide events: desert sandstorm gusts and volcanic eruptions raining embers.
  stepWorld() {
    this.wind = mapTheme === 'egypt' ? windAt(this.t) : 0;
    if (this.wind) for (const it of this.items) if (it.m === 'fly' && !ITEMS[it.w].pointy) it.vx += this.wind * 0.015;
    if (mapTheme === 'volcano' && eruptAt(this.t) && this.t % 14 === 0 && this.phase !== 'wait') {
      const x = Math.random() * W;
      this.spawnItem({ w: 'ember', n: 0, x, y: -6, vx: (Math.random() - 0.5) * 1.2, vy: 0.6 + Math.random(), m: 'fly', o: null, dmg: 10, a: 0 });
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
        this.hurt(q, p.f, this.dmgOf(p, 15), 3.6);
      }
      p.s = 'recover'; p.tm = 12; p.vx = -p.f * 1;
      return;
    }
  }

  dmgOf(p, base) { return Math.round(base * (p.rg > 0 ? 1.5 : 1)); }

  startAttack(p) {
    p.hid = 0; p.dug = false;
    const wd = WEAPONS[p.w];
    if (wd.ranged && p.n > 0) { p.act = 'shoot'; p.s = 'windup'; p.tm = wd.ranged.wind; }
    else { p.act = 'melee'; p.mel = wd.melee || WEAPONS.fists.melee; p.s = 'windup'; p.tm = p.mel.wind; }
  }

  startThrow(p) {
    const wd = WEAPONS[p.w];
    if (wd.stack) return this.startAttack(p);
    if (!wd.thr) return;
    p.hid = 0;
    p.s = 'twind'; p.tm = THROW_WINDUP;
  }

  advance(p) {
    switch (p.s) {
      case 'windup':
        if (p.act === 'shoot') {
          if (!WEAPONS[p.w].ranged || p.n <= 0) { p.s = 'idle'; break; }
          const rec = WEAPONS[p.w].ranged.rec;
          this.shoot(p);
          p.s = 'recover'; p.tm = rec;
        } else {
          p.s = 'strike'; p.tm = p.mel.act; p.hitSet = new Set();
          const [dx, dy] = aimDir(p.f, p.aimA);
          if (p.g) p.vx += dx * p.mel.lunge;
          else if (dy < -0.5 && p.vy > -1.5) p.vy = Math.min(p.vy, -1.5); // a little lift on air uppercuts
          this.emit('swing', p.x + PW / 2, p.y + 8);
        }
        break;
      case 'strike': p.s = 'recover'; p.tm = p.mel.rec; break;
      case 'twind': this.throwWeapon(p); p.s = 'trec'; p.tm = THROW_RECOVER; break;
      default: p.s = 'idle';
    }
  }

  // Velocity toward the aim, but always on the side the player faces.
  aimVec(p, speed) {
    const a = p.aimA !== null ? p.aimA : (p.f > 0 ? -0.1 : Math.PI + 0.1);
    return [p.f * Math.abs(Math.cos(a)) * speed, Math.sin(a) * speed];
  }

  shoot(p) {
    const R = WEAPONS[p.w].ranged, [vx, vy] = this.aimVec(p, R.v);
    const it = { w: R.shot, n: 1, x: p.x + PW / 2 + p.f * 4, y: p.y + (R.shot === 'boulder' ? 0 : 5), vx, vy, m: 'fly', o: p.id, dmg: this.dmgOf(p, R.dmg), fire: p.lit > 0 };
    if (R.shot === 'boulder') it.vy -= 1;
    this.spawnItem(it);
    p.n--;
    this.emit(p.w === 'bow' ? 'shoot' : p.w === 'staff' ? 'zapshot' : 'throw', p.x + PW / 2, p.y + 5);
    if (WEAPONS[p.w].stack && p.n <= 0) { p.w = 'fists'; p.n = 0; }
  }

  throwWeapon(p) {
    const T = WEAPONS[p.w].thr;
    if (!T) return;
    const [vx, vy] = this.aimVec(p, T.v);
    this.spawnItem({ w: p.w, n: p.n, x: p.x + PW / 2 + p.f * 4, y: p.y + 4, vx, vy, m: 'fly', o: p.id, dmg: this.dmgOf(p, T.dmg), fire: p.lit > 0 });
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
      if (it.m !== 'rest' || it.w === 'arrow' || ITEMS[it.w].fx || !near(p, it)) continue;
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
      p.n = WEAPONS[it.w].stack ? Math.max(1, it.n || 1) : it.w === 'bow' ? (it.n || 0) : 0;
    }
    it.dead = true;
    this.emit('pick', it.x, it.y);
  }

  autoPickup(p) {
    if (!p.alive || p.s === 'wait') return;
    for (const it of this.items) {
      if (it.dead || it.m !== 'rest' || ITEMS[it.w].fx || !near(p, it)) continue;
      const wd = WEAPONS[it.w];
      if (it.w === 'arrow') {
        if (p.w === 'bow' && p.n < WEAPONS.bow.max) { p.n++; it.dead = true; this.emit('pick', it.x, it.y); }
      } else if (wd && wd.stack && p.w === it.w) {
        if (p.n < wd.max) { p.n = Math.min(wd.max, p.n + (it.n || 1)); it.dead = true; this.emit('pick', it.x, it.y); }
      } else if (it.w === 'shield') {
        if (p.sh <= 0) this.take(p, it);
      } else if (p.w === 'fists') {
        this.take(p, it);
      }
    }
    this.items = this.items.filter(i => !i.dead);
  }

  move(p) {
    const wasG = p.g;
    p.x += p.vx;
    if (hitsSolid(p.x, p.y, PW, PH)) {
      // Steps need a jump; walking only smooths over a few pixels (where a slope meets flat ground).
      let stepped = false;
      if (wasG && p.alive && !p.wet && !p.cl) {
        for (let d = 1; d <= 3; d++) if (!hitsSolid(p.x, p.y - d, PW, PH)) { p.y -= d; stepped = true; break; }
      }
      if (!stepped) {
        if (p.vx > 0) p.x = Math.floor((p.x + PW - 0.01) / TILE) * TILE - PW;
        else p.x = (Math.floor(p.x / TILE) + 1) * TILE;
        p.vx = 0;
      }
    }

    const prevBottom = p.y + PH, fallSpeed = p.vy;
    let landed = false;
    p.y += p.vy;
    if (p.vy < 0) {
      if (hitsSolid(p.x, p.y, PW, PH)) { p.y = (Math.floor(p.y / TILE) + 1) * TILE; p.vy = 0; }
    } else if (hitsSolid(p.x, p.y, PW, PH)) {
      p.y = Math.floor((p.y + PH - 0.01) / TILE) * TILE - PH; p.vy = 0; landed = true;
    } else if (!p.drop && !p.cl) {
      const b = p.y + PH, cy = Math.floor((b - 0.01) / TILE), top = cy * TILE;
      if (prevBottom <= top + 0.01 && b > top && rowHas(p.x, cy, standable)) { p.y = top - PH; p.vy = 0; landed = true; }
    }
    // Slopes: stand on the surface under your feet; walking downhill keeps you on it.
    if (!p.cl && p.vy >= 0) {
      const sy = slopeUnder(p), foot = p.y + PH;
      if (sy !== null) {
        if (foot > sy && foot - sy <= 10) { p.y = sy - PH; p.vy = 0; landed = true; }
        else if (foot <= sy && wasG && sy - foot <= 9 && p.vy < 1 && !p.drop && !p.wet && p.alive) { p.y = sy - PH; p.vy = 0; landed = true; }
      }
    }
    // Walking down a one-tile step keeps your feet on the ground instead of a little fall.
    if (wasG && !landed && p.vy >= 0 && p.vy < 1 && !p.drop && !p.cl && !p.wet && p.alive) {
      for (let d = 1; d <= TILE + 1; d++) {
        const ny = p.y + d, b = ny + PH, cy = Math.floor((b - 0.01) / TILE);
        if (hitsSolid(p.x, ny, PW, PH)) { p.y = Math.floor((ny + PH - 0.01) / TILE) * TILE - PH; p.vy = 0; break; }
        if (Math.abs(b - cy * TILE) < 1.01 && rowHas(p.x, cy, standable)) { p.y = cy * TILE - PH; p.vy = 0; break; }
      }
    }

    p.x = mod(p.x, W); // left/right wrap only

    // Teleporters: step into one and come out of the next, once you've left the one you arrived at.
    if (p.alive && PORTALS.length > 1) {
      const pi = portalAt(cellOf(p.x + PW / 2), cellOf(p.y + PH - 1));
      if (pi < 0) p.tp = 0;
      else if (!p.tp) {
        const to = PORTALS[(pi + 1) % PORTALS.length];
        this.emit('tele', p.x + PW / 2, p.y + PH / 2, pi);
        p.x = to.x * TILE + (TILE - PW) / 2; p.y = (to.y + 1) * TILE - PH; p.vy = Math.min(p.vy, 0); p.tp = 1;
        this.emit('tele', p.x + PW / 2, p.y + PH / 2, (pi + 1) % PORTALS.length);
      }
    }

    const b = p.y + PH, cy = Math.round(b / TILE), exact = Math.abs(b - cy * TILE) < 0.02;
    p.onPlat = exact && !p.drop && !p.cl && rowHas(p.x, cy, standable);
    const sl = slopeUnder(p);
    p.g = (exact && (rowHas(p.x, cy, isSolid) || p.onPlat)) || (sl !== null && Math.abs(p.y + PH - sl) < 0.05);
    p.onIce = p.g && rowHas(p.x, cy, isIce) && !rowHas(p.x, cy, (x, y) => isSolid(x, y) && !isIce(x, y));
    if (landed && fallSpeed > 2.8 && p.alive) this.emit('land', p.x + PW / 2, p.y + PH);
  }

  // Shields are directional: they cover an arc around the blocker's aim (or facing).
  blocks(q, fx, fy) {
    if (!q.blk || q.sh <= 0) return false;
    const a = q.aimA !== null ? q.aimA : (q.f > 0 ? 0 : Math.PI);
    const d = Math.atan2(((q.y + PH / 2 - 2) - (fy)), wdelta(q.x + PW / 2, fx, W));
    let diff = Math.abs(d - a) % (Math.PI * 2);
    if (diff > Math.PI) diff = Math.PI * 2 - diff;
    return diff < BLOCK_ARC;
  }

  // Damage soaked by a shield; returns true if it broke.
  shieldHit(q, dmg, breaker) {
    const d = breaker ? dmg * 2 : dmg;
    q.sh -= d;
    const [ax, ay] = aimDir(q.f, q.aimA);
    const sx = q.x + PW / 2 + ax * 6, sy = q.y + 6 + ay * 6;
    this.emit('sdmg', sx, sy - 6, Math.round(d));
    if (q.sh <= 0) {
      q.sh = 0; q.blk = false;
      q.s = 'stagger'; q.tm = GUARD_BREAK;
      this.emit('sbreak', sx, sy);
      return true;
    }
    this.emit('clang', sx, sy);
    return false;
  }

  // Melee follows the aim: the hitbox is a thick line from the chest toward where you aim.
  meleeHits(p) {
    const m = p.mel, [dx, dy] = aimDir(p.f, p.aimA);
    const sx = p.x + PW / 2 + dx * 2, sy = p.y + 7 + dy * 2;
    for (let t = 0; t <= m.reach; t += 3) this.smashPot(cellOf(sx + dx * t), cellOf(sy + dy * t));
    if (m.dig && !p.dug) for (let t = 4; t <= m.reach; t += 2) { // the pickaxe breaks the first rock it strikes
      const cx = cellOf(sx + dx * t), cy = cellOf(sy + dy * t);
      if (tile(cx, cy) !== '#') continue;
      p.dug = true;
      if (cy >= 1 && cy < ROWS - 2) { setTile(cx, cy, '.'); this.emit('dig', cx * TILE + 4, cy * TILE + 4); }
      break;
    }
    for (const q of this.players) {
      if (q === p || !q.alive || p.hitSet.has(q.id)) continue;
      const tx = wdelta(sx, q.x + PW / 2, W), ty = ((sy) - (q.y + PH / 2));
      const t = Math.max(0, Math.min(m.reach, tx * dx + ty * dy));
      const ex = tx - dx * t, ey = ty - dy * t;
      // distance from the target's box to the attack line
      if (Math.max(0, Math.abs(ex) - PW / 2) ** 2 + Math.max(0, Math.abs(ey) - PH / 2) ** 2 > (m.h / 2) ** 2) continue;
      p.hitSet.add(q.id);
      if (this.blocks(q, p.x + PW / 2, p.y + 7)) {
        const broke = this.shieldHit(q, this.dmgOf(p, m.dmg), m.breaker);
        if (m.breaker || m.hook) { // axes and hammers smash the guard aside, the khopesh hooks it away
          if (!broke) { q.s = 'stagger'; q.tm = GUARD_BREAK; q.blk = false; }
          q.vx = dx * 2.2;
          continue;
        }
        if (!broke) { p.s = 'stagger'; p.tm = BLOCK_STAGGER; p.vx = -dx * 1.6; }
        q.vx += dx * 1.2;
        return; // the strike ends here
      }
      this.hurt(q, dx, this.dmgOf(p, m.dmg), m.kb * (p.rg > 0 ? 1.25 : 1), m.fire || p.lit > 0, dy);
      if (m.stun && q.alive) q.tm = m.stun;
    }
  }

  // kx/ky: knockback direction (ky null = the usual little hop).
  hurt(q, kx, dmg, kb = 2.2, burn = false, ky = null) {
    if (q.inv > 0 || !q.alive) return;
    dmg = Math.min(dmg, q.hp);
    q.hp -= dmg; q.inv = INVULN; q.hid = 0;
    q.vx = kx * kb;
    if (ky !== null && ky < -0.4) q.vy = Math.min(-1.8, ky * kb * 1.2);  // uppercuts pop enemies up
    else if (ky !== null && ky > 0.4 && !q.g) q.vy = ky * kb;            // downward strikes spike them
    else q.vy = -1.8;
    q.g = false;
    if (q.s === 'dash') q.s = 'idle';
    if (burn) { q.burn = Math.max(q.burn, BURN_TICKS); q.frz = 0; }
    this.emit('hit', q.x + PW / 2, q.y + 6, Math.round(Math.atan2(q.vy, q.vx) * 100) / 100);
    this.emit('dmg', q.x + PW / 2, q.y - 2, dmg);
    if (q.hp <= 0) this.kill(q);
    else { q.s = 'stagger'; q.tm = HURT_STAGGER; }
  }

  freeze(q, t = FREEZE_TICKS) {
    if (!q.alive) return;
    q.frz = t; q.burn = 0; q.blk = false;
    q.s = 'stagger'; q.tm = Math.max(q.tm, t); q.vx *= 0.3;
    this.emit('freeze', q.x + PW / 2, q.y + 7);
  }

  kill(q) {
    q.hp = 0; q.alive = false; q.s = 'dead'; q.blk = false; q.burn = 0; q.frz = 0;
    this.emit('death', q.x + PW / 2, q.y + 6);
    this.dropWeapon(q); this.dropShield(q);
  }

  stomps() {
    for (const a of this.players) {
      if (!a.alive || a.vy < 0.5) continue;
      for (const b of this.players) {
        if (b === a || !b.alive) continue;
        const dx = wdelta(a.x, b.x, W), dy = ((b.y) - (a.y + PH));
        if (Math.abs(dx) < PW - 1 && dy >= -1 && dy <= 5) {
          a.vy = -3.2;
          if (this.blocks(b, a.x + PW / 2, a.y + PH)) this.shieldHit(b, 8, false);
          else this.hurt(b, Math.sign(dx) || 1, this.dmgOf(a, STOMP_DMG), 1.5);
        }
      }
    }
  }

  // ---------------- fire and ice ----------------
  // Fire burns on floors, spreads through bushes, sets players alight and melts ice next to it.
  ignite(cx, cy, ttl = 180) {
    cx = mod(cx, COLS); cy = mod(cy, ROWS);
    if (isSolid(cx, cy) || isWater(cx, cy)) return;
    const bush = isBush(cx, cy);
    if (!bush && !(isSolid(cx, cy + 1) || isPlat(cx, cy + 1))) return; // fire needs something to burn on
    const k = cellKey(cx, cy);
    this.flames.set(k, Math.max(this.flames.get(k) || 0, bush ? 260 : ttl));
  }

  melt(cx, cy) {
    if (!isIce(cx, cy)) return;
    const k = cellKey(cx, cy);
    setTile(cx, cy, baseTile(cx, cy) === '~' ? '~' : '.');
    this.melting.delete(k); this.frozen.delete(k);
    this.emit('melt', cx * TILE + 4, cy * TILE + 4);
  }

  explode(x, y) {
    this.emit('boom', x, y);
    for (const q of this.players) {
      if (!q.alive) continue;
      const dx = wdelta(x, q.x + PW / 2, W), dy = ((y) - (q.y + PH / 2));
      if (dx * dx + dy * dy > 24 * 24) continue;
      if (this.blocks(q, x, y)) { this.shieldHit(q, 12, false); continue; }
      this.hurt(q, Math.sign(dx) || 1, 15, 3, !waterPt(q.x + PW / 2, q.y + 7));
    }
    const cx = cellOf(x), cy = cellOf(y);
    for (let j = -2; j <= 2; j++) for (let i = -3; i <= 3; i++) {
      if (Math.abs(i) + Math.abs(j) > 3) continue;
      if (isIce(cx + i, cy + j)) { if (Math.abs(i) + Math.abs(j) <= 2) this.melt(cx + i, cy + j); }
      else if (j <= 1) this.ignite(cx + i, cy + j);
    }
  }

  // Frost flask: freezes players, snuffs out fire and turns nearby water into walkable ice.
  frostBurst(x, y) {
    this.emit('frost', x, y);
    for (const q of this.players) {
      if (!q.alive) continue;
      const dx = wdelta(x, q.x + PW / 2, W), dy = ((y) - (q.y + PH / 2));
      if (dx * dx + dy * dy > 22 * 22) continue;
      if (this.blocks(q, x, y)) { this.shieldHit(q, 10, false); continue; }
      this.hurt(q, Math.sign(dx) || 1, 8, 0.6);
      this.freeze(q);
    }
    const cx = cellOf(x), cy = cellOf(y);
    for (let j = -3; j <= 3; j++) for (let i = -4; i <= 4; i++) {
      if (i * i + j * j > 16) continue;
      const k = cellKey(cx + i, cy + j);
      this.flames.delete(k);
      if (!isWater(cx + i, cy + j)) continue;
      const bx = mod(cx + i, COLS) * TILE, by = mod(cy + j, ROWS) * TILE;
      if (this.players.some(q => q.alive && overlap(q.x, q.y, PW, PH, bx, by, TILE, TILE))) continue; // don't entomb anyone
      setTile(cx + i, cy + j, 'I');
      this.frozen.set(k, FROZEN_TTL + rnd(120));
    }
  }

  stepFire() {
    for (const [k, ttl] of this.flames) {
      const cx = k % COLS, cy = Math.floor(k / COLS);
      const bush = isBush(cx, cy);
      if (isWater(cx, cy) || isSolid(cx, cy) || (!bush && !(isSolid(cx, cy + 1) || isPlat(cx, cy + 1)))) { this.flames.delete(k); continue; }
      if (ttl <= 1) {
        this.flames.delete(k);
        if (bush) setTile(cx, cy, ','); // burnt down to ash: no more hiding here this round
        continue;
      }
      this.flames.set(k, ttl - 1);
      if (bush && ttl % 24 === 0) { // burning bushes spread to neighbouring bushes
        for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          if (isBush(cx + i, cy + j) && !this.flames.has(cellKey(cx + i, cy + j)) && Math.random() < 0.6) this.ignite(cx + i, cy + j);
        }
      }
      for (const [i, j] of [[0, 1], [1, 0], [-1, 0], [0, -1]]) { // heat melts ice next to the flames
        if (!isIce(cx + i, cy + j)) continue;
        const mk = cellKey(cx + i, cy + j), heat = (this.melting.get(mk) || 0) + 1;
        if (heat >= ICE_MELT) this.melt(cx + i, cy + j); else this.melting.set(mk, heat);
      }
    }
    for (const p of this.players) {
      if (!p.alive) continue;
      const x0 = cellOf(p.x), x1 = cellOf(p.x + PW - 0.01), y0 = cellOf(p.y), y1 = cellOf(p.y + PH - 0.01);
      let inFire = false;
      for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) if (this.flames.has(cellKey(cx, cy))) inFire = true;
      if (inFire && !p.wet) { p.burn = Math.max(p.burn, 90); p.frz = 0; }
      if (p.burn > 0) {
        p.burn--;
        if (p.burn % BURN_EVERY === 0) {
          const d = Math.min(BURN_DMG, p.hp);
          p.hp -= d; p.hid = 0;
          this.emit('bdmg', p.x + PW / 2, p.y - 2, d);
          if (p.hp <= 0) { this.kill(p); continue; }
          // burning players set the bush they're in alight
          const bx = cellOf(p.x + PW / 2), by = cellOf(p.y + PH / 2);
          if (isBush(bx, by)) this.ignite(bx, by);
        }
      }
    }
  }

  stepIce() {
    for (const [k, ttl] of this.frozen) {
      if (ttl <= 1) this.melt(k % COLS, Math.floor(k / COLS));
      else this.frozen.set(k, ttl - 1);
    }
    if (this.t % 30 === 0) for (const [k, heat] of this.melting) { // ice slowly refreezes once the fire is gone
      if (heat <= 3) this.melting.delete(k); else this.melting.set(k, heat - 3);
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

  // Greek amphorae break when hit and spill out a weapon.
  smashPot(cx, cy) {
    if (tile(cx, cy) !== 'a') return;
    setTile(cx, cy, '.');
    const x = cx * TILE + 4, y = cy * TILE + 4, table = THEMES[mapTheme].weapons, w = table[rnd(table.length)];
    this.emit('pot', x, y);
    this.spawnItem({ w, n: w === 'shield' ? 80 : WEAPONS[w].start || 0, x, y, vx: (Math.random() - 0.5) * 1.2, vy: -1.8, m: 'drop', o: null, a: 0 });
  }

  spawnRandom() {
    let spot = null;
    for (let t = 0; t < 16 && !spot; t++) {
      const s = ITEM_SPOTS[rnd(ITEM_SPOTS.length)];
      const clear = !isSolid(cellOf(s.x), cellOf(s.y))
        && this.items.every(i => Math.abs(wdelta(i.x, s.x, W)) > 16 || Math.abs(((i.y) - (s.y))) > 16)
        && this.players.every(p => !p.alive || Math.abs(wdelta(p.x, s.x, W)) > 24 || Math.abs(((p.y) - (s.y))) > 24);
      if (clear) spot = s;
    }
    if (!spot) return;
    const table = THEMES[mapTheme].weapons;
    const w = table[rnd(table.length)];
    const n = w === 'shield' ? 80 : WEAPONS[w].start || 0;
    this.spawnItem({ w, n, x: spot.x, y: spot.y, vx: 0, vy: 0, m: 'drop', o: null, a: 0 });
    this.emit('spawn', spot.x, spot.y);
  }

  // Lay an item flat on the floor whose top is at floorY, with its sprite resting on the surface.
  rest(it, floorY) {
    it.m = 'rest'; it.vx = 0; it.vy = 0;
    it.a = it.w === 'bow' ? Math.PI / 2 : (it.w === 'shield' || ITEMS[it.w].round) ? 0 : Math.cos(it.a) >= 0 ? 0 : Math.PI;
    it.y = floorY - bottomExtent(it.w, it.a);
  }

  // Something flying hit a floor/wall/player: pots burst, torches start a fire.
  impact(it, x, y) {
    const P = ITEMS[it.w];
    if (it.m !== 'fly') return false;
    if (P.explode) { this.explode(x, y); it.dead = true; return true; }
    if (P.frost) { this.frostBurst(x, y); it.dead = true; return true; }
    if (P.fire || it.fire) { this.ignite(cellOf(x), cellOf(y)); it.fire = false; }
    if (P.magic) { this.emit('zap', x, y); it.dead = true; return true; }
    if (P.burst) { this.emit('ember', x, y); it.dead = true; return true; }
    return false;
  }

  stepItems() {
    for (const it of this.items) {
      if (it.m === 'rest' || it.dead) continue;
      it.age++;
      const P = ITEMS[it.w];
      if (P.magic && it.age > 150) { it.dead = true; continue; } // bolts fade out
      if (it.w === 'ember' && it.y > H) { it.dead = true; continue; }
      if (it.m === 'roll') { this.stepRoll(it); continue; }
      if (P.fx && it.w !== 'trap' && it.m !== 'fly') { it.dead = true; continue; }
      const wet = waterPt(it.x, it.y);
      if (wet) { // water slows everything down; flasks and pots still burst on contact
        if (it.m === 'fly' && (P.explode || P.frost || P.magic || P.burst)) { this.impact(it, it.x, it.y); continue; }
        if (mapTheme === 'volcano') { this.emit('fizzle', it.x, it.y); it.dead = true; continue; } // lava swallows it
        it.fire = false;
        if (!it.wet) this.emit('splash', it.x, Math.floor(it.y / TILE) * TILE);
        it.vx *= 0.86; it.vy = Math.min(it.vy * 0.86 + 0.04, 0.9);
        if (it.m === 'fly') it.m = 'drop';
      } else it.vy = Math.min(it.vy + (it.m === 'fly' ? P.grav : 0.2), 4.5);
      it.wet = wet;
      const n = Math.ceil(Math.max(Math.abs(it.vx), Math.abs(it.vy))) || 1;
      for (let s = 0; s < n; s++) {
        const ox = it.x, oy = it.y;
        const ny = it.y + it.vy / n;
        it.x = mod(it.x + it.vx / n, W); it.y = ny;

        if (it.m === 'fly' && P.pointy) {
          const tx = it.x + Math.cos(it.a) * P.half, ty = it.y + Math.sin(it.a) * P.half;
          if (solidPt(tx, ty) || (it.vy > 0 && platPt(tx, ty))) { it.m = 'rest'; this.emit('thunk', tx, ty); break; }
        } else if (solidPt(it.x, it.y) || (it.vy > 0 && platPt(it.x, it.y))) {
          it.x = ox; it.y = oy;
          if (this.impact(it, ox, oy)) break;
          if (it.vy > 0 && floorPt(ox, oy + 1.5)) { // landed on a floor
            if (it.m === 'fly') this.emit(P.roll ? 'thud' : 'clatter', ox, oy);
            const floorY = groundY(ox, oy, 4) ?? Math.floor((oy + 1.5) / TILE) * TILE;
            if (P.roll && Math.abs(it.vx) > 0.5) { // boulders keep rolling
              it.m = 'roll'; it.vy = 0; it.vx *= 0.85; it.hit = [];
              it.y = floorY - ITEMS.boulder.art[3];
            } else this.rest(it, floorY);
            break;
          }
          if (solidPt(ox + Math.sign(it.vx) * 1.5, oy)) it.vx = -it.vx * 0.3; // wall
          else it.vy = 0.5;                                                     // ceiling
          if (it.m === 'fly') { it.m = 'drop'; this.emit('clatter', ox, oy); }
          break;
        }

        if (it.m === 'fly') this.smashPot(cellOf(it.x), cellOf(it.y));
        if (it.m === 'fly' && this.itemHits(it, P)) break;
      }
      if (it.dead) continue;
      if (it.m === 'fly') it.a = P.pointy ? Math.atan2(it.vy, it.vx) : it.a + (P.roll ? 0.15 : 0.45) * (Math.sign(it.vx) || 1);
      else if (it.m === 'drop') it.a += wet ? 0.05 : 0.2;
    }
    this.stepTraps();
    this.items = this.items.filter(i => !i.dead);
  }

  // Traps snap shut on the first enemy who steps on them (after a moment to arm).
  stepTraps() {
    for (const it of this.items) {
      if (it.w !== 'trap' || it.dead || it.m !== 'rest' || this.t - it.born < 40) continue;
      for (const q of this.players) {
        if (!q.alive || q.id === it.o) continue;
        if (Math.abs(wdelta(q.x + PW / 2, it.x, W)) > 5 || Math.abs(q.y + PH - (it.y + 2)) > 5) continue;
        it.dead = true;
        this.emit('snap', it.x, it.y);
        this.hurt(q, 0, 12, 0);
        q.s = 'stagger'; q.tm = 80; q.vx = 0; q.vy = 0; q.blk = false; q.cl = false;
        break;
      }
    }
  }

  // A rolling boulder: crushes players in its way until it slows down. Ice barely slows it.
  stepRoll(it) {
    const r = ITEMS.boulder.art[3];
    const onIce = isIce(cellOf(it.x), cellOf(it.y + r + 1.5));
    it.vx *= onIce ? 0.997 : 0.986;
    const nx = mod(it.x + it.vx, W);
    if (solidPt(nx + Math.sign(it.vx) * r, it.y)) { it.vx = -it.vx * 0.45; this.emit('thud', it.x, it.y); }
    else it.x = nx;
    it.a += it.vx / r;
    const gy = groundY(it.x, it.y + r - 6, 16);
    if (gy === null || gy > it.y + r + 6) { it.m = 'drop'; it.vy = 0; return; } // rolled off a ledge
    it.y = gy - r;
    const sc = cellOf(it.x), sr = cellOf(gy - 0.5);
    if (isSlope(sc, sr)) it.vx += tile(sc, sr) === '/' ? -0.05 : 0.05; // downhill speeds it up
    if (Math.abs(it.vx) > 1.1) {
      for (const q of this.players) {
        if (!q.alive || it.hit.includes(q.id)) continue;
        if (Math.abs(wdelta(q.x + PW / 2, it.x, W)) > PW / 2 + r || Math.abs(((q.y + PH / 2) - (it.y))) > PH / 2 + r) continue;
        it.hit.push(q.id);
        if (this.blocks(q, it.x - it.vx * 4, it.y)) { this.shieldHit(q, 20, false); it.vx *= -0.4; }
        else this.hurt(q, Math.sign(it.vx), 25, 3.4);
      }
    }
    if (Math.abs(it.vx) < 0.25) this.rest(it, it.y + r);
  }

  itemHits(it, P) {
    const hx = P.pointy ? it.x + Math.cos(it.a) * P.half : it.x;
    const hy = P.pointy ? it.y + Math.sin(it.a) * P.half : it.y;
    const pad = P.pointy ? 1 : P.roll ? 4 : 3;
    for (const q of this.players) {
      if (!q.alive || (q.id === it.o && it.age < 15)) continue;
      if (Math.abs(wdelta(q.x + PW / 2, hx, W)) > PW / 2 + pad || Math.abs(((q.y + PH / 2) - (hy))) > PH / 2 + pad) continue;
      if (this.blocks(q, hx - it.vx * 4, hy - it.vy * 4)) {
        this.shieldHit(q, it.dmg, !!P.breaker);
        if (this.impact(it, hx, hy)) return true;
        it.vx = -it.vx * 0.25; it.vy = -1.5;
      } else {
        const sp = Math.hypot(it.vx, it.vy) || 1;
        this.hurt(q, it.vx / sp, it.dmg, P.roll ? 4 : 2.2, !!(P.fire || it.fire), it.vy / sp);
        if (this.impact(it, hx, hy)) return true;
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
    const tl = [];
    for (const [k, ch] of changes) tl.push(k, ch);
    return {
      t: this.t, m: this.map, ph: this.phase, msg: this.msg,
      p: this.players.map(p => ({
        i: p.id, n: p.name, c: p.c, ch: p.ch, x: r1(p.x), y: r1(p.y), vx: r2(p.vx), vy: r2(p.vy), f: p.f,
        hp: p.hp, sh: Math.ceil(p.sh), s: p.s, w: p.w, am: p.n, sc: p.score, b: p.blk ? 1 : 0, inv: p.inv, g: p.g ? 1 : 0,
        aim: p.aimA === null ? null : r2(p.aimA), cd: p.cd, rg: p.rg > 0 ? 1 : 0, hid: p.hid > 0 ? 1 : 0,
        cl: p.cl ? 1 : 0, lt: p.lit > 0 ? 1 : 0, bn: p.burn > 0 ? 1 : 0, fz: p.frz > 0 ? 1 : 0, wt: p.wet ? 1 : 0, tm: p.s === 'strike' || p.s === 'windup' ? p.tm : 0,
      })),
      wd: this.wind || 0,
      it: this.items.map(i => i.w === 'trap' ? { i: i.i, w: i.w, x: r1(i.x), y: r1(i.y), a: 0, o: i.o } : i.fire ? { i: i.i, w: i.w, x: r1(i.x), y: r1(i.y), a: r2(i.a), f: 1 } : { i: i.i, w: i.w, x: r1(i.x), y: r1(i.y), a: r2(i.a) }),
      fi: [...this.flames.keys()],
      tl,
      ev: this.events,
    };
  }
}
