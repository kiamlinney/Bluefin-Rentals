# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

**Keep this file current.** When a change teaches something a future session would need — a
rule, a trap, a decision and its reason, a bug's real cause, where something lives — write it
here (and in memory, and in `ImportantFiles/` if it touches money) in the same piece of work,
before calling it done. Liam clears chats often; anything left only in a conversation is lost.

## Project

Bluefin Rentals — a self-hosted car rental platform migrating BlueFin Rentals LLC off Turo to cut commission fees. React 19 + TypeScript + TanStack Start (full-stack, SSR) + Tailwind CSS v4, with Supabase (Postgres + Auth) and Stripe (payments + identity verification).

## Commands

```bash
npm run dev     # vite dev — TanStack Start dev server
npm run build   # vite build — outputs to dist/client and dist/server
npm run start   # serves the production build on :3000 via srvx (run `npm run build` first)
npx tsc --noEmit   # type-check (no dedicated script in package.json)
```

`npm run start` is `srvx serve --prod --entry dist/server/server.js --static ../client`.
**The `--static` path is relative to the entry file's directory, not the cwd** — srvx
resolves it as `resolve(dirname(entry), static)` (`node_modules/srvx/dist/cli.mjs:24`),
so from `dist/server` the client build is `../client`. Writing `dist/client` there
silently resolves to `dist/server/dist/client`, finds nothing, and falls back to serving
`public/` — the server still boots and SSR still returns 200, but every asset 404s and
the site renders as unstyled HTML with no JS. The startup banner is the tell: it must
read `Static files: ./dist/client/`, not `(create public/ dir)`.

```bash
npm test        # type-check (app + tests), then every Vitest suite, including all scripts/verify-*.ts
```

**`npm test` must pass before any deploy, and every money change adds to it** (Liam's rule,
2026-10-07). Vitest since 2026-10-07 (`vitest.config.ts`, separate from `vite.config.ts`).
`tests/` runs the **real server code** — `cancelBooking`, `confirmBooking`, the webhook route
(`Route.options.server.handlers.POST`), the ledger, deposits, extensions, extras, the sweep,
`/fleet`'s search — against `tests/fakes/supabase.ts` and `tests/fakes/stripe.ts`. The
cookie client (`getSupabaseServerClient`) is `FakeDb.asUser()`, which applies the profiles
guard trigger to its writes; the service-role client is the db itself (since 2026-10-28).
`tests/setup.ts` mocks only Stripe, the Supabase clients, `sendEmail` and `createServerFn`
(which just calls the handler). The fakes deliberately keep the rules the code leans on: the
partial unique indexes, the bookings status trigger as written in the latest migration,
Stripe idempotency keys, refund limits, "can't cancel a succeeded intent". **Change a DB rule
→ change the fake too.** Build test data with `tests/fixtures.ts` (`world`, `paidTrip`,
`depositHold`, …). A new test should fail with the bug put back: every 2026-10-07 fix was
checked that way. `verify-*.ts` scripts still run standalone too.

```bash
npm run emails  # every email the site sends, as a page: email-previews/index.html (git-ignored)
```

`npm run emails` (`scripts/email-previews.mjs`) runs the suite with `EMAIL_PREVIEW_DIR` set, so
the fake Gmail (`tests/email-previews.ts`) keeps each email it sends. Each is labelled with the
`send…`/`notify…` function behind it (read off the stack) and the test that sent it. Versions
that differ only in ids, dates and amounts collapse into one. Nothing is sent. The page ends by
listing any email function no test triggers. **A new email needs a test that sends it** or it
shows up there; `tests/emails.test.ts` holds the ones no other suite sends. It found its first
bug on 2026-10-19: `notifyAdminBookingConfirmed` never passed `isTest: false`, so every real
"trip is booked" email to the owners had gone out subject "TEST: …".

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
  on **:4173** (never :5173) with every variable set explicitly by `e2e/env.ts#serverEnv`.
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

A push or PR that changes only `CLAUDE.md`, `DESIGN.md`, `PRODUCT.md` or `README.md`
runs no CI (`paths-ignore`). **Never add `ImportantFiles/` to that list.** `tax-todo.md` is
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

`eslint.config.js` exists but `eslint` is not installed (missing from `package.json`/`node_modules`), so linting is currently non-functional — don't rely on `npm run lint`.

**Impeccable** (design skill, `/impeccable`) is installed on Liam's machine only and
git-ignored (`.claude/skills/impeccable`, `.claude/agents/impeccable-*`, `.impeccable`).
**Its hooks are deliberately off** (removed with `impeccable hooks reset`, 2026-10-19): Liam
wants it to run only on design work, not after every edit and at the end of every turn.
Without them the skill asks for one detector run at the end of design work, which is enough.
Don't run `/impeccable hooks on`, and if `/impeccable doctor` offers to reinstall the hook,
say no. `PRODUCT.md` (repo root, from `/impeccable init`, 2026-10-19) is its record of who the
users are, the positioning and the voice. `DESIGN.md` (same day, `/impeccable document`) records
the visual system as built: "North Woods Field Guide", the Deep Pine / Birch Paper token names,
type roles, radii, the float-only shadow rule, and what the site must never look like. Its
frontmatter mirrors `src/index.css`. When a token changes there, update DESIGN.md too, or
re-run `/impeccable document`.

## Architecture

### TanStack Start structure

- `src/router.tsx` builds the router from the auto-generated `src/routeTree.gen.ts`. **Never hand-edit `routeTree.gen.ts`** — it's regenerated from the `src/routes/` file tree.
- There is **no hand-written server entry**. `vite build` emits `dist/server/server.js`, which default-exports a `{ fetch }` handler wired up by the Start plugin's own default entry (`createStartHandler(defaultStreamHandler)`). A `src/ssr.tsx` used to exist here and was deleted: it was written against an older API (`{ router, streamHandler }`), the plugin had stopped picking it up, and it only ever produced a type error. Don't re-add one unless you actually need to customise the handler — and if you do, match the current signature, which takes either the stream handler directly or `{ handler, transformAssets }`. `src/client.tsx` hydrates on the client.
- Routes live in `src/routes/` using TanStack Router's file-based conventions: dot-segments nest under a layout route (e.g. `_authed.checkout.$carId.tsx` is nested under `_authed.tsx`), and directories mirror URL paths (e.g. `admin/trips/booked.tsx` → `/admin/trips/booked`).
- `src/routes/__root.tsx` loads `getUserWithProfile()` in its root loader and renders `<Navbar>` for all non-`/admin` routes.

### Auth & authorization layers

- `_authed.tsx` is a pathless layout route: its `beforeLoad` calls `getUser()` and, if not logged in, renders `<LoginOrSignUp>` inline instead of the child routes (no redirect). Checkout is the exception: it shows its own sign-in beside the trip (see "Checkout signs people in itself" below).
- **Forgotten passwords** (since 2026-10-26; `password-reset.server.ts`, `/reset-password`).
  - The link is made with `auth.admin.generateLink({ type: 'recovery' })`, which sends nothing,
    and emailed through our Gmail (`password-reset-email.ts`). **Not Supabase's mailer**: its
    built-in email only reaches the Supabase project's own team, so guests would never get it.
  - `/reset-password?token=…&next=…` spends the token (`verifyOtp`) only when the new password is
    submitted, after the length check, so a mail scanner opening the link uses nothing up.
  - The same answer whether or not the account exists. One email a minute per address
    (`RESET_COOLDOWN_MS`, in memory). `next` must be a path on this site (`safeRedirectPath`).
  - Auth error wording for guests is `friendlyAuthError` (`auth-messages.ts`). The server still
    throws Supabase's own words (`tests/login.test.ts` pins them).
  - Tests: `tests/password-reset.test.ts`.
  - **The `redirect` it passes must be a relative path** (`useLocation().href`, e.g. `/checkout/11?startDate=…`), never `window.location.href`. `SignUpForm` only follows redirects starting with `/`. Passing an absolute URL sent customers who signed up mid-checkout to `/fleet` and lost their trip.
  - **Child loaders still run for signed-out visitors** even though the child component isn't rendered. The checkout loader skips `getProfile()` when `context.isLoggedIn` is false, because it throws without a session. **Every other `_authed` loader starts with `if (!context.isLoggedIn) return SIGNED_OUT`** (`src/lib/signed-out.ts`, typed `never` so `useLoaderData()` isn't widened). Before 2026-10-08 seven of them threw, and each signed-out visit (every guest opening an emailed trip or pay link) answered HTTP 500 behind a correct-looking sign-in form. A new `_authed` page needs the guard; `tests/signed-out.test.ts` lists the pages and must gain it.
- `admin.tsx` is a real layout route: its `beforeLoad` calls `getUserWithProfile()`, redirects to `/login` if unauthenticated and `/403` if `!user.is_admin`.
- **Owners sign in with a username** (`jade`, `nick`, `liam`; since 2026-10-15). `loginUser`
  takes an `identifier`: with an `@` it's an email, otherwise `emailForLogin`
  (`src/lib/login.server.ts`) lowercases it, looks it up in `login_usernames` and signs in
  with that account's email. An unknown username throws Supabase's own "Invalid login
  credentials", so the form can't reveal which names exist. `login_usernames` is service-role
  only, with rows added by hand (`20261015120000_login_usernames.sql`), so guests can't get
  one. Its own table, not a `profiles` column, because a guest updates their own profile.
  - **Jade and Nick each have their own account on one inbox** through Gmail
    plus-addressing: `bluefinbiz+jade@gmail.com` and `bluefinbiz+nick@gmail.com` both
    deliver to `bluefinbiz@gmail.com`. Supabase requires a unique email per account, and
    separate accounts are what make `admin_changes`, CRM notes and blocks say who did it.
    The old shared "Jade&Nick" account (`bluefinbiz@gmail.com`) was deleted 2026-10-15; nothing
    referenced it. Both new accounts were verified live the same day (confirmed, admin,
    usernames set, signed in).
  - The login field is `type="text"` with `inputMode="email"`: `type="email"` rejects "Jade".
    Its label still says "Email" so guests don't go looking for a username.
- There is **no centralized admin middleware for data access** — every admin-only function in `src/lib/db.ts` independently re-fetches the caller's profile and checks `profile.is_admin` before doing privileged work. When adding a new admin server function, copy this per-function check rather than assuming route-level auth covers it (server functions can be called directly, not just through a loader). **That includes debugging helpers nobody calls**: `inspectTuroEmail` sat unguarded until 2026-10-07, letting anyone read the business inbox by message id, because its only caller was commented out.

### Data layer (`src/lib/db.ts`, `src/lib/auth.ts`)

All Supabase access is centralized as TanStack `createServerFn` server functions (not a REST/GraphQL API) — these run server-side and are called directly from route `loader`s or client components, e.g. `getCars()`, `getConfirmedBookings()`, `createCheckoutSession({ data })`.

Two different Supabase clients are used, and picking the right one matters:
- `getSupabaseServerClient()` (`src/lib/supabase.server.ts`) — cookie-based, respects RLS as the calling user. Used for normal reads/writes and for `auth.getUser()` checks.
- `createClient(url, SUPABASE_SERVICE_ROLE_KEY)` (`getServiceRoleClient` in `src/lib/access.server.ts`) — bypasses RLS. Used for privileged writes after the server function's own checks: the Stripe webhook, `confirmBooking`/`cancelBooking`, the payment functions, and **every booking insert and update** (below). Never expose the service role key to the client.

**Guests cannot write `bookings` through their own client at all.** The "Users can insert/update their own bookings" policies were dropped on 2026-09-27 (`20260927120000_payments_ledger.sql`): the status trigger only guarded `status`, so a guest could PATCH their own row with the anon key — flip `booking_rate` to refundable and cancel for money they never paid, move `end_time`, or insert a pending hold with any `created_at`. `createCheckoutSession`'s insert and re-price now use the service role. Likewise a trigger (`profiles_guard_server_columns`) stops a guest setting their own `identity_verified`, identity session or `stripe_customer_id`. **Don't add a guest write policy to either table**; write through a server function.

**Don't give `bookings` a second foreign key to `profiles`.** It makes every `profiles(...)` embed from `bookings` ambiguous (PostgREST `PGRST201`) — that took down the trip, reservation and trip-list pages in production on 2026-09-27 until the `deposit_waived_by` FK was dropped. Store another profile id as a plain `uuid`.

### Booking / payment flow

- Pickup location is chosen on the car page via `PickupLocationPicker` and modelled as the `PickupSelection` union in `src/lib/pickup.ts` (home base / a listed location / a custom delivery address). **Only the home base is free.** Each listed location carries its own `fee`/`feeLabel` (all `LISTED_PICKUP_FEE`, $100, since 2026-10-07 — they were free before); delivery is a flat `DELIVERY_FEE` and only allowed within `DELIVERY_RADIUS_MILES` of `HOME_BASE`. Every kind of pickup fee travels as `quote.pickupFee`, so it is refunded, taxed (under the `delivery` taxability key) and skipped on extensions exactly like the delivery fee. Customer copy quoting these prices (homepage, FAQ, picker) interpolates the constants.
  - **`resolvePickup` refuses a blank or unverified (no coordinates) delivery address.** Keep
    both checks on. They were commented out from 2026-08-10 to 2026-10-20 because the car page
    showed them mid-typing. In that window a typed-but-unpicked address priced the $120 fee and
    enabled Continue, and only the server's re-geocode refused it, after sign-in and ID
    verification. Now the picker shows its own error (`FieldAlert`) only once its panel is
    closed, with a muted hint while typing. The car page keeps `pickupError` apart from
    `tripError`. `verify-pickup-pricing.ts` covers it.
- **Opening hours are `BUSINESS_OPEN_MINUTES`/`BUSINESS_CLOSE_MINUTES` in `src/lib/availability.ts`** (10 AM–11 PM every day since 2026-10-07), which are also the first and last pickup/return slot. `OPENING_HOURS` and `DAILY_HOURS` in `business.ts` are built from them, so the footer, FAQ, homepage and JSON-LD can't drift from the booking calendar. Never type hours into a page. The selection travels to checkout as structured search params (`pickupKind`/`pickupId`/`pickupAddress`/…) alongside the human-readable `pickupLocation` string — the string is display-only, and `createCheckoutSession` re-resolves the selection server-side (re-geocoding delivery addresses via `src/lib/geocode.ts`) to recompute the fee and the stored `pickup_location`.
- **Anyone can price a trip and press Continue.** The car page's booking widget (`src/routes/fleet/$carSlug.tsx`) shows whether or not you're signed in; sign-in happens at checkout through `_authed`.
- **Checkout signs people in itself** (since 2026-10-26). `_authed` renders `<Outlet />` for the
  checkout route even when signed out (it checks the rendered matches), and `CheckoutPage` shows
  `CheckoutSignIn`, the sign-in card beside the trip summary, whenever the loader's `profile` is
  null. Otherwise it renders `<CheckoutFlow key={profile.id} />`.
  - **Switch on the loader's `profile`, never on `_authed`'s `isLoggedIn`.** `_authed`'s
    `beforeLoad` runs again on every navigation, ticking an extra included. Switching on its
    context swapped the checkout out and back in mid-change, which rebuilt the card form and lost
    the typed card. The profile only changes when the loader re-runs, which after a sign-in is
    `router.invalidate()`.
  - `CheckoutFlow` seeds its starting step, `currentProfile` and the driver form once at mount, so
    it must first mount with the real profile. It once mounted on the signed-out data
    (`profile: null`) and kept it: ID-verified customers went back to step 1 with a blank form.
    (The profile row itself, with the email, is created by the `handle_new_user` trigger.) Any
    other `_authed` child that seeds `useState` from loader data has the same problem.
