---
paths:
  - "e2e/**"
  - "playwright.config.ts"
  - ".github/**"
  - "supabase/migrations/**"
  - "src/lib/database.types.ts"
---

### Browser tests (Playwright, since 2026-10-21)

```bash
npm run test:smoke       # read-only pages: desktop Chrome + 390×664 WebKit (Safari)
npm run test:e2e         # a real checkout, paid in the e2e Stripe sandbox (laptop only)
npm run test:smoke:live  # the smoke suite against https://rentbluefin.com
```

Vitest calls server functions directly; these drive a real browser against the **built** site,
which is where the `--static` unstyled site, the checkout `key` remount and the `initKey`
"Stripe charged the previous total" bugs lived. `playwright.config.ts`, specs in `e2e/`.
- **They never touch the dev setup.** `e2e/server.ts` builds and serves the production build
  on **:4173** (never :5173), with `server/start.mjs`, the same start script as production
  (since 2026-12-09) with every variable set explicitly by `e2e/env.ts#serverEnv`.
  Real environment variables beat Vite's and srvx's `.env` loading, so nothing in `.env`
  leaks in. Gmail is blank, so no email is sent. `assertSafe` refuses a non-local database
  or a non-test Stripe key.
- **The build lands in `dist/`**, like `npm run build`. Run `npm run build` again before
  `npm run start`.
- **Database: a local Supabase in Docker**, `e2e/supabase/` (its own `config.toml`; the real
  `supabase/` folder is untouched). Start it with `npx supabase start --workdir e2e`, with
  Docker Desktop running.
  - Its migrations are a dump of the live public schema (2026-10-21) plus the `auth.users`
    triggers, which a public-schema dump leaves out. `seed.sql` adds the Civic (car 1) and
    the `pricing_settings` row.
  - **A new migration run on live must also be copied into `e2e/supabase/migrations`.**
    `assertSchemaMatchesTypes` compares the local schema with `src/lib/database.types.ts`
    and stops every run until it matches. It compares:
    - every table and view column, with its TypeScript type and nullability;
    - every enum value;
    - every non-trigger function's arguments and return type.

    Triggers, policies, constraints and function bodies aren't in the types, so it can't
    see a migration that changes only those.
    It asks the running database container via `docker exec … psql` on purpose, not
    `supabase gen types`. That command starts an extra `postgres-meta` container, whose
    image download GitHub's shared runners get refused ("toomanyrequests: Data limit
    exceeded"), and it doesn't retry. That was CI's first failure, 2026-10-21.
  - **CI downloads Supabase's images from `ghcr.io`, not Amazon's `public.ecr.aws`.**
    `SUPABASE_INTERNAL_IMAGE_REGISTRY: ghcr.io` sets this, and the job signs in with the
    run's `GITHUB_TOKEN`. In the first green run, 2026-10-21, Amazon refused every image.
    The CLI fell back to `ghcr.io` by itself after 4s and 8s retries, but the setting skips
    Amazon entirely. `supabase start` is also wrapped in a 3-try loop with a 10-minute step
    limit. Don't build the test database from
    `supabase/schema.sql`: it is stale (6 of 23 tables).
- **Stripe: a separate "e2e" sandbox**, its test keys in git-ignored `.env.e2e` (see
  `.env.e2e.example`). Not the dev sandbox, whose event destination forwards to
  rentbluefin.com. `e2e/server.ts` runs `stripe listen` for it, so the webhook runs too.
  Without `.env.e2e`, placeholders stand in: the smoke suite runs, and the checkout suite
  refuses to start.
