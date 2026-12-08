# Insurance, the rental agreement, and the pickup and return checks

Decided by Liam on 2026-12-03 (decisions-log rows 94–101). This is what a renter must do after
booking, what the owners check, what the contract is, and where it can conflict with our own
terms. Every rule here is also stated on `/policies/terms` ("Insurance and protection") and
`/policies/cancellation` ("If your insurance isn't verified").

## The rule

> "Under no circumstances will we ever allow someone to drive before we verify their policy, and
> of course no code until then either." (Liam, 2026-12-03)

- **Checkout is unchanged.** Insurance comes after booking, so nobody waits on an owner to pay.
  The checkout page says so above the consent line, and the consent sentence includes it
  (`src/components/checkout/PaymentStep.tsx`).
- **After booking, the renter's trip page asks for:**
  - their policy's **declarations page**, or if they can't find it, an **insurance card photo**
    plus the agent's or insurer's phone;
  - company, policy number and that phone;
  - their authorization for us to contact the insurer or agent: pressing Continue, with the
    sentence saying so beside the button (a separate tick until 2026-12-04).
- **Then they sign the rental agreement**, filled in for them: typed name, a drawn signature and
  the e-signing consent (`src/lib/rental-agreement.ts#SIGNING_CONSENT`).
- **The owners verify the insurance by hand**, from the reservation page. They check that the
  renter is named, the policy is active through the trip's end, and it includes **liability,
  collision and comprehensive** coverage (Liam, 2026-12-04), and enter the policy's end date.
  Approving countersigns the agreement.
- **No lockbox code until the trip is ready.** `src/lib/lockbox.server.ts#guestLockboxCode` gives a
  guest the code only when the deposit hold is in (or waived) **and** readiness is `ready`. Every
  path goes through it: the trip page, the emails and the swap email.
- **Only the renter provides insurance.** Additional drivers verify their licence and sign the
  trip's one agreement, which doesn't gate the code: the renter must be at pickup.
- **Reuse:** the renter's **newest** submission, once verified and while its recorded policy end
  date covers the next trip, is offered again ("Still insured with …?",
  `src/lib/trip-requirements.ts#insuranceCovers`). Sending a new policy replaces every earlier
  one (`src/lib/trip-requirements.ts#currentInsurance`, 2026-12-08): while the new one waits for
  review or after we reject it, nothing is offered. Trips already approved on an older policy
  keep it. The CRM labels the older ones "Replaced".

## The deadline, reminders and cancelling

