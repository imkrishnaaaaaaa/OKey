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
3. Add your live domain (default `https://okey.pages.dev`) in Firebase under
   Authentication > Settings > Authorized domains. Do not limit the browser API key
   to a website. OKey sends no Referer, so that limit could block its own sign-in.
4. Check response headers after deploy:
   `curl -I https://okey.pages.dev`
   Confirm `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, and
   `X-Frame-Options: DENY` appear in the reply.
5. Open `/privacy`, `/terms` and `/delete-account`. The build makes these pages from
   `docs/`, but only when the text has no `[REPLACE_WITH_...]` left and its title no longer
   says "(Draft)". The build prints which pages it left out.
6. Install the app from the live address once. The install window shows the three
   pictures that `src/pwa/manifest.webmanifest` lists under `screenshots`.