- **`checkout.spec.ts` resets the local database** at the start of each run, then:
  1. creates an ID-verified guest (service role);
  2. books from the car page, signing in at checkout;
  3. adds prepaid refuel;
  4. pays with `4242…`, then with the 3D Secure card;
  5. checks `price_quote.total` and the PaymentIntent amount against the "Book trip · $"
     button.

  First passed 2026-10-21. It was checked by putting the `initKey` bug back (extras dropped
  from the key); the test failed on "total after adding an extra". Stripe's iframes share
  titles and some are hidden, so the spec finds them by content (`findFrame`), not by
  attributes. The Book button stays disabled until the terms box is ticked, so it's never
  the "payment form ready" signal.
  - Since 2026-10-26 it types the card **before** adding the extra, and checks the card and the
    ticked terms box survive the change (the intent's amount is updated in place, not rebuilt).
  - Two Playwright clicks needed help on 2026-10-26. The spec scrolls the refuel row into view
    before clicking it: clicked straight from the bottom of the page, no event reached the
    page. The spec also presses 3D Secure's Complete until the challenge closes, because an
    immediate press was ignored. Both reproduced in a standalone script, and both went through
    once given room.
- **`speed.spec.ts` (project `speed`, run by `test:smoke`, so in CI)** signs in as a new owner,
  makes one upcoming trip, clicks through Calendar, Booked, the trip and Customers, and counts
  rounds of server function requests: the longest chain in which each request started after
  the one before came back. Rounds, not milliseconds, so it doesn't fail on a slow machine.
  Limits: 1, 2, 2, 1. It was checked by putting the reservation loader's one-at-a-time
  `await`s back: "A trip: 9 requests took 9 rounds (limit 2)".
  - **It clicks like a person** (`clickLikeAPerson`: hover, 150ms, click). Playwright's own
    click hovers and clicks at once, so the router's 50ms hover preload fired *after* the
    click and loaded the page a second time, failing about one run in two (2026-12-09).
  - **Each page is measured from quiet**, and the pointer is parked at (0, 0) after sign-in.
    CI's first run with it failed "Calendar: 8 requests took 2 rounds": sign-in left the pointer
    over a trip card on Booked, Chrome preloaded the trip late on CI's slower machine, and the
    trip's second round landed in Calendar's count. It didn't reproduce locally, even with
    every request slowed by 300ms; the diagnosis is from CI's server log, matching each
    request's id to its function name.
  - **A page that makes no requests fails it**: that page came from the router's 5-second
    cache and nothing was measured. Booked waits 5.5s first, because sign-in loaded it.
  - To name the hashed requests of a production build, map each id to its `name:` in
    `dist/server/assets/*.js` (`createServerRpc({ id, name, filename })`).
  - It shares `dist/` and :4173 with every other browser run, so two sessions running the
    browser tests at once can fail each other.
  **Never in `test:smoke:live`**,
  because it creates accounts. In the production build the function names are hashes, so
  find which request waits on which on the dev server.
- **The schema check expects `NonNullable<Json>` for a NOT NULL json column** (`e2e/env.ts`):
  the 2026-12-03 regeneration writes it that way. Until 2026-12-09 every browser run stopped at
  the check, which would have failed CI on the next push and held the deploy.
- A bare `/checkout/$carId` with no trip params answers 500: `checkoutSearchSchema` requires
  them. Tests use `e2e/trip.ts#checkoutUrl`, which is what the car page's Continue produces.
- **Looking at checkout by hand** (an `/impeccable critique`, screenshots): checkout picks its
  step from the signed-in profile (`getInitialStep`), never the URL, so each step needs its
  own account. `node --experimental-strip-types --no-warnings e2e/critique-accounts.ts` creates
  them in the local database: `new` (driver info), `named` (ID check), `verified` (payment),
  `young` (under 25) and `blocked`, all `@critique.example.com`, password `e2e-password-123`.
  It prints the checkout URL. Rerunning it recreates them. Then serve with
  `node --experimental-strip-types e2e/server.ts`. In the chrome-devtools browser, open each
  account in its own `isolatedContext`, so several can be signed in at once (first used
  2026-10-26, checkout critique).

### CI (`.github/workflows/ci.yml`, since 2026-10-21)

A push or PR that changes only `CLAUDE.md`, `.claude/rules/`, `DESIGN.md`, `PRODUCT.md` or
`README.md` runs no CI (`paths-ignore`). **Never add `ImportantFiles/` to that list.** `tax-todo.md` is
built into the admin Tax information page, and `verify-policy-docs.ts` and
`tests/policy-review.test.ts` check those documents against the code. The Playwright
browsers are cached between runs. GitHub doesn't share a PR's cache with `main`, so `main`'s
first run downloads them again. Their system libraries come from Ubuntu every run.
- **The smoke job points apt at `archive.ubuntu.com`** ("Use Ubuntu's main package server").
  GitHub's runners default to `azure.archive.ubuntu.com`, which this autumn has repeatedly
  trickled at tens of KB/s for 20+ minutes without ever failing, so apt never switches
  mirror (actions/runner-images#14823). On 2026-10-22/23 that cancelled two runs, the
  second being the PR #1 merge.
- The smoke job has 35 minutes.
- **Both jobs run on `ubuntu-24.04`, never `ubuntu-latest`.** On 2026-11-06 GitHub moved
  `ubuntu-latest` to 26.04 and all 18 WebKit (phone) smoke tests failed in 2ms:
  `libicudata.so.74: cannot open shared object file`. The cached WebKit had been downloaded
  on 24.04 and needs libicu74; 26.04 ships libicu78. The cache key didn't include the Ubuntu
  version, so the old browser was restored onto the new system. The key now includes
  `ubuntu24`. Move to a newer image deliberately, once Playwright supports it, and change the
  key with it.
- **Keep huge type packages out of `npm test`'s type-check.** The same run's test job died
  with `JavaScript heap out of memory` before any test ran: `tsc -p tests/tsconfig.json`
  needed 2.29 GB and CI's Node allows about 2. 172 MB of that was `googleapis`, types for
  every Google API, when we only use Gmail. It was replaced with `@googleapis/gmail` (same
  `gmail()` and `auth.OAuth2`), and the type-check dropped to 0.83 GB. Check with
  `npx tsc --noEmit -p tests/tsconfig.json --extendedDiagnostics` ("Memory used") before
  adding a big SDK.

Every push and PR to `main` runs two jobs. **test** runs `npm ci`, `npm test` and
`npm run build`. **smoke** starts the local database and runs `npm run test:smoke`. Neither
needs a secret. With Railway's **Wait for CI** on (service → Settings → Source), a failing
commit isn't deployed. **Wait for CI also holds a deploy of a commit that has no CI run at
all**: a commit from before `.github/workflows/ci.yml` existed on `main`, or a
variables-only redeploy of one. On 2026-10-22 the key-rotation deploy sat on "Waiting for
CI" because the workflow was only on the PR branch, then went on to build. Whether Railway
gives up waiting by itself, and after how long, isn't confirmed. Switch Wait for CI on once
`main` has a green CI run; if a deploy of an old commit sits waiting, switch it off for that
deploy. The checkout browser test isn't in CI yet; it needs the e2e sandbox
keys as GitHub secrets.
