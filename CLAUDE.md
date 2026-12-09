# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

**Keep these notes current.** When a change teaches something a future session would need — a
rule, a trap, a decision and its reason, a bug's real cause, where something lives — write it
down (and in memory, and in `ImportantFiles/` if it touches money) in the same piece of work,
before calling it done. Liam clears chats often; anything left only in a conversation is lost.

**Where a note goes** (split on 2026-10-29, when this file passed Claude Code's 150k-character
limit):
- **A rule about one area goes in that area's file in `.claude/rules/`** (index below). Each
  file has `paths:` frontmatter and loads only when a matching file is read, so put the note
  where the next session working on that code will see it.
- **Only rules that apply everywhere go in this file.** It loads in every session, so keep it
  short. Before adding here, ask: would this matter to someone working on an unrelated page?
- **A new area gets a new rules file** with `paths:` frontmatter, plus a line in the index below.
- **When a rule starts covering a new file, add that file to the rule file's `paths:`.**
- Code comments and docs cite sections by heading (CLAUDE.md, "Browser tests"). Those headings
  now live in the rule files; the index says which.
- If a question spans areas and the right rule file hasn't loaded, read it from the index.

### Rule files (`.claude/rules/`)

| File | Covers |
|---|---|
| `browser-tests-and-ci.md` | "Browser tests" (Playwright, local Supabase, e2e Stripe sandbox, copying migrations into `e2e/`), "CI" |
| `login-and-passwords.md` | Forgotten passwords, owner username logins |
| `checkout-and-payment.md` | "Booking / payment flow" (pickup fees, opening hours, checkout sign-in, in-place intent updates, cards only, webhook confirmation, Stripe Identity), "Pending holds", "Abandoned checkouts", checkout page look |
| `extras.md` | "Extras": catalogue, `price_quote` vs `booking_extras`, post-booking requests and holds, owners adding extras |
| `additional-drivers.md` | Driver invites, licence checks, minimum age 25 |
| `vehicle-swaps.md` | Moving a Bluefin trip to another car |
| `insurance-and-rental-agreement.md` | Insurance after booking, readiness and the lockbox gate, the B-105 rental agreement (PDF versions, signing, driver copies), the pickup and return checks |
| `guest-messages-and-email.md` | "Guest messages" (pickup/return/thank-you), lockbox codes, "Outbound email", the confirmation paths |
| `charges-deposits-extensions.md` | "Charges after checkout" (ledger, deposit, extensions, owner charges, sweep), "Testing payments locally" |
| `cancellation-and-refunds.md` | "Cancellation & refunds", the policy page, ledger settlement on cancel |
| `pricing-and-vehicles.md` | "Pricing rules", "Vehicles admin" (listing, trip counts, calendar toolbar) |
| `crm-and-blocking.md` | "Customer CRM and blocking". **The CRM shows everything we hold about a customer**: a new table of customer data needs a place there (`tests/crm-coverage.test.ts`). |
| `policy-pages.md` | "Terms of service and privacy policy": draft markers, section numbers, what the privacy page must track. **Read before adding a third-party service or a table of personal data.** |
| `reviews-photos-testimonials.md` | "Ratings & reviews", "Testimonials", "Trip photos" |
| `database-and-scheduled-jobs.md` | "Scheduled jobs" (pg_cron), SQL for Liam, changing a status by hand, the live-database audit, migration status, the sign-up outage |
| `tax.md` | "Tax" |
| `turo-sync.md` | "Turo email sync", Turo swaps, overlap alerts |
| `ui-conventions.md` | Colour tokens, focus, no `tabular-nums`, navbar, phone viewport, `admin-shell`, shared trip components, `/trips` |
| `search-bar-and-calendars.md` | The search bar, `TripCalendar`, the date-of-birth picker |
| `car-page-and-photos.md` | Car page below `lg`, `PhotoGallery`, "Car photos" (storage, upload script, deleting a car) |
| `homepage-fleet-about.md` | "Homepage below the hero", "Fleet page", "About page", `CarCard` |
| `error-pages.md` | "Error pages" (404/500/403) |
| `deployment-and-env.md` | "Deployment" (Railway), "DNS", "Stripe environments" (the fourteen webhook events), "Search indexing", "Environment variables" (incl. `VITE_BOOKINGS_PAUSED`) |

