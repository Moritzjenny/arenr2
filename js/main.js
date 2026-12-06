// Menu, networking (PeerJS / WebRTC), and the main loops.
// The host's browser runs the simulation and streams snapshots; clients send inputs and render.
import { Game, MAX_PLAYERS, COLORS } from './sim.js';
import { W, H, mod, wdelta } from './level.js';
import { Renderer } from './render.js';
import { Input } from './input.js';
import { initAudio } from './sfx.js';
import { iceServers } from './ice.js';

const PREFIX = 'arenr-v2-'; // bump whenever host/client messages change, so mismatched versions can't meet
const STEP = 1000 / 60;
const SEND_EVERY = 2;      // host broadcasts every 2nd tick (30 Hz)
const INTERP_DELAY = 5;    // clients render ~5 ticks (~83 ms) in the past for smooth motion
const CODE_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';

const $ = id => document.getElementById(id);
const canvas = $('game');
const renderer = new Renderer(canvas);
const input = new Input(canvas);

let mode = null, myId = null, game = null, peer = null, roomCode = '';
const conns = new Map();
let myPos = null, hostConn = null, snaps = [], clientTick = 0, lastFrame = 0;
// Host: per-client input queues (one input consumed per tick) and the last input seq applied.
const queues = new Map(), acks = new Map();
// Client prediction: our own player is simulated locally so inputs show instantly; each snapshot
// resets it to the host's state and replays the inputs the host hasn't processed yet.
const predGame = new Game();
predGame.emit = () => {};
let pred = null, history = [], seq = 0, predAcc = 0, offX = 0, offY = 0;

// ---------- menu ----------
const params = new URLSearchParams(location.search);
const joinCode = (params.get('room') || '').toLowerCase().replace(/[^a-z0-9]/g, '');
$('name').value = localStorage.getItem('arenr-name') || '';
if (joinCode) {
  $('joinBtn').hidden = false;
  $('joinBtn').textContent = `Join room ${joinCode.toUpperCase()}`;
  $('hostBtn').textContent = 'Host my own game instead';
  $('hostBtn').classList.add('secondary');
}
const status = msg => { $('status').textContent = msg; };
const busy = on => { $('hostBtn').disabled = on; $('joinBtn').disabled = on; };
const playerName = () => {
  const n = $('name').value.trim().slice(0, 12);
  localStorage.setItem('arenr-name', n);
  return n;
};
$('hostBtn').onclick = () => { initAudio(); busy(true); status('Opening arena...'); startHost(playerName()); };
$('joinBtn').onclick = () => { initAudio(); busy(true); status('Connecting to host...'); startJoin(joinCode, playerName()); };
$('name').addEventListener('keydown', e => { if (e.key === 'Enter') (joinCode ? $('joinBtn') : $('hostBtn')).click(); });
$('copyBtn').onclick = async () => {
  const link = `${location.origin}${location.pathname}?room=${roomCode}`;
  try { await navigator.clipboard.writeText(link); $('copyBtn').textContent = 'Copied!'; }
  catch { prompt('Send this link to your friends:', link); }
  setTimeout(() => { $('copyBtn').textContent = 'Copy invite link'; }, 1500);
};

function fit() {
  const s = Math.max(1, Math.floor(Math.min(innerWidth / W, (innerHeight - 110) / H)));
  canvas.style.width = W * s + 'px';
  canvas.style.height = H * s + 'px';
}
addEventListener('resize', fit);

function enterGame() {
  $('menu').hidden = true;
  $('game-wrap').hidden = false;
  $('room').textContent = `ROOM ${roomCode.toUpperCase()}`;
  input.enabled = true;
  fit();
  lastFrame = performance.now();
  requestAnimationFrame(frame);
}

function fatal(msg) {
  mode = null;
  input.enabled = false;
  $('game-wrap').hidden = true;
  $('menu').hidden = false;
  busy(false);
  status(msg);
}

