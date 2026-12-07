// Menu, networking (PeerJS / WebRTC), HUD, and the main loops.
// The host's browser runs the simulation and streams snapshots; clients send inputs and render,
// predicting their own player locally so it reacts instantly.
import { Game, MAX_PLAYERS, COLORS, CHARACTERS, CHAR_IDS, NCOUNT, PW } from './sim.js';
import { W, H, mod, wdelta, THEMES, THEME_IDS, setMap, mapKey, mapTheme, mapKeyOf, parseKey, randomSeed, mapTitle, syncTiles } from './level.js';
import { Renderer, portrait, mapPreview } from './render.js';
import { Input, isTouchDevice } from './input.js';
import { initAudio, sfx } from './sfx.js';
import { music } from './music.js';
import { iceServers } from './ice.js';

const PREFIX = 'arenr-v4-'; // bump whenever host/client messages change, so mismatched versions can't meet
const STEP = 1000 / 60;
const SEND_EVERY = 2;      // host broadcasts every 2nd tick (30 Hz)
const INTERP_DELAY = 5;    // other players are rendered ~5 ticks (~83 ms) in the past for smooth motion
const CODE_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';

const $ = id => document.getElementById(id);
const canvas = $('game');
const renderer = new Renderer(canvas);
const input = new Input(canvas, (x, y) => renderer.toWorld(x, y));
const touch = isTouchDevice();

let mode = null, myId = null, game = null, peer = null, roomCode = '', hostWorker = null;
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
// The arena: a theme plus a seed; picking a theme (or rerolling) generates a fresh one.
let myMap = String(localStorage.getItem('arenr-map') || '');
if (!/^[a-z]+:[0-9]+$/.test(myMap) || !THEMES[myMap.split(':')[0]]) myMap = mapKeyOf('greece', randomSeed());

function buildMenu() {
  const chars = $('chars');
  chars.innerHTML = CHAR_IDS.map(id => `<button class="pick char" data-id="${id}">
    <img src="${portrait(id, 0, 3)}" alt=""><b>${CHARACTERS[id].name}</b><small>${CHARACTERS[id].ability}</small></button>`).join('');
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
  const thumbs = {}; // theme -> preview image of its last generated map
  const render = key => { setMap(key); return mapPreview().toDataURL(); };
  for (const id of THEME_IDS) thumbs[id] = render(id === parseKey(myMap).theme ? myMap : mapKeyOf(id, randomSeed()));
  maps.innerHTML = THEME_IDS.map(id => `<button class="pick map" data-t="${id}"><img alt=""><b>${THEMES[id].name}</b></button>`).join('');
  const show = () => {
    const theme = parseKey(myMap).theme;
    setMap(myMap);
    for (const b of maps.children) {
      b.classList.toggle('sel', b.dataset.t === theme);
      b.querySelector('img').src = thumbs[b.dataset.t];
    }
    $('menuBg').src = $('mapBig').src = thumbs[theme];
    $('mapName').textContent = `${mapTitle()}, ${THEMES[theme].name}`;
  };
  const generateMap = theme => {
    myMap = mapKeyOf(theme, randomSeed());
    thumbs[theme] = render(myMap);
    localStorage.setItem('arenr-map', myMap);
    show();
  };
  maps.onclick = e => { const b = e.target.closest('.map'); if (b) generateMap(b.dataset.t); };
  $('rerollBtn').onclick = () => generateMap(parseKey(myMap).theme);
  show();
}
buildMenu();

if (joinCode) {
  $('joinBtn').hidden = false;
  $('joinBtn').textContent = `Join room ${joinCode.toUpperCase()}`;
  $('hostBtn').textContent = 'Host my own game instead';
  $('hostBtn').classList.add('secondary');
  $('mapSection').hidden = true;
}
if (touch) { $('keysHelp').hidden = true; $('touchHelp').hidden = false; $('pauseKeys').hidden = true; }