## Project

Bluefin Rentals — a self-hosted car rental platform migrating BlueFin Rentals LLC off Turo to cut commission fees. React 19 + TypeScript + TanStack Start (full-stack, SSR) + Tailwind CSS v4, with Supabase (Postgres + Auth) and Stripe (payments + identity verification).

## Commands

```bash
npm run dev     # vite dev — TanStack Start dev server
npm run build   # vite build — outputs to dist/client and dist/server
npm run start   # serves the production build on :3000 via server/start.mjs (run `npm run build` first)
npx tsc --noEmit   # type-check (no dedicated script in package.json)
```

`npm run start` is `node server/start.mjs` (since 2026-12-09; Railway runs it too). It does
what `srvx serve --prod --entry dist/server/server.js --static ../client` did (serve
`dist/client`, hand everything else to the app, log requests, load `.env.production`/`.env`
if present) **and adds `Cache-Control`** to the files: a year, `immutable`, for the hashed
`/assets/`, a day for copies of `public/`, nothing on pages (`server/cache-policy.mjs`).
The srvx command sent no cache header, `ETag` or `Last-Modified` at all, and ran its file
server before any middleware, so nothing could add one: every page load downloaded the
whole bundle again (live homepage: 0 of 18 files reused, ~330KB per repeat visit).
`e2e/server.ts` starts the build the same way, and `e2e/smoke.spec.ts` checks the headers.
The startup line must read `Static files: …/dist/client`. The old command's trap: its
`--static` path was relative to the entry's folder, so `dist/client` there served nothing
and the site rendered unstyled; the script builds the path from its own location instead.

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

Browser tests (`npm run test:smoke`, `npm run test:e2e`, `npm run test:smoke:live`) and CI are
in `.claude/rules/browser-tests-and-ci.md`.

**Speed is checked two ways** (2026-12-09). `e2e/speed.spec.ts` (in `test:smoke`, so CI) counts
the *rounds* of requests each main owners' page takes: Calendar 1, Booked 2, a trip 2,
Customers 1. A loader that waits on one request before starting the next fails it. And
`src/start.ts` times every server function in production: one over `SLOW_REQUEST_MS` logs
`[slow request] name (file) took Nms` (search Railway's logs for it). The browser check can't
see waiting *inside* one server function; that's how the homepage's featured cars hid at 1.5s
(one car at a time). **A server function that asks about every car reads them all at once**,
and `tests/homepage.test.ts` checks the query count doesn't grow with the fleet.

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

- `_authed.tsx` is a pathless layout route: its `beforeLoad` calls `getUser()` and, if not logged in, renders `<LoginOrSignUp>` inline instead of the child routes (no redirect). Checkout is the exception: it shows its own sign-in beside the trip (see "Checkout signs people in itself", `.claude/rules/checkout-and-payment.md`).
  - **The `redirect` it passes must be a relative path** (`useLocation().href`, e.g. `/checkout/11?startDate=…`), never `window.location.href`. `SignUpForm` only follows redirects starting with `/`. Passing an absolute URL sent customers who signed up mid-checkout to `/fleet` and lost their trip.
  - **Child loaders still run for signed-out visitors** even though the child component isn't rendered. The checkout loader skips `getProfile()` when `context.isLoggedIn` is false, because it throws without a session. **Every other `_authed` loader starts with `if (!context.isLoggedIn) return SIGNED_OUT`** (`src/lib/signed-out.ts`, typed `never` so `useLoaderData()` isn't widened). Before 2026-10-08 seven of them threw, and each signed-out visit (every guest opening an emailed trip or pay link) answered HTTP 500 behind a correct-looking sign-in form. A new `_authed` page needs the guard; `tests/signed-out.test.ts` lists the pages and must gain it.
- Forgotten passwords and owner username logins: `.claude/rules/login-and-passwords.md`.
- `admin.tsx` is a real layout route: its `beforeLoad` calls `getUserWithProfile()`, redirects to `/login` if unauthenticated and `/403` if `!user.is_admin`.
- **Every server function and API route is listed in `tests/server-fn-access.test.ts`** with who
  may call it (anyone, signed-in, renter, own, driver, owner), and `npm test` calls each one
  as each kind of caller (2026-12-09). A new one fails the suite until it's listed: decide who
  may call it, and give a reason if it's open to anyone. Mutation-checked: removing an owner
  check, the "is this your trip?" check or the cron secret fails it.
