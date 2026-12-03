# Decisions log

Every policy decision about money, in the order it was made. **Decided** means you
chose it. **Proposed** means it was filled in to cover a gap and is waiting for your
review. Change it by telling Claude, and the code, the docs and the customer pages
move together.

## 2026-09-25: Stripe overhaul

| # | Topic | Decision | Status |
|---|---|---|---|
| 1 | Payment methods | Card only (credit/debit card, Apple Pay, Google Pay). "Other payment options" (Cash App, Amazon Pay, Affirm, Klarna) removed, because a deposit hold and later charges both need a card on file, and Affirm can't be saved at all. | Decided |
| 2 | Card saving | Every checkout saves the card to a Stripe Customer for later charges, with the guest's consent in the checkout agreement. | Decided |
| 3 | Deposit amount | $1,500 flat for every car, for now. Expected to change, so it lives in one constant. Lowered to $250 on 2026-12-03 (row 92). | Decided |
| 4 | Deposit timing | Placed automatically about 24 hours before pickup, or immediately if the trip is booked less than 24 hours ahead. | Decided |
| 5 | Long trips | Hold requested with extended authorization where available, and renewed before it expires: new hold first, then the old one is released. | Decided |
| 6 | Deposit declined | Lockbox code withheld until a hold succeeds. Guest and owners emailed, the system retries, the guest can update their card, and the owners can waive the deposit. | Decided |
| 7 | Deposit release | Released automatically 72 hours after the trip ends, unless the owners captured some of it or chose "keep holding". **Changed to 48 hours on 2026-10-13 (row 60).** | Decided |
| 8 | Extensions | Automatic if every added minute is free. Within 1 hour of the trip's end it becomes a request the owners approve (the card is held meanwhile). Refused if any of the time is taken. No extending after the trip has ended. | Decided |
| 9 | Extension price | Only the added billable days, at current prices for those dates, discounted at the tier for the new total trip length. | Decided |
| 10 | Invoicing | Charge the saved card directly. If it declines, email the guest a link to pay on rentbluefin.com. Our own ledger, not Stripe Invoicing. | Decided |
| 11 | Post-booking extras | Card held when the guest requests, charged when the owners approve, released if declined. | Decided |
| 12 | Cancellation | Extension charges follow the trip's own cancellation rules. Extras refunded in full (existing rule). Deposit holds released. Owner-entered charges refunded only by hand. | Decided |
| 13 | Terms of service | Claude drafts the payment sections, marked DRAFT until you (and ideally a lawyer) sign off. | Decided |
| 14 | $0 extensions | An extension that adds no billable day (e.g. two extra hours inside a day already rounded up) costs nothing and applies immediately. | **Proposed** |
| 15 | Extension rate | An extension is priced at the trip's own booking rate, so a refundable trip's extension carries the refundable premium. Per-day extras (unlimited mileage) extend with the trip. No same-day surcharge. The delivery fee isn't charged again. | **Proposed** |
| 16 | Extension refunds | On cancellation an extension gets the trip's outcome: full refund, none, or (refundable rate, cancelled late) everything back except its refundable premium. The one-day cancellation fee is only ever taken once, on the trip. | **Proposed** |
| 17 | Charge categories | Owners can charge for: damage, mileage overage, fuel, tolls, cleaning, late return, other. Amounts are entered case by case. No preset fees. | **Proposed** |

## 2026-09-27: Made while building (review these)

