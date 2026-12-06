# arenr-ice (Cloudflare Worker)

Hands out short-lived TURN credentials so players behind strict NATs can join.

1. Cloudflare dashboard → Realtime → TURN → create a TURN key. Note its **Key ID** and **API token**.
2. From this folder:
   ```
   npx wrangler login
   npx wrangler secret put TURN_KEY_ID
   npx wrangler secret put TURN_KEY_API_TOKEN
   npx wrangler deploy
   ```
3. Put `https://arenr-ice.<your-subdomain>.workers.dev/ice` into `TURN_CREDENTIALS_URL` in `../js/ice.js`.
