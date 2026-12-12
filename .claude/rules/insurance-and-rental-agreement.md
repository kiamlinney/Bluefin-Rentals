---
paths:
  - "src/lib/trip-requirements*.ts"
  - "src/lib/trip-documents.ts"
  - "src/lib/rental-agreement*.ts"
  - "src/lib/inspection*.ts"
  - "src/lib/insurance-upload.ts"
  - "src/lib/requirements-email.ts"
  - "src/lib/request-meta.server.ts"
  - "src/lib/lockbox.server.ts"
  - "src/lib/welcome-email.ts"
  - "src/assets/rental-agreement/**"
  - "src/components/trip/TripRequirementsGuest.tsx"
  - "src/components/trip/SignaturePad.tsx"
  - "src/components/admin/InsuranceReviewSection.tsx"
  - "src/components/admin/TripInspectionSection.tsx"
  - "src/routes/_authed.trips.$bookingId.tsx"
  - "src/routes/admin/reservation.$bookingId.tsx"
  - "src/routes/_authed.drivers.$token.tsx"
  - "tests/trip-requirements.test.ts"
  - "tests/rental-agreement.test.ts"
  - "tests/inspection.test.ts"
  - "supabase/migrations/*insurance*"
  - "ImportantFiles/rental-agreement.md"
---

### Insurance, the rental agreement, and the pickup and return checks

Built 2026-12-03/04. The full record, with the B-105 conflict table, the GMI questions and the
field map, is `ImportantFiles/rental-agreement.md`; decisions-log rows 94–101.

**Liam's rule, verbatim:** "Under no circumstances will we ever allow someone to drive before we
verify their policy, and of course no code until then either." `guestLockboxCode` needs the
deposit hold (or waiver) **and** `tripReadiness(...) === 'ready'`. Never add a path that hands a
guest the code without going through it.

- **Readiness is computed, never stored** (`trip-requirements.ts#tripReadiness`, the `tripPhase`
  pattern). The trip stays `confirmed`. Don't add a booking status for it: the calendar,
  availability, Turo overlap, cancellation, the deposit and the status trigger all go by
  `confirmed`. Labels: `GUEST_READINESS_LABEL`, `OWNER_READINESS_LABEL`.
- **Insurance comes after booking**, never at checkout (so nobody waits on an owner to pay).
  Only the renter provides it. A verified submission is reused while its owner-entered
  `policy_end_date` covers the trip's end (`insuranceCovers`). **Only the renter's newest
  submission counts** (`currentInsurance`, decisions-log 119, 2026-12-08): a new policy replaces
  every earlier one, so while it waits for review or after a rejection nothing is offered,
  and a replaced policy is never offered again even if it runs longer. Trips already approved
  on an older one keep it. The CRM shows the rest as "Replaced".
- **Deadline** `requirementsDeadline`: 24h after booking (48h when pickup is 7+ days away,
  2026-12-04) or 12h before pickup, whichever first, floor 6h after booking, capped at pickup.
- **Pressing Continue on the insurance step is the authorization to contact the insurer**
  (the tick was folded into a sentence by the button, 2026-12-04). The server still requires
  `authorized: true`.
- **Signing:** Sign is disabled until the name, a signature (drawn, or an uploaded image
  turned into ink-only PNG in `SignaturePad`) and the consent tick are all in. "Edit your
  details" goes to `/profile/edit?returnTo=…` (relative paths only) and comes back. After
  signing, the card scrolls back into view (`scroll-mt-20` under the sticky navbar). Reminders go out from the payments sweep
  (`sendRequirementsNotices`), each claimed on its own `bookings` column with `.is(col, null)`
  and released if the send fails. **Nothing auto-cancels.**
- **Owner cancel under the guest's terms** (`bookings.cancellation_terms = 'guest'`,
  `refundsAsBusiness`). See `.claude/rules/cancellation-and-refunds.md`.

**Server functions.** `trip-documents.ts`, `inspections.ts` are the `createServerFn` wrappers
(imported by pages); the logic is in the `.server.ts` files. **Those two files are imported by
the browser, so `.server` modules are imported inside handlers only, and never re-exported.**
`npm run build` should show pdf-lib and `b105.pdf` only under `dist/server`. Every wrapper
authorizes first (`assertBookingAccess` / `requireAdmin` / `requireUser`). Storage is two
private buckets, `insurance-documents` and `rental-agreements`, read through short-lived
signed URLs. Photos are re-encoded in the browser before upload (`insurance-upload.ts`), which
strips EXIF location.

**The PDF** (`rental-agreement.server.ts`, pdf-lib). GMI's B-105 (`src/assets/rental-agreement/b105.pdf`)
imported with `?inline`, filled by field name, flattened. **GMI allowed edits (2026-12-04), so
the terms are ours**: three pages. Page 1 is GMI's form filled in, its title covered with
`agreementTitle` (`TITLE_BOX`) and its footer replaced with `agreementFooter` (`FOOTER_BOX`;
the right edge is 580, 5pt inside, because macOS's stand-in font runs wider). Page 2 is
`agreementTerms` (B-105's numbering, our edits, draft: `AGREEMENT_TERMS_IS_DRAFT`,
`LR-RENTAL-AGREEMENT`) set as text; GMI's page 2 is removed. Page 3 is the signature record,
only once someone has signed. **Our text logo sits top right on page 3**, beside "Signatures"
(`drawLogo`, vector paths from `logo-paths.ts`, 2026-12-10); page 1 stays the bare form, by
choice. Stored PDFs are never re-drawn, so this changes only versions made after it. What changed in each clause and why is
`ImportantFiles/rental-agreement.md`, "What we changed and why". **Its figures come from
constants** (`MIN_DRIVER_AGE_YEARS`, the fee minimums, `RECOVERY_FEE_BASE`,
`RECOVERY_FEE_PER_MILE`, `LATE_PAYMENT_FEE_PERCENT_PER_MONTH`); never type one into the text.
**Every field value comes from one pure function**,
`rentalAgreementForm` in `rental-agreement.ts`; a test checks every key exists in the template.
The server rebuilds every field itself and takes only the typed name and the signature PNG
from the signer. GMI's template page 1 already holds one image, so `tests/pdf-images.ts`
subtracts it when counting drawn signatures. Day@ is the trip's day prices ÷ days (extras and
the pickup fee out); Notes says it's an average.