| # | Topic | Decision | Status |
|---|---|---|---|
| 22 | One hold per extra | Each extra requested after booking gets its own card hold, because each is approved or declined on its own and a hold can only be charged once. | **Proposed** |
| 23 | Declined extra request | If the card can't be held for an extra, that extra isn't requested (the guest sees why) rather than recorded unpaid. | **Proposed** |
| 24 | Later extras on cancellation | Extras added after booking are refunded exactly like checkout extras: in full, unless the trip itself gets no refund. | **Proposed** |
| 25 | Deposit declines | The guest and owners are emailed on the first decline in a run; the system retries every 6 hours (faster looks like card testing to banks). | **Proposed** |
| 26 | Hold renewal timing | A long trip's hold is renewed 24 hours before Stripe's deadline; the guest is emailed about it. | **Proposed** |
| 27 | Lockbox code in emails | The booking confirmation email includes the code only if the hold is already placed; otherwise the "hold placed" email carries it. | Follows from #6 |
| 28 | Payments sweep | Runs every 15 minutes as a backstop; anything a person triggers happens immediately. | Implementation |
| 29 | Refunds return tax | A refund returns the tax on the amount refunded; the tax on a kept cancellation fee is kept. | **Placeholder** (tax-todo 4) |
| 30 | Card paid on the pay page | A card the guest uses on the pay link becomes the trip's card on file; the page says so above the button. | **Proposed** |
| 31 | Security fixes | Guests can no longer edit their own booking rows or mark their own ID verified through the public API. | Fix (not a policy) |
| 32 | Webhook: declined checkout attempts | A declined card no longer marks the booking failed; the guest can retry. | Fix (not a policy) |
| 33 | Extended authorization off until Stripe enables it (2026-09-29) | Requesting it on an ineligible account failed every hold in the rehearsal. Holds are standard (~7 days, renewed) until you turn on `EXTENDED_AUTHORIZATION_ENABLED`. | Fix (not a policy) |
| 34 | Setup errors aren't the guest's fault (2026-09-29) | When Stripe refuses a request for a reason other than the card, the guest isn't told their card was declined; the owners are alerted instead. | Fix (not a policy) |
| 35 | Refund and payment totals (2026-09-29) | The cancel dialog and cancellation emails lead with the combined refund (trip + later charges), then split it. "Total paid" on the trip page and "Total Earnings" on the reservation page include every later charge, net of refunds. | Decided |

## 2026-09-27: Tax

| # | Topic | Decision | Status |
|---|---|---|---|
| 18 | Tax engine | Bluefin's own tax module, not Stripe Tax, which doesn't calculate Minnesota's 9.2% rental tax and taxes by where the guest lives rather than where the car is rented. | Decided |
| 19 | Unknown tax facts | Rates published by the Minnesota Department of Revenue go in with sources. Everything unconfirmed is a clearly marked placeholder. There's no accountant yet. | Decided |
| 20 | 5% rental vehicle fee | Not charged: you believe Bluefin is exempt (no more than 20 vehicles for rent, or $50,000 or less in fee-subject receipts the prior year). To confirm. | Decided (to confirm) |
| 21 | Tax display | Itemized at the end of checkout, above the trip total. The car page shows prices before tax. **Changed on 2026-10-20: the car page's trip total includes tax (row 81).** | Decided |
| 22a | Local rates | Saint Paul 9.875% (confirmed from the DOR guide); Minneapolis 9.025% and MSP 8.525% (placeholders); deliveries use Saint Paul's rates (placeholder). | Mixed; see tax.md |
| 22b | Taxability | Rental taxed (confirmed). Delivery, extras, mileage, fuel, cleaning, late return taxed; tolls and damage not (all placeholders). | **Placeholder** (tax-todo 4) |
| 22c | Long rentals | Trips booked for more than 28 days: sales tax only, no rental tax. Extensions don't change a trip's classification. | **Placeholder** (tax-todo 5) |
| 22d | Tax report | Sales count in the month paid; refunds reduce the month of the sale. | **Placeholder** (tax-todo 7) |
| 22e | Tax shown as two lines (2026-09-29) | Guests see "Sales tax" (state + local, one combined rate) and the rental vehicle tax, not one line per local tax. Stored and reported per rate, as the return needs. Amounts unchanged. Re-checked against Revenue Notice #06-08 (2025): the 9.2% rental tax is charged to the renter, on the same base as sales tax. | Decided |

## 2026-10-06: Vehicle swaps

An owner can move a confirmed trip onto another car before it starts, from the reservation page
(**Swap vehicle**). Only cars free for the whole trip are offered, judged the same way checkout
judges availability (other trips, Turo trips, blocked dates, the 3-hour turnaround). The owner
writes a reason, which is emailed to the guest. → `src/lib/vehicle-swap.server.ts#performVehicleSwap`

