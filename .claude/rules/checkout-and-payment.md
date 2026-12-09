---
paths:
  - "src/routes/_authed.checkout.$carId.tsx"
  - "src/routes/_authed.tsx"
  - "src/routes/fleet/$carSlug.tsx"
  - "src/components/checkout/**"
  - "src/components/PickupLocationPicker.tsx"
  - "src/routes/api/stripe-webhook.ts"
  - "src/lib/db.ts"
  - "src/lib/booking-status.ts"
  - "src/lib/availability*.ts"
  - "src/lib/pickup.ts"
  - "src/lib/geocode.ts"
  - "src/lib/checkout-*.ts"
  - "src/lib/stripe-client.ts"
  - "src/lib/card-funding.ts"
  - "tests/credit-cards-only.test.ts"
  - "src/lib/identity*.ts"
  - "src/lib/eligibility.server.ts"
  - "src/lib/payments.server.ts"
  - "src/lib/bookings-paused.ts"
  - "tests/checkout-intent.test.ts"
  - "tests/confirmation.test.ts"
  - "tests/identity-session.test.ts"
  - "tests/availability.test.ts"
  - "e2e/checkout.spec.ts"
  - "scripts/verify-pickup-pricing.ts"
---

### Booking / payment flow

- Pickup location is chosen on the car page via `PickupLocationPicker` and modelled as the `PickupSelection` union in `src/lib/pickup.ts` (home base / a listed location / a custom delivery address). **Only the home base is free.** Each listed location carries its own `fee`/`feeLabel` (all `LISTED_PICKUP_FEE`, $100, since 2026-10-07 — they were free before); delivery is a flat `DELIVERY_FEE` and only allowed within `DELIVERY_RADIUS_MILES` of `HOME_BASE`. Every kind of pickup fee travels as `quote.pickupFee`, so it is refunded, taxed (under the `delivery` taxability key) and skipped on extensions exactly like the delivery fee. Customer copy quoting these prices (homepage, FAQ, picker) interpolates the constants.
  - **`resolvePickup` refuses a blank or unverified (no coordinates) delivery address.** Keep
    both checks on. They were commented out from 2026-08-10 to 2026-10-20 because the car page
    showed them mid-typing. In that window a typed-but-unpicked address priced the $120 fee and
    enabled Continue, and only the server's re-geocode refused it, after sign-in and ID
    verification. Now the picker shows its own error (`FieldAlert`) only once its panel is
    closed, with a muted hint while typing. The car page keeps `pickupError` apart from
    `tripError`. `verify-pickup-pricing.ts` covers it.
  - **Checkout never resolves a delivery in the browser.** Its URL carries only the address
    text, so `resolvePickup` there saw no coordinates and its summary left out the delivery
    fee (until 2026-12-08; the charge was right). The loader calls `getDeliveryPickup`
    (`db.ts`), the server's own resolution with the fee and the address's sales tax area
    (`.claude/rules/tax.md`), and `useCheckoutQuote` picks it through `checkoutPickup`
    (`pickup.ts`). That tests `error`'s value: a good `ResolvedPickup` carries `error: null`,
    so a first version testing `'error' in` it always fell back, caught on the dev server.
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
  - **The amount update carries no idempotency key, and must never get one that names the
    amount.** Until 2026-12-02 it used `checkout_amount_<booking>_<amount>`. Ticking an extra
    on, off and on again re-sent the first key, Stripe replayed the old answer without
    applying it, and the intent stayed at the no-extra amount. The pay-time check refused
    every Book press, and every refresh re-sent the ignored update, for the key's 24 hours.
    Found in rehearsal Test 21. Setting an amount is safe to repeat, and an unchanged amount
    already stops at the equality check. Pinned by "follows an extra toggled on, off and on
    again" (`tests/checkout-intent.test.ts`) and the on-off-on step in `checkout.spec.ts`,
    both mutation-checked; the browser test failed with the key back against real Stripe.
  - **A mismatch at Book re-syncs by itself**: `PaymentStep` calls `onResync` (the page's
    retry), so the server brings the intent in line and the next press works.