**One shared agreement per trip** (Liam, 2026-12-07). The renter and every driver sign the same
agreement; there's no driver's copy (`forDriverCopy` was removed, so drivers see the renter's
details, as on a paper contract).
- Each drawn signature is stored on its own at `signaturePath` (`bookings/{id}/signatures/{rowId}.png`,
  same bucket, no SQL), uploaded after the PDF and removed with it if the insert fails.
- **Every new version redraws every signature** (`loadSigners`: the renter's for the current
  insurance, then each signed driver still on the trip in the order added). The renter and the
  first driver go in page 1's boxes; everyone goes on page 3. Our countersignature is the
  approval's typed line (`approvalLine`). So the newest version is complete.
- A signature from before 2026-12-07 has no PNG and is written as text in its box.
- **Guests and drivers see only the current version** (`getTripRequirements` slices to the last
  for non-admins; `getDriverAgreement` links the latest row). Owners see current plus "Earlier
  versions".

- **Versions are never rewritten** (the `price_quote` rule). `signed`, `countersigned`,
  `amendment` (`recordAgreementChange`: swap, paid extension, pickup check), `closeout`. A
  partial unique index allows one renter signature per insurance submission and one per
  driver; `createAgreementVersion` turns the 23505 into `AlreadySignedError`, which callers
  treat as success.
- **`refreshCloseout` keeps the close-out current.** It's called from the money paths (see
  `.claude/rules/charges-deposits-extensions.md`), never throws, and writes only when
  `closeoutText` changed. **It reads closeouts ascending and takes the last**: under a frozen
  clock equal `created_at`s made a descending read return the oldest, and it wrote duplicates.
- Driver signing doesn't gate readiness.

**The checks** (`inspection.ts` pure, `inspection.server.ts#recordInspection`). One row per
trip and kind in `trip_inspections`; saving again corrects it. Pickup opens
`PICKUP_CHECK_OPENS_HOURS` before start; return needs the pickup check and a started trip
(`inspectionClosedReason`). The odometer is typed by the owner (Liam's choice) and pre-filled
from `carHistory`, which excludes this booking (`.neq`). Order on return: save → `miles_driven`
→ release/keep the hold → `refreshCloseout` (forced on a correction, since readings changed).
**One close-out per return**: the release writes it (its own refresh), and the final refresh
finds nothing new. Writing one before the deposit too, until 2026-12-04, gave two a second
apart. The owners' list shows the current version, with "Earlier versions" folded.
**Save stays disabled until the odometer, the fuel and (on return) the time back are all filled
in** (`incomplete`, 2026-12-08). `inspectionProblem` also refuses a reading of 0: an empty
box is `Number('') === 0`, and until then a car with no earlier reading saved a pickup at 0
miles (it happened in testing), which would bill the whole odometer as miles driven.
**Fuel on a phone is a slider** (`FuelSlider`, below `lg`, 2026-12-08; buttons from `lg` up).
It snaps to the nine `FUEL_LEVELS` and starts empty on a new check, so nobody saves a level
they didn't read. It's hand-built, not `<input type="range">`: iOS Safari moves a native range
only by dragging its handle, so a tap on the track (the only way to set it from empty) would
do nothing. A tap picks on release, a sideways drag picks as it moves, and a vertical swipe
scrolls (`touch-pan-y`). The Checks tab's dot is `inspectionDue` (`.claude/rules/ui-conventions.md`).
**Photos: one "Add photos" for the whole trip**, in the checks' header (`CheckPhotos`), which
uploads in place (`uploadTripMedia`) so a half-typed check survives. Going to the photos page
and back cleared it. "Photos (N)" beside it links to the full page and is the sign an upload
worked. Not split into pickup and return: each photo carries its time. **Nothing is charged
automatically**; the overage only pre-fills "Charge guest". The guest's trip page shows "The
car at pickup", and every pickup message asks them to text us about unlisted damage.

**Emails.** One email at booking for every trip (the welcome email carries "one step left",
and for a late booking the hold). The code goes out once, in whichever email opens the gate
last. See `.claude/rules/guest-messages-and-email.md`. All of them show in `npm run emails`.

**Decided 2026-12-04 (decisions-log 105–112):** the renter's policy must include liability,
collision and comprehensive (the approval checklist, the insurance step, terms, FAQ); B-105 §6
kept word for word; §4's loss of use, diminished value and administrative costs, plus pet
damage; §7's recovery fee, collection costs and late fee kept; §5(e) bans rideshare and
delivery driving. All charged by hand, never automatically.

**Open (placeholders only, never fill in a guess):** `LR-RENTAL-AGREEMENT` and
`LR-AGREEMENT-FEES` (a lawyer's read), `OD-INSURANCE-RETENTION`, `OD-TRAVEL-AREA` (the mile
radius stays blank). Answers go in decisions-log and `policy-review.md`.

**Tests:** `tests/trip-requirements.test.ts`, `tests/rental-agreement.test.ts`,
`tests/inspection.test.ts`, `tests/drivers.test.ts`. All mutation-checked. Rehearsal: go-live
checklist Test 28.