| # | Topic | Decision | Status |
|---|---|---|---|
| 36 | Swap price | The price doesn't change. There's no charge and no refund, whichever car costs more. The checkout receipt is untouched. | Decided |
| 37 | Swap mileage rate | Overage is still billed at the per-mile rate the guest was quoted, i.e. the original car's. → `src/lib/receipt.ts#buildReceipt` | Decided |
| 38 | Swap and cancellation | No special cancellation right. The normal policy applies; the email tells the guest to reply or call if the new car doesn't work, and an owner can still cancel as host (full refund). | Decided |
| 39 | Swap emails | Only the guest is emailed (the new car, the reason, and the new car's lockbox code if the deposit hold is already in place). The swap and its reason are listed on both trip pages. | Decided |
| 40 | Swap timing | Only before the trip starts, and only for confirmed trips (not unpaid holds). | Decided |

## 2026-10-07: Pickup fees and prepaid refuel

| # | Topic | Decision | Status |
|---|---|---|---|
| 41 | Pickup fees | Pickup at the home base is free. MSP airport, the MSP light rail station and the Grand Hotel Minneapolis are a flat <!-- const:LISTED_PICKUP_FEE -->$100<!-- /const --> each (they were free). Delivery stays <!-- const:DELIVERY_FEE -->$120<!-- /const -->. → `src/lib/pickup.ts#PICKUP_LOCATIONS` | Decided |
| 42 | Pickup fee refunds and tax | A pickup-location fee is treated exactly like the delivery fee: refunded in full on any refund-bearing cancellation, not charged again on an extension, and taxed (placeholder, tax-todo 4). | Decided |
| 43 | Prepaid refuel | <!-- const:EXTRA_PREPAID_REFUEL -->$70/trip<!-- /const --> (was $45). Bookings already made keep the price on their receipt. | Decided |
| 43a | Owner charges open at pickup | **Charge guest** only works once the trip has started. Before that a trip can't have caused a cost (terms, <!-- const:TERMS_SECTION_COSTS -->section 15<!-- /const -->). The saved card could technically be charged any time after checkout, and the deposit hold plays no part in it, so this rule is the only thing stopping it. Sits on top of which statuses can be charged at all. → `src/lib/charges.ts#ownerChargeBlockedReason` | Decided |

## 2026-10-07: Cancellation and status fixes

Found while fixing a cancelled trip that still showed "starts in" and a Cancel button. Full
list: [pre-launch-audit.md](pre-launch-audit.md).

| # | Topic | Decision | Status |
|---|---|---|---|
| 44 | Owner's cancellation reason | When we cancel, we can give a reason, and it is emailed to the guest under "Why we cancelled". A guest's reason still goes only to us. The owners' email now says the trip was cancelled from the reservation page instead of saying the guest cancelled. → `src/lib/cancellation-email.ts#notifyBookingCanceled` | **Proposed** |
| 45 | What can be cancelled | Only a confirmed trip or an unpaid hold. A trip already cancelled or expired is left as it is (a second click does nothing), and a completed trip can't be cancelled: refund it by hand from its charges. → `src/lib/cancellation-policy.ts#cancelDecisionFor` | **Proposed** |
| 46 | Deposit on a cancelled trip | A deposit hold still waiting on the guest's bank is cancelled with the trip. A hold that lands on the card after the trip was cancelled is released at once, with no "hold placed" email. → `src/lib/cancellation-policy.ts#ledgerActionOnCancel` | **Proposed** |
| 47 | Late extension approvals | An extension request can't be approved once the trip is no longer confirmed (it was completed by the hourly job, or cancelled), because the money would be taken without the end time moving. Decline it, and charge for any extra time separately. → `src/lib/payments.server.ts#decideExtension` | **Proposed** |
| 48 | Late payments for dates since taken | A checkout holds the car for <!-- const:PENDING_HOLD -->1 hour<!-- /const -->. If the guest pays after that and someone else has booked any of the dates meanwhile, the payment is stopped before charging when possible; if it gets through, it is refunded in full automatically, the booking is marked cancelled ("Dates taken, refunded"), and the guest and we are both emailed. Stated in the terms, <!-- const:TERMS_SECTION_BOOKING -->section 4<!-- /const -->. → `src/lib/payments.server.ts#confirmPaidCheckout`, `src/lib/db.ts#checkCheckoutStillBookable` | Decided (Liam: "do both fixes for A") |
| 49 | Owner charges after a cancellation | We can bill a trip that was cancelled after it had started (the guest had the car), but not one cancelled before pickup, an unpaid hold or an abandoned checkout. → `src/lib/booking-status.ts#ownerChargeAllowed` | **Proposed** |
| 50 | Finishing interrupted cancellations | If a cancellation stops partway (the server goes down after the trip is marked cancelled), the payments sweep completes it within about 15 minutes: the refund the guest was quoted, the later charges, the emails. We're emailed once if its refund keeps failing. → `src/lib/payments.server.ts#completeCancellation` | **Proposed** |
| 51 | Extension request at the trip's end | The hourly job leaves a trip open for up to 48 hours after its end while an extension request is unanswered, so it can still be approved. → `supabase/migrations/20261007120000_prelaunch_hardening.sql` | **Proposed** |
| 52 | An owner's own booking | An owner who books a trip for themselves and cancels it gets the guest's terms, not the full "we cancelled" refund. Only cancelling someone else's booking counts as the business cancelling. Found in the 2026-10-08 rehearsal, where an owner's non-refundable test booking was refunded in full. → `src/lib/booking-status.ts#cancelsAsBusiness` | **Proposed** |
| 53 | Keeping the driver's licence | When a guest's ID verification succeeds, we copy what Stripe read from the licence (legal name, date of birth, licence number, issuing state and country, issue and expiry dates, address) into a table only owners can see. Stripe shares the sensitive parts only for 48 hours, so it's copied at once. The photos and selfie stay at Stripe: shown in the CRM for 48 hours, then through the Stripe Dashboard. → `src/lib/identity.server.ts#recordVerifiedIdentity` | Decided (Liam, 2026-10-12) |
| 54 | What a block stops | A blocked customer can't book, verify an ID, extend a trip, request extras or post a review. They can still sign in, see trips and receipts, and pay what they owe. Nobody is emailed; they see a neutral "contact us" message. Stated in the terms, <!-- const:TERMS_SECTION_REFUSAL -->section 19<!-- /const -->. → `src/lib/blocks.server.ts#assertNotBlocked` | Decided (Liam, 2026-10-12) |
| 55 | What a block matches | The account, and its driver's licence number. A new account that verifies a blocked licence is blocked automatically and the owners are emailed once. No email, phone, card or IP blocking. → `src/lib/blocks.server.ts#checkLicenseAgainstBlocks` | Decided (Liam: "if you think only by license number is the most efficient… then do that") |
| 56 | Blocking and existing trips | Blocking never cancels a confirmed trip; the dialog lists them, and an owner cancels any from its reservation page (a full refund, as for any trip we cancel). It does close every checkout the guest could still pay, including expired ones whose payment could otherwise revive them. → `src/lib/open-checkouts.server.ts#releaseOpenCheckouts` | **Proposed** |
| 57 | Unblocking | Unblocking a customer lifts every block on the same person: their account's, the one on their licence (which may sit on another account), and any automatic copies. The history is kept. Admins can't be blocked. → `src/lib/blocks.server.ts#unblockCustomer` | **Proposed** |
| 58 | Draft terms and privacy policy | Both written in full on 2026-10-12, marked as drafts. Anything not decided is a visible "Owner decision" placeholder, anything a lawyer should check is marked "Legal review"; none of it is guessed. Every marker is listed in [policy-review.md](policy-review.md). The terms were reordered (eligibility and booking first); section numbers come from `src/lib/policy-sections.ts#TERMS_SECTIONS`. | Decided (Liam: "fully write the drafts… keep it apparent that it all needs to be reviewed") |
| 59 | Privacy notices at checkout | The ID verification step says what Stripe keeps and what we keep, with a link to the privacy policy. The checkout agreement line adds "and I've read the privacy policy". | **Proposed** |

## 2026-10-13: Deposit release

| # | Topic | Decision | Status |
|---|---|---|---|
| 60 | Deposit release window | The hold is released once we've inspected the returned car, usually the same day, with the reservation page's **Release** button. If nobody releases it, it's released automatically <!-- const:DEPOSIT_RELEASE_AFTER_HOURS -->48<!-- /const --> hours after the trip ends (was 72). Same exceptions as before: a capture, or **Keep holding**. The terms, FAQ, trip page and "hold placed" email say "once we've inspected the car, no later than 48 hours". The terms add that if we find damage or other costs we may keep the hold longer while we assess them, and we'll email the guest if we do: pressing **Keep holding** sends "We're keeping your security hold for now" (once per switch-on; switching it back off sends nothing). → `src/lib/payments.server.ts#setDepositKeepHolding` → `src/lib/deposit.ts#DEPOSIT_RELEASE_AFTER_HOURS` | Decided (owners, via Liam: "48 hours should be enough") |
| 61 | Driver's licence only | ID verification accepts a driver's licence only, not a state ID card or passport: those prove who someone is, not that they may drive. An unfinished verification started under the old rule is replaced with a new one. Accounts already verified with another document stay verified (sandbox only so far). Stated in the terms, <!-- const:TERMS_SECTION_ELIGIBILITY -->section 2<!-- /const -->. → `src/lib/db.ts#IDENTITY_DOCUMENT_TYPES` | Decided (Liam: "yes, only accept driver's licenses") |

## 2026-10-15: Extended authorization

| # | Topic | Decision | Status |
|---|---|---|---|
| 74 | Extended authorization on | Stripe support enabled extended authorization on blended pricing, so deposit holds now ask for a hold of up to 30 days instead of ~7 (replaces the "off until Stripe enables it" fix, row 33). Whether a hold gets it depends on the card; the deadline Stripe sets is what renewal goes by. Only deposit holds ask for it. No customer wording changes: the terms already say a hold may be renewed. → `src/lib/deposit.ts#EXTENDED_AUTHORIZATION_ENABLED` | Decided (Stripe approval, 2026-10-15) |

## 2026-10-13: Vehicles page and pricing rules

Full detail in [pricing-rules.md](pricing-rules.md).

| # | Topic | Decision | Status |
|---|---|---|---|
| 62 | Automatic pricing rules | Each car's base daily price × a busy, slow or weekend multiplier, set by the owners on **Vehicles → Pricing**. Starting values: busy ×1.4, slow ×0.85, weekend ×1.1. Stored in the database, so changing them needs no deploy. → `src/lib/pricing.ts#dailyPrice` | Decided (Liam: "busy times… maybe 1.4, and for slow times maybe 0.85… weekends, maybe 1.1 for now") |
| 63 | Weekend days | Friday, Saturday and Sunday, changeable on the same page. | Decided (Liam) |
| 64 | Combining rules | Multipliers multiply: a busy weekend day is base × busy × weekend. | Decided (Liam) |
| 65 | Typed calendar prices | A price typed for a date on the calendar wins outright, with no multiplier on it. | Decided (Liam) |
| 66 | Busy and slow periods | Specific date ranges, inclusive, with a "copy to next year" button; never repeating rules. No two periods may share a date. | Decided (Liam) |
| 67 | Rounding and limits | A rule-adjusted day is rounded to whole dollars. Multipliers must be <!-- const:PRICING_MULTIPLIER_RANGE -->0.5 to 3<!-- /const -->, to catch typos. | **Proposed** |
| 68 | Price changes and booked trips | Changing a base price, a multiplier or a period never changes a trip already booked. Extensions use the prices (rules included) in force when they're requested. The terms say prices vary by date (<!-- const:TERMS_SECTION_BOOKING -->section 4<!-- /const -->). | Decided (with the plan, 2026-10-13) |
| 69 | Per-mile rate frozen at booking | Checkout stores the per-mile rate with the trip, and receipts read it back, so editing a car's price or per-mile fee can't re-rate trips already booked. The terms already promised "the per-mile rate shown when you booked". Busy trips pay the full per-mile fee and slow trips less, because the rate follows the trip's average daily price. → `src/lib/receipt.ts#mileageRateFor` | Decided (with the plan, 2026-10-13) |
| 70 | Unlisting a car | An unlisted car's page stays up but can't be booked; checkout refuses it on the server. Unlisting cancels checkouts in progress on that car and leaves booked trips alone. → `src/lib/vehicles.ts#setVehicleListed` → `src/lib/availability.server.ts#assertCarIsListed` | Decided (Liam: "Page stays, can't book") |
| 71 | VINs | Stored admin-only in `car_secrets`, entered by Liam directly in Supabase (all nine cars, 2026-10-14). Each car's page shows the VIN read-only, with a link to NHTSA's recall lookup. No editing on the site. | Decided (Liam, 2026-10-14: "just have them show the number and have that one link") |
| 72 | Change history | Every change from the Vehicles and Pricing pages is logged with who and when; a lockbox code change is logged without the code. | Decided (Liam) |
| 73 | Trip counts | A car's trip count is lifetime trips, Turo and Bluefin together, shown as "4.9 ★ (89 trips)". Liam enters each car's Turo count once in Supabase (`cars.turo_trip_count`, with the moment as `turo_trip_count_at`). The site then adds every Turo trip the email sync sees end after that moment, and every completed Bluefin trip. Until a car's Turo count is entered, it shows Bluefin trips only. → `src/lib/fleet-view.ts#tripCount` | Decided (Liam, 2026-10-14) |

## 2026-10-20: Who may drive, smoking and pet fees

| # | Topic | Decision | Status |
|---|---|---|---|
| 75 | Minimum age | Every driver, the renter and each additional driver, must be at least <!-- const:MIN_DRIVER_AGE_YEARS -->25<!-- /const --> on the day the trip starts. Checkout refuses a younger renter, judged by the verified licence's date of birth when we kept it, otherwise the profile's. A paid booking is never refused afterwards. → `src/lib/eligibility.server.ts#assertMeetsMinimumAge` | Decided (Liam: "It is 25", "25 for everyone") |
| 76 | Additional drivers verify their licence | Adding a driver emails them an invite. They sign in or create an account and verify their own licence through Stripe Identity before the trip starts. Until they're verified they may not drive. The rental agreement for drivers comes later. → `src/lib/driver-invites.server.ts#acceptInvite` | Decided (Liam: "The new driver needs to verify their driver's license as well") |
| 77 | Smoking fee | No smoking or vaping. A car returned smelling of smoke, or with ash or burns, is charged at least <!-- const:SMOKING_FEE_MINIMUM -->$250<!-- /const -->, more if the cleaning costs more. Taxed as cleaning. → `src/lib/charges.ts#CHARGE_CATEGORIES` | Decided (Liam: "a smoking fee of $250 or more") |
| 78 | Pets and pet hair | Pets are allowed. Excessive animal hair is charged at least <!-- const:PET_HAIR_FEE_MINIMUM -->$250<!-- /const -->, more if the cleaning costs more. Taxed as cleaning. → `src/lib/charges.ts#CHARGE_CATEGORIES` | Decided (Liam: "Pets allowed, $250 if excess hair") |
| 84 | No floor on the smoking and pet-hair fees | The $250 is what the terms tell guests and what **Charge guest** starts at. An owner can charge any amount, less included. A floor was built at first and then removed. → `src/lib/charges.ts#chargeCategoryDefaultAmount` | Decided (Liam: "Us admins should have complete freedom") |
| 79 | Tax on pickup-location fees | The $100 airport, hotel and train-station fee stays taxed as a delivery charge until the accountant answers (tax-todo.md item 4). Minnesota counts delivery charges in the taxable price of a taxable rental, and it taxes some labor, car cleaning among it, so "labor isn't taxed" doesn't hold here. → `src/lib/tax.ts#TAXABILITY` | Decided (Liam, 2026-10-20: keep taxing, ask the accountant) |
| 80 | No guest "Invoices" section | Removed from the trip page: it only opened the receipt, which "View detailed receipt" already does. Turo's host invoices are covered by **Charge guest**, which charges the saved card and emails a pay link if that fails. | Decided (Liam, 2026-10-20) |

## 2026-10-20: Car page price display

| # | Topic | Decision | Status |
|---|---|---|---|
| 81 | Car page total includes tax | Once dates are chosen, the car page leads with the trip's total **with tax** (default rate, no extras), the same figure checkout opens on, and the price-details dialog itemises the tax. The daily rate stays before tax. A length discount is a green pill inside the trip box ("3-day discount −$11.50"), not a struck-through price, because the old "was" price left out the pickup fee and could be lower than the real one. Replaces row 21's "car page shows prices before tax". → `src/routes/fleet/$carSlug.tsx`, `src/components/PriceBreakdown.tsx` | Decided (Liam, 2026-10-20: approved in the car page critique plan) |
| 82 | Shorter-trip hint | When a trip runs no more than <!-- const:SHORT_LAST_DAY_HOURS -->3<!-- /const --> hours past a whole day, the car page says when to return to drop that day and what it saves, with tax. No price changes: billing is still whole 24-hour periods from pickup. → `src/lib/trip-length-hint.ts#shorterTripHint` | Decided (Liam, 2026-10-20: "I like the return earlier and save hint"; the 3-hour threshold is our default, not discussed) |
| 83 | Owners extend and add extras for a guest | When a guest asks by text or call, an owner can extend the trip or add extras from the reservation page with no request to approve: applied at once and charged to the saved card off-session, with a warning in the dialog that it charges the card without asking the guest. An owner's extension is never a last-hour request. Extras work mid-trip too; unlimited mileage stays checkout-only. Prices are the same as the guest's own. A declined card gets the guest a pay link. Stated in terms "Extending your trip" and "Extras". → `src/lib/booking-status.ts#actsAsBusiness`, `src/lib/db.ts#addTripExtrasForGuest` | Decided (Liam, 2026-10-20: "the freedom to automatically just extend and add extras … should give a small warning to the admin") |
| 85 | No Stripe Link, no bank payments | Guests pay by card only (Apple Pay and Google Pay included). Stripe adds Link to card-only payments by itself, along with Link's "Bank" option, so every payment form turns Link off (checkout, the pay link, updating a trip's card). Link should also be off in each Stripe account's Dashboard. Found by the browser checkout test in a fresh sandbox, which offered "Bank $5 back". The terms already said cards only. → `src/lib/stripe-client.ts#paymentElementOptions` | Decided (Liam, 2026-10-21: "I dont want bank account payments or Link") |
| 87 | Checkout keeps the card when the total changes | Changing the rate or an extra on the payment step changes the amount on the existing PaymentIntent instead of rebuilding it, so the typed card and the ticked consent box survive. Only before payment starts; otherwise rebuilt as before. Book waits for the server's price, and the page checks the intent's amount against the button before charging. → `src/lib/db.ts#intentForBooking`, `src/lib/checkout-intent.ts#checkoutIntentAmountUpdatable` | Decided (Liam, 2026-10-26: "do everything" after the checkout critique) |
| 88 | Unbacked claims removed from the rate dialog | The non-refundable dialog no longer mentions an "extenuating circumstances policy" or "trip changes allowed". Neither exists. → `src/components/checkout/BookingRateInfoModal.tsx#BookingRateInfoModal` | Decided (Liam, 2026-10-26: "Remove both now") |
| 89 | Security hold stated once at checkout | The <!-- const:DEPOSIT_AMOUNT -->$250<!-- /const --> hold is stated once, in the consent line right above Book (refundable, placed about <!-- const:DEPOSIT_PLACE_BEFORE_HOURS -->24<!-- /const --> hours before pickup). A second copy under the summary's total was added on 2026-10-26 and removed on 2026-10-28 as redundant. Wording only; the hold itself is unchanged. → `src/components/checkout/PaymentStep.tsx#PaymentStep` | Decided (Liam, 2026-10-28: "reduce redundancy") |
| 90 | No consent to automated texts | The phone field asked guests to consent to "automated text messages"; nothing sends any. It now says we'll call or text about the trip. If automated SMS is ever added, consent must come back with it. → `src/components/checkout/DriverInfoStep.tsx#DriverInfoStep` | **Proposed** |
| 86 | Car cards show a real trip's total | Each homepage "Available this week" card shows a real <!-- const:EXAMPLE_TRIP_DAYS -->3<!-- /const -->-day trip (10 AM to 10 AM, the earliest that fits, starting tomorrow at the soonest) and its total with tax, instead of the daily rate. A car with no such trip this week isn't featured. On /fleet, a search with dates and both times shows each car's total for that trip; with no times it shows the daily rate, marked "before tax". Either total is the car page's quote for that trip: home base, default rate, no extras. The homepage's price section states tax, fees, discounts, day-by-day pricing, the same-day surcharge and the deposit, all from the constants. → `src/lib/homepage.ts#exampleTripFor`, `src/lib/db.ts#getFeaturedCars`, `src/lib/db.ts#getAvailableCars` | Decided (Liam, 2026-10-21: "examples of real trips for the next week … tells the exact price of it including tax", then "show trip totals on /fleet when dates and times are set"; 3 days and leaving cars out were his picks) |