Due <!-- const:REQUIREMENTS_DUE_AFTER_BOOKING_HOURS -->24<!-- /const --> hours after booking, or
<!-- const:REQUIREMENTS_DUE_BEFORE_PICKUP_HOURS -->12<!-- /const --> hours before pickup if that's
sooner (Liam's choice). When pickup is <!-- const:FAR_PICKUP_DAYS -->7<!-- /const --> or more days
after booking, <!-- const:REQUIREMENTS_DUE_AFTER_BOOKING_FAR_HOURS -->48<!-- /const --> hours
instead of 24 (Liam, 2026-12-04, decisions-log 103). Never less than
<!-- const:REQUIREMENTS_MIN_HOURS_AFTER_BOOKING -->6<!-- /const --> hours after booking (**Proposed**),
and a trip booked less than 12 hours ahead is due by pickup
(`src/lib/trip-requirements.ts#requirementsDeadline`).

The payments sweep sends, each at most once (`src/lib/trip-requirements.server.ts#sendRequirementsNotices`,
claimed on its own `bookings` column and released if the email fails):

| When | To | What |
|---|---|---|
| <!-- const:FIRST_REMINDER_AFTER_HOURS -->2<!-- /const --> hours after booking, nothing sent yet | Renter | "One step left" |
| <!-- const:FINAL_NOTICE_BEFORE_DEADLINE_HOURS -->6<!-- /const --> hours before the deadline | Renter | "Last reminder", with the cancellation warning |
| At the deadline | Owners | "Insurance not done", with the cancel link |
| <!-- const:PICKUP_ALERT_BEFORE_HOURS -->2<!-- /const --> hours before pickup, not ready (verifying included) | Owners | "Not ready for pickup" |

The times are **Proposed** (filled in around Liam's deadline). **Nothing cancels automatically.**

**An owner cancels under the guest's own terms** (`bookings.cancellation_terms = 'guest'`,
`src/lib/booking-status.ts#refundsAsBusiness`). The refund is exactly what the guest would get
cancelling themselves at that moment: in full inside their free window, otherwise as their rate
allows. Without this, never sending proof would be a free way out of a non-refundable rate. The
cancel dialog starts on the guest's terms once the deadline has passed, and the owner can switch
it. Any other owner cancellation is still a full refund. See `cancellation-and-refunds.md`.

## Readiness, not a booking status

The trip stays `confirmed`: it's paid and its dates are held, and the calendar, availability,
cancellation, the deposit and the status trigger all go by that.
`src/lib/trip-requirements.ts#tripReadiness` works out the rest on each load:

| Readiness | Renter sees | Owners see |
|---|---|---|
| `needs-insurance` | Action needed | Awaiting insurance |
| `needs-signature` | Action needed | Awaiting signature |
| `verifying` | Verifying insurance | Verify insurance |
| `ready` | Ready for pickup | Ready |

A rejection ("Couldn't verify", with a reason emailed to the renter) puts the trip back to
`needs-insurance`, and a new submission is signed afresh. An owner can withdraw an approval,
which withholds the code again.

## Emails at booking

- **One email at booking, for every trip.** The welcome email
  (`src/lib/welcome-email.ts#notifyGuestBookingConfirmed`) carries the "One step left" block, and
  for a late booking whose hold went on at confirmation, the hold paragraph too. It claims the hold's
  `receipt_sent_at`, and `src/lib/charge-email.ts#sendDepositHeldEmail` skips a first hold before
  the welcome email has gone. A trip booked inside a day used to get three or four emails.
- **The code goes out once**, in whichever email opens the gate last: the hold email when the trip
  is already ready, or "You're all set" (`src/lib/requirements-email.ts#sendTripReadyEmail`) on
  approval when the hold is already in. Each email without the code says why.

## The contract

GMI's **B-105** (`src/assets/rental-agreement/b105.pdf`, a fillable PDF from the business's
insurer). **GMI allowed us to edit it** (2026-12-04), so the terms are ours, edited clause by
clause from GMI's (below, "What we changed and why"). Each version is a PDF made of:

1. **Page 1, GMI's form, filled in** (`src/lib/rental-agreement.ts#rentalAgreementForm`). The
   title "US Choice Auto Rental Systems Rental Contract" is covered with
   "Bluefin Rentals LLC Rental Agreement" (`src/lib/rental-agreement.ts#agreementTitle`), and the
   footer's "CALL RENTAL OFFICE" becomes "then text or call us at" our number
   (`src/lib/rental-agreement.ts#agreementFooter`). The business name and address are stamped in
   the header. The renter's signature and the first driver's are drawn in their boxes.
2. **Page 2, our terms** (`src/lib/rental-agreement.ts#agreementTerms`), set as text, with B-105's
   numbering and a "Based on FORM B-105 REV 2023" line. GMI's own page 2 is removed. **A draft**
   (`src/lib/rental-agreement.ts#AGREEMENT_TERMS_IS_DRAFT`, `LR-RENTAL-AGREEMENT`) until a lawyer
   reads it. The text is one function, so the PDF and any page quoting it can't differ.
3. **Page 3, the signature record** (only once someone has signed): every signer's drawn
   signature, typed name, email, time, IP and browser; our countersignature line; the terms
   version (`src/lib/policies.ts#TERMS_VERSION`); the e-sign consent quoted word for word; and a
   SHA-256 of the filled-in data. A long damage list continues here too.

