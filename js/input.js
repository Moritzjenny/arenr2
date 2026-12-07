// Keyboard + mouse, gamepad, or touch.
// Produces { h: heldBits, c: [jump, attack, throw, interact, ability] press counters, a: aimAngle|null }.
// Press counters (instead of edges) mean a quick tap is never lost between network packets.
import { B } from './sim.js';

const KEYS = {
  KeyA: B.left, KeyD: B.right, KeyW: B.jump, Space: B.jump, KeyS: B.down, ArrowLeft: B.left, ArrowRight: B.right,
  ArrowUp: B.jump, ArrowDown: B.down, KeyE: B.throw, KeyF: B.interact, KeyQ: B.ability, ShiftLeft: B.ability,
};
const COUNTED = { [B.jump]: 0, [B.attack]: 1, [B.throw]: 2, [B.interact]: 3, [B.ability]: 4 };
const MOUSE = { 0: B.attack, 1: B.throw, 2: B.block };
const DEAD = 0.35; // right-stick deadzone

export const isTouchDevice = () => matchMedia('(pointer: coarse)').matches;

export class Input {
  // toWorld(clientX, clientY) -> {x, y} in game pixels.
  constructor(canvas, toWorld) {
    this.canvas = canvas;
    this.toWorld = toWorld;
    this.enabled = false;
    this.down = new Set();   // keyboard codes held
    this.mouseHeld = 0;      // bits held via mouse buttons
    this.touchHeld = 0;      // bits held via touch controls
    this.c = [0, 0, 0, 0, 0];
    this.padPrev = 0;
    this.mouse = null;       // last mouse position in game pixels
    this.mode = 'mouse';     // 'mouse' | 'pad' | 'touch': whichever aim device was used last
    this.padAim = null;
    this.dragAim = null;     // touch: direction dragged from the attack/shield button

    const press = b => { if (b in COUNTED) this.c[COUNTED[b]]++; };
    this.press = press;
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
      if (!this.enabled || !b || e.target.closest('button, .tbtn, #touch, #pause, #scorebar')) return;
      e.preventDefault();
      this.mode = 'mouse';
      this.trackMouse(e);
      if (!(this.mouseHeld & b)) press(b);
      this.mouseHeld |= b;
    });
    addEventListener('mouseup', e => { const b = MOUSE[e.button]; if (b) this.mouseHeld &= ~b; });
    addEventListener('mousemove', e => { if (this.enabled && !e.sourceCapabilities?.firesTouchEvents) { this.mode = 'mouse'; this.trackMouse(e); } });
    addEventListener('contextmenu', e => { if (this.enabled) e.preventDefault(); });
    addEventListener('blur', () => { this.down.clear(); this.mouseHeld = 0; this.touchHeld = 0; });
    this.buildTouch();
  }

  trackMouse(e) { this.mouse = this.toWorld(e.clientX, e.clientY); }

  // Forget everything held (e.g. when a menu opens over the game).
  clear() { this.down.clear(); this.mouseHeld = 0; this.touchHeld = 0; this.stick = { x: 0, y: 0 }; }

  // ---------- touch: floating stick on the left, action buttons on the right ----------
  buildTouch() {
    const root = document.createElement('div');
    root.id = 'touch'; root.hidden = true;
    root.innerHTML = `
      <div id="tzone"><div id="tbase"><div id="tknob"></div></div></div>
      <div class="tbtn" id="tAtk" data-b="attack" data-aim="1">ATTACK<small>drag to aim</small></div>
      <div class="tbtn" id="tJump" data-b="jump">JUMP</div>
      <div class="tbtn" id="tBlock" data-b="block" data-aim="1">SHIELD</div>
      <div class="tbtn" id="tAbil" data-b="ability"><span id="tAbilName">SKILL</span><i id="tCd"></i></div>
      <div class="tbtn" id="tThrow" data-b="throw">THROW</div>
      <div class="tbtn" id="tGrab" data-b="interact">GRAB</div>`;
    document.body.appendChild(root);
    this.touchRoot = root;
    const zone = root.querySelector('#tzone'), base = root.querySelector('#tbase'), knob = root.querySelector('#tknob');
    const R = 46;
    let stickId = null, sx = 0, sy = 0;
    this.stick = { x: 0, y: 0 };
    const opts = { passive: false };

    zone.addEventListener('touchstart', e => {
      e.preventDefault(); this.mode = 'touch';
      const t = e.changedTouches[0];
      if (stickId !== null) return;
      stickId = t.identifier; sx = t.clientX; sy = t.clientY;
      base.style.left = sx + 'px'; base.style.top = sy + 'px'; base.classList.add('on');
      knob.style.transform = 'translate(-50%, -50%)';
    }, opts);
    const moveStick = e => {
      for (const t of e.changedTouches) {
        if (t.identifier !== stickId) continue;
        e.preventDefault();
        let dx = (t.clientX - sx) / R, dy = (t.clientY - sy) / R;
        const len = Math.hypot(dx, dy);
        if (len > 1) { dx /= len; dy /= len; }
        const wasUp = this.stick.y < -0.6;
        this.stick = { x: dx, y: dy };
        if (!wasUp && dy < -0.6) this.press(B.jump); // flick up to jump
        knob.style.transform = `translate(calc(-50% + ${dx * R}px), calc(-50% + ${dy * R}px))`;
      }
    };
    const endStick = e => {
      for (const t of e.changedTouches) {
        if (t.identifier !== stickId) continue;
        stickId = null; this.stick = { x: 0, y: 0 }; base.classList.remove('on');
      }
    };
    zone.addEventListener('touchmove', moveStick, opts);
    zone.addEventListener('touchend', endStick); zone.addEventListener('touchcancel', endStick);

    for (const el of root.querySelectorAll('.tbtn')) {
      const bit = B[el.dataset.b], aims = !!el.dataset.aim;
      let id = null, bx = 0, by = 0;
      el.addEventListener('touchstart', e => {
        e.preventDefault(); this.mode = 'touch';
        const t = e.changedTouches[0];
        id = t.identifier; bx = t.clientX; by = t.clientY;
        this.press(bit); this.touchHeld |= bit; el.classList.add('on');
      }, opts);
      el.addEventListener('touchmove', e => {
        for (const t of e.changedTouches) {
          if (t.identifier !== id || !aims) continue;
          e.preventDefault();
          const dx = t.clientX - bx, dy = t.clientY - by;
          if (Math.hypot(dx, dy) > 14) this.dragAim = Math.atan2(dy, dx);
        }
      }, opts);
      const end = e => {
        for (const t of e.changedTouches) {
          if (t.identifier !== id) continue;
          id = null; this.touchHeld &= ~bit; el.classList.remove('on');
          if (aims) this.dragAim = null;
        }
      };
      el.addEventListener('touchend', end); el.addEventListener('touchcancel', end);
    }
    addEventListener('touchstart', () => { this.mode = 'touch'; }, { passive: true });
  }

  showTouch(on) { this.touchRoot.hidden = !on; }

  // Ability button: label and remaining cooldown (0..1).
  setAbility(name, frac) {
    if (this.touchRoot.hidden) return;
    if (this._abName !== name) { this._abName = name; this.touchRoot.querySelector('#tAbilName').textContent = name.toUpperCase(); }
    const deg = Math.round(frac * 360);
    if (this._cdDeg !== deg) {
      this._cdDeg = deg;
      this.touchRoot.querySelector('#tCd').style.background = deg ? `conic-gradient(rgba(10,9,8,.75) ${deg}deg, transparent 0)` : 'none';
    }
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
      if (btn(5)) h |= B.throw;             // RB
      if (btn(3)) h |= B.ability;           // Y
      if (btn(1)) h |= B.interact;          // B
      if (Math.hypot(rx, ry) > DEAD) this.padAim = Math.atan2(ry, rx);
    }
    if (h || this.padAim !== null) this.mode = 'pad';
    const pressed = h & ~this.padPrev;
    for (const b in COUNTED) if (pressed & b) this.c[COUNTED[b]]++;
    this.padPrev = h;
    return h;
  }

  // origin: the local player's centre in game pixels (for aiming), or null.
  // target: nearest enemy centre, used to auto-aim on touch when not dragging.
  state(origin, target) {
    if (!this.enabled) return { h: 0, c: this.c.slice(), a: null };
    let h = this.pollPad() | this.mouseHeld | this.touchHeld;
    for (const code of this.down) h |= KEYS[code];
    if (this.stick.x < -0.3) h |= B.left;
    if (this.stick.x > 0.3) h |= B.right;
    if (this.stick.y < -0.6) h |= B.jump | B.up;
    if (this.stick.y > 0.6) h |= B.down;
    let a = null;
    if (this.mode === 'mouse' && this.mouse && origin) a = Math.atan2(this.mouse.y - origin.y, this.mouse.x - origin.x);
    else if (this.mode === 'pad') a = this.padAim;
    else if (this.mode === 'touch') {
      if (this.dragAim !== null) a = this.dragAim;
      else if (target && origin) a = Math.atan2(target.y - origin.y, target.x - origin.x);
    }
    return { h, c: this.c.slice(), a: a === null ? null : Math.round(a * 100) / 100 };
  }
}