- There is **no centralized admin middleware for data access** — every admin-only function in `src/lib/db.ts` independently re-fetches the caller's profile and checks `profile.is_admin` before doing privileged work. When adding a new admin server function, copy this per-function check rather than assuming route-level auth covers it (server functions can be called directly, not just through a loader). **That includes debugging helpers nobody calls**: `inspectTuroEmail` sat unguarded until 2026-10-07, letting anyone read the business inbox by message id, because its only caller was commented out.

### Data layer (`src/lib/db.ts`, `src/lib/auth.ts`)

All Supabase access is centralized as TanStack `createServerFn` server functions (not a REST/GraphQL API) — these run server-side and are called directly from route `loader`s or client components, e.g. `getCars()`, `getConfirmedBookings()`, `createCheckoutSession({ data })`.

Two different Supabase clients are used, and picking the right one matters:
- `getSupabaseServerClient()` (`src/lib/supabase.server.ts`) — cookie-based, respects RLS as the calling user. Used for normal reads/writes and for `auth.getUser()` checks.
- `createClient(url, SUPABASE_SERVICE_ROLE_KEY)` (`getServiceRoleClient` in `src/lib/access.server.ts`) — bypasses RLS. Used for privileged writes after the server function's own checks: the Stripe webhook, `confirmBooking`/`cancelBooking`, the payment functions, and **every booking insert and update** (below). Never expose the service role key to the client.

**Guests cannot write `bookings` through their own client at all.** The "Users can insert/update their own bookings" policies were dropped on 2026-09-27 (`20260927120000_payments_ledger.sql`): the status trigger only guarded `status`, so a guest could PATCH their own row with the anon key — flip `booking_rate` to refundable and cancel for money they never paid, move `end_time`, or insert a pending hold with any `created_at`. `createCheckoutSession`'s insert and re-price now use the service role. Likewise a trigger (`profiles_guard_server_columns`) stops a guest setting their own `identity_verified`, identity session or `stripe_customer_id`. **Don't add a guest write policy to either table**; write through a server function.

**Don't give `bookings` a second foreign key to `profiles`.** It makes every `profiles(...)` embed from `bookings` ambiguous (PostgREST `PGRST201`) — that took down the trip, reservation and trip-list pages in production on 2026-09-27 until the `deposit_waived_by` FK was dropped. Store another profile id as a plain `uuid`.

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

### Trip state on any page

**What a page calls a trip comes from `tripPhase` (`src/lib/booking-status.ts`), never from
`status` or the clock alone.** A trip stays `confirmed` after it ends until the hourly job
marks it `completed` (up to an hour; 48 with an extension request open), so status alone says
"booked" for a finished trip and the clock alone says "upcoming" for a cancelled one. In rehearsal
Test 18 the guest page, the owner page and the owner's trip list each disagreed about the same
ended trip. The guest page, the owner page and `TripCard` use it; a new page showing a trip's
state must too. `TRIP_PHASE_LABEL` is the wording ("Completed" from the moment a trip ends).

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

### Imports & conventions

- `tsconfig.json` defines `@/*` → `./src/*`, but the codebase is inconsistent: some files use `@/components/...` and others use relative or bare `src/components/...` imports for the same modules. Match whatever the surrounding file already does rather than "fixing" it.
- **Vehicles read make → model → year** everywhere a person sees them (`carName()` in
  `email-template.ts`, and every page). The one exception is `carSlug()` in `src/lib/slug.ts`,
  which stays year-first because it is a live, indexed URL — reordering it would change every
  car's address for a cosmetic gain.
- **Business facts live in `src/lib/business.ts`** — `BUSINESS`, `CONTACT_EMAIL`,
  `CONTACT_PHONE`/`CONTACT_PHONE_HREF`/`CONTACT_SMS_HREF`, `HOSTS`. Never type a phone number, address or the company name
  into a page. The brand is **"Bluefin"**, lowercase `f`, everywhere: in copy, in email subjects
  and in the `SENDER_NAME` in `email.ts`.
- UI conventions (colour tokens, focus, figures, navbar, phone checks): `.claude/rules/ui-conventions.md`.
