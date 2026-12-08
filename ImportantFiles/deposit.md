# Security deposit

*Last checked against the code: 2026-09-29 (release window updated 2026-10-13, amount 2026-12-03).* Constants: `src/lib/deposit.ts#DEPOSIT_AMOUNT`
and the lines below it. Engine: `src/lib/payments.server.ts#ensureDepositHold`.

## The rules

| Rule | Value | Status |
|---|---|---|
| Amount, every car | <!-- const:DEPOSIT_AMOUNT -->$250<!-- /const --> | Decided 2026-12-03 (was $1,500 from 2026-09-25) |
| Placed before pickup | <!-- const:DEPOSIT_PLACE_BEFORE_HOURS -->24<!-- /const --> hours | Decided |
| Released after return, at the latest | <!-- const:DEPOSIT_RELEASE_AFTER_HOURS -->48<!-- /const --> hours (usually released by hand after inspection, often the same day) | Decided 2026-10-13 (was 72) |
| Renewed when this close to Stripe's deadline | <!-- const:DEPOSIT_RENEW_BEFORE_HOURS -->24<!-- /const --> hours | Implementation choice |
| Wait between retries after a decline | <!-- const:DEPOSIT_RETRY_AFTER_HOURS -->6<!-- /const --> hours | Implementation choice |

**To change the amount:** edit `DEPOSIT_AMOUNT` in `src/lib/deposit.ts`, then run
`node --experimental-strip-types scripts/verify-policy-docs.ts` and update the figures in
these documents. The checkout consent line, the terms, the FAQ and the trip pages all
read the constant, so they change together. Holds already placed keep their amount.

## What a hold is, for the guest

A hold (a card "authorization") reserves the amount on the card without taking it: it
lowers the available credit. It's only ever placed on a credit card (since 2026-12-03,
[payments-overview.md](payments-overview.md) section 2): on a debit card it would set
aside the guest's own cash. A trip whose card isn't credit has no card on file, so its
hold can't be placed until the guest adds a credit card. After the trip the hold is released, or some or all of it is kept
("captured"). Nothing is charged unless captured.

## When the hold is placed

- About <!-- const:DEPOSIT_PLACE_BEFORE_HOURS -->24<!-- /const --> hours before pickup,
  by the payments sweep. A trip booked closer to pickup than that gets its hold the
  moment its payment confirms.
  → `src/lib/payments.server.ts#onBookingConfirmed`, `src/lib/payments.server.ts#runPaymentsSweep`
- **Why not at checkout:** an ordinary card hold lasts only about 7 days, so a hold
  placed when a trip is booked a month out would lapse weeks before pickup.