// Controls help: keyboard or controller, whichever was used last. Each key + action never breaks apart.
const HELP = {
  kbd: [['A D', 'move'], ['Space', 'jump'], ['W', 'climb up'], ['S', 'climb down / drop'], ['Mouse', 'aim'], ['LMB', 'attack'],
    ['RMB', 'hold to shield'], ['Q Shift', 'ability'], ['E', 'throw'], ['F', 'pick up / swap'], ['M', 'music on / off'], ['Esc', 'menu']],
  pad: [['LS', 'move / climb'], ['RS', 'aim'], ['A', 'jump'], ['RT', 'attack'], ['LT', 'hold to shield'], ['Y', 'ability'],
    ['RB', 'throw'], ['B', 'pick up / swap'], ['Start', 'menu']],
};
let helpKind = '';
function showHelp(kind) {
  if (kind === helpKind || touch) return;
  helpKind = kind;
  const cap = k => `<kbd class="${kind === 'pad' && /^[ABY]$/.test(k) ? 'p' + k.toLowerCase() : ''}">${k}</kbd>`;
  const html = HELP[kind].map(([keys, what]) => `<span class="key">${keys.split(' ').map(cap).join('')} ${what}</span>`).join('');
  $('keysHelp').innerHTML = $('pauseKeys').innerHTML = html;
}
showHelp('kbd');
addEventListener('keydown', () => showHelp('kbd'));
addEventListener('mousedown', () => showHelp('kbd'));
let padStart = false;
(function watchPads() {
  let start = false;
  for (const gp of (navigator.getGamepads ? navigator.getGamepads() : [])) {
    if (!gp) continue;
    if (gp.buttons.some(b => b.pressed) || gp.axes.some(a => Math.abs(a) > 0.5)) showHelp('pad');
    if (gp.buttons[9] && gp.buttons[9].pressed) start = true;
  }
  if (start && !padStart && mode) setPause(!pauseOpen()); // Start opens / closes the menu
  padStart = start;
  requestAnimationFrame(watchPads);
})();
const status = msg => { $('status').textContent = msg; };
const busy = on => { $('hostBtn').disabled = on; $('joinBtn').disabled = on; };
const playerName = () => {
  const n = $('name').value.trim().slice(0, 12);
  localStorage.setItem('arenr-name', n);
  return n;
};
// ---------- music and menu sounds ----------
// Browsers only allow sound after the first click or key press: start the audio (and the menu music) then.
music.play('menu');
const wakeAudio = () => initAudio();
addEventListener('pointerdown', wakeAudio, true);
addEventListener('keydown', wakeAudio, true);
const syncMusicBtns = () => { for (const id of ['musicBtn', 'musicBtn2']) $(id).textContent = 'Music: ' + (music.enabled ? 'on' : 'off'); };
for (const id of ['musicBtn', 'musicBtn2']) $(id).onclick = () => { music.toggle(); syncMusicBtns(); };
syncMusicBtns();
addEventListener('keydown', e => {
  if ((e.key === 'm' || e.key === 'M') && document.activeElement !== $('name')) { music.toggle(); syncMusicBtns(); }
});
// A soft tick when the pointer moves onto a button, a click sound when one is pressed.
document.addEventListener('mouseover', e => {
  const b = e.target.closest('button');
  if (!b || b.disabled || (e.relatedTarget && b.contains(e.relatedTarget))) return;
  if (b.closest('#menu, #pause')) sfx.uiHover();
});
document.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b || b.disabled || !b.closest('#menu, #pause, #scorebar')) return;
  if (b.id === 'quitBtn') sfx.uiBack(); else sfx.uiClick();
}, true);

const goFullscreen = () => { if (touch && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {}); };
$('hostBtn').onclick = () => { initAudio(); goFullscreen(); busy(true); status('Opening arena...'); startHost(playerName()); };
$('joinBtn').onclick = () => { initAudio(); goFullscreen(); busy(true); status('Connecting to host...'); startJoin(joinCode, playerName()); };
$('name').addEventListener('keydown', e => { if (e.key === 'Enter') (joinCode ? $('joinBtn') : $('hostBtn')).click(); });

const inviteLink = () => `${location.origin}${location.pathname}?room=${roomCode}`;
async function copyInvite(btn) {
  const label = btn.textContent;
  try {
    if (touch && navigator.share) await navigator.share({ title: 'Arenr', text: 'Join my Arenr game!', url: inviteLink() });
    else { await navigator.clipboard.writeText(inviteLink()); btn.textContent = 'Copied!'; }
  } catch { prompt('Send this link to your friends:', inviteLink()); }
  setTimeout(() => { btn.textContent = label; }, 1500);
}
$('copyBtn').onclick = () => copyInvite($('copyBtn'));
$('room').onclick = () => copyInvite($('room'));

