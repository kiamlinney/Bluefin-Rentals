---
paths:
  - "package.json"
  - "server/**"
  - "tests/cache-policy.test.ts"
  - ".env*"
  - "vite.config.ts"
  - ".github/**"
  - "e2e/env.ts"
  - "src/lib/site.ts"
  - "src/lib/bookings-paused.ts"
  - "src/lib/email.ts"
  - "src/lib/geocode.ts"
  - "src/lib/supabase.server.ts"
  - "src/lib/identity.server.ts"
  - "src/routes/api/**"
  - "src/routes/robots[.]txt.ts"
  - "src/routes/sitemap[.]xml.ts"
  - "src/routes/__root.tsx"
  - "scripts/gmail-refresh-token.mjs"
  - "ImportantFiles/go-live-checklist.md"
---

## Deployment (Railway + Namecheap)

The site is live at **https://rentbluefin.com** (and `www.`), served from **Railway**,
Hobby plan, one service deploying `main` from `github.com/kiamlinney/Bluefin-Rentals` on
every push, gated by GitHub Actions once **Wait for CI** is on (see "CI" under Commands). Railway was chosen over Vercel/Netlify because the app needs a real Node
runtime (`@googleapis/gmail` in `turo-sync.server.ts` and `email.ts`, `node:crypto` in the cron
route) and an always-on process with no request cap — the Turo cron job budgets up to 60s
per call, and Netlify's free tier caps synchronous functions at 10s. Vercel's Hobby tier
forbids commercial use, so a site taking payments would need Pro at $20/mo.

**Nothing about the build is Railway-specific.** `vite build` emits a portable `{ fetch }`
handler, so moving to Fly/Render/a VPS is a host swap, not a port. Railway injects `PORT`
and srvx reads it (`process.env.PORT`, 3000 fallback) — **never hardcode `--port` in the
start script** or Railway can't route traffic.

**srvx 0.11 serves `.avif` from `public/` as `application/octet-stream`** (found 2026-11-10 with
`public/owners.avif`). Its static handler has a fixed MIME table (`COMMON_MIME_TYPES` in
`node_modules/srvx/dist/static.mjs`) with no `.avif`, and no option to add one. It sends no
`Cache-Control` for `public/` files either. Browsers sniff image bytes inside `<img>`, so the
photo still shows (checked in Chrome on the production build), but the header is wrong.
**srvx 1.0 adds `.avif`** (1.0.8 checked). It's a major bump, and TanStack Start pins its own
srvx 0.11 internally, so upgrading needs a production-build test first. So the owners'
photo lives in Supabase Storage instead, in the public `site` bucket
(`scripts/upload-site-image.ts`, `siteImageUrl`), which sends the right type and a one-year
cache. Put any other non-car photo that needs either there too. The font files live there
too (since 2026-12-09, `src/lib/fonts.ts`).

**Browser caching comes from our start script, `server/start.mjs`** (2026-12-09). Until then
nothing Railway served could be cached: srvx's static handler sends no `Cache-Control`, no
`ETag` and no `Last-Modified` (`serveStatic` in `node_modules/srvx/dist/static.mjs`), Railway's
edge adds none (`server: railway-hikari` and nothing else), and the `srvx serve` command runs
the file server before any middleware, so the app couldn't add one. Measured on the live
homepage: a repeat visit reused 0 of 18 files and downloaded ~330KB again; on the new
server, 18 of 18 from cache, 0 bytes. Now: hashed `/assets/` a year `immutable`, copies of
`public/` a day (they can be replaced in place; a new name is instant), pages and 404s
nothing (`server/cache-policy.mjs`, `tests/cache-policy.test.ts`, and the smoke test
"built files are cached, pages are not", which `test:smoke:live` runs against the live site).
- **Railway must run `npm run start`** (or `node server/start.mjs`). If the service's Start
  Command in Settings is ever set to the old `srvx serve …`, the headers silently vanish.
- **`PORT` comes from the environment**; the script passes none to srvx, which reads it.

**Run only one Railway service.** Two services on the same repo both build on every push
and both burn the $5 Hobby credit. Hobby's ceiling (8 vCPU / 8 GB per replica) is far
beyond what this app uses; the realistic reasons to ever reach Pro are a second team
member (Pro is per-seat), replicas, or log retention (7 days Hobby vs 30 Pro) — not
traffic. Railway logs are the only place the webhook's `console.log` lines survive, and
only for 7 days.

### Monitoring: what tells Liam something's wrong

Three things, each watching something the others can't see:
- **UptimeRobot** (Liam's account, free plan, set up 2026-12-09): loads
  `https://rentbluefin.com/` every 5 minutes and emails him if it doesn't answer. The
  homepage reads the database (`getFeaturedCars`), so a Supabase outage shows up too. It
  catches Railway being down, a deploy that crashes on start, the domain or DNS breaking, and
  billing stopping the service. It can't see a page that answers but is broken (a failed
  Stripe or Gmail call). Free plan: 5-minute checks, email alerts, business use allowed again
  since mid-2026 (it was personal-only from late 2024). No personal data, so it's in the
  privacy page's source comment, not on the page.