- The hold is placed **off-session** (the guest isn't there) on the booking's saved card.
  It asks Stripe for an **extended authorization** (up to 30 days), switched on
  2026-10-15 once Stripe enabled the feature
  (`src/lib/deposit.ts#EXTENDED_AUTHORIZATION_ENABLED` =
  <!-- const:EXTENDED_AUTHORIZATION_ENABLED -->true<!-- /const -->). The switch exists
  because asking on an account without the feature doesn't fall back to a normal hold:
  Stripe refuses the whole request. That made every hold fail in the sandbox rehearsal on
  2026-09-29.
- **If Stripe refuses the request itself** (a setup problem, not the guest's card), the
  guest is **not** told their card was declined; you get an alert instead.
  → `src/lib/payments.server.ts#chargeSavedCard`
- **The lockbox code is withheld until a hold is in place** (or you waive it). A guest
  never sees the code on the trip page, in an email, or through a direct server call
  without one. You always see it.
  → `src/lib/lockbox.server.ts#guestLockboxCode`
- **Since 2026-12-03 it is also withheld until the trip is ready**: the renter's insurance
  verified by you and the rental agreement signed (decisions-log 94). The code goes out once,
  in whichever email opens the gate last: the hold email (subject "Your {car} is ready") when
  the trip was already ready, or "You're all set" on approval when the hold was already in.
  The booking confirmation email never carries it now. For a trip booked within a day, that
  confirmation email also covers the hold (decisions-log 98), so no separate hold email goes
  out. See `rental-agreement.md`.

## Long trips

Stripe cancels a hold on its own after a network-set time:

| | Standard | Extended authorization (vehicle rental) |
|---|---|---|
| How long | ~7 days | up to 30 days (Visa 29d 18h) on Visa, Mastercard, Amex, Discover |
| Available to | everyone | IC+ pricing, or on request. **Enabled for us by Stripe support on 2026-10-15** (blended pricing) |

Source: [Stripe: extended authorizations](https://docs.stripe.com/payments/extended-authorization)

**Whether a hold gets the extension is decided per card**, by the card's network and our
business category. Visa, Amex and Discover only extend for car rental and similar
businesses; our live account is car rental (MCC 7512). Mastercard extends for any business.
The deadline Stripe sets for each hold is saved as `capture_before` on its row, and that's
what renewal goes by, so a hold that didn't get the extension is simply renewed weekly.
→ `src/lib/payments.server.ts#syncChargeFromIntent`

Checked in the sandbox on 2026-10-15: Mastercard got a 30-day hold, while Visa, Amex and
Discover got 7 days, because the **sandbox** account's category is 5734 (software), not
car rental. To see Visa extended in the sandbox, change the sandbox's business category to
car rental. It makes no difference to live.

When a hold would expire before the trip ends plus the
<!-- const:DEPOSIT_RELEASE_AFTER_HOURS -->48<!-- /const -->-hour inspection window, the
sweep places **a fresh hold first, then releases the old one**, about
<!-- const:DEPOSIT_RENEW_BEFORE_HOURS -->24<!-- /const --> hours before Stripe's deadline.
The guest may briefly see two pending holds; the guest is emailed about the renewal.
→ `src/lib/payments.server.ts#runPaymentsSweep`
**Why new-then-old:** releasing first risks ending up with no hold if the new one declines.
With extended holds, a 45-day trip needs 1 renewal instead of ~7, and each renewal is a
chance to decline. Most trips (median 3.9 days) fit in a single hold either way.
Card holds saved through Link don't get extended authorization; they renew more often.

## When the hold declines

1. The guest and you are emailed on the **first** decline in a run (not every retry).
2. The sweep retries every <!-- const:DEPOSIT_RETRY_AFTER_HOURS -->6<!-- /const --> hours.
   **Why not faster:** rapid repeated attempts look like card testing to banks and can
   get the card blocked.
3. The guest can **update their card** on the trip page. The new card is saved and the
   hold is tried immediately while they're there, so their bank can ask them to confirm.
   → `src/lib/payments.server.ts#finishCardUpdate`, `src/components/trip/CardUpdateDialog.tsx#CardUpdateDialog`
4. The lockbox code stays withheld until a hold goes through.
5. **You can:** "Try the hold now" (skips the wait), or **Waive deposit** (the code is
   released, the sweep stops trying). Both on the reservation page.
   → `src/lib/payments.ts#placeTripDeposit`, `src/lib/payments.ts#setDepositWaived`

## After the trip

- **The return check** (reservation page, "Pickup & return checks", decisions-log 100) ends
  with **"All good: release the hold"** or **"Keep the hold, there's a problem"**. They are the
  same release and Keep holding as below, emails included, recorded together with the
  odometer, fuel and damage. → `src/lib/inspection.server.ts#recordInspection`
- **Release after inspection** (reservation page, **Release**): the usual case, often the
  same day the car comes back. The guest is emailed.
  → `src/lib/payments.ts#releaseTripDeposit`
- **Automatic release** <!-- const:DEPOSIT_RELEASE_AFTER_HOURS -->48<!-- /const --> hours
  after the trip ends if nobody released it, unless you captured some of it or pressed
  **Keep holding**. The guest is emailed. Customers are told "once we've inspected the car,
  no later than 48 hours after return".
  → `src/lib/payments.server.ts#releaseDepositHold`
- **Keep holding** (reservation page): stops the automatic release while you look into
  damage or costs. The guest is emailed "We're keeping your security hold for now", without
  a reason (once per switch-on; **Allow automatic release** sends nothing). The terms say
  we may do this and will email them. A kept hold on a finished trip isn't renewed, so it
  still ends at Stripe's `capture_before`: capture or release before then.
  → `src/lib/payments.server.ts#setDepositKeepHolding`
- **Capture for damage** (reservation page): enter an amount up to the hold and what it's
  for; the guest is told the reason. Whatever isn't captured is released in the same
  step. **A hold can only be captured once.**
  → `src/lib/payments.server.ts#captureDeposit`
- **Damage costing more than the hold:** capture all of it, then charge the difference
  under Additional charges ([charges-and-invoicing.md](charges-and-invoicing.md)).
- Tax on a captured deposit: none (damage is treated as not taxable, a placeholder;
  see [tax.md](tax.md)).

## Cancellation

Cancelling a trip releases any hold. → `src/lib/payments.server.ts#settleLedgerOnCancellation`

- A hold **still waiting on the guest's bank** (3D Secure) is cancelled too, so it can't be
  completed afterwards. No email: no hold was ever on the card.
- A hold that **lands after** the trip was cancelled (placed at the same moment, or the
  guest finished their bank's check late) is released straight away, without the "hold
  placed" email. → `src/lib/booking-status.ts#depositHoldBelongs`
- An abandoned attempt that Stripe says went through after all is recorded as the trip's
  hold, never closed as failed, and no second hold is placed on top of it.
  → `src/lib/payments.server.ts#abandonCharge`

*(Proposed 2026-10-07, decisions-log 46.)*

## Customers are told

`/policies/terms` <!-- const:TERMS_SECTION_DEPOSIT -->section 6<!-- /const -->; checkout consent line; FAQ "Is a security deposit
required?" and "When am I charged?"; trip page "Security deposit" section; the emails
listed in [payments-overview.md](payments-overview.md).

## Open questions for you

None open. Prepaid and debit cards are refused and the amount is
<!-- const:DEPOSIT_AMOUNT -->$250<!-- /const --> (both decided 2026-12-03, decisions-log 92–93).