// ---------- in-game menu (Esc) ----------
const pauseOpen = () => !$('pause').hidden;
function setPause(open) {
  if (!mode) return;
  $('pause').hidden = !open;
  input.enabled = !open;
  input.clear();
  if (open) $('resumeBtn').focus();
}
addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !mode) return;
  e.preventDefault();
  setPause(!pauseOpen());
});
$('menuBtn').onclick = () => setPause(!pauseOpen());
$('resumeBtn').onclick = () => setPause(false);
$('quitBtn').onclick = () => leaveGame('');

// The canvas always fills the window; the renderer fits the arena inside it.
function fit() { renderer.resize(innerWidth, innerHeight, devicePixelRatio || 1); }
addEventListener('resize', fit);
fit();

function enterGame() {
  $('menu').hidden = true;
  $('menuBg').hidden = true;
  $('game-wrap').hidden = false;
  $('room').textContent = roomCode.toUpperCase();
  $('pause').hidden = true;
  renderer.reset();
  scoreKey = ''; lastBanner = null;
  input.enabled = true;
  input.showTouch(touch);
  fit();
  lastFrame = performance.now();
  requestAnimationFrame(frame);
}

// Leave the current game (quit, host gone, or an error) and go back to the main menu.
function leaveGame(msg) {
  mode = null;
  if (hostWorker) { hostWorker.terminate(); hostWorker = null; }
  for (const c of conns.values()) { try { c.close(); } catch {} }
  conns.clear(); queues.clear(); acks.clear();
  if (hostConn) { try { hostConn.close(); } catch {} hostConn = null; }
  if (peer) { try { peer.destroy(); } catch {} peer = null; }
  game = null; snaps = []; pred = null; history = []; myPos = myTarget = null;
  input.enabled = false; input.clear(); input.showTouch(false);
  $('pause').hidden = true;
  $('game-wrap').hidden = true;
  $('menu').hidden = false;
  $('menuBg').hidden = false;
  music.play('menu');
  busy(false);
  status(msg);
}
const fatal = leaveGame;

