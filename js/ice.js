// ICE (STUN/TURN) config for WebRTC. STUN finds your public address; TURN relays traffic when
// a direct connection is impossible (strict NAT / CGNAT), which is what most "friend outside my
// LAN can't join" cases need. PeerJS's built-in TURN servers no longer exist, so we bring our own.
//
// Setup: deploy the Cloudflare Worker in ../worker (see its README) and paste its /ice URL below.
// Any endpoint returning a JSON array of RTCIceServer objects works. Alternatively fill TURN_SERVERS.
export const TURN_CREDENTIALS_URL = 'https://arenr-ice.linusfessler.workers.dev/ice';
export const TURN_SERVERS = [
  // { urls: ['turn:example.com:3478', 'turns:example.com:443?transport=tcp'], username: '...', credential: '...' },
];

const STUN = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

// Fetched once at page load so credentials are ready before the player clicks Host/Join.
// Refetched after 5 h because the Worker's credentials expire after 6 h.
let cached = null, fetchedAt = 0;
export function iceServers() {
  if (!cached || Date.now() - fetchedAt > 5 * 3600e3) { fetchedAt = Date.now(); cached = load(); }
  return cached;
}
iceServers();

async function load() {
  let turn = TURN_SERVERS;
  if (TURN_CREDENTIALS_URL) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 3000);
      const res = await fetch(TURN_CREDENTIALS_URL, { signal: ctl.signal });
      clearTimeout(t);
      const list = await res.json();
      if (Array.isArray(list)) turn = [...turn, ...list];
    } catch (e) { fetchedAt = 0; console.warn('TURN credential fetch failed; direct connections only', e); }
  }
  if (!turn.length) console.warn('No TURN server configured: players behind strict NATs will not be able to connect.');
  return [...STUN, ...turn];
}
