// ICE (STUN/TURN) config for WebRTC. STUN finds your public address; TURN relays traffic when
// a direct connection is impossible (strict NAT / CGNAT), which is what most "friend outside my
// LAN can't join" cases need. PeerJS's built-in TURN servers no longer exist, so we bring our own.
//
// Setup (free): sign up at https://www.metered.ca/tools/openrelay/ , create a TURN app, and paste
// the "credentials URL" below (looks like https://<app>.metered.live/api/v1/turn/credentials?apiKey=...).
// Any endpoint returning a JSON array of RTCIceServer objects works. Alternatively fill TURN_SERVERS.
export const TURN_CREDENTIALS_URL = '';
export const TURN_SERVERS = [
  // { urls: ['turn:example.com:3478', 'turns:example.com:443?transport=tcp'], username: '...', credential: '...' },
];

const STUN = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

let cached = null;
export async function iceServers() {
  if (cached) return cached;
  let turn = TURN_SERVERS;
  if (TURN_CREDENTIALS_URL) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 5000);
      const res = await fetch(TURN_CREDENTIALS_URL, { signal: ctl.signal });
      clearTimeout(t);
      const list = await res.json();
      if (Array.isArray(list)) turn = [...turn, ...list];
    } catch (e) { console.warn('TURN credential fetch failed; direct connections only', e); }
  }
  if (!turn.length) console.warn('No TURN server configured: players behind strict NATs will not be able to connect.');
  cached = [...STUN, ...turn];
  return cached;
}