- **Trip times start empty.** `startTime`/`endTime` are `""` ("Select Time") until the customer picks one, and everything that prices or validates the trip waits on `tripComplete` (both dates and both times set). `timeToMinutes("")` returns 0 (midnight) rather than failing, so an unguarded empty time silently disables slots or skews pricing. If a date change makes a chosen time unavailable, the time is cleared, never snapped to another slot: every time must be one the customer chose.
- **Choosing a start time opens the end-time dropdown**, the same hand-off as the date calendars. `TimeDropdown` is controlled for this (`isOpen`/`onOpenChange`, with one `openTime` state in the page). It centres the selected option by setting `scrollTop` on its own list. Don't use `scrollIntoView` there: it also scrolls the window and made the page jump.
- `createCheckoutSession` creates a Stripe `PaymentIntent` and a `bookings` row with `status: 'pending'`, reusing an existing pending booking/intent if one already matches (car, user, time range) to avoid duplicates on retry.
- **A change of rate or extras updates the intent's amount in place** (`intentForBooking`,
  since 2026-10-26). The client secret stays the same, so the card form stays mounted and keeps
  the typed card; the page calls `elements.fetchUpdates()`. Only while the intent is
  `requires_payment_method`/`requires_confirmation` (`checkoutIntentAmountUpdatable`), otherwise
  it's rebuilt as before. Three guards keep "Stripe charged the previous total" impossible:
  - Book stays off until the server has priced the current `initKey` (`inSync`) and the form
    has refreshed;
  - `PaymentStep` checks `retrievePaymentIntent(...).amount` against the button just before
    confirming;
  - `tests/checkout-intent.test.ts` (mutation-checked both ways) and `checkout.spec.ts`, which
    now types the card **before** adding an extra and checks the card and the ticked terms box
    survive.
  The terms consent (`agreedToTerms`) lives in `CheckoutFlow`, so a rebuilt form doesn't untick it.