- **healthchecks.io**: the Turo sync and payments sweep stopped running or failed (below,
  under "Environment variables").
- **`[slow request]` lines in Railway's logs**: a server function over `SLOW_REQUEST_MS`
  (CLAUDE.md, "Speed is checked two ways"). Nothing alerts on these; search the logs.

Plus CI on every push (`npm test`, smoke and speed), which GitHub emails about when it fails.

### DNS

Registrar and DNS are **Namecheap** (BasicDNS, `dns1/dns2.registrar-servers.com`), domain
privacy on by default. Three records, all pointing at the same Railway target:

| Type | Host | Value |
|---|---|---|
| ALIAS | `@` | `<service>.up.railway.app` |
| CNAME | `www` | `<service>.up.railway.app` |
| TXT | `_railway-verify` | `railway-verify=…` |

- **ALIAS, not A, at the apex.** DNS forbids a CNAME at the root and Railway's IPs move, so
  a static A record would silently break. Namecheap's ALIAS re-resolves.
- **The TXT is not optional.** Without it the domain returns 404 even once the CNAME
  resolves. Only the apex needs one; a subdomain verifies off its CNAME.
- **Delete Namecheap's default parking records** (`www` → `parkingpage.namecheap.com` and
  the `@` URL redirect) or they conflict.
- **Both hostnames must be added as custom domains in Railway.** Railway routes by Host
  header and issues a per-hostname certificate, so a `www` CNAME alone gets a TLS error.
  No redirect is needed between them: the canonical tag names the apex, so search engines
  consolidate there.
- If Cloudflare is ever put in front, leave the proxy **off** — Railway may not issue a
  certificate for a proxied domain, and a proxied setup additionally requires SSL mode
  "Full", not "Full (Strict)".

### Stripe environments

Stripe **sandboxes are fully isolated** — their own keys, webhook destinations, settings
and data. Nothing configured in a sandbox carries to live. Going live means changing all
three of these **together**, since a live secret key with a test publishable key creates
the PaymentIntent in one mode and confirms it in the other:

```
STRIPE_SECRET_KEY  ·  VITE_STRIPE_PUBLISHABLE_KEY  ·  STRIPE_WEBHOOK_SECRET
```

The webhook is configured in Stripe under **Event destinations** (the old "Add endpoint"),
scope **Your account**, type **Webhook endpoint**, URL `https://rentbluefin.com/api/stripe-webhook`
(apex, no `www`). **Subscribe to all fourteen events the handler implements** — subscribing to
fewer doesn't error, it silently disables that code path (miss `charge.refunded` and
cancellations never record a refund; miss `payment_intent.amount_capturable_updated` and
deposit holds only register when the page or sweep re-reads them). The four added on
2026-09-27 must be added to the **sandbox** destination too:

```
payment_intent.succeeded   payment_intent.payment_failed   payment_intent.canceled
payment_intent.amount_capturable_updated                   payment_intent.requires_action
charge.succeeded           charge.refunded                 charge.refund.updated
refund.failed              charge.dispute.created          setup_intent.succeeded
identity.verification_session.{verified,requires_input,canceled}
```

New destinations can't choose an API version in the UI; they use the account's current one
(`2026-03-25.dahlia`). That is fine — the installed Stripe SDK (v21) is *built* for dahlia, and
**no code pins an `apiVersion` any more** (the old `'2023-10-16'` pins were removed on
2026-09-27), so requests and webhook payloads are on the same version the types describe.

**Verifying a booking end-to-end without the dashboard:** `GET /v1/events` returns
`pending_webhooks` per event — `0` means the endpoint answered 2xx, which proves signature
verification against the raw body worked. Pair that with the `bookings` row (`status`,
`admin_notified_at`, `refunded_amount`, `refund_id`). Both the webhook and the
`confirmBooking` client fallback fire within the same second, so the row alone can't say
which won; the `pending_webhooks` count can.

### Search indexing

`ALLOW_INDEXING` in `src/lib/site.ts` (`VITE_ALLOW_INDEXING === 'true'`, **off unless set**)
gates three things: the `noindex, nofollow` meta tag in `__root.tsx`, whether
`sitemap.xml` serves or 404s, and whether `robots.txt` advertises the sitemap.

**`robots.txt` keeps allowing crawls even while indexing is off, deliberately.** `noindex`
is what keeps pages out of search results, and a crawler has to fetch a page to read it.
A blanket `Disallow: /` would block the crawl while leaving Google free to index the bare
URL from any external link — a listing nothing on the site can retract. Don't "fix" the
robots file by disallowing everything.