**Versions are never rewritten** (the `price_quote` rule). Each is a new row in
`rental_agreements` with its own stored PDF (`src/lib/rental-agreement.server.ts#createAgreementVersion`):

| Kind | Made when | By |
|---|---|---|
| `signed` | The renter signs, or a driver signs | `src/lib/trip-documents.ts#signRentalAgreement`, `#signDriverAgreement` |
| `countersigned` | The owners approve the insurance, or verified insurance is reused | `#reviewInsurance`, `#signRentalAgreement` |
| `amendment` | A vehicle swap, a paid extension, the pickup check | `src/lib/rental-agreement.server.ts#recordAgreementChange` |
| `closeout` | The return check, then whenever the Rental Return block changes | `src/lib/inspection.server.ts#recordInspection`, `#refreshCloseout` |

A partial unique index allows one renter signature per insurance submission and one per driver,
so two tabs signing at once store one signature.

**One shared agreement per trip** (Liam, 2026-12-07: "where's the rental agreement with
everyone's signature and all complete information?"). This is how a rental counter works: one
contract, the renter and each additional driver signing it.

- **Every new version draws every signature.** Each drawn signature is kept on its own in the
  `rental-agreements` bucket (`src/lib/rental-agreement.server.ts#signaturePath`), and
  `src/lib/rental-agreement.server.ts#loadSigners` puts back the renter's (for the current
  insurance submission) and each signed driver still on the trip, in the order they were added.
  Ours is the typed approval line. So **the newest version is the complete one**.
- A signature from before 2026-12-07 has no stored drawing; its version shows it as text.
- **The renter and every signed driver see only the current version**
  (`src/lib/trip-documents.ts#getTripRequirements`, `#getDriverAgreement`). The owners see it plus
  "Earlier versions". Earlier versions are never rewritten, so they stay as signed.
- A driver sees the renter's details, as on a paper contract (the separate driver's copy that
  hid them, `forDriverCopy`, was removed). The invite page shows the driver a summary
  (`src/lib/rental-agreement.ts#driverAgreementSummary`) and links the signed PDF.

### Field map (page 1)

| B-105 field | Filled from |
|---|---|
| CONTRACT | First 8 characters of the booking id |
| Last / First / MI, DOB, licence no. / exp. / state | The verified licence (`customer_identities`); the profile name if there's none |
| Home address, city, state, zip, phones | The profile (typed at checkout) |
| Business phone, employer | Blank |
| Additional driver block | The first driver added (the rest by name in Notes, signing on page 3) |
| Insurance company / phone, agent / phone | The insurance submission. The policy number goes in Notes |
| Notes / payment information | Reservation, pickup, policy number, other drivers, amount paid and card, terms version |
| Unit, make/model, color, VIN, tag | The car the trip was priced on; `car_secrets.vin`; the plate |
| Replacement vehicle block | The car after a swap |
| Extend To Date, Extended Rate | Paid extensions |
| Date/time out, date due in | Trip start and the booked end, in lot time |
| Free miles, per day, additional rate | The allowance, `MILES_INCLUDED_PER_DAY`, the quoted car's per-mile rate; "Unlimited" with the extra |
| Day rate, days, extras and fees, total | The stored quote. Day rate is the trip's day prices (weekend and busy days, after discounts) divided by its days, so Day rate × days is the trip price; Notes says it's an average. Extras and the pickup fee are their own lines |
| Miles out, Gas out, damage lines | The pickup check |
| Miles in, Gas in, total and excess miles, date/time in | The return check |
| Rental Return block | `src/lib/rental-agreement.ts#agreementCloseout`: owners' charges by category (mileage → Excess Miles, fuel → Gas, the rest and any kept deposit → Other Charges), tax, refunds, what's unpaid, the deposit's outcome |
| Mile radius, the "RCP" fields | Blank (`OD-TRAVEL-AREA`) |

