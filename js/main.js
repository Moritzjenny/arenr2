// Menu, networking (PeerJS / WebRTC), and the main loops.
// The host's browser runs the simulation and streams snapshots; clients send inputs and render.
import { Game, MAX_PLAYERS, COLORS } from './sim.js';
import { W, H, mod, wdelta } from './level.js';
import { Renderer } from './render.js';
import { Input } from './input.js';
import { initAudio } from './sfx.js';
import { iceServers } from './ice.js';

const PREFIX = 'arenr-v1-';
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
let myPos = null, hostConn = null, snaps = [], clientTick = 0, lastFrame = 0, lastSend = 0, lastSent = '';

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
      game.inputs.set(conn.peer, { h: d.h & 511, c, a: Number.isFinite(d.a) ? d.a : null });
    });
    const drop = () => { if (conns.delete(conn.peer)) game.removePlayer(conn.peer); };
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
      game.tick();
      if (game.t % SEND_EVERY === 0) {
        const msg = { k: 's', ...game.snapshot() };
        for (const c of conns.values()) if (c.open) c.send(msg);
      }
    }
  };
}

// ---------- client ----------
async function startJoin(code, name) {
  roomCode = code;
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
        if (snaps.length > 60) snaps.shift();
      } else if (d.k === 'full') fatal('That room is full (8 players).');
    });
    conn.on('close', () => { if (mode === 'client') fatal('The host left the game.'); });
  });
  peer.on('error', e => {
    if (e.type === 'peer-unavailable') fatal('Room not found. Ask your friend for a fresh invite link.');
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

function sendInput(now) {
  const s = input.state(myPos), key = s.h + ':' + s.c.join(',') + ':' + s.a;
  if (key !== lastSent || now - lastSend > 50) {
    if (hostConn && hostConn.open) hostConn.send({ k: 'i', h: s.h, c: s.c, a: s.a });
    lastSent = key; lastSend = now;
  }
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
    view = clientView(dt);
    const me = view && view.p.find(p => p.i === myId);
    myPos = me ? { x: me.x + 3, y: me.y + 6 } : null;
    sendInput(now);
  }
  renderer.draw(view, myId);
  updateHud(view);
  if (mode) requestAnimationFrame(frame);
}