// ---------- host ----------
async function startHost(name, attempt = 0) {
  const config = { iceServers: await iceServers() };
  roomCode = Array.from({ length: 5 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
  peer = new Peer(PREFIX + roomCode, { config });
  peer.on('open', id => {
    myId = id; mode = 'host';
    game = new Game();
    game.addPlayer(id, name);
    enterGame();
    startHostTicker();
  });
  peer.on('connection', conn => {
    conn.on('open', () => {
      if (game.players.length >= MAX_PLAYERS) { conn.send({ k: 'full' }); setTimeout(() => conn.close(), 500); return; }
      conns.set(conn.peer, conn);
      game.addPlayer(conn.peer, conn.metadata && conn.metadata.name);
    });
    conn.on('data', d => {
      if (!d || d.k !== 'i' || !conns.has(conn.peer)) return;
      const c = Array.isArray(d.c) ? d.c.slice(0, 4).map(n => n | 0) : [0, 0, 0, 0];
      while (c.length < 4) c.push(0);
      let q = queues.get(conn.peer);
      if (!q) queues.set(conn.peer, q = []);
      q.push({ s: d.s | 0, h: d.h & 511, c, a: Number.isFinite(d.a) ? d.a : null });
    });
    const drop = () => {
      queues.delete(conn.peer); acks.delete(conn.peer);
      if (conns.delete(conn.peer)) game.removePlayer(conn.peer);
    };
    conn.on('close', drop);
    conn.on('error', drop);
  });
  peer.on('disconnected', () => { if (!peer.destroyed) peer.reconnect(); }); // stay joinable
  peer.on('error', e => {
    if (e.type === 'unavailable-id' && attempt < 5) { peer.destroy(); startHost(name, attempt + 1); }
    else if (!mode) fatal(`Could not open a room (${e.type}). Try again.`);
    else console.warn('peer error', e);
  });
}

// A worker-driven ticker keeps the simulation running even if the host's tab is in the background.
function startHostTicker() {
  const worker = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 8)'], { type: 'text/javascript' })));
  let last = performance.now(), acc = 0;
  worker.onmessage = () => {
    const now = performance.now();
    acc += Math.min(250, now - last); last = now;
    while (acc >= STEP) {
      acc -= STEP;
      const me = game.players.find(p => p.id === myId);
      game.inputs.set(myId, input.state(me && { x: me.x + 3, y: me.y + 6 }));
      for (const [id, q] of queues) {
        if (q.length > 12) q.splice(0, q.length - 12);  // very far behind: give up on the oldest
        const batch = q.splice(0, q.length > 1 ? 3 : 1); // usually 1; catch up after a late packet
        game.inputs.set(id, batch);
        if (batch.length) acks.set(id, batch[batch.length - 1].s);
      }
      game.tick();
      if (game.t % SEND_EVERY === 0) {
        const msg = { k: 's', ...game.snapshot() };
        for (const c of conns.values()) {
          if (!c.open) continue;
          const p = game.players.find(q => q.id === c.peer);
          c.send({ ...msg, ak: acks.get(c.peer) || 0, me: p ? selfState(p) : null });
        }
      }
    }
  };
}

// Exact (unrounded) state of a client's own player, including internal timers, for prediction.
function selfState(p) {
  const { x, y, vx, vy, f, hp, w, n, s, tm, alive, inv, g, onPlat, blk, coyote, jbuf, drop, lock, act, mel, aimA, lc } = p;
  return { x, y, vx, vy, f, hp, w, n, s, tm, alive, inv, g, onPlat, blk, coyote, jbuf, drop, lock, act, mel, aimA, lc };
}

// ---------- client ----------
async function startJoin(code, name) {
  roomCode = code;
  pred = null; history = []; seq = 0; predAcc = 0; offX = offY = 0; snaps = [];
  peer = new Peer({ config: { iceServers: await iceServers() } });
  peer.on('open', id => {
    myId = id;
    const conn = peer.connect(PREFIX + code, { metadata: { name }, serialization: 'json' });
    hostConn = conn;
    const timeout = setTimeout(() => { if (!conn.open) fatal('Could not reach the host. They may be behind a strict network, or the room is closed.'); }, 12000);
    conn.on('open', () => { clearTimeout(timeout); mode = 'client'; enterGame(); });
    conn.on('data', d => {
      if (!d) return;
      if (d.k === 's') {
        const last = snaps[snaps.length - 1];
        if (last && d.t <= last.t) return; // out-of-order
        d.recv = performance.now();
        snaps.push(d);
        reconcile(d);
        if (snaps.length > 60) snaps.shift();
      } else if (d.k === 'full') fatal('That room is full (8 players).');
    });
    conn.on('close', () => { if (mode === 'client') fatal('The host left the game.'); });
  });
  peer.on('error', e => {
    if (e.type === 'peer-unavailable') fatal('Room not found. Ask for a fresh invite link, and make sure you both have the latest version (Ctrl+F5).');
    else if (mode !== 'client') fatal(`Connection error (${e.type}).`);
    else console.warn('peer error', e);
  });
}

function lerpWrap(a, b, t, n) { return mod(a + wdelta(a, b, n) * t, n); }

function clientView(dt) {
  if (!snaps.length) return null;
  const latest = snaps[snaps.length - 1];
  const target = latest.t + (performance.now() - latest.recv) / STEP - INTERP_DELAY;
  clientTick += dt / STEP;
  if (!clientTick || Math.abs(target - clientTick) > 20) clientTick = target;
  else clientTick += (target - clientTick) * 0.05;

  let i = snaps.length - 1;
  while (i > 0 && snaps[i].t > clientTick) i--;
  const a = snaps[i], b = snaps[i + 1];
  if (i > 2) snaps.splice(0, i - 2);
  if (!b) return latest;
  const t = Math.max(0, Math.min(1, (clientTick - a.t) / (b.t - a.t)));
  const pa = new Map(a.p.map(p => [p.i, p]));
  const ia = new Map(a.it.map(i => [i.i, i]));
  return {
    ...b,
    ev: latest.ev, // play effects as soon as they arrive
    p: b.p.map(p => { const o = pa.get(p.i); return o ? { ...p, x: lerpWrap(o.x, p.x, t, W), y: lerpWrap(o.y, p.y, t, H) } : p; }),
    it: b.it.map(i => { const o = ia.get(i.i); return o ? { ...i, x: lerpWrap(o.x, i.x, t, W), y: lerpWrap(o.y, i.y, t, H) } : i; }),
  };
}

// Same per-player step the host runs in Game.tick(), for our own player only.
function predictStep(p, inp) {
  predGame.items = [];
  predGame.players = [p];
  predGame.applyInput(p, inp);
}

function reconcile(d) {
  if (!d.me) { pred = null; return; }
  history = history.filter(e => e.s > d.ak);
  const p = { ...d.me, id: myId, hitSet: new Set(), lc: d.me.lc ? d.me.lc.slice() : null };
  for (const e of history) predictStep(p, e);
  if (pred) { // keep the drawn position continuous and blend the correction out over a few frames
    offX += wdelta(p.x, pred.x, W); offY += wdelta(p.y, pred.y, H);
    if (Math.hypot(offX, offY) > 24) offX = offY = 0; // respawn / big correction: just snap
  }
  pred = p;
}

// Fixed 60 Hz: sample input, send it with a sequence number, and apply it to our predicted player.
function clientTicks(dt) {
  predAcc = Math.min(predAcc + dt, 250);
  while (predAcc >= STEP) {
    predAcc -= STEP;
    const inp = { s: ++seq, ...input.state(myPos) };
    if (hostConn && hostConn.open) hostConn.send({ k: 'i', s: inp.s, h: inp.h, c: inp.c, a: inp.a });
    history.push(inp);
    if (history.length > 180) history.shift();
    if (pred) predictStep(pred, inp);
  }
  const k = Math.pow(0.8, dt / STEP);
  offX *= k; offY *= k;
}

// ---------- render loop + HUD ----------
const esc = s => String(s).replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);
let lastScores = '', lastBanner = null, lastCount = '';