## What we changed and why

GMI allowed edits (2026-12-04), so instead of the addendum Liam first chose (2026-12-03: keep
B-105 whole and add a page), we edited B-105's own terms so they agree with `/policies/terms`.
B-105's numbering is kept. Liam's answers (2026-12-04) are quoted in decisions-log 105–112.

| § | GMI's B-105 said | Ours says | Why |
|---|---|---|---|
| 1 | "We" = "the business named on the reverse side"; the agreement is "both sides of this form". | "We" = Bluefin Rentals LLC by name; "every page of this form, and the terms named in section 10". Age from `src/lib/additional-drivers.ts#MIN_DRIVER_AGE_YEARS` (<!-- const:MIN_DRIVER_AGE_YEARS -->25<!-- /const -->). | Page 1 had no business name, and the agreement is now three pages. |
| 2 | Rental, indemnity, warranties. | Kept. | |
| 3 | Return "to our rental office"; after-hours returns are the renter's risk "until we inspect it upon our next opening". | Return to the return location in your booking, at the booked time; the renter is responsible until it's there, locked, with the keys returned as we instructed. | There's no rental office; returns are by lockbox. |
| 4 | The renter pays damage up to repair or actual cash value, loss of use, diminished value, administrative expenses. | **Kept in full**, plus "damage caused by a pet or other animal carried in the Vehicle". Towing and storage stay under §7(f). | Liam: "loss of use, plus whatever else is common or in GMI's terms, each listed explicitly". The terms ("Accidents and damage") now list each. Resolves `OD-LOSS-OF-USE`. |
| 5 | Prohibited uses, (a)–(s). (e) "carrying persons or property for hire". (h) geographic limits "indicated on the reverse". | Kept. (e) adds "**including rideshare and delivery driving**"; (h) "indicated on page 1". | Spells out what (e) already meant; resolves `OD-RIDESHARE`. The mile radius stays blank (`OD-TRAVEL-AREA`). |
| 6 | Insurance: the renter's insurance is primary; where the law requires it or the renter has none, "the Policy" gives secondary liability cover at the legal minimum; rejects PIP and no-fault "where permitted by law". | **Kept word for word.** | Liam: "keep GMI's §6 as written". We require liability, collision and comprehensive. Resolves `OD-INSURANCE-COVERAGE` and `OD-FLEET-LIABILITY`. The no-fault sentence is for the lawyer (`LR-RENTAL-AGREEMENT`). |
| 7 | Charges (a)–(k): (g) <!-- const:RECOVERY_FEE_BASE -->$50<!-- /const --> plus <!-- const:RECOVERY_FEE_PER_MILE -->$5<!-- /const -->/mile recovery; (h) collection and attorney costs; (i) <!-- const:LATE_PAYMENT_FEE_PERCENT_PER_MONTH -->2<!-- /const -->%/month late fee; (j) returned check fee; (k) cleaning "not to exceed $350". | (a)–(i) kept, the figures from `src/lib/charges.ts#RECOVERY_FEE_BASE`, `#RECOVERY_FEE_PER_MILE`, `#LATE_PAYMENT_FEE_PERCENT_PER_MONTH`. The returned-check fee is removed. The new (j): cleaning at cost, and the smoking and pet-hair fees in our terms (at least <!-- const:SMOKING_FEE_MINIMUM -->$250<!-- /const --> each). | Liam kept the §7 fees; the terms ("Costs after your trip") now state them (`LR-AGREEMENT-FEES`). We take no checks. The $350 cap contradicted our fees. None is charged automatically: an owner charges them through Charge guest. |
| 8 | "Deposit". | "Security Hold". | It's a card hold, not a deposit (terms, "Security deposit"). |
| 9 | Your property. | Kept. | |
| 10 | Changes only in writing; extending means returning the car "to our rental office for inspection and written amendment"; "This Agreement constitutes the entire agreement". | Changes in writing from us, including by email or text; extend through the trip page or by asking us, each confirmed by email and part of the agreement; the agreement **includes the Terms of Service and Cancellation Policy** accepted when booking (version and links printed), and **where they differ, the Terms of Service govern**. | Unedited, "entire agreement" could void the cancellation policy, the card authorization, the deposit rules, extensions, extras and swaps, and every online extension would breach it. |
| 11 | Miscellaneous. | Kept, plus: electronic signatures count as handwritten ones. | Everyone signs online. |

