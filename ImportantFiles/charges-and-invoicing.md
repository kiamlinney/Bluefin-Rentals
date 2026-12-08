# Charges after checkout & invoicing

*Last checked against the code: 2026-10-20.* Vocabulary: `src/lib/charges.ts#CHARGE_CATEGORIES`.
Engine: `src/lib/payments.server.ts#createAdjustmentCharge`.

Decided 2026-09-25: **charge the saved card directly; if it can't be charged, email the
guest a link to pay.** Our own ledger, not Stripe Invoicing (which adds ~0.4% per paid
invoice and would split receipts between Stripe and the site).

## What an owner can charge for

**Proposed (2026-09-25), awaiting your review:** damage, mileage overage, fuel, tolls,
cleaning, smoking, excess pet hair, late return, other. **The only preset fees are the
smoking fee and the excess pet hair fee** (decided 2026-10-20): each is at least
<!-- const:SMOKING_FEE_MINIMUM -->$250<!-- /const --> and
<!-- const:PET_HAIR_FEE_MINIMUM -->$250<!-- /const --> respectively, and more when the cleaning
costs more. That figure only pre-fills the form: **you can charge any amount, less
included** (Liam, 2026-10-20: owners have complete freedom over what they charge). Both are
taxed as cleaning (tax-todo.md item 4). The terms state both, in "Using the car".
→ `src/lib/charges.ts#chargeCategoryDefaultAmount`. You enter every other amount for the
specific trip. The one pre-filled figure is **mileage overage**, calculated from
`bookings.miles_driven` at the per-mile rate the guest was shown when booking; you still
confirm it. **Miles driven comes from the return check** (since 2026-12-03, decisions-log 100):
you type the odometer at pickup and at return on the reservation page, and the difference is
written to `miles_driven`. The check shows the overage beside it, but nothing is charged
until you press "Charge guest". A returned trip's signed rental agreement gets a new close-out
version whenever one of your charges is paid or refunded, so its Rental Return block matches
what was charged. → `src/lib/distance.ts#calculateOverage`,
`src/lib/inspection.server.ts#recordInspection`, `rental-agreement.md`

**A swapped trip keeps its quoted per-mile rate** (decided 2026-10-06). The rate is worked
out from the car the trip was *priced* on (the first swap's original car), not the car it's
on now. A swap never charges or refunds anything.
→ `src/lib/receipt.ts#buildReceipt`, `src/lib/vehicle-swap.server.ts#loadVehicleSwaps`

Each charge's tax is shown before you confirm, computed the same way the server charges
it ([tax.md](tax.md)).

## How to charge a guest

**Only once the trip has started** (decided 2026-10-07). Before pickup the button is replaced
by "Charges open at pickup", and the server refuses a direct call. The trip must also be
confirmed or completed, or cancelled after it had started.
→ `src/lib/charges.ts#ownerChargeBlockedReason`. The deposit hold isn't needed to charge: the
card was saved at checkout, and the hold is a separate guarantee for damage.

Reservation page → **Additional charges** → **Charge guest**: choose what it's for, write
the description (**the guest sees it on their receipt**), enter the amount, review, charge.
- The saved card is charged immediately, without the guest present.
- They get an **emailed receipt**, and the charge is added below the checkout receipt on
  their receipt page.
→ `src/lib/payments.ts#createTripCharge`, `src/components/trip/TripChargesSection.tsx#TripChargesSection`

## When the card can't be charged: the pay link

If the bank declines, or wants the guest to confirm (3D Secure), the charge stays
**Awaiting payment**, and:
- the guest is emailed a link to `/trips/{trip}/pay/{charge}`, where they pay with the
  same card or a different one (a new card becomes the trip's card on file; the page
  says so);
- you're emailed that it needs the guest.
→ `src/lib/charge-email.ts#sendPayLinkEmail`, `src/lib/payments.server.ts#preparePayLink`

## Extras requested after booking

Decided 2026-09-25: **held at request, charged on approval, released on decline.**
- The guest requests extras on `/trips/{trip}/extras`. Each extra gets its **own hold**
  on the saved card (each is answered separately, and a hold can only be charged once).
  If the bank wants confirmation, it happens on that page.
- A declined card refuses that extra rather than recording a request nobody can pay for.
- You **Approve** (the hold is charged, receipt emailed) or **Decline** (released) on the
  reservation page.
→ `src/lib/db.ts#requestTripExtras`, `src/lib/db.ts#decideTripExtra`,
`src/lib/payments.server.ts#holdExtraRequest`
- Unlimited mileage is **checkout-only**: it changes how the trip is billed, so it can't
  be added after booking.
- Current catalogue: prepaid refuel <!-- const:EXTRA_PREPAID_REFUEL -->$70/trip<!-- /const -->,
  unlimited mileage <!-- const:EXTRA_UNLIMITED_MILEAGE -->$80/day<!-- /const -->,
  child seat <!-- const:EXTRA_CHILD_SEAT -->$25/trip<!-- /const -->.
- Requests made before holds existed (sandbox only) are still "collect at pickup".

**Adding extras for a guest** *(Decided 2026-10-20, decisions-log 83)*: when a guest asks
by text or call, **Add extras** on the reservation page puts them straight on the trip, no
request and no hold. Each is charged to the saved card **off-session** at once and the
guest gets a receipt. The dialog shows the total with tax and warns that it charges their
card without asking them.
- Any confirmed trip that hasn't ended, **including once it has started** (unlike a guest's
  request).