function updateHud(view) {
  if (!view) return;
  const html = view.p.map(p =>
    `<span class="score${p.i === myId ? ' me' : ''}"><span class="swatch" style="background:${COLORS[p.c]}"></span>${esc(p.n)} ${p.sc}</span>`).join('');
  if (html !== lastScores) { $('scores').innerHTML = html; lastScores = html; }

  const me = view.p.find(p => p.i === myId);
  let banner = '';
  if (view.ph === 'end') banner = view.msg;
  else if (me && me.s === 'wait') banner = 'Joining next round...';
  else if (view.p.length === 1) banner = '';
  if (banner !== lastBanner) { $('banner').textContent = banner; lastBanner = banner; }

  const count = view.p.length === 1 ? 'Waiting for players: send the invite link' : `${view.p.length}/${MAX_PLAYERS} players`;
  if (count !== lastCount) { $('count').textContent = count; lastCount = count; }
}

function frame(now) {
  const dt = Math.min(100, now - lastFrame); lastFrame = now;
  let view = null;
  if (mode === 'host') view = game.snapshot();
  else if (mode === 'client') {
    clientTicks(dt);
    view = clientView(dt);
    if (view && pred) {
      const frac = predAcc / STEP; // extrapolate within the current tick: smooth on 120/144 Hz screens
      const x = mod(pred.x + offX + pred.vx * frac, W), y = mod(pred.y + offY + pred.vy * frac, H);
      view = { ...view, p: view.p.map(p => p.i !== myId ? p : {
        ...p, x, y, vx: pred.vx, vy: pred.vy, f: pred.f, s: pred.s, b: pred.blk ? 1 : 0, g: pred.g ? 1 : 0,
        w: pred.w, am: pred.n, aim: pred.aimA,
      }) };
      myPos = { x: pred.x + 3, y: pred.y + 6 };
    } else {
      const me = view && view.p.find(p => p.i === myId);
      myPos = me ? { x: me.x + 3, y: me.y + 6 } : null;
    }
  }
  renderer.draw(view, myId);
  updateHud(view);
  if (mode) requestAnimationFrame(frame);
}