- **Refusals come before the ID check.** The loader calls `getCheckoutEligibility` (block, then
  age from the licence or profile DOB; a missing DOB isn't a refusal). A refusal replaces the
  steps with `CheckoutRefusal` (reason plus text/call/email). It fails open: it only decides what
  the page shows, and `createCheckoutSession` still enforces both. A `createCheckoutSession`
  failure re-asks it, since a licence's DOB can differ from the typed one.
- **Cards only, and every card is saved.** `PAYMENT_METHOD_TYPES` in `db.ts` is `['card']` (Apple Pay / Google Pay are cards). **No Link** (Liam, 2026-10-21). Stripe adds `link` to card intents by itself, and Link brings a "Bank" option. Every `PaymentElement` takes `paymentElementOptions` (`src/lib/stripe-client.ts`, `wallets.link: 'never'`), and Link should be off in each Stripe account's Dashboard too. The e2e sandbox deliberately keeps Link on, so `checkout.spec.ts#expectCardsOnly` fails if the code stops hiding it. The "Other payment options" (Cash App / Affirm / Klarna / Amazon Pay) were removed on 2026-09-25 because the deposit hold and every later charge need a saved card, and Affirm can't be saved at all. Every checkout intent is created with the guest's Stripe Customer and `setup_future_usage: 'off_session'` (`checkoutIntentParams`); `intentForBooking` rebuilds any older intent that lacks either, so no booking can be paid without its card being kept. The checkout consent line in `PaymentStep.tsx` is the guest's authorization for that — change it only together with `/policies/terms`.
- **Credit cards only: no debit, no prepaid** (owners, 2026-12-03, decisions-log 93; "we may
  change later if this impacts us"). Two halves, both needed:
  - **Browser:** every Elements group spreads `cardElementsOptions` (`stripe-client.ts`), which
    sets `disallowedCardFundingTypes` from `REFUSED_CARD_FUNDING` (`card-funding.ts`). Stripe's
    form then shows "Debit cards are not accepted." and `elements.submit()` fails with
    `card_funding_blocked` (checked against the sandbox on Stripe.js `dahlia`, 2026-12-03).
    The option is missing from `@stripe/stripe-js`'s types (10.5 too), which is why it's a
    spread, not typed. **Google Pay is `never`**: Stripe can't filter debit out of it. Apple
    Pay can't filter prepaid; unknown funding always passes the form.
  - **Server:** `recordBookingPaymentMethod` keeps a card only if `card.funding === 'credit'`
    (`isCreditCard`). Checkout, Update card and the pay link all go through it. A non-credit
    card that slipped past can pay but never becomes the card on file. `finishCardUpdate`
    throws `CREDIT_CARDS_ONLY_MESSAGE`, and the pay link leaves the old card in place.
    `TripDepositSection` (`hasCard`) asks the guest for a credit card when there's none.
  - **Why not block before paying on the server:** that needs a ConfirmationToken and
    server-side confirmation in deferred-intent mode, which would rewrite the in-place
    amount update. Not worth it for the rare card the form misses.
  - Stripe test cards: debit `4000 0566 5566 5556`, prepaid `5105 1051 0510 5100`.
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
- `getBookedDates` — what the calendar greys out. The `get_car_unavailability` RPC returns `confirmed` **only**, so live holds are read separately with the service-role client and tagged `kind: 'booking'`. They're deliberately *not* added to the RPC: it's `SECURITY DEFINER` and public, so it has no viewer to scope against and would leak in-progress checkouts to anonymous callers. The gathering itself lives in `loadUnavailabilityByCar` (`loadUnavailabilityRows` is its one-car wrapper), which `getFeaturedCars` (the homepage's "Available this week" cars) and `/fleet`'s search also call — so a new source of unavailability added there reaches the calendar, the homepage and the search together. Don't give a page its own availability query. Confirmed trips are read there with the service role (start/end only), no longer through the `get_car_unavailability` RPC, which takes one car at a time; the RPC still exists, unused.
- `expire_stale_pending_bookings()` — housekeeping only (see below).

**The cutoff is computed at read time**, so a stale hold stops blocking the car whether or not the sweep has run. Nothing about availability depends on the schedule.

A customer's own live hold is invisible and non-blocking **to them** (`viewerId` on `assertCarIsAvailable`, `.neq('user_id', viewerId)` in `getBookedDates`) and blocking to everyone else. Holding a car against the person trying to book it is never useful — nudge the dates by an hour and your own abandoned row refuses the new range, turnaround buffer included. `confirmed` still blocks unconditionally, including your own.

### Abandoned checkouts are marked, never deleted

`expire_stale_pending_bookings()` (pg_cron, hourly) marks stale `pending` rows `expired`. **Do not change this to a delete**, and don't add new code that deletes a `pending` row.

The webhook confirms payment by matching `stripe_payment_intent_id`, and revives `expired` (and `failed`) rows — only `canceled` and `completed` are left alone. Deleting a row leaves its PaymentIntent live and payable, so a customer who leaves the checkout tab open past the hour and then pays is charged against a booking that no longer exists: the webhook matches nothing, returns 500, Stripe retries ~3 days and gives up. Money captured, no booking, no admin email. Keeping the row means that same late payment flips it to `confirmed` and notifies the admin instead.

For the same reason `getBookingById`'s fallback treats `expired` as revivable alongside `pending`. `canceled`, `failed` and `completed` are not.

`expired` is distinct from `canceled` on purpose — a trip the customer called off and a tab they wandered away from are different events. `getUserBookings` filters `expired` out of the customer's trip list.

`getUserBookings` filters on the stored status only, so it is the one surface that *doesn't* apply the read-time cutoff: between a hold lapsing and the hourly sweep running, the Trips page still lists an abandoned checkout under "Pending Checkouts". Harmless — the car isn't held — but it looks like a bug when you hit the window. Filtering `pending` rows older than `PENDING_HOLD_MS` there would make the page independent of the cron schedule, like everything else.

### Checkout page look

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
  - **The deposit hold is stated once**, in the consent line above Book (decisions-log 89). Don't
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
