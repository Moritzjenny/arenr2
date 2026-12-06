// Menu, networking (PeerJS / WebRTC), HUD, and the main loops.
// The host's browser runs the simulation and streams snapshots; clients send inputs and render,
// predicting their own player locally so it reacts instantly.
import { Game, MAX_PLAYERS, COLORS, CHARACTERS, CHAR_IDS, MAX_HP, MAX_SHIELD, NCOUNT, PW, PH } from './sim.js';
import { W, H, mod, wdelta, MAPS, setMap, mapIndex } from './level.js';
import { Renderer, portrait, buildBackground } from './render.js';
import { Input, isTouchDevice } from './input.js';
import { initAudio } from './sfx.js';
import { iceServers } from './ice.js';

const PREFIX = 'arenr-v3-'; // bump whenever host/client messages change, so mismatched versions can't meet
const STEP = 1000 / 60;
const SEND_EVERY = 2;      // host broadcasts every 2nd tick (30 Hz)
const INTERP_DELAY = 5;    // other players are rendered ~5 ticks (~83 ms) in the past for smooth motion
const CODE_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';

const $ = id => document.getElementById(id);
const canvas = $('game');
const renderer = new Renderer(canvas);
const input = new Input(canvas);
const touch = isTouchDevice();

let mode = null, myId = null, game = null, peer = null, roomCode = '';
const conns = new Map();
let myPos = null, myTarget = null, hostConn = null, snaps = [], clientTick = 0, lastFrame = 0;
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
let myChar = CHARACTERS[localStorage.getItem('arenr-char')] ? localStorage.getItem('arenr-char') : 'knight';
let myMap = Math.min(MAPS.length - 1, Math.max(0, +localStorage.getItem('arenr-map') || 0));

function buildMenu() {
  const chars = $('chars');
  chars.innerHTML = CHAR_IDS.map(id => `<button class="pick char" data-id="${id}">
    <img src="${portrait(id, 0, 40)}" alt=""><b>${CHARACTERS[id].name}</b><small>${CHARACTERS[id].ability}</small></button>`).join('');
  const sync = () => {
    for (const b of chars.children) b.classList.toggle('sel', b.dataset.id === myChar);
    const c = CHARACTERS[myChar];
    $('charDesc').textContent = `${c.ability} (${c.cd / 60}s cooldown): ${c.desc}`;
  };
  chars.onclick = e => {
    const b = e.target.closest('.char'); if (!b) return;
    myChar = b.dataset.id; localStorage.setItem('arenr-char', myChar); sync();
  };
  sync();

  const maps = $('maps');
  maps.innerHTML = '';
  MAPS.forEach((m, i) => {
    setMap(i);
    const bg = buildBackground(i), c = document.createElement('canvas');
    c.width = W; c.height = H; c.getContext('2d').drawImage(bg, 0, 0);
    const b = document.createElement('button');
    b.className = 'pick map'; b.dataset.i = i;
    b.append(c); b.insertAdjacentHTML('beforeend', `<b>${m.name}</b>`);
    maps.append(b);
  });
  setMap(myMap);
  const syncMap = () => { for (const b of maps.children) b.classList.toggle('sel', +b.dataset.i === myMap); };
  maps.onclick = e => {
    const b = e.target.closest('.map'); if (!b) return;
    myMap = +b.dataset.i; localStorage.setItem('arenr-map', myMap); syncMap();
  };
  syncMap();
}
buildMenu();

if (joinCode) {
  $('joinBtn').hidden = false;
  $('joinBtn').textContent = `Join room ${joinCode.toUpperCase()}`;
  $('hostBtn').textContent = 'Host my own game instead';
  $('hostBtn').classList.add('secondary');
  $('mapSection').hidden = true;
}
if (touch) { $('keysHelp').hidden = true; $('touchHelp').hidden = false; $('controls').hidden = true; }
const status = msg => { $('status').textContent = msg; };
const busy = on => { $('hostBtn').disabled = on; $('joinBtn').disabled = on; };
const playerName = () => {
  const n = $('name').value.trim().slice(0, 12);
  localStorage.setItem('arenr-name', n);
  return n;
};
const goFullscreen = () => { if (touch && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {}); };
$('hostBtn').onclick = () => { initAudio(); goFullscreen(); busy(true); status('Opening arena...'); startHost(playerName()); };
$('joinBtn').onclick = () => { initAudio(); goFullscreen(); busy(true); status('Connecting to host...'); startJoin(joinCode, playerName()); };
$('name').addEventListener('keydown', e => { if (e.key === 'Enter') (joinCode ? $('joinBtn') : $('hostBtn')).click(); });
$('copyBtn').onclick = async () => {
  const link = `${location.origin}${location.pathname}?room=${roomCode}`;
  try {
    if (touch && navigator.share) await navigator.share({ title: 'Arenr', text: 'Join my Arenr game!', url: link });
    else { await navigator.clipboard.writeText(link); $('copyBtn').textContent = 'Copied!'; }
  } catch { prompt('Send this link to your friends:', link); }
  setTimeout(() => { $('copyBtn').textContent = 'Invite'; }, 1500);
};