- Unlimited mileage is refused here too (checkout-only).
- The extra is recorded *before* the charge, so a double click or a second tab can't
  charge twice (the one-per-trip index refuses the second).
- A declined card leaves the extra on the trip, "payment not in yet", and the guest is
  emailed a pay link. If Stripe refuses the request outright, the extra comes back off.
→ `src/lib/db.ts#addTripExtrasForGuest`, `src/lib/payments.server.ts#chargeExtraForGuest`,
`src/components/admin/AddExtrasModal.tsx#AddExtrasModal`

## Receipts

- The **checkout receipt never changes**. A receipt records a transaction, and a disputed
  charge turns on showing exactly what was charged when.
- Every later charge that actually took money appears **below it**, dated, with its own
  lines, tax, and refunds, then **Total paid for this trip**. Released holds, declined
  requests and failed attempts aren't transactions and don't appear.
→ `src/components/trip/AdditionalReceipts.tsx#AdditionalReceipts`
- The trip pages' totals include them too. The guest's **Total paid** (and "Total cost") is
  the checkout plus every later charge net of refunds, including any part of a deposit
  that was kept, with an "At booking / Added since" split underneath. The owners' **Total
  Earnings** is the same, less the checkout's own refund.
→ `src/lib/charges.ts#paidAfterCheckout`

## Refunding a charge

Reservation page → Additional charges → **Refund** (up to what's left on it). It goes
back to the card that paid it (5–10 business days). Partial refunds are fine; a retried
request never refunds or emails twice.
- The guest is emailed the amount and what it was for; you get a confirmation with your
  note. **Your note is for your records and isn't shown to the guest.**
- The charge shows a green **Refunded** / **Partly refunded** badge on both reservation
  pages, and the receipt adds **Refunded** and **Net paid** lines under it.
- Refunds made by a **cancellation** aren't emailed separately; the cancellation email
  lists them.
→ `src/lib/payments.server.ts#refundCharge`, `src/lib/charge-email.ts#sendChargeRefundedEmails`

## Disputes (chargebacks)

When a guest's bank disputes a payment, you're emailed immediately with the evidence
deadline. **Respond in the Stripe dashboard** (Payments → Disputes); the trip's receipts,
photos and messages are the evidence. Nothing on the site responds automatically.

## Customers are told

`/policies/terms` <!-- const:TERMS_SECTION_PAYMENT -->section 5<!-- /const -->, <!-- const:TERMS_SECTION_EXTRAS -->section 14<!-- /const -->, <!-- const:TERMS_SECTION_COSTS -->section 15<!-- /const --> and <!-- const:TERMS_SECTION_SWAP -->section 16<!-- /const --> (a changed car keeps its price and per-mile rate); the checkout consent line; the extras page ("held
on your card now"); the pay page; the receipt and pay-link emails.
