# Deploying OKey PWA to Cloudflare Pages

The built web app lives in `dist/pwa` and already includes:
- `dist/pwa/_headers` (CSP, HSTS, `X-Frame-Options: DENY`, `nosniff`,
  `Referrer-Policy: no-referrer`, `Permissions-Policy`)
- `dist/pwa/manifest.webmanifest` (install metadata and shortcuts)
- `dist/pwa/sw.js` (offline app shell with build-hash cache busting)

## Steps on your personal PC

1. Build with your personal Firebase config in `src/lib/firebase-config.local.js`:
   `npm run build:pwa`
2. Deploy with Wrangler (one command):
   `npx wrangler pages deploy dist/pwa --project-name=okey`
   Or upload `dist/pwa` in the Cloudflare Pages dashboard.
3. Confirm your live domain (default `https://okey.pages.dev`) is added to:
   - Firebase Authentication > Settings > Authorized domains
   - Google Cloud Console browser API key HTTP referrer restrictions
4. Check response headers after deploy:
   `curl -I https://okey.pages.dev`
   Confirm `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, and
   `X-Frame-Options: DENY` appear in the reply.
5. Install the app from the live address once. The install window shows the three
   pictures that `src/pwa/manifest.webmanifest` lists under `screenshots`.
