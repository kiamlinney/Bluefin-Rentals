---
paths:
  - "src/lib/cancellation*.ts"
  - "src/lib/payments.server.ts"
  - "src/lib/booking-status.ts"
  - "src/lib/booking-rate.ts"
  - "src/routes/policies/cancellation.tsx"
  - "src/routes/_authed.trips.$bookingId.tsx"
  - "src/routes/_authed.trips.index.tsx"
  - "src/routes/admin/reservation.$bookingId.tsx"
  - "src/components/CancelTripDialog.tsx"
  - "src/components/admin/CancelTripModal.tsx"
  - "src/components/checkout/BookingRateSection.tsx"
  - "src/components/checkout/BookingRateInfoModal.tsx"
  - "src/components/trips/PendingCheckoutCard.tsx"
  - "tests/cancellation.test.ts"
  - "scripts/verify-cancellation-policy.ts"
  - "scripts/verify-booking-status.ts"
  - "ImportantFiles/cancellation-and-refunds.md"
---

### Cancellation & refunds — the policy page is part of the code

`src/lib/cancellation-policy.ts` owns the refund rules (modelled on Turo's published policy, `ClaudeFiles/turocancellationpolicy.pdf`). It is pure and isomorphic like `pricing.ts`, because the cancel dialog quotes the guest a figure and `cancelBooking` re-derives it server-side — two implementations would eventually disagree, and the failure mode is showing a customer one refund and paying another. **Never accept a refund amount from the client.**

**When cancellation behavior changes, update `src/routes/policies/cancellation.tsx` in the same change.** That page is linked from checkout, so it is the terms customers agreed to; drift isn't cosmetic, it's a promise the code won't keep. The same goes for the other three surfaces that state the rules: `BookingRateSection.tsx`, `BookingRateInfoModal.tsx`, and the policy line on `admin/reservation.$bookingId.tsx`. Interpolate every number from the constants rather than typing it as prose.

Two rules that are easy to get wrong and have both already caused bugs:

- **The two rates measure their free window from opposite ends** — non-refundable runs 24h from *booking*, refundable runs 24h before *trip start*. They cross on any booking made under ~48h ahead, which let a non-refundable guest out-refund the one who paid `REFUNDABLE_SURCHARGE` for flexibility. `effectiveFreeCancellationDeadline` caps non-refundable by the refundable deadline to prevent it. Don't "simplify" that cap away.
- **Inside 24 hours of pickup there is no rate choice** (Liam, 2026-12-03, as Turo does).
  `bookableRate` makes such a booking non-refundable on the server, whatever the request asks
  for. It's measured from the row's `created_at` on the re-price path and from now on insert.
  `BookingRateSection` shows one "Free cancellation until …" line instead of the radio.
  `createCheckoutSession` returns `bookedAt` (the row's `created_at`), and the page measures
  every deadline from it, so what checkout shows is what `cancelBooking` enforces. **Every
  checkout deadline must come from `effectiveFreeCancellationDeadline`**: the refundable line
  used the raw `freeCancellationDeadline`, which skips the late-booking grace, and on a trip
  booked 10 hours ahead it promised a deadline 14 hours in the past (rehearsal, 2026-12-02).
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

**The one exception: an owner cancelling under the guest's terms** (since 2026-12-03, for a
renter whose insurance wasn't provided or couldn't be verified). `CancelTripModal` passes
`terms: 'guest'`; it starts there once `requirements.overdue`. `bookings.cancellation_terms`
records it and `refundsAsBusiness` reads it, so `previewCancellation`, `cancelBooking` and the
sweep's `completeCancellation` all compute the guest's own refund at that moment.
`canceled_by` stays `admin`. The option is **ignored from a guest** (only an admin cancelling
someone else's trip can choose it). The cancellation email says why. Stated on
`/policies/cancellation` ("If your insurance isn't verified"), the terms and at checkout.

**`cancelBooking` refuses anything but `pending` and `confirmed`** (returns `alreadyCanceled` for
`canceled`/`expired`/`failed`, throws for `completed`; the rule is `cancelDecisionFor` in
`cancellation-policy.ts`). Before 2026-10-06 it didn't check: the
claim is pinned to the status it read, so cancelling an already-`canceled` trip re-ran the
refund, and once the 24-hour idempotency key had lapsed Stripe refused it and `releaseClaim`
put the row back to **`confirmed`**, reviving a refunded trip onto the calendar. The admin page
still showed Cancel Trip on cancelled future trips at the time.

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
