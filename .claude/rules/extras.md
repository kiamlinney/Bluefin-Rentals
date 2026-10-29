---
paths:
  - "src/lib/extras*.ts"
  - "src/routes/_authed.trips.$bookingId_.extras.tsx"
  - "src/components/checkout/ExtrasSection.tsx"
  - "src/components/admin/AddExtrasModal.tsx"
  - "src/components/admin/OwnerChargeWarning.tsx"
  - "src/components/trip/TripExtrasSection.tsx"
  - "src/lib/receipt.ts"
  - "src/lib/pricing.ts"
  - "supabase/migrations/*extras*"
---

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