The edit and the terms now agree: age 25, the renter pays tickets, the hold can cover what's
owed, no liability for belongings, a substitute vehicle counts as the vehicle.

**Nothing in this edit is charged automatically.** Loss of use, diminished value,
administrative costs, recovery, collection costs and late fees are charged, if ever, by an
owner through Charge guest (Damage or Other), and so untaxed. Whether that's right is in
`tax-todo.md` item 4.

## Questions still open

- A lawyer's read of the edited terms (`LR-RENTAL-AGREEMENT`, `LR-AGREEMENT-FEES` in
  `policy-review.md`).
- The travel area (`OD-TRAVEL-AREA`): the mile radius on page 1 stays blank until decided.

## The pickup and return checks

On the reservation page (`src/components/admin/TripInspectionSection.tsx`), laid out for a phone
at the car. One row per trip and kind in `trip_inspections`; saving again corrects it.

- **Pickup check**, from <!-- const:PICKUP_CHECK_OPENS_HOURS -->48<!-- /const --> hours before the
  trip (**Proposed**): the odometer (owners type it, Liam's choice), pre-filled from the car's
  highest earlier reading; fuel taps; damage carried forward from the car's last check. A reading
  below the car's last one needs "correcting an earlier reading" ticked.
- **Return check**, once the trip has started: odometer in (not below the reading out), fuel in,
  when it came back, new damage. With a hold on the card it ends with **"All good: release the
  hold"** or **"Keep the hold, there's a problem"** (Liam's choice), through the same
  `releaseDepositHold` / `setDepositKeepHolding` the deposit section uses, so the guest is
  emailed either way and a double press acts once. The 48-hour automatic release is unchanged.
- **Miles driven** (`bookings.miles_driven`) is written from the two readings. The page's overage
  and the "Charge guest" mileage pre-fill already read it. Nothing is charged automatically.
- `src/lib/inspection.ts#returnFindings` shows miles, the overage at the trip's quoted rate,
  whether fuel came back low (not with the Prepaid refuel extra), and whether it was late. The
  late fee itself is still `OD-LATE-RETURN`.
- **The guest's trip page shows the pickup record** (odometer, fuel, damage), and every pickup
  message asks them to text us about anything not listed before they drive (**Proposed** wording,
  `src/lib/trip-messages.ts#buildPickupMessage`).

## Kept, and who sees it

Private buckets `insurance-documents` (photos re-encoded in the browser, which strips location
data; PDFs as uploaded) and `rental-agreements` (each version's PDF, and each drawn signature),
read through short-lived signed links. The renter and each signed driver see the current
agreement; owners see everything. How long
insurance documents are kept is open (`OD-INSURANCE-RETENTION`). Signed agreements are part of
the booking's record. The privacy policy says all of this.

## Tests

`tests/trip-requirements.test.ts`, `tests/rental-agreement.test.ts`, `tests/inspection.test.ts`,
`tests/drivers.test.ts` ("the driver's rental agreement"). Mutation-checked on 2026-12-04: the
lockbox gate, the single late-booking email, the reminder claim under racing sweeps, the
guest-terms refund, the swap and extension amendments, miles driven, the close-out refresh on a
later release, and its dedupe. On 2026-12-07: the shared agreement (every signer drawn on each
new version; the renter and drivers shown only the current one; the boxes on page 1) and the
Day rate as the trip's average. Rehearsal: go-live checklist Test 28.
