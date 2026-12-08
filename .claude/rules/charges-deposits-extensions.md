---
paths:
  - "src/lib/payments*.ts"
  - "src/lib/deposit.ts"
  - "src/lib/extension.ts"
  - "src/lib/charges.ts"
  - "src/lib/charge-email.ts"
  - "src/lib/receipt.ts"
  - "src/lib/access.server.ts"
  - "src/routes/api/cron/payments.ts"
  - "src/routes/api/stripe-webhook.ts"
  - "src/routes/_authed.trips.$bookingId_.pay.$chargeId.tsx"
  - "src/routes/admin/reservation.$bookingId.tsx"
  - "src/components/trip/TripDepositSection.tsx"
  - "src/components/trip/TripChargesSection.tsx"
  - "src/components/trip/TripExtensionsSection.tsx"
  - "src/components/trip/ExtendTripDialog.tsx"
  - "src/components/trip/AdditionalReceipts.tsx"
  - "src/components/trip/CardUpdateDialog.tsx"
  - "src/components/admin/ExtensionRequestModal.tsx"
  - "src/components/admin/OwnerChargeWarning.tsx"
  - "tests/ledger.test.ts"
  - "scripts/verify-extension-pricing.ts"
  - "scripts/verify-owner-charges.ts"
  - "ImportantFiles/**"
---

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
  **A key must name something that happens once.** Stripe replays a reused key's old answer
  for 24 hours without applying the request, so a key for a change that can legitimately
  happen again (an amount going back to a value it had before) silently does nothing. That
  broke checkout on 2026-12-02 (`.claude/rules/checkout-and-payment.md`, the in-place update).
- **Deposit** (`ensureDepositHold`): `DEPOSIT_AMOUNT` in `src/lib/deposit.ts` (the one place the
  figure lives; **no page, email or test types it**, Liam 2026-12-07: "$250 EVERYWHERE … no
  hardcoded numbers". The test fixtures and expectations read the constant since then), off-session manual-capture PI, placed `DEPOSIT_PLACE_BEFORE_HOURS` before
  pickup — never earlier, because a
  hold lasts ~7 days. At most one attempt in flight per booking
  (`booking_charges_one_deposit_in_flight`). Renewed new-hold-first before `capture_before`,
  released `DEPOSIT_RELEASE_AFTER_HOURS` (48 since 2026-10-13, was 72) after the trip unless
  `keep_holding`. That's the *latest* release: the owners normally press Release after
  inspecting the car, often the same day, and customer copy says "once we've inspected the
  car, no later than 48 hours after return". **Keep holding** (`setDepositKeepHolding`)
  emails the guest, because the terms promise it; the switch is a conditional update so a
  double click sends once. Capture is partial-allowed, once only. **$250 since 2026-12-03** (was
  $1,500), and **only ever on a credit card**: a trip whose card isn't credit has no
  `payment_method_id`, so `ensureDepositHold` answers `no-card` (see "Credit cards only" in
  `.claude/rules/checkout-and-payment.md`).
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
  places, retries, renews and releases holds, and expires abandoned extension payments. Since
  2026-12-03 it also sends the insurance reminders (`sendRequirementsNotices`).
- **The rental agreement follows the money** (since 2026-12-03,
  `.claude/rules/insurance-and-rental-agreement.md`). `confirmExtension` adds an `amendment`
  version. `applyChargeEffects` (adjustment and deposit rows), `refundCharge` (adjustments) and
  `releaseDepositHold` call `refreshCloseout`, which writes a new `closeout` version only when
  the Rental Return block changed and never throws. **A new path that settles an owner charge
  or ends a hold must call it too**, or the signed contract's Rental Return box goes stale. The
  release hook sits in `releaseDepositHold` itself, so the button, the return check and the
  sweep's 48-hour release all reach it.
- **The return check is a second way to release or keep a hold** (`inspection.server.ts`
  `#recordInspection`): it calls the same `releaseDepositHold` / `setDepositKeepHolding`, so
  emails and double-press safety are shared. It also writes `bookings.miles_driven`, which the
  "Charge guest" mileage pre-fill reads.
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