// Fit the canvas into the stage at any (fractional) size; the backing store uses an integer
// multiple of the world size so pixels stay crisp.
function fit() {
  const st = $('stage');
  const portrait = touch && innerHeight > innerWidth; // stage height follows the canvas there
  const s = Math.max(0.5, portrait ? st.clientWidth / W : Math.min(st.clientWidth / W, st.clientHeight / H));
  canvas.style.width = Math.floor(W * s) + 'px';
  canvas.style.height = Math.floor(H * s) + 'px';
  renderer.setScale(Math.max(1, Math.round(s * (devicePixelRatio || 1))));
}
addEventListener('resize', fit);

function enterGame() {
  $('menu').hidden = true;
  $('game-wrap').hidden = false;
  $('room').textContent = `ROOM ${roomCode.toUpperCase()}`;
  input.enabled = true;
  input.showTouch(touch);
  requestAnimationFrame(fit);
  fit();
  lastFrame = performance.now();
  requestAnimationFrame(frame);
}

function fatal(msg) {
  mode = null;
  input.enabled = false;
  input.showTouch(false);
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
    game = new Game(myMap);
    game.addPlayer(id, name, myChar);
    enterGame();
    startHostTicker();
  });
  peer.on('connection', conn => {
    conn.on('open', () => {
      if (game.players.length >= MAX_PLAYERS) { conn.send({ k: 'full' }); setTimeout(() => conn.close(), 500); return; }
      conns.set(conn.peer, conn);
      const md = conn.metadata || {};
      game.addPlayer(conn.peer, md.name, md.ch);
    });
    conn.on('data', d => {
      if (!d || d.k !== 'i' || !conns.has(conn.peer)) return;
      const c = Array.isArray(d.c) ? d.c.slice(0, NCOUNT).map(n => n | 0) : [];
      while (c.length < NCOUNT) c.push(0);
      let q = queues.get(conn.peer);
      if (!q) queues.set(conn.peer, q = []);
      q.push({ s: d.s | 0, h: d.h & 1023, c, a: Number.isFinite(d.a) ? d.a : null });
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

// Exact (unrounded) state of a client's own player, including internal timers, for prediction.
function selfState(p) {
  const { id, name, score, hitSet, ...rest } = p;
  return rest;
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
      const origin = me && { x: me.x + PW / 2, y: me.y + 6 };
      game.inputs.set(myId, input.state(origin, origin && nearestEnemy(game.players.map(p => ({ i: p.id, x: p.x, y: p.y, s: p.s, hid: p.hid > 0 })), origin)));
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

// Touch auto-aim: the closest visible enemy, as a point on the near side of any wrap-around.
function nearestEnemy(players, origin) {
  let best = null, bd = 170 * 170;
  for (const p of players) {
    if (p.i === myId || p.s === 'dead' || p.s === 'wait' || p.hid) continue;
    const dx = wdelta(origin.x, p.x + PW / 2, W), dy = wdelta(origin.y, p.y + 7, H), d = dx * dx + dy * dy;
    if (d < bd) { bd = d; best = { x: origin.x + dx, y: origin.y + dy }; }
  }
  return best;
}

// ---------- client ----------
async function startJoin(code, name) {
  roomCode = code;
  pred = null; history = []; seq = 0; predAcc = 0; offX = offY = 0; snaps = [];
  peer = new Peer({ config: { iceServers: await iceServers() } });
  peer.on('open', id => {
    myId = id;
    const conn = peer.connect(PREFIX + code, { metadata: { name, ch: myChar }, serialization: 'json' });
    hostConn = conn;
    const timeout = setTimeout(() => { if (!conn.open) fatal('Could not reach the host. They may be behind a strict network, or the room is closed.'); }, 12000);
    conn.on('open', () => { clearTimeout(timeout); mode = 'client'; enterGame(); });
    conn.on('data', d => {
      if (!d) return;
      if (d.k === 's') {
        const last = snaps[snaps.length - 1];
        if (last && d.t <= last.t) return; // out-of-order
        if (d.m !== mapIndex) { setMap(d.m); snaps = []; }
        d.recv = performance.now();
        snaps.push(d);
        if (snaps.length > 60) snaps.shift();
        reconcile(d);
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
    const inp = { s: ++seq, ...input.state(myPos, myTarget) };
    if (hostConn && hostConn.open) hostConn.send({ k: 'i', s: inp.s, h: inp.h, c: inp.c, a: inp.a });
    history.push(inp);
    if (history.length > 180) history.shift();
    if (pred) predictStep(pred, inp);
  }
  const k = Math.pow(0.8, dt / STEP);
  offX *= k; offY *= k;
}

// ---------- HUD: player cards beside the arena ----------
const esc = s => String(s).replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);
let cardKey = '', cards = new Map(), lastBanner = null, lastCount = '';

function updateHud(view) {
  if (!view) return;
  const list = view.p;
  const key = list.map(p => p.i + p.ch + p.c + p.n).join('|');
  if (key !== cardKey) { // players joined/left: rebuild the cards
    cardKey = key; cards = new Map();
    const left = $('left'), right = $('right');
    left.innerHTML = ''; right.innerHTML = '';
    list.forEach((p, idx) => {
      const el = document.createElement('div');
      el.className = 'card' + (p.i === myId ? ' me' : '');
      el.style.setProperty('--team', COLORS[p.c]);
      el.innerHTML = `<img src="${portrait(p.ch, p.c, 40)}" alt=""><div class="info">
        <div class="nm"><span>${esc(p.n)}</span><b class="sc">0</b></div>
        <div class="bar hp"><i></i><span></span></div>
        <div class="bar sh"><i></i></div>
        <div class="ab"><i></i><span>${CHARACTERS[p.ch].ability}</span></div></div>`;
      (idx % 2 === 0 ? left : right).append(el);
      cards.set(p.i, { el, sc: el.querySelector('.sc'), hp: el.querySelector('.hp i'), hpT: el.querySelector('.hp span'),
        sh: el.querySelector('.sh i'), ab: el.querySelector('.ab i'), abT: el.querySelector('.ab span'), last: {} });
    });
    requestAnimationFrame(fit);
  }
  for (const p of list) {
    const c = cards.get(p.i); if (!c) continue;
    const L = c.last, maxCd = CHARACTERS[p.ch].cd;
    const ready = p.cd <= 0, abW = Math.round(100 * (1 - p.cd / maxCd));
    const dead = p.s === 'dead' || p.s === 'wait';
    if (L.sc !== p.sc) c.sc.textContent = L.sc = p.sc;
    if (L.hp !== p.hp) { c.hp.style.width = (100 * p.hp / MAX_HP) + '%'; c.hpT.textContent = p.hp; L.hp = p.hp; c.hp.className = p.hp > 50 ? '' : p.hp > 25 ? 'mid' : 'low'; }
    if (L.sh !== p.sh) { c.sh.style.width = (100 * p.sh / MAX_SHIELD) + '%'; L.sh = p.sh; }
    if (L.ab !== abW) { c.ab.style.width = abW + '%'; L.ab = abW; }
    if (L.ready !== ready) { c.abT.textContent = ready ? `${CHARACTERS[p.ch].ability} ready` : CHARACTERS[p.ch].ability; c.el.classList.toggle('ready', ready); L.ready = ready; }
    if (L.dead !== dead) { c.el.classList.toggle('dead', dead); L.dead = dead; }
  }
  const me = list.find(p => p.i === myId);
  if (me) input.setAbility(CHARACTERS[me.ch].ability, Math.max(0, me.cd) / CHARACTERS[me.ch].cd);

  let banner = '';
  if (view.ph === 'end') banner = view.msg;
  else if (me && me.s === 'wait') banner = 'Joining next round...';
  if (banner !== lastBanner) { $('banner').textContent = banner; lastBanner = banner; }

  const count = list.length === 1 ? 'Waiting for players: send the invite' : `${list.length}/${MAX_PLAYERS} players`;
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
        w: pred.w, am: pred.n, aim: pred.aimA, cd: pred.cd, hid: pred.hid > 0 ? 1 : 0, rg: pred.rg > 0 ? 1 : 0,
      }) };
      myPos = { x: pred.x + PW / 2, y: pred.y + 6 };
    } else {
      const me = view && view.p.find(p => p.i === myId);
      myPos = me ? { x: me.x + PW / 2, y: me.y + 6 } : null;
    }
    myTarget = view && myPos ? nearestEnemy(view.p, myPos) : null;
  }
  renderer.draw(view, myId);
  updateHud(view);
  if (mode) requestAnimationFrame(frame);
}