// ---------- host ----------
async function startHost(name, attempt = 0) {
  const config = { iceServers: await iceServers() };
  roomCode = Array.from({ length: 5 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
  const pr = peer = new Peer(PREFIX + roomCode, { config });
  pr.on('open', id => {
    if (peer !== pr) return;
    myId = id; mode = 'host';
    setMap(myMap);
    game = new Game(myMap);
    game.addPlayer(id, name, myChar);
    enterGame();
    startHostTicker();
  });
  pr.on('connection', conn => {
    conn.on('open', () => {
      if (!game) return;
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
      if (conns.delete(conn.peer) && game) game.removePlayer(conn.peer);
    };
    conn.on('close', drop);
    conn.on('error', drop);
  });
  pr.on('disconnected', () => { if (peer === pr && !pr.destroyed) pr.reconnect(); }); // stay joinable
  pr.on('error', e => {
    if (peer !== pr) return;
    if (e.type === 'unavailable-id' && attempt < 5) { pr.destroy(); startHost(name, attempt + 1); }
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
  const worker = hostWorker = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 8)'], { type: 'text/javascript' })));
  let last = performance.now(), acc = 0;
  worker.onmessage = () => {
    if (!game || mode !== 'host') return;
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
  let best = null, bd = 200 * 200;
  for (const p of players) {
    if (p.i === myId || p.s === 'dead' || p.s === 'wait' || p.hid) continue;
    const dx = wdelta(origin.x, p.x + PW / 2, W), dy = origin.y - (p.y + 7), d = dx * dx + dy * dy;
    if (d < bd) { bd = d; best = { x: origin.x + dx, y: origin.y + dy }; }
  }
  return best;
}

// ---------- client ----------
async function startJoin(code, name) {
  roomCode = code;
  pred = null; history = []; seq = 0; predAcc = 0; offX = offY = 0; snaps = [];
  const pr = peer = new Peer({ config: { iceServers: await iceServers() } });
  pr.on('open', id => {
    if (peer !== pr) return;
    myId = id;
    const conn = pr.connect(PREFIX + code, { metadata: { name, ch: myChar }, serialization: 'json' });
    hostConn = conn;
    const timeout = setTimeout(() => { if (!conn.open && peer === pr) fatal('Could not reach the host. They may be behind a strict network, or the room is closed.'); }, 12000);
    conn.on('open', () => { clearTimeout(timeout); mode = 'client'; enterGame(); });
    conn.on('data', d => {
      if (!d || hostConn !== conn) return;
      if (d.k === 's') {
        const last = snaps[snaps.length - 1];
        if (last && d.t <= last.t) return; // out-of-order
        if (d.m !== mapKey) { setMap(d.m); snaps = []; }
        syncTiles(d.tl || []);
        d.recv = performance.now();
        snaps.push(d);
        if (snaps.length > 60) snaps.shift();
        reconcile(d);
      } else if (d.k === 'full') fatal('That room is full (8 players).');
    });
    conn.on('close', () => { if (mode === 'client' && hostConn === conn) fatal('The host left the game.'); });
  });
  pr.on('error', e => {
    if (peer !== pr) return;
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
    fi: latest.fi,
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
  predGame.wind = d.wd || 0; // sandstorm gusts push the predicted player too
  history = history.filter(e => e.s > d.ak);
  const p = { ...d.me, id: myId, hitSet: new Set(), lc: d.me.lc ? d.me.lc.slice() : null };
  for (const e of history) predictStep(p, e);
  if (pred) { // keep the drawn position continuous and blend the correction out over a few frames
    offX += wdelta(p.x, pred.x, W); offY += p.y - pred.y;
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

// ---------- HUD: a thin score bar along the top ----------
const esc = s => String(s).replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);
let scoreKey = '', lastBanner = null;

function updateHud(view) {
  if (!view) return;
  const list = view.p;
  const key = list.map(p => `${p.i}|${p.c}|${p.n}|${p.sc}|${p.s === 'dead' || p.s === 'wait' ? 0 : 1}`).join(';');
  if (key !== scoreKey) {
    scoreKey = key;
    $('scores').innerHTML = list.map(p => `<span class="chip${p.i === myId ? ' me' : ''}${p.s === 'dead' || p.s === 'wait' ? ' out' : ''}" style="--team:${COLORS[p.c]}">`
      + `<i></i>${esc(p.n)}<b>${p.sc}</b></span>`).join('');
  }
  const me = list.find(p => p.i === myId);
  if (me) input.setAbility(CHARACTERS[me.ch].ability, Math.max(0, me.cd) / CHARACTERS[me.ch].cd);

  let banner = '';
  if (view.ph === 'end') banner = view.msg;
  else if (me && me.s === 'wait') banner = 'Joining next round...';
  else if (list.length === 1) banner = touch ? 'Tap the menu button to invite friends' : helpKind === 'pad' ? 'Press Start to invite friends' : 'Press Esc to invite friends';
  if (banner !== lastBanner) { $('banner').textContent = banner; $('banner').classList.toggle('soft', list.length === 1 && view.ph !== 'end'); lastBanner = banner; }
}

function frame(now) {
  if (!mode) return;
  const dt = Math.min(100, now - lastFrame); lastFrame = now;
  music.play(mapTheme); // each arena has its own tune
  let view = null;
  if (mode === 'host') view = game.snapshot();
  else if (mode === 'client') {
    clientTicks(dt);
    view = clientView(dt);
    if (view && pred) {
      const frac = predAcc / STEP; // extrapolate within the current tick: smooth on 120/144 Hz screens
      const x = mod(pred.x + offX + pred.vx * frac, W), y = pred.y + offY + pred.vy * frac;
      view = { ...view, p: view.p.map(p => p.i !== myId ? p : {
        ...p, x, y, vx: pred.vx, vy: pred.vy, f: pred.f, s: pred.s, b: pred.blk ? 1 : 0, g: pred.g ? 1 : 0,
        w: pred.w, am: pred.n, cl: pred.cl ? 1 : 0, lt: pred.lit > 0 ? 1 : 0, aim: pred.aimA, cd: pred.cd, hid: pred.hid > 0 ? 1 : 0, rg: pred.rg > 0 ? 1 : 0,
        tm: pred.tm, fz: pred.frz > 0 ? 1 : 0, wt: pred.wet ? 1 : 0, bn: pred.burn > 0 ? 1 : 0,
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
  requestAnimationFrame(frame);
}