## 2026-12-03: Trips booked close to pickup

| # | Topic | Decision | Status |
|---|---|---|---|
| 91 | No rate choice inside 24 hours of pickup | A trip booked less than <!-- const:LATE_BOOKING_WINDOW_HOURS -->24<!-- /const --> hours before pickup is offered no refundable rate. It's booked at the non-refundable price with <!-- const:LATE_BOOKING_GRACE_HOURS -->1<!-- /const --> hour of free cancellation from booking, then no refund, and checkout says so in one line instead of a choice, as Turo does. The refundable rate sells "free until 24 hours before pickup", which such a trip never has. Found in rehearsal: the checkout's refundable line promised a deadline already 14 hours past. The server applies the rule whatever the request asks for, measured from the booking's own time. Stated on the cancellation policy page. → `src/lib/cancellation-policy.ts#bookableRate`, `src/components/checkout/BookingRateSection.tsx#BookingRateSection` | Decided (Liam, 2026-12-03: "B, at the non-refundable price") |

## 2026-12-03: Deposit amount and credit cards only

| # | Topic | Decision | Status |
|---|---|---|---|
| 92 | Deposit lowered | The security hold is <!-- const:DEPOSIT_AMOUNT -->$250<!-- /const --> for every car and every card (was $1,500, row 3). The checkout consent line, terms, FAQ, homepage, trip pages and emails all read the constant. Holds already placed keep the amount they were placed for. → `src/lib/deposit.ts#DEPOSIT_AMOUNT` | Decided (Liam, 2026-12-03: "security deposit (card hold) changed site wide to $250") |
| 93 | Credit cards only | No debit or prepaid cards, for the trip, the deposit hold or any later charge (replaces row 1's "credit/debit"). The deposit stays the same <!-- const:DEPOSIT_AMOUNT -->$250<!-- /const --> for every card; a higher hold for debit cards was considered and turned down. Every card form refuses debit and prepaid cards; Google Pay is turned off because Stripe can't filter debit cards out of it. The server keeps a card as the trip's card on file only if Stripe says it's credit, so the hold never goes on any other card: a trip paid with one that slipped past has no card on file until the guest adds a credit card. Stated in the terms ("Payment"), the FAQ and above every card form. May be revisited if it costs bookings. → `src/lib/card-funding.ts#isCreditCard`, `src/lib/payments.server.ts#recordBookingPaymentMethod` | Decided (Liam, 2026-12-03: "let's have ONLY credit cards for now, we may change later if this impacts us. No prepaid either") |