- **Refusals come before the ID check.** The loader calls `getCheckoutEligibility` (block, then
  age from the licence or profile DOB; a missing DOB isn't a refusal). A refusal replaces the
  steps with `CheckoutRefusal` (reason plus text/call/email). It fails open: it only decides what
  the page shows, and `createCheckoutSession` still enforces both. A `createCheckoutSession`
  failure re-asks it, since a licence's DOB can differ from the typed one.
- **Cards only, and every card is saved.** `PAYMENT_METHOD_TYPES` in `db.ts` is `['card']` (Apple Pay / Google Pay are cards). **No Link** (Liam, 2026-10-21). Stripe adds `link` to card intents by itself, and Link brings a "Bank" option. Every `PaymentElement` takes `paymentElementOptions` (`src/lib/stripe-client.ts`, `wallets.link: 'never'`), and Link should be off in each Stripe account's Dashboard too. The e2e sandbox deliberately keeps Link on, so `checkout.spec.ts#expectCardsOnly` fails if the code stops hiding it. The "Other payment options" (Cash App / Affirm / Klarna / Amazon Pay) were removed on 2026-09-25 because the deposit hold and every later charge need a saved card, and Affirm can't be saved at all. Every checkout intent is created with the guest's Stripe Customer and `setup_future_usage: 'off_session'` (`checkoutIntentParams`); `intentForBooking` rebuilds any older intent that lacks either, so no booking can be paid without its card being kept. The checkout consent line in `PaymentStep.tsx` is the guest's authorization for that — change it only together with `/policies/terms`.
- **Every payment method must settle inside `PENDING_HOLD_MS`.** `us_bank_account` (ACH) was removed and must not come back without first changing how a booking holds a car: ACH sits in `processing` for ~4 business days, so the 1-hour hold lapses, the sweep marks the row `expired`, someone else books those dates, and when the debit finally clears the webhook's `payment_intent.succeeded` — which matches on `stripe_payment_intent_id` with no status filter — revives the expired row to `confirmed`. Two paid bookings, one car. (Reviving `expired` rows is correct for a late *card* payment; see below.) ACH can also bounce after the guest has driven off. Anything enabled in the Stripe dashboard is irrelevant unless it is also in that list.
- `src/routes/api/stripe-webhook.ts` is the source of truth for confirming payment: it verifies the Stripe signature against the **raw request body** (must call `request.text()` before any JSON parsing) and flips bookings to `confirmed` on `payment_intent.succeeded` / `charge.succeeded` (handled as a backup path since event ordering isn't guaranteed). `confirmBooking` in `db.ts` is a client-driven fallback that checks the PaymentIntent status directly.
  - **Which statuses a succeeded checkout payment may confirm is `checkoutPaymentEffect`** (`src/lib/booking-status.ts`): `pending`/`expired`/`failed` confirm, `canceled`/`completed` never do. The webhook and `confirmBooking` both use it. **`confirmBooking` had no status filter until 2026-10-07** — it's callable directly, so a guest could cancel inside the free window, keep the full refund, call it with their succeeded intent and get the trip back (hold, welcome email, lockbox code). Any new confirmation path takes the same rule.
  - **Every event is routed first**: a PaymentIntent with `metadata.chargeId` (or a `kind` other than `'trip'`) is a ledger charge and goes to `syncChargeFromIntent`; anything else is a checkout. Before the ledger, a second PaymentIntent on a booking matched no row, returned 500, and would have been retried for three days.
  - `confirmCheckout` **reads the row before updating**: no row → 500 (the insert may not have committed; retry); `canceled`/`completed` → left alone (a refunded trip is never revived); `pending`/`expired`/`failed` → confirmed.
  - **`payment_intent.payment_failed` no longer marks a checkout `failed`.** Stripe fires it for every declined attempt and the guest can retry on the same intent; marking the row failed made the successful retry unconfirmable.
- Stripe Identity (`createIdentitySession` / `finalizeIdentitySession`) handles driver's license verification separately from payment, storing `stripe_identity_session_id` on `profiles` and flipping `identity_verified` via webhook or finalize call.
  - **The session id is stored with the service role.** `profiles_guard_server_columns`
    refuses a non-admin's own write to that column. From 2026-10-08 to 2026-10-28,
    `createIdentitySession` wrote it with the guest's client and ignored the error. For every
    guest the id was never stored, and coming back from Stripe said "Verification session not
    found", unless the webhook had already marked them verified.
  - Admins pass the guard, and the owners' rehearsal accounts are admins, so it never showed
    in rehearsal.
  - The fakes now model the guard: the cookie client is `FakeDb.asUser()`, and its profile
    writes go through the same rule. A test that writes a guarded column through the cookie
    client now fails, as live does.
  - `tests/identity-session.test.ts`. Fixed and verified against the e2e Stripe sandbox, both
    the immediate and the async outcome.
  - **Check every write's `error`.** An ignored one is how this hid. **Driver's licence only** (`IDENTITY_DOCUMENT_TYPES`, Liam 2026-10-13): no ID cards or passports. An unfinished session made under a different rule is replaced, not resumed. Stripe's **sandbox ignores this**: every test verification comes back as Jenny Rosen's passport with the same number, which is also why the licence-match blocking test works there.

### Pending holds — the rule three places have to agree on

A `pending` booking is a **soft hold** on the car, lasting `PENDING_HOLD_MS` (1 hour, defined in the pure `src/lib/availability.ts` so the terms page can state it; `availability.server.ts` re-exports it). A trip **extension** that is being paid for (`pending`, inside the same hour) or waiting on an owner (`requested`) holds its added time the same way — `extensionHoldRows`, read by both of the first two places below. Three places encode that rule and they must not drift, which is exactly the bug they were introduced to fix — the calendar showed a date as open and checkout then refused it, self-healing an hour later so it looked random:

- `assertCarIsAvailable` (`src/lib/availability.server.ts`, shared by checkout and extensions) — the enforcement point. `confirmed` always blocks; `pending` blocks only while live.
- `getBookedDates` — what the calendar greys out. The `get_car_unavailability` RPC returns `confirmed` **only**, so live holds are read separately with the service-role client and tagged `kind: 'booking'`. They're deliberately *not* added to the RPC: it's `SECURITY DEFINER` and public, so it has no viewer to scope against and would leak in-progress checkouts to anonymous callers. The gathering itself lives in `loadUnavailabilityRows`, which `getFeaturedCars` (the homepage's "Available this week" cars) also calls — so a new source of unavailability added there reaches the calendar and the homepage together. Don't give the homepage its own availability query.
- `expire_stale_pending_bookings()` — housekeeping only (see below).

**The cutoff is computed at read time**, so a stale hold stops blocking the car whether or not the sweep has run. Nothing about availability depends on the schedule.

A customer's own live hold is invisible and non-blocking **to them** (`viewerId` on `assertCarIsAvailable`, `.neq('user_id', viewerId)` in `getBookedDates`) and blocking to everyone else. Holding a car against the person trying to book it is never useful — nudge the dates by an hour and your own abandoned row refuses the new range, turnaround buffer included. `confirmed` still blocks unconditionally, including your own.

### Abandoned checkouts are marked, never deleted

`expire_stale_pending_bookings()` (pg_cron, hourly) marks stale `pending` rows `expired`. **Do not change this to a delete**, and don't add new code that deletes a `pending` row.

The webhook confirms payment by matching `stripe_payment_intent_id`, and revives `expired` (and `failed`) rows — only `canceled` and `completed` are left alone. Deleting a row leaves its PaymentIntent live and payable, so a customer who leaves the checkout tab open past the hour and then pays is charged against a booking that no longer exists: the webhook matches nothing, returns 500, Stripe retries ~3 days and gives up. Money captured, no booking, no admin email. Keeping the row means that same late payment flips it to `confirmed` and notifies the admin instead.

For the same reason `getBookingById`'s fallback treats `expired` as revivable alongside `pending`. `canceled`, `failed` and `completed` are not.

`expired` is distinct from `canceled` on purpose — a trip the customer called off and a tab they wandered away from are different events. `getUserBookings` filters `expired` out of the customer's trip list.

`getUserBookings` filters on the stored status only, so it is the one surface that *doesn't* apply the read-time cutoff: between a hold lapsing and the hourly sweep running, the Trips page still lists an abandoned checkout under "Pending Checkouts". Harmless — the car isn't held — but it looks like a bug when you hit the window. Filtering `pending` rows older than `PENDING_HOLD_MS` there would make the page independent of the cron schedule, like everything else.

### Extras (`src/lib/extras.ts`)

Optional add-ons — prepaid refuel, unlimited mileage, a child seat, post-trip cleaning.
**The whole catalogue is one array, `EXTRAS`.** Adding or removing an offering is editing one
entry; nothing else in the codebase enumerates them, because every surface iterates that array.

Pure and isomorphic like `pricing.ts`. Extras are priced **inside `calculateTripPrice`**, not
passed in pre-priced the way `pickupFee` is: a per-day extra needs `billableDays`, which is
computed in there, and pricing them outside would mean a second implementation of the
ceil-of-duration rule. `TripQuoteInput.extraIds` is optional so in-flight requests across a
deploy fall back to no extras — the one value that can never overcharge.

- Extras are **added last and never discounted**, and are **not** in the base the refundable
  premium is a percentage of. That premium buys flexibility on the trip, not on a child seat.
- Each line is **snapshotted** into `price_quote` with its name and unit price, like
  `QuoteDay.price`, so a receipt reprinted after an extra is retired or repriced still shows
  what that guest bought.
- `resolveExtras` canonicalises — unknown ids dropped, duplicates collapsed, `EXTRAS` order.
  That stable order is load-bearing: `createCheckoutSession` compares canonicalised id lists to
  decide whether a pending booking needs re-quoting.
- **Extras are refunded in full on cancellation**, same as the delivery fee — see below.
- **`unlimited-mileage` changes four mileage displays.** `hasUnlimitedMileage(quote)` gates
  `TripSummaryCard`, `TripReceipt`, the guest trip page and `admin/reservation.$bookingId.tsx`,
  where it must also zero `calculateOverage`. Selling unlimited miles and then billing for them
  is the failure this guards.

Chosen on the **checkout payment step**, not the car page — same pattern `bookingRate` set: in
the URL with a `.catch()` fallback, re-resolved server-side, with a snap-back when the server
declines. `initKey` on the checkout page must include the extras, alongside `paymentMode` and
`bookingRate`; leaving an amount input out means the control moves, the summary updates, and
Stripe charges the previous total.

The two resume paths in `createCheckoutSession` differ on purpose: the **dedup path** re-quotes
when the rate *or* the extras changed (it matched on the exact trip range, so `data` provably
describes that row), while the **`bookingId` path** never re-quotes from `data` and returns the
row's own extras for the client to snap back to.

**Extras live in two places, answering two different questions.** This is the one thing to
understand before touching them:

- **`bookings.price_quote.extras`** — the *frozen pricing record*: what was quoted, agreed and
  charged at booking. `refundForCancellation` reads it, and it is never rewritten once a trip
  is paid for. That is what makes a refund describe the money Stripe actually took.
- **`booking_extras`** — *what the trip has now*. Mutable. Every page asking "what extras does
  this trip have?" reads this, including the add-extras form deciding what to hide.

Checkout extras are written to both (`source: 'checkout'`, `charged: true`) by
`syncCheckoutExtras`, which is called after the booking insert **and** after the dedup-path
re-quote — a pending booking can be re-quoted repeatedly before payment, so the rows have to
follow the quote. It's best-effort: `price_quote` remains the authority on what was charged, so
failing a checkout over a mirror table would be the tail wagging the dog.

**Post-booking extras are a request the owners answer — with a hold behind it.**
`/trips/$bookingId/extras` → `requestTripExtras` puts **one card hold per extra** on the saved
card (`holdExtraRequest`: each is answered on its own, and a hold captures only once), then
inserts `source: 'post-booking'`, `status: 'requested'`, `charged: false`, `charge_id` and emails
the owners. A declined hold refuses that extra instead of recording it; a hold the bank wants
the guest to confirm comes back as an `action` the page runs. `decideTripExtra` (admin-only)
flips it to `approved` (hold captured → `charged: true` via the charge's effects) or `declined`
(hold released), and releases its claim if Stripe fails. Only an *approved* row is on the trip.
Rows from before holds existed have no `charge_id` and are still "collect at pickup".

The charge is its own ledger row (below, "Charges after checkout"). It deliberately does not
touch `total_price` or `price_quote` — writing them into `price_quote` is the obvious-looking
shortcut and would make the checkout receipt describe money the checkout never took.

**Owners can skip the request** (Liam, 2026-10-20, decisions-log 83): when a guest asks by
text or call, **Add extras** and **Extend trip** on the reservation page apply the change at
once and charge the saved card off-session. Each dialog shows `OwnerChargeWarning` first.
- Extras go through `addTripExtrasForGuest` (admin-only). It inserts the `booking_extras` row
  as `approved` **before** charging (`chargeExtraForGuest` sets its `charge_id` before Stripe
  is called), so `applyExtraEffects` finds it and the one-per-trip index stops a double charge.
  It works mid-trip and refuses checkout-only extras. A decline leaves the row approved and
  unpaid, and the guest gets the pay link.
- An extension is never a request when `actsAsBusiness` (`booking-status.ts`, an admin on
  someone else's trip). `quoteTripExtension` and `startExtension` both pass it to
  `previewExtension` as `ownerActing`. An owner on their own booking still gets the guest's flow.
- Terms "Extending your trip" and "Extras" say we may do this. Rehearsal: Test 25.

**Requesting is gated on `start_time`, not `end_time`.** Extras are handed over at pickup, so a
request made mid-trip has no moment to be fulfilled in.

**`checkoutOnly: true` on an `ExtraDefinition` keeps it out of post-booking requests entirely.**
Unlimited mileage carries it: that extra is a *billing term*, not an item handed over at pickup,
so requesting it once a trip is priced is a way to erase a mileage bill the guest can already
see coming. `checkoutOnlyExtraIds()` is read by both the request form (to leave them out) and
`requestTripExtras` (to refuse them), so the rule has one definition. Checkout is unaffected —
the full catalogue is offered there.

`decideTripExtra` claims the transition conditionally (`.eq('status', 'requested')`), so a
double-clicked button or two open tabs can't flip an answered request back and forth — the same
pattern as `cancelBooking`.

**Declined rows are kept, and `loadTripExtras` filters them out.** The unique index on
`(booking_id, extra_id)` is partial (`where status <> 'declined'`), so a decline is an answer to
one request rather than a permanent ban — without that, declining a child seat in March makes it
impossible to ask again in April, failing as a raw constraint violation. That index is also the
real guard against duplicates: the form hiding an owned extra and the server filtering it are
both good, but neither survives a retry or two tabs.

**An extra a trip already owns is excluded from that form, and refused by the server.**
`ownedExtraIds(quote)` drives both — `ExtrasSection`'s `exclude` prop hides them, and
`requestTripExtras` filters them out and errors if nothing is left. Asking to add unlimited
mileage to a trip that already has it describes nothing, and acting on it would mean charging
twice for the same thing.

**Both reservation pages must show what a trip bought.** `TripExtrasSection` renders
`price_quote.extras` on the guest trip page and the admin one. Extras were charged, stored and
itemised on the receipt for a while before either page said a word about them, and the only
visible sign was the mileage line reading "Unlimited" — which is how the duplicate-request bug
above went unnoticed.

### Additional drivers

`booking_additional_drivers`, one row per extra driver. The renter types name, email and date
of birth. Same write posture as `reviews`: no policies, service-role writes behind each server
function's own `assertBookingAccess`.

**Every driver verifies their own licence** (Liam, 2026-10-20; `src/lib/driver-invites.server.ts`).
- Adding a driver emails them `/drivers/$token` (`sendDriverInvite`). Only the token's sha256
  is stored (`invite_token_hash`). **Resend invite** rotates it, conditional on the hash it read,
  so the old link dies and two sends racing email one link. Resends inside a minute are refused.
- The driver signs in or signs up (the page is under `_authed`), then accepts. `acceptInvite`:
  - refuses the renter, a blocked account, a closed trip and an under-age account;
  - claims with `.is('user_id', null)`, so two accounts can't both win.
- Then the driver runs the ordinary `IdentityStep` on their own account (it now takes a
  `returnPath`). Licence-match blocking and the CRM copy therefore work for drivers unchanged.
- **Status is never stored.** `driverStatus` (pure) works it out on each load from the accepting
  account: `invited` → `needs-licence` → `verified`, or `too-young` / `blocked`.
  `withDriverStatuses` feeds both trip pages.
- `user_id` is a **plain uuid, no FK to profiles**, for the PGRST201 reason.
- The rental agreement for drivers is still to come.

Pages use `TripDriver` from `src/lib/additional-drivers.ts`, not the generated Row type — it
leaves out `created_by` and `user_id`, which no page displays. Same reasoning as
`BOOKING_PROFILE_COLUMNS`.

`removeAdditionalDriver` and `resendDriverInvite` read the row to find its booking *before*
authorizing, because a driver id alone must not be enough to act on another guest's trip.

**Minimum age: `MIN_DRIVER_AGE_YEARS` (25), for the renter and every driver** (Liam,
2026-10-20).
- It's measured on the trip start's date **at the lot** (`ageOnTripStart` via
  `businessDateKey`). An 11 PM pickup is the next day in UTC.
- `assertMeetsMinimumAge` (`eligibility.server.ts`) runs in `createCheckoutSession` before
  both resume paths, and again on the bookingId path with the row's own start.
- It uses the verified licence DOB (`customer_identities.dob`) when we kept one, otherwise
  the profile's. Like blocks, it's **never on a confirmation path or pay link**.
- `DriverInfoStep` shows the same refusal before the ID step.
- Test fixtures give every account an adult `date_of_birth`. A new account in a checkout test
  needs one too.

### Vehicle swaps (`src/lib/vehicle-swap.server.ts`, `src/lib/vehicle-swap.ts`)

An admin moves a trip onto another car from the reservation page's **Swap vehicle** button
(`SwapVehicleModal`). `getSwapCandidates` / `swapBookingVehicle` in `db.ts` are thin
`requireAdmin` wrappers. The rules (decided 2026-10-06, `ImportantFiles/decisions-log.md` 36–40):

- **Confirmed trips only, and only before `start_time`.** The server re-checks both inside the
  claim (`.eq('car_id', from).eq('status','confirmed').gt('start_time', now)`), so a double click
  or a second tab can't swap twice.
- **Eligible = `is_available` and passes `assertCarIsAvailable`**, the same check checkout uses.
  That covers trips, live holds, Turo trips, blocked dates and the `TURNAROUND_HOURS` buffer.
  The range runs to the *effective* end, including this booking's open extension request,
  because that hold follows `bookings.car_id`. Like checkout this is check-then-write; a checkout
  for the target car in the same instant isn't locked out.
- **The original car is always shown, at the top** (`findSwapCandidates` → `original`), once a
  trip has left it. When it can't be picked it is greyed out with the reason, instead of
  silently missing like other busy cars. Its absence was reported as a "can't swap back" bug
  when the real cause was another booking holding it.
- **Only `bookings.car_id` moves.** Deposit, extras, drivers, media, extension holds and the
  calendar all hang off the booking. **The price is not changed** (no charge, no refund,
  `price_quote` untouched).
- **The per-mile rate stays the quoted car's.** `getBookingById` / `getTripForGuest` attach
  `vehicle_swaps` and `pricing_car` (the first swap's `from_car_id`) via `withVehicleSwaps`, and
  `buildReceipt` prices mileage off `pricing_car ?? car`. Any new mileage display must do the
  same.
- **`booking_vehicle_swaps` has no FK to `cars` (or `profiles`)** on purpose. A table with FKs
  to both `bookings` and `cars` risks making every `cars(...)` embed from `bookings` ambiguous
  (`PGRST201`), the trap that took production down over `deposit_waived_by`. Cars are fetched
  separately. RLS on, no policies, service role only.
- **The guest email** (`src/lib/swap-email.ts`) carries the reason and the *new* car's lockbox code
  through `guestLockboxCode`, saying it replaces any earlier one. A same-day trip's welcome email
  already gave out the old car's code. The "hold placed" email reads `car_id` when it sends, so a
  later code is the new car's. The email is sent after the swap commits and never fails it:
  `{ emailSent: false }` tells the admin to contact the guest.
- `TripVehicleSwapSection` (shared, `voice` prop) lists the swaps and reasons on both trip pages.
  `/policies/terms` ("If we change your car") states the rules to customers.

### Guest messages (`src/lib/trip-messages.ts`, `welcome-email.ts`, `trip-message-email.ts`)

A guest gets three messages per trip, all in the owners' wording (2026-10-19):
- **pickup instructions** when payment clears (the welcome email);
- **return instructions** once 3/4 of the trip has gone by;
- **a thank-you asking for a review** once the trip is `completed`.

`trip-messages.ts` is pure and isomorphic and is the **single source of the text**. The emails
build from it, and the trip page's Messages section (`TripMessages`, both trip pages) shows each
message once it's been sent, dated. The two cannot drift.

The car page's **"How pickup works"** block is `pickupPreview(kind)`, in the same file, beside
the pickup message it summarises (2026-10-20). It covers home, airport and delivery, and
returns null for the hotel and light rail until Liam signs off those drafts.
`tests/trip-messages.test.ts` checks each fact it repeats (which ramp for which terminal, the
lockbox, "the day before") against the email. **Change a pickup message → check its preview.**
Next to it, **"Your hosts"** shows `HOSTS` from `business.ts` ("Jed & Nick", as the owners
sign their messages), `public/owners-thumb.jpg` (an 11KB crop of `owners.jpg`) and a text link
to `CONTACT_SMS_HREF`.

- **Which text depends on the pickup**, through `pickupMessageKind(bookings.pickup_location)`:
  - the home-base address or `'Home base'` is home;
  - a `PICKUP_LOCATIONS` `bookingLabel` is airport, hotel or transit;
  - anything else is delivery.
  The booking stores only that string, so **renaming a location's `bookingLabel` moves its
  older bookings onto the delivery messages**.
- Liam supplied home, airport and delivery pickup; home and airport return; and the thank-you.
  Hotel and light-rail pickup and return, and the delivery return ("we'll reach out to arrange
  collecting it"), were drafted to match and are waiting on his review.
- **No message mentions Turo** (Liam's rule, enforced by `tests/trip-messages.test.ts`).
  "Tell your host on Turo" became reply/text `CONTACT_PHONE`, and "Turo reviews" became a
  review on the trip page.
- The templates' hard-coded "2034" is the car's own code through `guestLockboxCode`.
  `prepaid-refuel` swaps "return at the same fuel level" for "you prepaid for fuel".
- **Return and thank-you are sent by the payments sweep** (steps 7–8, `tripMessageDue`). Each is
  claimed on its own column, `return_notified_at` / `post_trip_notified_at`
  (`20261019120000_trip_messages.sql`), the same way as `guest_notified_at`.
  - The return message is due at `RETURN_MESSAGE_AT_FRACTION` of the trip, on the
    *current* end, so an extension moves it. It is never sent after the end.
  - The thank-you waits for `auto_complete_bookings` and is skipped
    `POST_TRIP_MESSAGE_WINDOW_DAYS` after the end. The migration marks every trip completed
    before it as already thanked.
  - **Until the `payments-sweep` pg_cron job is scheduled, neither goes out automatically.**
- Preview any of them on a real booking from the Booked tab's "Send test email" select. Guest
  templates go to that booking's guest.

`notifyGuestBookingConfirmed` mirrors `notifyAdminBookingConfirmed` exactly, claiming on
`bookings.guest_notified_at`. **There are four confirmation paths** — both webhook events,
`confirmBooking`, and the revival branch in `getTripForGuest` that confirms a booking whose
webhook never arrived. **Since 2026-10-07 all four call `confirmPaidCheckout`**
(`src/lib/payments.server.ts`), which applies `checkoutPaymentEffect`, re-checks the dates of
a payment that arrived after its hold lapsed (refunding it — `canceled_by: 'system'` — if
they were taken), moves the row, and then calls `onBookingConfirmed`, which records the saved
card, places the deposit hold if the trip starts within a day, then sends both emails — in
that order, so a same-day trip's welcome email can carry the lockbox code. A fifth path must
call `confirmPaidCheckout` too; never update the status or call the notify functions directly.

**The lockbox code is withheld from a guest until the trip's deposit hold is in place** (or an
owner waived it) — `guestLockboxCode` in `src/lib/lockbox.server.ts` is the only way a guest
gets it: the trip page, `getTripLockboxCode` (callable directly, so it gates non-admins too)
and the welcome email all go through it. Owners always see the code. A trip booked more than
a day out gets a welcome email *without* the code; the "hold placed" email carries it.

The **lockbox code lives in `car_secrets`, not on `cars`** — `cars` is readable by `anon` with
`GRANT ALL`, so a column there would publish every car's door code with the anon key. A
column-level `REVOKE` does not fix that (a table-level grant isn't narrowed by one). The table
has no policies at all and is granted only to `service_role`; `getTripForGuest` reads it fresh
each load, so a rotated code is right on the page even when the emailed one has gone stale.

**Codes are set on each car's Vehicles page** (`setVehicleLockboxCode`, since 2026-10-13; before
that they were inserted by hand). A car with no code is silent: `trip-messages.ts` drops the
code sentences entirely rather than printing "null", so the email and trip page simply say the
code will follow. If a guest reports not getting a code, check the car's Vehicles page (or for a
`car_secrets` row) before debugging anything else. `car_secrets.vin` holds each car's VIN,
entered by Liam in Supabase. The car's Vehicles page shows it read-only with an NHTSA recall
link; there is deliberately no way to edit it on the site.

Rotating a code takes effect on the trip page immediately. **The emailed copy
goes stale** — the "hold placed" email goes out about a day before pickup, which narrows that
window but doesn't close it.

### Money is a legal record, not just an implementation detail

**Every payment behaviour must be written down here and stated on a customer-facing
page, in the same change that implements it.** What is charged, when, on whose
consent, and what is refundable. The terms and policy pages are what a customer will
hold the business to, so a charge that exists only in code — with no written statement
of when it applies — is a promise nobody can check.

This covers the checkout charge, extras, trip extensions, damage billing, deposits and
holds, refunds and cancellation fees. It is the general form of the cancellation-policy
rule below.

**Never invent a price, fee or offering.** If a number or a rule didn't come from the
owners, it doesn't go in the product — ask, or leave an obvious placeholder. A
plausible invented detail is worse than a visible gap because nobody questions it.

**Every money or Stripe change ships with its tests, in the same piece of work** — Liam's rule
(2026-10-07): "imperative, especially when dealing with money and Stripe". A check in a
`scripts/verify-*.ts` suite when the rule is pure, and a numbered Do/Expect test in
`ImportantFiles/go-live-checklist.md` when it needs Stripe. Ask of every change: what if it
runs on the **wrong status**, runs **twice**, **two callers race**, or the server **dies
halfway**? Every bug in `ImportantFiles/pre-launch-audit.md` was one of those, in status-handling
glue around pure rules that were themselves tested. **Put a status decision in one pure
function** (`cancelDecisionFor`, `ledgerActionOnCancel`, `checkoutPaymentEffect`,
`depositHoldBelongs`) and test it against `Constants.public.Enums.booking_status` from the
generated types, so a new status fails the suite until someone decides how it's handled.

**The written record is `ImportantFiles/*.md`** (README, payments-overview, deposit,
extensions, charges-and-invoicing, cancellation-and-refunds, tax, tax-todo, decisions-log,
go-live-checklist, pre-launch-audit). `pre-launch-audit.md` lists every money/status function
checked on 2026-10-07, what was fixed, and five open items waiting on Liam (A–E; A is a
possible double booking from a late payment on an expired hold). Any money change updates the matching document and adds a dated row to
`decisions-log.md` (Decided vs **Proposed**, i.e. filled in to cover a gap). Documents refer to
code as `` `path#Symbol` `` (never line numbers) and tag numbers as
`<!-- const:NAME -->…<!-- /const -->`; `scripts/verify-policy-docs.ts` fails if either drifts
from the code. Run it after touching any payment constant. `ImportantFiles/` is committed
(unlike the git-ignored `ClaudeFiles/`), so these documents are versioned with the code.

**What exists today, precisely** (since 2026-09-27; full detail in those documents):

- The checkout charge, for `quote.total` (tax included), saves the card to the guest's Stripe
  Customer. The guest's consent is the checkout agreement line.
- **Bookings made before card saving have no card on file and can never be charged again** —
  `setup_future_usage` can only be set on the original payment. (Only sandbox bookings.)
- Every charge after checkout is **one row in `booking_charges`** with its own PaymentIntent —
  *one booking, many charges*. **`price_quote` and the checkout receipt are never rewritten**;
  later charges are listed below it (`AdditionalReceipts`). A receipt records a transaction,
  and a disputed charge turns on being able to say what was charged when.

### Charges after checkout (`src/lib/payments.server.ts`, `src/lib/payments.ts`)

`payments.server.ts` holds the rules (plain server-only exports); `payments.ts` holds thin
`createServerFn` wrappers that each authorize first. Shared helpers moved out of `db.ts` for the
same bundling reason as `turo-sync.server.ts`: `access.server.ts` (`getServiceRoleClient`,
`assertBookingAccess`, `requireAdmin`), `availability.server.ts` (`assertCarIsAvailable`,
`PENDING_HOLD_MS`), `lockbox.server.ts`. **Never re-export a `.server.ts` function from a file
browser pages import** — type-only imports are fine.

- **The ledger row is inserted before its PaymentIntent**, which carries
  `metadata.{kind, bookingId, chargeId}`, so the webhook always finds its row.
  `syncChargeFromIntent` is the only place a row's status moves (forward only; settled rows
  never change) and `applyChargeEffects` the only place a change has consequences — the webhook,
  the sweep and the page all behave identically. Every Stripe call carries a per-row
  idempotency key (`charge_<id>`, `capture_<id>`, `refund_<id>_<refundedCents>_<cents>`).
- **Deposit** (`ensureDepositHold`): `DEPOSIT_AMOUNT` in `src/lib/deposit.ts` (the one place the
  figure lives), off-session manual-capture PI, placed `DEPOSIT_PLACE_BEFORE_HOURS` before
  pickup — never earlier, because a
  hold lasts ~7 days. At most one attempt in flight per booking
  (`booking_charges_one_deposit_in_flight`). Renewed new-hold-first before `capture_before`,
  released `DEPOSIT_RELEASE_AFTER_HOURS` (48 since 2026-10-13, was 72) after the trip unless
  `keep_holding`. That's the *latest* release: the owners normally press Release after
  inspecting the car, often the same day, and customer copy says "once we've inspected the
  car, no later than 48 hours after return". **Keep holding** (`setDepositKeepHolding`)
  emails the guest, because the terms promise it; the switch is a conditional update so a
  double click sends once. Capture is partial-allowed, once only.
- **Extensions** (`startExtension`, pricing in `src/lib/extension.ts`): automatic if free,
  a held request inside `EXTENSION_REQUEST_CUTOFF_MINUTES` of the end (never when an owner
  extends a guest's trip), refused if any added time is taken. The `booking_extensions` row is inserted before charging so the time is held;
  `bookings.end_time` only moves in `confirmExtension`, conditional on the end not having moved.
- **Extended authorization is on (`EXTENDED_AUTHORIZATION_ENABLED`, since 2026-10-15)**,
  Stripe support having approved it on blended pricing. Deposit holds only; nothing else asks.
  Keep it a switch: `request_extended_authorization: 'if_available'` does *not* fall back on
  an account without the feature. Stripe rejects the whole request ("This account is not
  eligible for the requested card features"), which failed every hold in the 2026-09-29
  rehearsal. **`extended_authorization.status: 'disabled'` on a hold is normal**: Visa, Amex
  and Discover extend only for car rental and similar categories. Live is MCC 7512, but the
  **sandbox is 5734**, so in the sandbox only Mastercard gets 30 days. Nothing reads the
  status. Renewal goes by `capture_before`, which is right either way.
- **Only a `StripeCardError` is the guest's problem.** `chargeSavedCard` treats any other Stripe
  error as ours: it cancels the intent, closes the row as `failed` with "Stripe refused the
  request", alerts the owners and gives the guest a neutral message. It never runs the
  guest-facing decline emails for it.
- **Owner charges** (`createAdjustmentCharge`): off-session; a decline or 3DS leaves the row
  `requires_payment` and emails the guest `/trips/$bookingId/pay/$chargeId`. This is our
  equivalent of Turo's host "Invoices", so there's no separate invoice feature. The guest trip
  page's "Invoices" section was removed (2026-10-20) because it only opened the receipt.
  **Smoking and Excess pet hair have a `defaultAmount`** (`SMOKING_FEE_MINIMUM` /
  `PET_HAIR_FEE_MINIMUM`, the "at least $250" in the terms). It only pre-fills the form.
  **Owners have complete freedom over what they charge** (Liam, 2026-10-20). A floor was built
  and removed at his request: never refuse an owner's amount, and don't add limits on owner
  actions he didn't ask for. **A category is taxed by its `taxKey`, not its id** (`chargeCategoryTaxKey`).
  Both fees are taxed as `cleaning`, and the server used to pass the id. **They open at
  pickup**: `ownerChargeBlockedReason` (`charges.ts`) adds a start-time rule on top of
  `ownerChargeAllowed`'s status rule, and the reservation page shows its reason in place of
  the button. **The trip card's charge buttons open that same dialog**: "Charge guest"
  mid-trip and "Charge for incidentals" once it has ended. It's one instance, through
  `TripChargesSection`'s `charging`/`onChargingChange`, never a second form. Until
  2026-10-20 the ended-trip button only scrolled down to "Charge guest". **The deposit hold and saved-card charges are independent.** The card is
  chargeable from checkout on, and the hold only guarantees funds for damage. Before
  2026-10-07, Charge guest worked days before a trip (on a trip with no hold yet), which
  looked like a deposit bug but was this missing rule.
- **`TripDepositSection` is shared, so its copy goes through `voice`.** It used to tell the
  owner about "your Visa card" and "after you return the car".
- **The payments sweep** (`runPaymentsSweep`, `/api/cron/payments`, every 15 min via pg_cron):
  places, retries, renews and releases holds, and expires abandoned extension payments.
- An extended trip's mileage allowance and receipt billable days come from its *current* times
  (`billableDaysFor` in `receipt.ts` takes the larger), so overage isn't billed on paid-for days.
- **`syncChargeFromIntent` treats a row's first sync as a change** even when the status didn't
  move (`requires_payment` → `requires_payment`). Without that, a declined owner charge never
  sent the guest its pay link.
- **On-session vs off-session is decided by who is present, not who is an admin.**
  `startExtension` takes `callerIsAdmin` and treats the guest as present unless an admin is
  extending *someone else's* trip. An admin extending their own booking was charged
  off-session, so 3D Secure failed instead of prompting.
- **Totals include later charges.** The guest's "Total paid" / "Total cost" and the admin's
  "Total Earnings" are the checkout plus `paidAfterCheckout(charges + deposit history)` (net of
  refunds, a kept deposit included); earnings also subtract the checkout's own refund. The
  receipt itself is unchanged — later charges stay below it.
- **Refunds are announced.** An owner refund (`refundCharge` with `notify`) emails the guest
  (without the owner's note) and the owners, and shows a Refunded badge. Cancellation refunds
  are covered by the cancellation email instead, which — like the cancel dialog — leads with the
  combined total (trip + later charges) and then splits it, since the statement shows separate
  refunds. Owners' copy states the trip outcome first.
- **A cancelled or completed trip isn't owed a deposit hold.** `depositStateFor` returns `done`
  for any status other than confirmed/pending — checked *after* the held check, so a completed
  trip whose hold is still on for the inspection window still reads `held`. Before this, a
  trip cancelled inside the hold window told the guest "we couldn't place your hold".
- **A hold that lands on a trip that isn't confirmed or completed is released on the spot**,
  silently (`applyDepositEffects`, rule `depositHoldBelongs`). The sweep or the trip page can
  start placing a hold in the same instant a trip is cancelled; without this it stayed on the
  card and the guest got "your hold is placed" for a cancelled trip.
- **`decideExtension` refuses to approve unless the trip is still `confirmed`.** The hourly
  `auto_complete_bookings` closes a trip at its end even with a last-hour request open, and
  `confirmExtension` only moves a confirmed trip's end, so approving captured the money and
  then only alerted. Decline and bill the extra time as an adjustment.

### Testing payments locally (`ImportantFiles/go-live-checklist.md`, step 1)

**Untested payment code is never deployed** — Liam's rule. Test against the sandbox on his dev
server (`:5173`) with `stripe listen --forward-to localhost:5173/api/stripe-webhook`, which
prints the same `whsec_…` already in local `.env` (Railway's differs; that's correct).
**Disable the sandbox's rentbluefin.com event destination while testing**: laptop and Railway
share one database, so the deployed old code would act on test bookings too. Re-enable it
afterwards. Real emails go out during tests. Timestamps in Supabase display in UTC (5 hours
ahead of Central). Test cards: `4242…` normal; `4000 0027 6000 3184` always asks for 3D
Secure; `4000 0000 0000 0341` attaches but declines later, so it **can't complete a checkout**
— book with 4242, then switch the trip's card to 0341 to test declines. Sweep:
`curl -X POST -H "Authorization: Bearer YOUR_CRON_SECRET" localhost:5173/api/cron/payments`.
In instructions for Liam, write placeholders as `YOUR_CRON_SECRET`, not `<CRON_SECRET>`.

### Cancellation & refunds — the policy page is part of the code

`src/lib/cancellation-policy.ts` owns the refund rules (modelled on Turo's published policy, `ClaudeFiles/turocancellationpolicy.pdf`). It is pure and isomorphic like `pricing.ts`, because the cancel dialog quotes the guest a figure and `cancelBooking` re-derives it server-side — two implementations would eventually disagree, and the failure mode is showing a customer one refund and paying another. **Never accept a refund amount from the client.**

**When cancellation behavior changes, update `src/routes/policies/cancellation.tsx` in the same change.** That page is linked from checkout, so it is the terms customers agreed to; drift isn't cosmetic, it's a promise the code won't keep. The same goes for the other three surfaces that state the rules: `BookingRateSection.tsx`, `BookingRateInfoModal.tsx`, and the policy line on `admin/reservation.$bookingId.tsx`. Interpolate every number from the constants rather than typing it as prose.

Two rules that are easy to get wrong and have both already caused bugs:

- **The two rates measure their free window from opposite ends** — non-refundable runs 24h from *booking*, refundable runs 24h before *trip start*. They cross on any booking made under ~48h ahead, which let a non-refundable guest out-refund the one who paid `REFUNDABLE_SURCHARGE` for flexibility. `effectiveFreeCancellationDeadline` caps non-refundable by the refundable deadline to prevent it. Don't "simplify" that cap away.
- **A rule stated without a rate qualifier is probably wrong.** The policy page once claimed "cancel at least 24 hours before trip start" as a general full-refund rule; that's the refundable rule only, and a non-refundable guest reading it would expect money they don't get.

`tests/cancellation.test.ts` runs the real cancellation end to end (every status, guest and owner, every kind of later charge, a refund Stripe refuses, double cancels, crash recovery, preview = refund); see Commands. `scripts/verify-cancellation-policy.ts` (`node --experimental-strip-types scripts/verify-cancellation-policy.ts`) is the standing suite for the pure rules — an invariant sweep over 290 lead-time × cancel-time combinations asserting refundable is never worse than non-refundable, the later-charges rules, which booking statuses can be cancelled (`cancelDecisionFor`), and what a cancellation does to every charge kind × status (`ledgerActionOnCancel`). Run it after touching the deadline logic or the ledger settlement (`npm test` runs it too). It's a plain script that exits non-zero. Its siblings: `verify-booking-status.ts`, `verify-extension-pricing.ts`, `verify-tax.ts`, `verify-pickup-pricing.ts`, `verify-owner-charges.ts`, `verify-policy-docs.ts`. Modules they reach must import with explicit `.ts` extensions (`node --experimental-strip-types` resolves specifiers literally).

**Charges made after booking follow the trip's outcome** (`laterChargeRefund`): an extension is
refunded in full on `full`, not at all on `none`, and on `partial` minus its own refundable
premium (the one-day fee is taken once, on the trip); a later extra follows the checkout-extras
rule. `cancelBooking` computes the checkout refund against the **originally booked** end
(`originalEndTime`), then `settleLedgerOnCancellation` refunds later charges, releases deposit
and request holds, and leaves owner charges alone; it never throws and emails the owners about
anything it couldn't settle. `previewCancellation` returns `laterRefund` from the same function.
A partial refund also returns tax in proportion to the pre-tax amount refunded.

`cancelBooking` claims the status transition *before* refunding and releases the claim if Stripe fails, so a refund can never succeed against a row that stayed `confirmed`. The refund carries `idempotencyKey: refund_<bookingId>`, so a retry returns the same refund rather than making a second one.

**Everything after the claim is `completeCancellation`** (`payments.server.ts`): the policy
outcome recomputed as of `canceled_at`, the checkout refund (counting what Stripe already
refunded on the payment, so it never refunds twice), `settleLedgerOnCancellation`, the emails.
It throws only `CheckoutRefundError`, before money moves — which is why `cancelBooking` can
always release the claim on a throw. **The payments sweep (step 6) runs the same function** for
any `canceled` row with `cancel_notified_at` null, 10 minutes to 7 days after `canceled_at`, so
a crash between claim and refund no longer leaves a guest unpaid. That makes `canceled` mean
"a paid trip was called off", always: the webhook's `payment_intent.canceled` now marks a
pending row `expired`, and `completeCancellation` closes (marks notified, no emails) any
cancelled row whose payment never succeeded.

**Extras are refunded in full**, alongside the delivery fee and for the same reason: a prepaid
tank, a child seat and a cleaning are all services rendered *during* a trip, so a trip that
never happens bought none of them. They're also excluded from the day rate the cancellation fee
is a fraction of — that fee is a fraction of the *trip*, and letting it eat the extras would
quietly undo the decision to refund them.

**Cancelling a `pending` hold is not cancelling a trip.** A hold was never charged, so
`cancelBooking` skips the refund computation entirely, marks the row **`expired`** rather than
`canceled` (so `getUserBookings` filters it out of the guest's list instead of showing a trip
that never was), and **sends no email to either side**. Sending "your trip was cancelled" for a
checkout somebody wandered away from was the bug this fixes. The PaymentIntent is still
cancelled and the row is still never deleted.

The claim is `.eq('status', existing.status)`, not `.in([...])`. Just as strong, but it pins the
branch to the status actually read — with `.in`, a row flipping `pending → confirmed` between
the read and the claim got cancelled down the *pending* path: no refund, no emails, money kept.

**"Cancelled by the business" is decided by whose booking it is, not by `is_admin`**
(`cancelsAsBusiness`, used by `cancelBooking` and `previewCancellation`). An owner cancelling
their *own* booking gets the guest's terms and `canceled_by: 'guest'`. Until 2026-10-08 any
admin got the full "we cancelled" refund, which made every rehearsal run from Liam's own
(admin) account look like a full refund — the same mistake `startExtension` had with
on-session charging. **Liam's usual test account is an admin**, so when a rehearsal result
looks too generous, check `canceled_by` and who owns the booking first.

**`cancelBooking` refuses anything but `pending` and `confirmed`** (returns `alreadyCanceled` for
`canceled`/`expired`/`failed`, throws for `completed`; the rule is `cancelDecisionFor` in
`cancellation-policy.ts`). Before 2026-10-06 it didn't check: the
claim is pinned to the status it read, so cancelling an already-`canceled` trip re-ran the
refund, and once the 24-hour idempotency key had lapsed Stripe refused it and `releaseClaim`
put the row back to **`confirmed`**, reviving a refunded trip onto the calendar. The admin page
still showed Cancel Trip on cancelled future trips at the time.

**What a page calls a trip comes from `tripPhase` (`src/lib/booking-status.ts`), never from
`status` or the clock alone.** A trip stays `confirmed` after it ends until the hourly job
marks it `completed` (up to an hour; 48 with an extension request open), so status alone says
"booked" for a finished trip and the clock alone says "upcoming" for a cancelled one. In rehearsal
Test 18 the guest page, the owner page and the owner's trip list each disagreed about the same
ended trip. The guest page, the owner page and `TripCard` use it; a new page showing a trip's
state must too. `TRIP_PHASE_LABEL` is the wording ("Completed" from the moment a trip ends).

**The admin reservation page branches on status before the clock.** Its right-hand card used
to branch on time alone, so a trip cancelled before its start counted down to pickup and kept
its Cancel button. Cancelled trips now show who cancelled, when, the refund and the reason.
The owner's cancel is `src/components/admin/CancelTripModal.tsx` (on `ModalShell`): it quotes
the refund from `previewCancellation` and takes an optional reason. **An owner's reason is
emailed to the guest** ("Why we cancelled"); a guest's reason goes only to the owners. Both
emails read `canceled_by`: the owners' copy used to say the guest cancelled even when we did.
If the trip stopped being confirmed after the page loaded (another tab, the guest), the
dialog says so instead of quoting a refund.

**What a cancellation does to each ledger row is `ledgerActionOnCancel`** — release a deposit
hold, abandon anything unfinished (an extra/extension hold, or a deposit **still waiting on 3D
Secure**, which used to be left payable), refund paid extensions/extras, leave owner charges.
**`abandonUnfinishedCharge` only closes a row once Stripe confirms the intent is cancelled.**
The old code swallowed the cancel's error and closed the row anyway; a closed row never moves
again (`syncChargeFromIntent` ignores settled rows), so a payment that then landed had no
record. `abandonCharge` (stale deposit attempts, the sweep's abandoned extension payments)
follows the same rule but records what Stripe says instead, and `ensureDepositHold` returns
`held` rather than placing a second hold on top of an attempt that went through.

`CancelTripDialog` only ever sees confirmed trips now. It exists to quote a refund, and a hold
has none — discarding a pending checkout gets a plain inline confirm on its card on the Trips
page instead. **Cancelling a confirmed trip lives on the guest trip page**, not on the Trips
list card, which is what let that card become a plain `<Link>` instead of an overlay-anchor wrapper.

### Pricing rules (`src/lib/pricing.ts#dailyPrice`, `pricing-rules.ts`, `pricing-rules.server.ts`)

Built 2026-10-13; the written record is `ImportantFiles/pricing-rules.md`. A day's price is:
a price typed on the calendar (`car_price_overrides`) **wins outright**; otherwise
`round(base × busy-or-slow × weekend)` to **whole dollars**. Multipliers multiply. The
multipliers and weekend days are in `pricing_settings` (one row), the busy/slow date ranges in
`pricing_periods` (inclusive, never overlapping: an exclusion constraint). Owners edit them at
**/admin/pricing** (Vehicles → Pricing in the nav). A day no rule touches is exactly `price_per_day`, cents and all.

- **`pricingRules` is a required input to `calculateTripPrice` and `calculateExtensionPrice`.**
  That's on purpose: a caller that forgot would charge base price on busy days. Pass
  `NO_PRICING_RULES` only where it's meant (tests, scripts, the reservation page's fallback for
  rows with no `price_quote`).
- **Every price path loads the same rules**: car page and checkout loaders via
  `getPricingRules()` (public server fn), the server via `loadPricingRules()` (fails closed if
  the row is missing), the admin calendar cells and `SelectionPanel`'s "+$10" via one
  `priceForCell` in `CalendarGrid`. A new place that shows or charges a day's price must use
  `dailyPrice` with the rules too, or the guest sees one total and Stripe takes another.
- `QuoteDay.adjustments` (only present when a rule applied, so `NO_PRICING_RULES` output is
  byte-identical to before) feeds the "Weekend" / "Busy period" labels in `PriceBreakdown`,
  `TripReceipt` and checkout's "Includes … prices" note.
- **The per-mile rate is frozen at checkout** (`price_quote.mileageRate`, read by
  `receipt.ts#mileageRateFor`). Before this it was recomputed from the car's *current*
  `price_per_day`/`distance_fee`, so editing either re-rated every booked trip, while the terms
  promised "the rate shown when you booked". Any new mileage display reads it through
  `mileageRateFor` (or `buildReceipt`).
- The fakes seed neutral rules in `world()`; `setPricingRules()` turns them on for a test.

### Vehicles admin (`src/lib/vehicles.ts`, `fleet-view.ts`, `/admin/vehicles`)

Built 2026-10-13. `/admin/vehicles` lists every car (listed or not), Turo-style cards or a
table, with search and Trip status / Listing status filters in the URL.
`/admin/vehicles/$carId` covers:
- the listing switch;
- base price and per-mile fee, with a preview at the pricing rules;
- the lockbox code;
- the VIN, read-only, with an NHTSA recall link;
- every Bluefin and Turo trip, filterable by source, showing Bluefin trips only by default;
- a change log.

**Trip counts are lifetime, Turo + Bluefin** (`fleet-view.ts#tripCount`, Liam 2026-10-14):
- Liam enters each car's Turo count once in Supabase, as `cars.turo_trip_count` plus
  `turo_trip_count_at` (both or neither: a check constraint).
- The count is that number, plus the `turo_bookings` rows that end after
  `turo_trip_count_at` (and by now), plus completed Bluefin trips.
- With no Turo count entered, it's Bluefin trips only.

The count depends on the Turo sync catching every trip. After a sync outage, press "Sync Turo
(last 30 days)" or trips go missing from the count too. Shown as "n trips", never broken down
on the card; the car's page shows the breakdown.

**The search box (`FleetSearchField`) keeps its text locally and writes the URL after a 200ms
pause.** When it was bound straight to the URL, every keystroke navigated and re-rendered the
whole calendar before the character appeared, and fast typing dropped letters. The loaders
don't re-run on a search-only change (TanStack only reloads a route on enter), so the lag was
rendering, not fetching.

Each server function calls `requireAdmin()` and logs to `admin_changes` (no FK to `cars`, like
`booking_vehicle_swaps`). A lockbox change is logged without the code.

- **Unlisting** (`setVehicleListed`, conditional on the current value): new checkouts are
  refused by `assertCarIsListed`, called in `createCheckoutSession` **before both resume
  paths**, and in the bookingId path again for that row's own car. Open checkouts on the car
  are released (`releaseOpenCheckouts({ carId })`). Confirmed trips, extensions, pay links and
  swaps are untouched. The car page stays up, with a notice in place of the widget and
  `noindex`, and the checkout loader redirects to it. **`is_available = null` means listed**
  (`listingStatusOf`), as it always has.
- `getCars` is the public fleet (listed only). The admin calendar uses `getAdminCars` (all),
  and its toolbar filters default to Listed.
- **Calendar toolbar** (`CalendarToolbar` → `FleetFilters` → `FilterPopover`):
  - Filters are in the URL: `q`, `sort`, `status`, `cars`. A missing `status` means "listed";
    an empty array means all.
  - The sorts and "booked days in the next 30" come from `fleet-view.ts`. Booked days use the
    billing rule (24h rounded up from pickup), Bluefin and Turo together, overlaps counted once.
  - `CalendarGrid` drops selected cells of cars a filter hides.
- Route files mustn't export anything but `Route` (code-splitting), which is why
  `ListingBadge`/`vehicleStatusText` live in `components/admin/VehicleStatus.tsx`.
- Tests: `tests/vehicles.test.ts`, `tests/pricing-rules.test.ts`, `tests/fleet-view.test.ts`,
  every guard mutation-checked.

### Customer CRM and blocking (`src/lib/crm.ts`, `blocks.ts`, `blocks.server.ts`, `identity.server.ts`)

`/admin/customers` lists every account (search, filters, sort, CSV export) and
`/admin/customers/$userId` is one customer: licence, contact, trips, money, reviews, notes,
tags, block history. `/admin/user/$userId` now redirects there. Built 2026-10-12. Server
functions are in `crm.ts`, and each calls `requireAdmin()` first.

- **The licence is copied when verification succeeds, because Stripe won't give it to us
  later.** Stripe returns the licence number, DOB, expiry and photos only to a *restricted* key
  (`STRIPE_IDENTITY_RESTRICTED_KEY`, `rk_…`) and only for **48 hours** after verification.
  Reading them later needs an IP-restricted key, and Railway has fixed outgoing IPs only on Pro.
  `recordVerifiedIdentity` runs from the webhook (`identity.verification_session.verified`,
  which answers 500 on failure so Stripe retries inside the window) and from
  `finalizeIdentitySession`. It upserts `customer_identities`. **The sensitive columns are
  only written by a read that got them**, so a refresh after 48 hours never nulls them.
  Photos are never copied: the CRM shows 30-second FileLinks inside 48 hours, then links to the
  Stripe Dashboard. Without the key, verification still works but no licence number is kept.
  Guests verified before 2026-10-12 have none; an owner can type it in from the Dashboard
  (`setCustomerLicenseNumber`).
- **CRM data is never on `profiles`.** `customer_identities`, `customer_blocks`,
  `customer_notes` and `customer_tags` are service-role only, with no policies. A guest
  reads their own profile with `select('*')`, so a "Caution" tag or a licence column there
  would ship to them. None of the tables references `bookings` (the PGRST201 trap).
- **A block stops new activity, not sign-in.** `assertNotBlocked` is called in
  `createCheckoutSession` (before both resume paths), `createIdentitySession`, the guest path of
  `requestTripExtension` and `requestTripExtras`, and `createReview`. **Never on a confirmation
  path, a pay link or a trip page**: a blocked guest must still be able to pay what they owe.
  It fails closed: if the blocklist can't be read, the action fails. A new action a guest can
  start needs the check too.
- **A block matches the account or its licence number** (normalized by `normalizeLicense`).
  When a new account verifies a blocked licence, `checkLicenseAgainstBlocks` blocks it
  (`source: 'license_match'`) and emails the owners once. The partial unique indexes (one
  active block per user, one per licence) are what make that race-safe. Unblocking lifts
  every block on the person, including the original and its copies. Admins can't be blocked.
  Liam chose licence-only matching (no email, phone, card or IP).
- **Blocking never cancels a confirmed trip.** It returns the upcoming trips for the dialog to
  list. It does cancel the PaymentIntent of every `pending`, `expired` and `failed` checkout
  (`releaseOpenCheckouts`, in `open-checkouts.server.ts`, shared with unlisting a car), because
  the webhook revives expired and failed rows on a late payment.
- Tags and the Blocked chip show on the reservation page and the Booked/History trip cards
  (`getCustomerFlags`). The CSV export leaves out licence number and DOB on purpose.
- Tests: `tests/crm.test.ts`. Every guard was mutation-checked when written.

### Terms of service and privacy policy (drafts)

Both are written in full but are **drafts** (2026-10-12). Anything the owners haven't decided
is an `<OwnerDecision id="OD-…">` placeholder on the page, and wording for a lawyer is
`<LegalReview id="LR-…">` (`src/components/policies/PolicyParts.tsx`). Every id is listed in
`ImportantFiles/policy-review.md`, and `tests/policy-review.test.ts` fails if a page and that
document disagree. **Never resolve a marker with a guess.** Replace it only with the owners'
answer, then move its row to Resolved and add a decisions-log row.

- **Terms section numbers come from `src/lib/policy-sections.ts#TERMS_SECTIONS`.** Cite a
  section with `termsSection('deposit')` in code and `<!-- const:TERMS_SECTION_DEPOSIT -->section
  6<!-- /const -->` in `ImportantFiles/`, never a typed number. The terms were reordered on
  2026-10-12 (eligibility and booking first), which is why this exists.
- **The privacy policy describes what the code collects.** Its header comment lists the code
  each claim rests on. A new third-party service, analytics, marketing email, a new table of
  personal data, or a change to what's kept means the privacy page changes in the same piece of
  work. Facts it depends on: no analytics or ad pixels, photos stripped of EXIF, **videos
  uploaded with their metadata**, ID images never copied, Supabase in `us-east-2`.
- The checkout agreement line links the privacy policy, and the ID step says what's kept.

### Ratings & reviews (`src/lib/reviews.ts`, review functions at the end of `db.ts`)

A review belongs to a **booking** (`reviews.booking_id`, unique), and only a `completed` one. `createReview` takes just the booking id and copies `car_id`/`user_id` off the row, so a guest can only review a car they actually rented. Never accept a car id from the client for a guest review. Imported Turo reviews (`source = 'turo'`, admin-entered) are the only rows without a booking.

Reviews disappear in two ways, and they're different on purpose. A guest deleting their own review **hard-deletes** it, so the trip can be reviewed again. An admin removing one **sets `removed_at`**, so the booking stays taken and the review can't just be re-posted. Every read filters `removed_at is null`.

The table has no write policies: all writes go through the service-role client after the server function's own checks. Anonymous reads go through a column grant that leaves out `user_id` and `booking_id`. `getReviews` works out `is_mine` server-side and strips `user_id` before returning. All three pages (`/reviews`, `/fleet/$carSlug`, `/admin/business/ratings-reviews`) summarise through `summarizeRatings` so their numbers can't disagree.

### Testimonials (`src/lib/testimonials.ts`)

Longer statements from repeat guests, asked for directly by the owners. They're separate from
reviews: hard-coded in the `TESTIMONIALS` array, with no table and no admin UI. Each is
`{ quote, name, date: 'YYYY-MM' }`. **Array order is display order**, and `/about` features
the first entry, so the strongest goes first.

**While the array is empty, the feature doesn't exist.** `/testimonials` throws `notFound()`,
and the About quote, the line on `/reviews`, the footer link and the sitemap entry all hide
behind `HAS_TESTIMONIALS`. Add an entry and they all appear together.

**Publish a testimonial only with the guest's written OK** on both the words and the name, and
keep that email. Never invent one, and don't trade a discount for a statement unless the page
says so. There is deliberately no Review JSON-LD: Google treats a business's reviews of itself
on its own site as self-serving.

### Trip photos (`/trips/$bookingId/photos`, trip media in `db.ts`)

**Guests can't upload trip photos for now** (Liam's clients, 2026-10-20: unnecessary; what
matters is the owners' photos). The switch is `GUEST_TRIP_MEDIA_UPLOADS_ENABLED` in `db.ts`.
- Off, a guest still sees the owners' photos and the photos page is view-only. The trip page
  links there only once there are photos.
- `createTripMediaUploadUrls` and `recordTripMedia` refuse non-admins, because they're
  callable directly (`tests/trip-media.test.ts`).
- The guest copy that asked for photos changed with it: the trip page's countdown line, terms
  ("Pickup and return", "Reviews and photos") and the privacy policy's photos paragraph. The
  old wording is kept in JSX comments beside the new. **Turning guest uploads back on means
  restoring that copy too.**

### Scheduled jobs

Recurring work runs as **pg_cron jobs inside the linked Supabase project**, calling `security definer` SQL functions — `auto_complete_bookings()` and `expire_stale_pending_bookings()`, both hourly. There is no CI, no cron config in the repo, and no scheduler in the Node server, so **grepping the codebase will not tell you what is scheduled**; query `cron.job`. Both functions wrap their `UPDATE` in `set local session_replication_role = 'replica'` to bypass table triggers. Follow that pattern for new jobs rather than adding an app route or in-process timer.

**SQL for Liam must commit in the same run.** The Supabase SQL editor runs each script on its own
connection, so a `begin;` left open is rolled back when the run ends, and a `commit;` run separately
afterwards commits nothing. That's how the first version of `ImportantFiles/delete-test-bookings.sql`
deleted nothing. Put `commit;` at the end of the script (or `rollback;` for a dry run), and put any
check `select` after it. The editor also asks whether to enable RLS whenever a script contains
`create table`, including a temp table; for a temp table the answer doesn't matter.

**Changing a booking's status by hand** (rehearsals, fixing data) is refused even in the SQL
editor ("status is server-managed and cannot be changed by this role"), because the editor
isn't the service role. Wrap it the way the jobs do:
`begin; set local session_replication_role = 'replica'; update …; commit;`. That skips every
trigger for that transaction, transition rules included, so check the change makes sense.

**Read the live database, not `schema.sql`.** `npx supabase db query --linked "select …"` and
`npx supabase db advisors --linked --type security` work without Docker (`db dump` needs it).
Use them read-only; schema changes are Liam's to run. The 2026-10-07 audit
(`ImportantFiles/pre-launch-audit.md`) found, in the live database:

- **The bookings status trigger (`bookings_guard_status`) allowed `canceled → confirmed`
  outright.** After `20261007120000_prelaunch_hardening.sql` it's allowed only while
  `refund_id` is null on both sides — the one legitimate use is `cancelBooking` undoing a claim
  whose refund failed. It also adds `expired/failed → canceled` (late-payment refunds) and
  `'system'` to `bookings_canceled_by_chk`. `tests/fakes/supabase.ts` mirrors the trigger.
- **`is_admin` wasn't guarded.** `profiles_guard_server_columns` now covers it, and the
  `profiles_update_own` check (which compared `p.id = p.id`) is rewritten.
- `auto_complete_bookings` leaves a trip open up to 48 hours past its end while an extension
  request is unanswered; the job functions and trigger functions are no longer executable by
  `anon`/`authenticated`; `search_path` is pinned on all of them.
- **`get_available_cars` ran under the visitor's RLS and so excluded nothing for customers.**
  `/fleet` now uses `getAvailableCars` → `loadUnavailabilityRows` + `dateRangeIsBookable`;
  `20261007130000_drop_get_available_cars.sql` drops the function **after** deploy.

**Status:** `20261007120000` and `20261008120000_fix_signup.sql` (below) were both run
2026-10-08 (verified live). `20261007130000` (drop `get_available_cars`) has run too (function
gone, checked live 2026-10-25).
`20261013120000_customer_crm.sql` was run 2026-10-12 (verified live: four tables, RLS on, no
policies, no anon/authenticated grants, both partial unique indexes; regenerated types match
`database.types.ts` exactly). It had to run before the CRM deployed, because the block check
reads `customer_blocks` on every checkout and fails closed. **A check that tests a constraint
should report OK, not end on the expected error**: the first version of this file's check
finished with a duplicate-key error, which reads as a failure.

`20261014120000_vehicles_and_pricing_rules.sql` was run 2026-10-13. It was verified live:
- `car_secrets.vin`, `admin_changes`, `pricing_settings` (one row: 1.40 / 0.85 / 1.10, `{5,6,0}`)
  and `pricing_periods` with its `pricing_periods_no_overlap` constraint all exist.
- The regenerated types only added these.

Every quote reads `pricing_settings` and fails closed without its row, so never delete it: the
car page, checkout and the admin calendar would all stop working.

`20261014130000_turo_trip_counts.sql` was run 2026-10-14. All nine cars' Turo counts were
entered the same day (verified live), and the types were regenerated.
- **To correct a count later,** set both columns in one statement:
  `update cars set turo_trip_count = N, turo_trip_count_at = now() where id = X`.
- **Setting only the number is refused** (`cars_turo_trip_count_pair_chk`). That's what
  happened on Liam's first attempt, and nothing was saved.

`20261020120000_driver_invites.sql` (driver invites) was run 2026-10-20, and its check printed
OK. The regenerated types matched the hand-added columns exactly. Rehearsal: Test 24.

**Sign-ups were broken from 2026-09-27 to 2026-10-08** ("Database error saving new user"; no
account created in between). `profiles_guard_server_columns` refused a new profile whose
`stripe_identity_session_id` was not null, and **that column defaults to `''`, not null**, so
the profile `handle_new_user` creates for every account tripped it. Fixed with `nullif(…, '')`.
Two lessons: **text columns here may default to `''` — never test "is it set" with `is not null`
alone**; and **`npm test` can't catch SQL bugs** (the fakes don't run Postgres). Every SQL
change ships with a check Liam can run in the SQL editor inside `begin; … rollback;` (see the
bottom of `20261008120000_fix_signup.sql`), and sign-up is part of rehearsal Test 15. Also:
`revoke … from public` on a function takes it from Supabase's own roles too
(`supabase_auth_admin` runs the auth triggers) — grant back what they need.

The exception is work that needs app code, like reaching Gmail. `sync-turo-bookings` runs every 15 minutes and uses `pg_net` to `POST` to `/api/cron/sync-turo` (`src/routes/api/cron/sync-turo.ts`), authenticated by `CRON_SECRET`. The URL and secret live in Supabase Vault, not in the job's command, because `cron.job` stores commands as plain text. See `supabase/migrations/20260915130000_schedule_turo_sync.sql`, which only works once the site is deployed at a public URL.

`payments-sweep` is the same shape: every 15 minutes to `/api/cron/payments`
(`runPaymentsSweep`), same `CRON_SECRET` (it reuses the `turo_sync_cron_secret` Vault entry)
plus a `payments_sweep_url` Vault entry. It needs the Stripe API, hence an app route.
`supabase/migrations/20260927130000_schedule_payments_sweep.sql` — **not yet run** (checked live
2026-10-25: no job, no `payments_sweep_url` Vault entry). The route is deployed, so nothing blocks
it. It's go-live checklist phase 2, deliberately after rehearsal Test 23, because laptop and
Railway share one database. Until it runs, deposit holds are only placed when a booking confirms
within a day of pickup, and nothing is released automatically.

**The go-live checklist is in five phases** (rewritten 2026-10-25, because it had grown to
mix rehearsals, prep, the swap and owner decisions): 1 rehearse, 2 do now on sandbox keys,
3 prepare live Stripe, 4 swap day, 5 owners' decisions. Only phase 5 waits on the owners
(insurance, terms, tax permit). Its "Where we are" table is the status; keep it current.

### Outbound email (`src/lib/email.ts`, `src/lib/booking-email.ts`)

`sendEmail()` sends through the Gmail API using the same OAuth client `syncTuroBookings` reads with — it knows about messages, not bookings. `booking-email.ts` holds the admin "trip is booked" template (modelled on the Turo host email it replaces) and `notifyAdminBookingConfirmed()`.

Four paths can confirm a booking — `payment_intent.succeeded` and `charge.succeeded` in the webhook, the `confirmBooking` fallback, and `getTripForGuest`'s revival — and Stripe retries webhooks, so **all four go through `confirmPaidCheckout` → `onBookingConfirmed`, which calls `notifyAdminBookingConfirmed`, and the database decides who actually sends**. It claims the send with a conditional update on `bookings.admin_notified_at` (`.is('admin_notified_at', null)`), so exactly one caller gets a row back; the rest no-op. It never throws, and releases the claim if the send fails. When adding a fifth confirmation path, call `confirmPaidCheckout` there too rather than reasoning about which path "really" confirms.

Emails about money after checkout (receipts, pay links, deposit held/declined/captured/released,
extensions, owner alerts for refund failures and chargebacks) are in `src/lib/charge-email.ts`.
Each claims its send on a `booking_charges` column (`receipt_sent_at`, `action_email_sent_at`)
or is only called by whoever won a conditional update, so none can send twice.

### Tax (`src/lib/tax.ts`)

Bluefin's own, **not Stripe Tax** (no vehicle-rental tax code, no MN 9.2% rental tax, and it
sources by customer address while rental tax follows the pickup). `calculateTax` is the one
function every quote and charge goes through: state 6.875% + local rates by pickup
(`TAX_JURISDICTIONS`, via `taxJurisdictionForPickup` on `ResolvedPickup.taxJurisdiction`) + the
9.2% rental tax for bookings of `SHORT_TERM_MAX_DAYS` or less; the 5% rental fee is off
(`RENTAL_FEE_APPLIES`). What's taxable is `TAXABILITY`. **Many values are placeholders
(`confirmed: false`) and `TAX_CONFIG_REVIEWED` is false** — there's no accountant yet; never
present one as settled. The open questions, with instructions, are
`ImportantFiles/tax-todo.md`; update it, `tax.md` and the constant together. Both are written
to be handed to an accountant (rewritten 2026-10-08): plain prose up front, code references
only in tax.md section 10 and the italic "Code:" lines in tax-todo. **Don't renumber tax-todo's
items 1–7** — `tax.ts`, `cancellation-policy.ts`, `tax-report.ts` and other documents cite them
by number. Two known gaps it records: deliveries are taxed at Saint Paul rates although
§ 297A.668 subd. 2(c) sources a delivered sale to the delivery address, and the tax report has
no gross/exempt sales totals (untaxed charges like damage are left out).

**Re-checked 2026-09-29 against Revenue Notice #06-08 (Sept 2025) and the Q4 2026 rate guide —
the amounts are right; don't "fix" them down.** A home-base trip is taxed **19.075%**: 9.875%
Saint Paul sales tax (state 6.875 + Metro Area 1 + city 1.5 + Ramsey transit 0.5 — slices of one
rate, not compounding) plus the 9.2% rental tax. The renter pays the rental tax; the business
collects and files it like sales tax. Turo's checkout shows only ~9.875% because Turo is
peer-to-peer car sharing and has lobbied to exempt that (SF 1516 died; SF 2650 introduced 2025;
no exemption in the statute as of 2026-09-29) — irrelevant to Bluefin renting its own fleet.
Fuel taxability is the likeliest placeholder to be wrong (fuel is generally sales-tax exempt).

- `TripQuote` carries `preTaxTotal`, `taxJurisdiction`, `taxLines`, `taxTotal`, and `total`
  includes tax. `price_quote` is now `version: 2`; `storedQuote` reads a version 1 as untaxed.
- **The car page shows the trip's `total`, tax included** (since 2026-10-20, decisions-log
  row 81, terms "Taxes" section). That's the default rate with no extras, the figure checkout
  opens on. `PriceBreakdown` lists `displayTaxLines`. Only the daily rate is before tax.
  - **The daily rate is shown only until a trip is priced** (`tripPriced`, 2026-10-21). Then
    the trip box replaces it at the top of the desktop widget, as the phone bar already did.
    The base rate sitting above a total with weekend days and tax read as two prices that
    disagree.
  - A length discount is a green pill inside the trip box ("3-day discount −$11.50"). The
    box opens the price details, so there's no separate link. It used to be a struck-through
    `quote.subtotal`, which leaves out the pickup fee and so could be *lower* than the price.
  - `shorterTripHint` (`src/lib/trip-length-hint.ts`) offers the day boundary when a trip
    runs up to `SHORT_LAST_DAY_HOURS` past one.
  - Checkout itemises tax above the total and the receipt prints the lines.
  - The car page still sends the pre-tax `subtotal` search param, because
    `createCheckoutSession` compares the client's figure pre-tax.
- Later charges are taxed with the trip's own context (`taxContextFromQuote`).
- **Stored per rate, shown grouped.** `taxLines` keep one line per rate (the return and the
  tax report need each local tax), but every display goes through `displayTaxLines`: one
  "Sales tax (9.875%)" line plus the rental tax. Five lines read to guests as five taxes
  stacked on each other. Render any new tax display through it too.
- `/admin/business/tax-information` reports collected/refunded/net by month (`tax-report.ts`).
  `buildTaxReport` makes the per-rate rows and **is the CSV** (its format is pinned by
  `tests/tax-report.test.ts`, waiting on the accountant); `buildTaxMonths` regroups those same
  rows for the page ("You owe", sales tax vs rental tax per place), so the page can't disagree
  with the CSV. Plain wording for Liam, who is new to tax: "Tax charged / Given back / You owe".
- **The accountant's open questions are on that page, read from `ImportantFiles/tax-todo.md`**
  (a Vite `?raw` import parsed by `src/lib/tax-questions.ts`), so there's one copy. Keep the
  file's shape: the Summary table's numbered rows, `## N. Topic` headings, and a tick box
  (`- [ ]`, or `| [ ] |` in item 4's table) on every question; tick `[x]` when answered.
  `tests/tax-questions.test.ts` fails if a question would drop off the page.

`sendTestBookingEmail` (admin-only, in `db.ts`) re-sends the email for any existing booking ignoring the claim, so the template can be checked without paying for a trip.

### Turo email sync (`runTuroSync` in `src/lib/turo-sync.server.ts`)

Called by the cron route (the last `TURO_SYNC_SCHEDULED_LOOKBACK_DAYS`, 1 day) and by the admin-only `syncTuroBookings`, the **"Sync Turo (last 30 days)"** button on `/admin/calendar` (`TURO_SYNC_CATCHUP_LOOKBACK_DAYS`; the cron route's `?days=` is clamped to the same 30). Both pass a **service-role** client: `schedule_overlap_alerts` has no policies, so an admin's own session can't write it. It lives in its own `.server.ts` file rather than in `db.ts` because `db.ts` is imported by browser pages: the build strips `createServerFn` handler bodies for the client but keeps plain exported functions, so a plain export there drags `googleapis` into the browser bundle and fails `vite build`. Keep new server-only helpers out of `db.ts` for the same reason.

It reads Gmail via the `googleapis` OAuth2 client (refresh token in env), regex-parses trip dates/car/renter/reservation ID out of the plain-text MIME body (`src/lib/turo-email.ts`, pure, tested against real email text in `tests/turo-email.test.ts`), and writes `turo_bookings`. Matching against `cars` requires year, make **and** model to match the parsed car string. Turo's emails carry no trim or plate, so identical cars can't be told apart. Active cars (`is_available`) win over retired ones, and anything still ambiguous is reported as an error, not guessed. That tiebreak is generic, with no car id in it; it was written because there were then two 2018 Jeep Cherokees (id 5 active, id 6 retired) and trips for the active one were landing on the retired one, leaving the active Jeep bookable while it was out. Car 6 has since been deleted, so nothing exercises the tiebreak today — keep it for the next pair of identical cars. Gmail rate limits are retried with backoff. This is a bridge during the Turo migration, not a general-purpose email integration — treat the parsing regexes as fragile/format-specific if Turo changes their email template.

**The scheduled window is 1 day, so an outage longer than that loses trips until someone presses Sync.** That happened 2026-10-07 → 10-09: the domain was suspended (unverified registrant email at Namecheap), every pg_net call timed out in the TLS handshake, and `cron.job_run_details` still said `succeeded` — that only means the request was queued. Whether a call reached the site is in `net._http_response` (kept ~6 hours). Liam chose a manual 30-day button over widening the 15-minute run.

**What each email does is decided by its `Notification-Name` header (`turoEmailKind`), never by "it has trip dates".** The old rule stored a Turo-initiated cancellation as a booking and applied a renter's change request before it was answered.

| Kind | Notification-Name | Sync does |
|---|---|---|
| trip | `ReservationBookedOwner`, `AutoApprovedTripChangeHost`, `ApprovedChangeRequestBookedOwner` | store/replace dates + car |
| request | `RenterChangedRequestOwner` | **widen** the stored range to cover current + requested, never narrow (`widenForRequest`); the confirmation sets the exact times. A declined request over-blocks until the trip ends, which beats a double booking |
| cancel | `CancelledReservationOwner`, `TuroCancelledReservationOwner`, `TuroAdminCancelReservationHost`, any name containing "Cancel" | delete by trip id |
| swap | `VehicleSwapAccepted` | flag for an owner (below) |
| ignore | `ReservationReminder*`, `AddDriverToTripOwner` | skip |
| unknown | anything else | error, not stored — unless the subject is "…’s trip with your … is booked!" |

**The confirmation's subject ("You’ve confirmed X’s change request with your Y") and the swap's ("X accepted your vehicle swap request") don't contain "trip with your"**, so `turoGmailQuery` searches three subject phrases. Before 2026-10-12 the confirmation was never fetched. A new Turo template that matters needs its subject in that query, not just a branch in `turoEmailKind`.

**One row per Turo trip, not per email.** Rows are keyed on `turo_trip_id` (unique, from the `Reservation-ID` header, else the body) and the email with the newest `email_sent_at` (Gmail `internalDate`) wins, so a changed trip *replaces* its original dates. Within a run every new email is read first and then **applied in send order**, so a catch-up holding a booking, a request and its confirmation lands them in sequence. Cancellations apply after everything else. Don't go back to inserting per email: the table used to be unique only on `gmail_message_id`, and a changed trip kept blocking the car on its old dates alongside the new ones.

**Vehicle swaps** (`src/lib/turo-swap.ts`, `turo-swap.server.ts`). Turo's acceptance email names the reservation but **not the replacement car**; later emails do, but not reliably (the guest's message sent the same second still named the old car). So:
- The sync sets `turo_bookings.swap_accepted_at` (claimed conditionally on the value it read, only if newer, only if the trip hasn't ended) and the run that claims it sends an **IMPORTANT** high-priority email (`sendTuroSwapAlert`). A failed send puts the claim back for the next run.
- Pending = accepted and not `swap_car_confirmed_at` since (`isTuroSwapPending`). Two timestamps so a catch-up re-reading an old acceptance can't re-open a settled swap.
- The trip **stays on the original car** until settled, so that car stays blocked and the new one doesn't. Settled by an owner in `TuroSwapModal` (`assignTuroTripCar`, admin-only; a clash warns, never blocks — Turo has already put the guest in that car), or by a trip-kind email sent after the swap. An email sent **before** the swap but read after it updates dates and leaves the car alone.
- The dialog opens from the amber flag on the calendar bar, the trip's card in the calendar side panel, and the banner on the calendar and Booked tab, and **opens by itself** on both pages while a swap is pending (`useTuroSwapPrompt`; closing it without saving stops that until the next visit).

**Overlap alerts** (`src/lib/schedule-overlaps.ts`, `schedule-alerts.server.ts`). Every sync run ends with `alertNewOverlaps`: any two trips (confirmed Bluefin and/or Turo) on the same car whose times strictly overlap and haven't ended get one **URGENT** email, claimed per pair in `schedule_overlap_alerts` (`pair_key`, no FKs; released if the send fails). The turnaround buffer doesn't count. Scanning everything each run is deliberate: it catches an overlap however it arose — a Turo booking on dates Turo didn't know were ours, a swap onto a busy car, a late payment — without touching the payment code. The calendar (red bars + banner) and the Booked tab (red card note + banner) compute the same thing at read time through `useScheduleFlags`, so a flag clears as soon as the overlap does. Bluefin bookings don't block Turo's calendar; that is still done by hand on Turo.

Schema for both: `supabase/migrations/20261012120000_turo_swaps_and_overlap_alerts.sql` (run 2026-10-12, types regenerated).

**Previewing a swap:** the Booked tab has a dev-server-only "Preview a Turo swap" panel (`TuroSwapPreview` → `previewTuroSwap`). It runs the sync's own `flagTuroSwap` on a real upcoming Turo trip, as if Turo had just emailed an acceptance: the IMPORTANT email really goes out, and the banners, calendar flag and auto-opening dialog all appear. Picking the car the trip is already on undoes it. It's gated on `import.meta.env.DEV`, which a production build compiles to `false`, so the panel isn't in the bundle and the server function refuses. Laptop and Railway share one database, so a preview flag shows on the live admin pages too until it's settled.

### Types

- `src/lib/database.types.ts` is generated from the Supabase schema; `src/types.ts` re-exports row types from it (`Car`, `Booking`, `Profile`, `CarPriceOverride`, `CarBlockedDate`). Regenerate it after any schema change rather than hand-editing it:

  ```bash
  npx supabase gen types typescript --linked --schema public > /tmp/db.types.ts \
    && mv /tmp/db.types.ts src/lib/database.types.ts
  ```

  After regenerating, copy the migration into `e2e/supabase/migrations` too, or every browser
  test run stops at the schema check (see "Browser tests").

  The temp-file-plus-`&&` form is deliberate. A bare `> src/lib/database.types.ts` truncates the target *before* running the command, so a failed generate leaves an empty file behind — which is exactly how this file sat at 0 bytes, committed, with every type in `src/types.ts` silently resolving to nothing.

- Generated `Row` types describe one table and never include embedded relations, so a query like `.select('*, cars(*), profiles(full_name, email, id)')` returns something wider than `Booking`. `src/types.ts` carries composite types for these — `BookingWithRelations` (`getConfirmedBookings`, `getPastBookings`) and `BookingWithDetails` (`getBookingById`) — and `TripMediaItem` in `src/lib/trip-media.ts` covers the aliased `profiles:uploaded_by(full_name)` join. **When you change a `.select()` that embeds relations, update the matching composite type**, otherwise the mismatch surfaces at the call sites rather than at the query.

- `supabase/` holds `schema.sql` plus `migrations/`; `.temp/` is machine-local CLI metadata. Schema changes are generally made against the linked Supabase project directly, so a migration file existing does not mean the local directory is a complete history of the schema — treat `schema.sql` as the fuller reference.

### Imports & UI conventions

- `tsconfig.json` defines `@/*` → `./src/*`, but the codebase is inconsistent: some files use `@/components/...` and others use relative or bare `src/components/...` imports for the same modules. Match whatever the surrounding file already does rather than "fixing" it.
- UI is hand-written Tailwind v4 with Lucide icons; there is no component library (shadcn/ui was removed). `src/lib/utils.ts` exports a `cn()` (clsx + tailwind-merge) helper for conditional classNames.
- **Colours come from named tokens in `src/index.css`, never raw greys or hex values.** Use the semantic classes — `bg-page`, `bg-surface` (cards/popovers), `bg-subtle` (chips, hover fills), `border-line`, `text-ink` (main text, also the body default), `text-muted` (secondary text), `bg-brand` / `text-on-brand` — and fall back to the palette (`pine-*`, `cream-*`, `ink-*`) only for a deliberate one-off. Exceptions: text/overlays sitting on photos or the homepage video stay `white`/`black`, and `src/components/admin/*` keeps its own neutral greys inside `.admin-shell`.
- **No `tabular-nums` on guest-facing prices or times.** Mona Sans's tabular figures carry a
  slashed zero that no font feature turns off, so "$190.04" rendered as code. The car page,
  `PriceBreakdown`, the reviews components and the footer were cleared on 2026-10-20, checkout
  on 2026-10-26 (DESIGN.md, "The Proportional Figures Rule"). Nothing is smaller than 12px; the uppercase label is `text-xs font-bold
  uppercase tracking-wider`.
- **Keyboard focus is one global rule** in `src/index.css`: `:focus-visible` gets a 2px
  `--color-ink` outline, offset 2px (2026-10-20). Before that, every control fell back to a
  1px half-transparent outline that disappeared on the cream. Don't add per-component
  outlines; a component that draws its own ring uses `outline-none` plus
  `focus-visible:ring-*`, which wins because utilities beat base. **The components layer
  beats base too**: `.primary-button`/`.secondary-button` carried `focus:outline-none
  focus:ring-1 focus:ring-brand` until 2026-10-22, which hid the global outline on every
  such button, and on the Deep Pine pill the pine ring showed nothing at all.
- The homepage navbar is transparent over the hero video and turns solid when the element marked `data-nav-solid-from` reaches it (`Navbar.tsx`); every other route gets the solid navbar.
  - **Chrome that depends on the page reads the rendered route (`useMatches`), not `useLocation()`.** TanStack updates the location the moment a navigation starts but swaps the page in only once its loader finishes, so `useLocation` made the navbar change colour (and, in `__root.tsx`, vanish on the way to checkout) over the *old* page for as long as the loader took (~600ms to the homepage).
  - The `<nav>` is keyed on hero/non-hero so a route change remounts it and the colour switch is instant; `transition-colors` then only animates the scroll-past-hero change. Without the key the bar faded for 300ms while the page swapped instantly.
- **Check phone layouts against a real iPhone, or a short viewport like 390×664.** Devtools' default phone heights leave out Safari's toolbars, and the cramped homepage calendar only ever showed up on the real device.
- **The search bar has no location field.** Every car serves the same Twin Cities pickup spots, and the real pickup choice is `PickupLocationPicker` on the car page.
- **The search bar is From [date][time] | Until [date][time]** (homepage and `/fleet`, rebuilt
  2026-10-13), opening a **two-month** `TripCalendar` as wide as the bar. Only this bar uses two
  months; the car page's calendars stay single-month. **Dates are required, times optional**
  (Liam's call). `/fleet`'s params are `start`/`end` plus optional `startTime`/`endTime` ('H:mm'
  slots, kept only if `isBusinessSlot`). `/fleet` filters with `searchRangeIsBookable` (a missing
  time stands in as that day's most forgiving slot, then it's `findTripConflict`), and `CarCard`
  carries the times on to the car page, which seeds its time state from them. The bar's time lists
  apply the car page's lead-time and 24-hour rules and clear a stranded time, never snap it.
  A note at the top of each list says why slots are greyed.
  Range clicks follow `nextRange` (`src/lib/date-range.ts`): the field the calendar was opened
  from decides which end the click sets.
  - **A trip can't end on the day it starts** (2026-10-25). `nextRange` refuses it, and
    `searchRangeIsBookable` / `dateRangeIsBookable` require `MIN_TRIP_MINUTES` (24 hours,
    `availability.ts`) between the most forgiving start and end. Before this a same-day search
    listed 7 cars whose car pages then had no valid end time.
  - **On phones the bar is one row** (Liam, 2026-10-25): the trip so far ("Oct 29 – Nov 1",
    then the times) and a round search button. Tapping it opens the bottom sheet, which holds
    the calendar, two native `<select>`s for the times (16px, so iOS doesn't zoom) and a
    **Search** button, so a phone search is one tap, not Save then Search. Desktop keeps the
    From/Until pill and the calendar's Reset/Save. The split is `inSheet`, read with
    `SHEET_QUERY` when the calendar opens, like `TripCalendar` itself.
  - Once today's last pickup is out of reach, the calendar starts tomorrow (`minDate`).
  - **On the desktop homepage the bar lifts while the calendar is open** (`liftForCalendar` in
    `routes/index.tsx`: the headline fades, the bar slides up under the navbar), because the
    centred hero leaves ~320px below the bar on a laptop and the panel needs ~440. `TripCalendar`
    re-measures its room on any `transitionend` of the trigger or an ancestor; without that it
    clamped itself to the pre-slide space and scrolled.
- **`TripCalendar`'s arrows sit on the month-name row.** `nav` is absolutely positioned over the
  caption row inside `months` (which is `relative`), with `pointer-events-none` on the strip and
  `-auto` on the buttons. It used to be its own `h-5` row above the caption: a blank strip that
  pushed every month down. Don't give the nav its own row back.
- **`TripCalendar` is a bottom sheet on phones** (below Tailwind's `sm`, 639px, checked with `matchMedia` when it opens) and an anchored popover from `sm` up. The sheet is portalled to `<body>`, locks page scroll while open and closes on a backdrop tap. The larger day cells in `tripCalendarClassNames` switch at the same `sm` breakpoint, so they only ever appear inside the sheet, apart from the two-month variant, which keeps them on desktop. The sheet always shows one month, whatever `numberOfMonths` says. Every caller gets this for free, including the car page's start/end calendars.
- **Car page below `lg`** (Turo-style):
  - **Order:** the photo comes first and runs edge to edge, then the title and spec chips, then "Your trip" (`order-first` on the widget column), then features and reviews. Desktop keeps its original layout.
  - **Main photo:** takes `aspect-[5/3]`, because every main photo is 5:3 (1242×745, or 1240×744 for the Cherokee). A fixed height on a narrow screen cropped the sides off each car.
  - **Bottom bar:** a sticky bar carries the total and a single button that walks through "Select dates", "Select times", then "Continue". "Select times" scrolls to the fields and opens the missing time's dropdown (since 2026-10-20; it used to only scroll). It's `sticky`, not `fixed`, so it settles above the site footer instead of covering it.
  - **Time lists:** unavailable slots stay visible and greyed (Liam's call, 2026-10-20), as native `disabled` buttons. Rows are 44px below `lg`. When another trip or the lead time blocks part of the day, a short sticky note at the top of the list says why (`startTimeNote`/`endTimeNote`). It's the short form of `conflictMessage`.
- **The date of birth uses `TripCalendar` too** (`mode="date"`, through `BirthdayPicker`, since
  2026-10-26): the same popover, phone bottom sheet and day cells, with month and year dropdowns
  in the caption (`captionDropdowns`). Liam wanted every calendar to feel like the car page's.
  Only the visible `caption_label` and the `dropdowns` row are restyled: react-day-picker keeps
  the real `<select>` invisible over the label, and restyling `dropdown` brings the native
  control back beside it.
- **Checkout's look** (rebuilt 2026-10-26 after an `/impeccable critique`, 23/40):
  - Birch Paper page with white cards, like every page (Liam: "implement the cream"). It used
    to be plain white.
  - Header: Back and the wordmark (not a link), nothing else.
  - **The owners and their number appear once**, in the summary: "You're booking with Jed &
    Nick. Questions? Text…". A header "Text us" was removed on 2026-10-28 (Liam: twice is
    overkill). Don't add a second contact prompt.
  - **The summary keeps its itemised rows** (days, discounts, fees, extras, tax, Trip total).
    A clickable car-page-style trip box opening `PriceBreakdown` was tried on 2026-10-28 and
    reverted the same day at Liam's request.
  - **The $1,500 hold is stated once**, in the consent line above Book (decisions-log 89). Don't
    repeat it in the summary.
  - No "Tick the box above to book" hint (Liam: the button is obviously the booking button).
  - **Loading lives inside the Book button only** (`Spinner` + "Updating your total…" /
    "Paying…"). Liam, 2026-10-28:
    - **Never change the cursor** (no `cursor-wait`/`cursor-progress`).
    - **Never add a loading line that appears, pushes content and goes away.** An "Updating
      your price…" line under the section headings was built and removed the same day for
      exactly that.
    - Other buttons just change their label ("Saving…", "Logging in…").
    - While a change is priced, the rate and extras rows are disabled at 75% opacity with an
      unchanged cursor.
  - **A refusal only new dates can fix offers "Choose other dates"**, back to the car page,
    instead of "Try again". That's taken dates, the turnaround buffer and the lead time
    (`needsNewTripTimes` in `availability.ts`, which owns those messages as constants).
  - The summary folds to one row below `lg`. The step bar is sticky only from `lg` up.
  - **Back steps through checkout only from the ID step to "Your info".** Going back from
    payment would revisit a licence check that's done once; to change details there's
    `/profile/edit`. Liam was undecided (2026-10-28) and left it as is.
  - Fields come from `components/checkout/field-styles.ts`: 16px on phones, Moss Muted
    placeholders, `autocomplete` tokens, `aria-invalid`/`aria-describedby`, and focus on the
    first error.
  - **No bare red text anywhere**: every error is a `FieldAlert` (Liam's ask).
  - Option rows (`optionRowClass`) draw the sr-only input's focus on the row.
  - The Book bar is sticky at the bottom on phones.
- **`PhotoGallery`** (`src/components/PhotoGallery.tsx`) opens *on top of* the car page rather than replacing it, so closing it keeps the scroll position. Tapping a photo opens a lightbox (arrow buttons, arrow keys, swipe), and Esc backs out one layer at a time: lightbox, then grid, then the page.
- `src/components/admin/*` are admin-shell-only components (sidebar, calendar grid/toolbar, trip cards); everything else under `src/components/` is used by the public-facing site.
- **Vehicles read make → model → year** everywhere a person sees them (`carName()` in
  `email-template.ts`, and every page). The one exception is `carSlug()` in `src/lib/slug.ts`,
  which stays year-first because it is a live, indexed URL — reordering it would change every
  car's address for a cosmetic gain.
- **Pages shared between guest and host must carry `admin-shell` when the viewer is an admin.**
  `/trips/$bookingId/photos` and `/trips/$bookingId/receipt` live outside `/admin`, so without
  it an admin lands in the cream guest theme mid-admin-session. The class redefines the colour
  tokens, so it is the entire fix.
- **Business facts live in `src/lib/business.ts`** — `BUSINESS`, `CONTACT_EMAIL`,
  `CONTACT_PHONE`/`CONTACT_PHONE_HREF`/`CONTACT_SMS_HREF`, `HOSTS`. Never type a phone number, address or the company name
  into a page. The brand is **"Bluefin"**, lowercase `f`, everywhere: in copy, in email subjects
  and in the `SENDER_NAME` in `email.ts`.
- **`src/components/trip/*` is shared by the guest trip page and the admin reservation page.**
  `.admin-shell` in `src/index.css` redefines `--color-surface/-subtle/-line/-ink/-muted`, so a
  component written with the semantic tokens re-themes to the admin greys for free — sharing
  costs nothing and is why those two pages no longer carry five duplicated sections between
  them. Components take a `voice: 'guest' | 'host'` prop where the copy differs, rather than
  being forked.
- `isAirportPickup()` in `src/components/trip/TripLocation.tsx` replaced three hard-coded
  comparisons against the frozen `'MSP - Minneapolis, MN'` literal. It's a lookup in
  `PICKUP_LOCATIONS`, so that constant is now free to change.
- **The guest's trip list lives at `/trips`** (`src/routes/_authed.trips.index.tsx`, an index
  route so it isn't the parent layout of `/trips/$bookingId`). It was `/my-bookings` until
  2026-09-29; `src/routes/my-bookings.tsx` redirects the old address. The profile menu shows
  **Trips** for everyone and **Admin Page** as well for admins. Its loader returns nothing
  for a signed-out visitor, like checkout's — an unguarded `getUserBookings` made a
  signed-out visit a 500 instead of the sign-in form.
- `src/components/trips/*` (plural) is that trip list: `UpcomingTripCard`,
  `PendingCheckoutCard`, `TripHistoryRow`, `NoTripsIllustration`. These replaced a single
  `BookingCard` that tried to be all three.

### Homepage below the hero (`src/routes/index.tsx`, `src/lib/homepage.ts`)

Rebuilt 2026-10-21 after an `/impeccable critique` (decisions-log 86). The sections are, in order:
available cars, the hosts with reviews, how it works, what you'll pay, and a closing "Pick
your dates" band.

- **Each featured car shows a real trip, not "$53 / day"** (Liam's idea). The trip is
  `EXAMPLE_TRIP_DAYS` (3, Liam's pick) long, from 10 AM to 10 AM, and is the earliest one
  starting tomorrow through `FEATURED_WINDOW_DAYS` that `findTripConflict` accepts
  (`exampleTripFor`).
  - It never starts today, because a same-day start adds the surcharge.
  - **A car with no such trip is left out** (Liam), rather than shown with a shorter one.
- **The total is the car page's own quote for that trip** (`quoteCarPageTrips` in `db.ts`):
  `calculateTripPrice` with the home base, the default rate, no extras, the car's overrides and
  the pricing rules. The card links to the car page with those dates and times, so the two
  figures must match. **`/fleet` uses the same function** when a search has dates and both
  times (`getAvailableCars` adds `trip` to each car). With dates only it shows the daily rate,
  because the times decide the billable days.
  - Change what the car page opens on (its default pickup, rate or extras), and
    `getFeaturedCars` must change with it.
  - If the rules or overrides can't be read, nothing is featured.
  - `tests/homepage.test.ts` pins all of this, mutation-checked.
- **Every number in the copy comes from a constant**: discount tiers (`discountSummary`), lead
  time, same-day surcharge, deposit amount and timing, fees and minimum age. Never type one.
- **The hosts section is not the about page.** It shows the 11KB thumbnail, the text link, the
  rating summary and up to three quotes (`featuredReviews`: newest, 4+ stars, 40+ characters),
  then links to `/about` for the story. Don't copy the founding story or the large photo onto
  the homepage.
- **On phones the sheet starts 96px up into the hero** so the first heading shows above the
  fold, but only while the search bar is closed. That rule dates from when the bar's time lists
  dropped into that space on phones; since 2026-10-25 the phone times live in the calendar's
  bottom sheet, so it no longer matters there. Never from `sm` up, for the desktop calendar's sake.
- **The sheet's corners are set by the scroll effect, not only the class.** They go from 22px
  to 0 over the last `SHEET_DOCK_PX` before docking under the navbar. Rounded corners at the
  docked position (where "Learn more" lands) showed the dark video through two notches.
- **"Pick your dates" opens the search bar only once the scroll reaches the top.** It's
  watched frame by frame, since Safari has no `scrollend`, with a 2-second fallback.
- **Car cards** (`CarCard`, shared with `/fleet`) show "Make Model Year" (no trim, the year in
  regular weight), then **two columns**: the specs on the left, the price on the right with its
  label underneath in 12px ("before tax", "tax included", "next free"). Then the dates, full
  width, when the card carries its own (homepage). Liam, 2026-10-25: keep the price on the
  spec line, with no wasted whitespace. The price is `shrink-0 whitespace-nowrap`, and the
  specs wrap in their own column, so a long spec line wraps beside the price instead of
  pushing it down. Every kind of price (daily rate, trip total, a booked car's next free
  dates) uses the same `Price` slot, so there's no bottom row.
- **`/fleet`'s container is `max-w-7xl px-4`**, wider than the site's usual `max-w-6xl`, on
  purpose (Liam, 2026-10-25). Narrowing it to line up with the footer made the cards about
  40px smaller, and he preferred them as they were.
  - **Ratings on cards are off** behind `SHOW_RATINGS_ON_CAR_CARDS` in `src/lib/reviews.ts`
    (Liam, 2026-10-25, "for when we have more"). With two or three reviews per car, every card
    read "5.0 (2)". The rating code is kept. Turning the switch on puts the rating after the
    specs and makes `/fleet`'s loader read the reviews again (`ratingsByCar`, the same summary
    as every page, and a failed read drops only the ratings).
  - The spec line is `carSpecs` (`src/lib/car-specs.ts`): seats, then AWD / Hybrid / Snow tires
    when the car's row says so, then MPG. It reads `cars.features` by exact name
    ("All-wheel drive", "Snow tires"), so renaming a feature there drops it from the cards.
  - The image has `alt=""`: the heading names the car, and the link read it twice.
  - `showDates={false}` (on `/fleet`) drops the per-card date line, because the page states
    the dates once. `booked` mutes the card and shows the nearest free trip instead of a price.

### Fleet page (`src/routes/fleet/index.tsx`)

Rebuilt 2026-10-25 after an `/impeccable critique` (20/40). Liam asked for all of it, the
search bar centred on desktop, and one row on phones.
- **It leads with the trip.** The h1 is "7 of our 9 cars are free" for a search, or "Our fleet"
  without one. On desktop an applied search folds into a chip ("Thu, Oct 29 – Sun, Nov 1 ·
  10 AM – 10 AM · Change"). Change swaps the bar back in with its calendar open
  (`openOnMount`). "Clear dates and show every car" replaces the old Clear pill.
- **The loader calls `searchFleet`**, which returns `{ free, booked, problem }`:
  - `getAvailableCars` is now its `free` list (empty when `problem` is set), kept for the tests.
  - `searchProblem` runs before any availability is read, so an impossible search costs one
    query (the cars), not one per car.
  - Every state sorts cheapest first, then by name. It used to be A–Z without dates and by
    price with them, so cards jumped.
- **A search no car could take says why** (`searchProblem` in `availability.ts`): past dates,
  reversed dates, under 24 hours, today's pickups over, or a start inside the lead time. Each
  gets a note in our voice with the text link, and every car is shown undated. It used to say
  "No cars available for your dates" for all of these.
- **Booked cars stay on the page**, greyed after the free ones (Liam's pick), each offering
  `nearestBookableTrip`: the nearest trip of the same length and times within 30 days either
  way, earlier first on a tie. The card links to the car page with those dates.
- The line under the heading prompts for times in the dates-only state, since the daily rate
  isn't the trip price there.
- Tests: `tests/availability.test.ts` (`searchProblem`, `nearestBookableTrip`, `searchFleet`,
  the 24-hour rule), `tests/date-range.test.ts`, `tests/car-specs.test.ts`. The 24-hour and
  same-day-end guards were mutation-checked.
- Copy in the sheet inherits `text-pretty`, so no line ends on one stranded word. Check new
  copy at 390, 768, 1024, 1280 and 1440 before calling it done.

### About page (`src/routes/about.tsx`)

Rebuilt 2026-10-22 after an `/impeccable critique`. The founding story is the owners' wording,
left as written. "Why book direct" is three short reasons, and the pickup reason reads
`HOME_BASE`, `LISTED_PICKUP_FEE`, `DELIVERY_FEE` and `DELIVERY_RADIUS_MILES`. Turo appears
there only as a fee comparison ("its fees came on top of our price"), never as a place to
book (Liam's choice).
- **The photo under the story is the Ford Fusion Hybrid (car 4), the owners' first car**, still
  in the fleet (`FIRST_CAR`, linked to its page). The MR2 sat there first and read as the first
  car, which it isn't. It now sits beside the ending, as something to see at the bottom.
- **No review rating on this page** (Liam, 2026-10-22). All the reviews are imported from Turo,
  and the homepage and `/reviews` already show them. A testimonial is the proof for this page.
- **The featured testimonial** sits between "Why book direct" and the ending, with a rule
  under it. It was checked with a sample quote at 390 and 1440, since `TESTIMONIALS` is empty.
- The ending is "All set?" with "Browse the fleet" and an outlined "Contact us" (to
  `/contact`), the same height. The phone number stays in the line above them.
- **The MR2 has no caption** (Liam commented it out) until the owners tell the story behind
  the BLUEFIN plate. The only copy of `mr2.jpg` is 851px wide, so it's shown no wider than
  `max-w-md`.
- **The owners' photo is captioned "Jed (left) and Nick (right), the owners."** (confirmed by
  Liam), because guests text one or the other. The alt text says the same.
- **No pets section, for now** (Liam, 2026-10-22). If it's ever added, keep it small, near the
  owners, and say the pets stay out of the cars only if that's true. Guests with allergies,
  and the pet-hair fee, make it a cleanliness question.

### Error pages (`src/components/ErrorPage.tsx`, since 2026-10-28)

One page for both cases, with a rear-view mirror (road and pines inside it) that draws itself
in. Liam picked it from four rounds of sketches. A ring-framed drawing was too close to Turo's.
- **`NotFoundPage`** (404): "Let's head back", one button home.
- **`RouteErrorPage`** (500): "Something went wrong on our end", **Try again** (a full reload),
  our text number, and a link home. **Never shows the guest the raw error.** The message goes
  to the console, and on the dev server only, a `<pre>` under the buttons.
- **`ForbiddenPage`** (`/403`, where `admin.tsx` sends a signed-in guest): "This page is for
  our team", a button home and a "Your trips" link.
- `src/router.tsx` sets both as `defaultErrorComponent` / `defaultNotFoundComponent`, so every
  route uses them inside the navbar and footer. The root sets them too, for its own failures.
- **`<html>` is in the root's `shellComponent`** (`RootDocument`), not in `RootComponent`.
  When the root itself fails (its loader throws), its `errorComponent` replaces
  `RootComponent`. The shell is what keeps the stylesheet and scripts on that page.
- **A missing row is a 404, not a 500.** `getCarById` throws `notFound()` on `PGRST116`, so an
  edited car link (`/fleet/…-99999`) gets "Let's head back". Do the same for any loader that
  looks a row up from the URL. Server functions pass `notFound()` through to the router.
- **The navbar picks the homepage's see-through bar by `routeId === '/'`, not pathname.** On a
  not-found page the last match is the root route, whose pathname is also `/`, and the 404 got
  white text on cream.
- The drawing is hand-written SVG. `error-draw` and `error-pop` in `src/index.css` animate it,
  each part with its own `--delay`/`--dur`. A line stays hidden until its turn, because a
  zero-length dash still paints its round caps as dots. With reduced motion it's just there.
- Tests: `tests/not-found.test.ts`, and the not-found / "page that breaks" checks in
  `e2e/smoke.spec.ts`. They include the navbar colour, and were mutation-checked.

### Car photos (`src/lib/car-images.ts`)

**Never hand-build a storage URL.** `carMainImageUrl(carId)` covers the single photo most
surfaces show, `carPhotoUrl(carId, 'top_left')` the car page's fixed slots, and
`carImageUrl(carId, fileName)` exact names out of `cars.gallery_images`. The URL was duplicated
across ten files before this existed, which is what made changing buckets a day's work.

All photos live in the **`car-gallery`** bucket. There was a second bucket called
`car gallery` — with a space, so every URL carried `%20`; buckets can't be renamed, so the fix
was a new bucket and a copy. **It holds nothing the site reads; it can be deleted.**

The photos are real Turo listing exports: **`.avif`, 5:3 (1242x745), ~40-190KB each**, replacing phone
screenshots that were 1206x2622 portrait and ~1.3MB. **Don't convert them to WebP or re-encode
them** — they're already lossy AVIF at the right size for every slot that renders them, so a
transcode only loses quality.

Every car has them, so the helper is **one bucket and one extension** with no per-car exception.
It briefly carried both, for the retired Cherokee (car 6), which was totalled before photos were
pulled. **Car 6 was deleted outright on 2026-10-05**, together with its two bookings — sandbox
tests, `livemode=false` intents, nothing else attached.

**Deleting a car is not normally possible.** `bookings.car_id` is `ON DELETE RESTRICT`, so a car
with any booking — including a completed one — refuses to delete until those bookings go, and
deleting a real booking destroys a financial record (see "Money is a legal record"). Six tables
reference `bookings` (`booking_additional_drivers`, `booking_charges`, `booking_extensions`,
`booking_extras`, `reviews`, `trip_media`) and six reference `cars` (`bookings`,
`car_blocked_dates`, `car_price_overrides`, `car_secrets`, `reviews`, `turo_bookings`). Car 6 was
only safe because every one of those counts was zero apart from the two test bookings. To delete
**test** bookings (every booking before launch is one), use `ImportantFiles/delete-test-bookings.sql`,
which deletes the child rows in FK order inside a transaction you commit by hand; never run it once a
real booking exists. Retiring a
car normally means `is_available = false`, not a delete — and note **`getCarById` doesn't filter
`is_available`**, so a retired car's page and its trips' pages still render and still need photos.

`scripts/upload-car-images.ts` uploads from `ClaudeFiles/car_images/<Folder>` and prints the SQL
for `image_url`/`gallery_images`. Two things it exists for:

- **`cacheControl: '31536000'`.** The Supabase dashboard uploader sets its own value and gives
  you no way to change it; the old bucket's `max-age=3600` meant a revalidation round trip per
  image per page view. **Verify a cache header with GET, not HEAD** — Storage returns `no-cache`
  on HEAD regardless of what's stored, which reads exactly like the setting having failed:
  `curl -s -D- -o /dev/null -r 0-0 '<url>' | grep -i cache-control`.
- **Gallery order.** The four corners were renamed out of the middle of the numbered run, so each
  car's numbering has exactly four holes and those holes are where the corners belong
  (`bottom_left, top_right, top_left, bottom_right`, ascending). The script derives that and
  throws rather than guessing. Fusion (car 3) is numbered differently and is written out in
  `MANUAL_ORDER`. It **cannot** detect a deleted numbered file — the hole count comes out to four
  by construction — so if you remove a photo, re-read the printed SQL.

**Order of operations when adding a car:** upload the files, *then* run the SQL. The page reads
`image_url`/`gallery_images`, so a row pointing at files that aren't uploaded yet is a broken
gallery.

The car page's four corner thumbnails are `hidden lg:block` and carry `loading="lazy"`
**deliberately**: browsers fetch `display:none` images, so without it phones downloaded
280-600KB per car page that never rendered (measured in Chrome — 5 image requests down to 1).
`fetchPriority="high"` belongs on the main photo **only**; it works by ranking one resource above
others, so spreading it across all five puts the LCP image back in a five-way contest.

## Deployment (Railway + Namecheap)

The site is live at **https://rentbluefin.com** (and `www.`), served from **Railway**,
Hobby plan, one service deploying `main` from `github.com/kiamlinney/Bluefin-Rentals` on
every push, gated by GitHub Actions once **Wait for CI** is on (see "CI" under Commands). Railway was chosen over Vercel/Netlify because the app needs a real Node
runtime (`googleapis` in `turo-sync.server.ts` and `email.ts`, `node:crypto` in the cron
route) and an always-on process with no request cap — the Turo cron job budgets up to 60s
per call, and Netlify's free tier caps synchronous functions at 10s. Vercel's Hobby tier
forbids commercial use, so a site taking payments would need Pro at $20/mo.

**Nothing about the build is Railway-specific.** `vite build` emits a portable `{ fetch }`
handler, so moving to Fly/Render/a VPS is a host swap, not a port. Railway injects `PORT`
and srvx reads it (`process.env.PORT`, 3000 fallback) — **never hardcode `--port` in the
start script** or Railway can't route traffic.

**Run only one Railway service.** Two services on the same repo both build on every push
and both burn the $5 Hobby credit. Hobby's ceiling (8 vCPU / 8 GB per replica) is far
beyond what this app uses; the realistic reasons to ever reach Pro are a second team
member (Pro is per-seat), replicas, or log retention (7 days Hobby vs 30 Pro) — not
traffic. Railway logs are the only place the webhook's `console.log` lines survive, and
only for 7 days.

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

`GMAIL_REFRESH_TOKEN` must carry **both** `gmail.readonly` (for `syncTuroBookings`) and `gmail.send` (for the admin booking email in `src/lib/email.ts`). `scripts/gmail-refresh-token.mjs` requests both; a token minted before that script gained the `send` scope fails with "insufficient authentication scopes" and has to be re-minted.

`ADMIN_NOTIFICATION_EMAIL` is who the booking-confirmed email goes to, and `SITE_URL` is only used to build the "View reservation" link inside it. Both are server-side only (no `VITE_` prefix, same as `MAPBOX_TOKEN`) and both have code defaults, so a missing one degrades rather than throws.

`MAPBOX_TOKEN` needs the Geocoding scope and is intentionally **not** `VITE_`-prefixed — it's read only in `src/lib/geocode.ts`, which runs server-side, so the token never reaches the client bundle. Without it, delivery address search returns an empty list and the delivery pickup option is effectively disabled; every other pickup option still works.