**What a shared link and a search result show** (2026-12-10): `DEFAULT_OG_IMAGE` is
`public/link-preview-v1.jpg` (the white full logo over the forest road), used by every page
without its own image; car pages use the car's photo. The `AutoRental` JSON-LD carries
`logo` (`BUSINESS_LOGO`, `public/icon-512.png`, the car on cream) and `image` (a car photo).
Both are absolute URLs built from `VITE_SITE_URL`, so they're wrong if that is.

Flip `VITE_ALLOW_INDEXING=true` only once real payments work. It's `VITE_`-prefixed, so it
is baked in at build time and changing it triggers a rebuild.

## Environment variables

Required in `.env` (see `.env` locally, never commit real values): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `VITE_STRIPE_PUBLISHABLE_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`, `MAPBOX_TOKEN`, `ADMIN_NOTIFICATION_EMAIL`, `SITE_URL`, `VITE_SITE_URL`, `CRON_SECRET`, `STRIPE_IDENTITY_RESTRICTED_KEY`, and optionally `VITE_ALLOW_INDEXING`.

`STRIPE_IDENTITY_RESTRICTED_KEY` is a Stripe restricted key (`rk_test_…` locally, `rk_live_…`
in Railway at go-live) with *Identity Verification Results: Read*, *Recent Detailed
Verification Results: Read* and *Files: Write*. It's server-only (read in
`identity.server.ts`). Unset degrades: verification works, but no licence number is kept and
the CRM shows no photos.

**Local `.env` stays on localhost and sandbox keys.** Production values live only in
Railway's variables. A live secret key in local `.env` means a test booking on your laptop
charges a real card.

**`VITE_BOOKINGS_PAUSED` is temporary and off by default.** Set to `true` it hides the pay
button on the final checkout step and makes `createCheckoutSession` throw before creating a
PaymentIntent or a `pending` row — the site is public before it's ready to take money, so a
visitor can walk the whole checkout but not finish it. Anything other than `'true'` (including
unset) means bookings work, so a forgotten variable fails open rather than silently killing
the business. It must be set in **both** `.env` and Railway; they're independent. To open
bookings, unset it in both and delete `src/lib/bookings-paused.ts` plus its two importers
(`grep -rn BOOKINGS_PAUSED src`), then delete this paragraph.

**`VITE_`-prefixed variables are compiled into the bundle at build time**, not read at
runtime, so changing one requires a rebuild (Railway does this automatically on a variable
change). That applies to `VITE_SITE_URL`, `VITE_ALLOW_INDEXING` and the publishable key.

**`SITE_URL` and `VITE_SITE_URL` are different variables and both are needed.**
`src/lib/site.ts` reads `import.meta.env.VITE_SITE_URL` (fallback `http://localhost:5173`)
and that is what drives canonical tags, `og:url`, the sitemap, the `Sitemap:` line in
robots.txt and the `AutoRental` JSON-LD. It is `VITE_`-prefixed because the canonical tag
renders during SSR and again at hydration, and a server-only value would be invisible to
the browser. Setting only `SITE_URL` in production ships a site whose every page tells
Google its official home is `http://localhost:5173`.

`CRON_SECRET` authenticates both scheduled endpoints (`/api/cron/sync-turo` and `/api/cron/payments`), and must match the `turo_sync_cron_secret` Vault secret. If it's unset the endpoint refuses every request with a 500 rather than running unauthenticated.

`HEALTHCHECK_TURO_SYNC_URL` and `HEALTHCHECK_PAYMENTS_SWEEP_URL` are optional and **Railway
only**: the ping URLs of two healthchecks.io checks (Liam's account, alerts to his own email),
read by the two cron routes through `src/lib/healthcheck.server.ts`. Leave them out of `.env`,
so a sweep run on the laptop during a rehearsal never reports for production. Unset means no
pings. Each check: period 15 minutes, grace about 45 minutes. A payments sweep that finishes
with any error reports a failure; only the error count is sent, never booking ids.

`GMAIL_REFRESH_TOKEN` must carry **both** `gmail.readonly` (for `syncTuroBookings`) and `gmail.send` (for the admin booking email in `src/lib/email.ts`). `scripts/gmail-refresh-token.mjs` requests both; a token minted before that script gained the `send` scope fails with "insufficient authentication scopes" and has to be re-minted.

`ADMIN_NOTIFICATION_EMAIL` is who the booking-confirmed email goes to, and `SITE_URL` is only used to build the "View reservation" link inside it. Both are server-side only (no `VITE_` prefix, same as `MAPBOX_TOKEN`) and both have code defaults, so a missing one degrades rather than throws.

`MAPBOX_TOKEN` needs the Geocoding scope and is intentionally **not** `VITE_`-prefixed — it's read only in `src/lib/geocode.ts`, which runs server-side, so the token never reaches the client bundle. Without it, delivery address search returns an empty list and the delivery pickup option is effectively disabled; every other pickup option still works.
