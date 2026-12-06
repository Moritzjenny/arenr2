// Keyboard + mouse, or gamepad.
// Produces { h: heldBits, c: [jump, attack, throw, interact] press counters, a: aimAngle|null }.
// Press counters (instead of edges) mean a quick tap is never lost between network packets.
import { B } from './sim.js';

const KEYS = {
  KeyA: B.left, KeyD: B.right, KeyW: B.jump, Space: B.jump, KeyS: B.down,
  KeyE: B.throw, KeyF: B.interact,
};
const COUNTED = { [B.jump]: 0, [B.attack]: 1, [B.throw]: 2, [B.interact]: 3 };
const MOUSE = { 0: B.attack, 1: B.throw, 2: B.block };
const DEAD = 0.35; // right-stick deadzone

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.enabled = false;
    this.down = new Set();   // keyboard codes held
    this.mouseHeld = 0;      // bits held via mouse buttons
    this.c = [0, 0, 0, 0];
    this.padPrev = 0;
    this.mouse = null;       // last mouse position in game pixels
    this.useMouse = true;    // switches to whichever aim device was used last
    this.padAim = null;

    const press = b => { if (b in COUNTED) this.c[COUNTED[b]]++; };
    addEventListener('keydown', e => {
      const b = KEYS[e.code];
      if (!this.enabled || !b) return;
      e.preventDefault();
      if (!e.repeat && !this.down.has(e.code)) press(b);
      this.down.add(e.code);
    });
    addEventListener('keyup', e => { this.down.delete(e.code); });
    addEventListener('mousedown', e => {
      const b = MOUSE[e.button];
      if (!this.enabled || !b || e.target.closest('button')) return;
      e.preventDefault();
      this.useMouse = true;
      this.trackMouse(e);
      if (!(this.mouseHeld & b)) press(b);
      this.mouseHeld |= b;
    });
    addEventListener('mouseup', e => { const b = MOUSE[e.button]; if (b) this.mouseHeld &= ~b; });
    addEventListener('mousemove', e => { if (this.enabled) { this.useMouse = true; this.trackMouse(e); } });
    addEventListener('contextmenu', e => { if (this.enabled) e.preventDefault(); });
    addEventListener('blur', () => { this.down.clear(); this.mouseHeld = 0; });
  }

  trackMouse(e) {
    const r = this.canvas.getBoundingClientRect();
    this.mouse = {
      x: (e.clientX - r.left) / r.width * this.canvas.width,
      y: (e.clientY - r.top) / r.height * this.canvas.height,
    };
  }

  pollPad() {
    let h = 0;
    this.padAim = null;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of pads) {
      if (!gp) continue;
      const btn = i => gp.buttons[i] && (gp.buttons[i].pressed || gp.buttons[i].value > 0.4);
      const ax = gp.axes[0] || 0, ay = gp.axes[1] || 0, rx = gp.axes[2] || 0, ry = gp.axes[3] || 0;
      if (ax < -0.4 || btn(14)) h |= B.left;
      if (ax > 0.4 || btn(15)) h |= B.right;
      if (ay < -0.5 || btn(12)) h |= B.up;
      if (ay > 0.6 || btn(13)) h |= B.down;
      if (btn(0)) h |= B.jump;
      if (btn(7) || btn(2)) h |= B.attack;  // RT / X
      if (btn(6) || btn(4)) h |= B.block;   // LT / LB
      if (btn(5) || btn(3)) h |= B.throw;   // RB / Y
      if (btn(1)) h |= B.interact;          // B
      if (Math.hypot(rx, ry) > DEAD) this.padAim = Math.atan2(ry, rx);
    }
    if (h || this.padAim !== null) this.useMouse = false; // controller in use
    const pressed = h & ~this.padPrev;
    for (const b in COUNTED) if (pressed & b) this.c[COUNTED[b]]++;
    this.padPrev = h;
    return h;
  }

  // origin: the local player's centre in game pixels (for mouse aiming), or null.
  state(origin) {
    if (!this.enabled) return { h: 0, c: this.c.slice(), a: null };
    let h = this.pollPad() | this.mouseHeld;
    for (const code of this.down) h |= KEYS[code];
    let a = null;
    if (this.useMouse && this.mouse && origin) a = Math.atan2(this.mouse.y - origin.y, this.mouse.x - origin.x);
    else if (!this.useMouse) a = this.padAim;
    return { h, c: this.c.slice(), a: a === null ? null : Math.round(a * 100) / 100 };
  }
}
