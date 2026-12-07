// Arenr ICE endpoint: hands out short-lived Cloudflare TURN credentials so players behind strict
// NATs can still connect (relayed only when a direct P2P path fails). Deployed as a Cloudflare Worker.
// Secrets (set with `npx wrangler secret put ...`): TURN_KEY_ID, TURN_KEY_API_TOKEN
const ALLOWED = [/^https:\/\/linusfessler\.github\.io$/, /^https:\/\/moritzjenny\.github\.io$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];
const TTL = 6 * 3600; // credentials valid for 6 hours (longer than any session)

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const cors = ALLOWED.some(r => r.test(origin))
      ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin' } : {};
    if (req.method === 'OPTIONS') return new Response(null, { headers: { ...cors, 'Access-Control-Allow-Methods': 'GET' } });
    if (new URL(req.url).pathname !== '/ice') return new Response('Not found', { status: 404 });
    if (!cors['Access-Control-Allow-Origin']) return new Response('Forbidden', { status: 403 });

    const res = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: TTL }),
    });
    if (!res.ok) return new Response('TURN credential error', { status: 502, headers: cors });
    const { iceServers } = await res.json();
    // Drop port-53 URLs: some browsers block them and they only slow down connection setup.
    const list = (Array.isArray(iceServers) ? iceServers : [iceServers]).map(s => ({
      ...s, urls: [].concat(s.urls).filter(u => !/:53(\?|$)/.test(u)),
    })).filter(s => s.urls.length);
    return Response.json(list, { headers: { ...cors, 'Cache-Control': 'no-store' } });
  },
};
