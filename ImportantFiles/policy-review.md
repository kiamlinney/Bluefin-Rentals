# Policy review: terms of service and privacy policy

The terms (`/policies/terms`) and the privacy policy (`/policies/privacy`) were written in full on
2026-10-12. They are **drafts**: both pages say so in a banner, and every open point is marked
on the page itself:

- **Owner decision** (amber, `OD-…`). A business rule nobody has decided yet. Nothing is guessed;
  the page shows a visible placeholder instead.
- **Legal review** (violet, `LR-…`). Wording that is drafted but needs a lawyer.

This document lists every marker: where it is, the facts behind it, and a suggested answer.
`tests/policy-review.test.ts` fails if a page and the tables below disagree about which ids are
open. To resolve one:

1. Replace the marker on the page with the decided wording.
2. Move its row to **Resolved** with the date and the answer.
3. Add a row to `decisions-log.md`.
4. If it's a number the code uses, add a constant and interpolate it, as the payment sections do.

What the drafts state as settled is what the code enforces today: payments, the deposit,
extensions, extras, trip costs, changed cars, cancellations, taxes, blocking and verification.
Those are numbered sections that interpolate the constants
(`src/lib/policy-sections.ts#TERMS_SECTIONS`).

## Owner decisions (open)

| ID | Page, section | The question | What exists today | Suggested default |
|---|---|---|---|---|
| `OD-LICENSE-RULES` | Terms, Who can rent | Minimum years licensed? Foreign licences, and whether an International Driving Permit is needed? Disqualifying driving records? | Stripe Identity accepts a driver's licence only (decided 2026-10-13, see Resolved). Nothing checks years licensed or the issuing country. | 1+ year licensed (the licence's issue date is in the CRM); foreign licences accepted with an IDP if not in English. |
| `OD-REFUSED-HANDOVER` | Terms, Who can rent | When we refuse to hand over a car (no licence, mismatch), what is refunded? | No code path. An owner would cancel from the reservation page, which refunds in full as a business cancellation. | Treat as the guest cancelling (cancellation policy applies), so a no-show with a bad licence isn't a free cancel. |
| `OD-LATE-RETURN` | Terms, Pickup and return | Grace period and late rate. | `late-return` is a charge category (`src/lib/charges.ts#CHARGE_CATEGORIES`); the amount is typed by an owner each time. | 30 minutes' grace, then the hourly share of the trip's daily rate, capped at one day per day late. |
| `OD-TRAVEL-AREA` | Terms, Using the car | Where can the car go? Out of state, Canada? | Nothing. | The continental US; no Canada or Mexico without written permission. |
| `OD-FUEL-CHARGE` | Terms, Mileage and fuel | How refueling is charged when not prepaid. | The Prepaid refuel extra (`src/lib/extras.ts#EXTRAS`) says it skips "the refueling fee", so a fee is implied but not defined; `fuel` charge category, owner-typed. | Cost of the fuel at the local price plus a flat service fee. |
| `OD-ADMIN-FEE` | Terms, Tolls and tickets | Fee for handling a toll or ticket? | Nothing. | $[owner's number] per item, or none. |
| `OD-INSURANCE-RETENTION` | Privacy, How long we keep it | How long declarations pages and insurance card photos are kept. | Kept until deleted by hand (`insurance-documents` bucket, `customer_insurance`). A verified policy is reused while its period covers a trip. | Until the recorded policy end date plus the time a damage claim can arrive (3 years, matching `OD-RETENTION-ID`). Needs a cleanup job once decided. |
| `OD-VENUE` | Terms, Disputes | Which court, and arbitration or not? | Nothing. | Ramsey County, Minnesota; no arbitration (simpler for a small business; conciliation court is cheap). |
| `OD-COLLECTIONS` | Privacy, Who we share it with | May unpaid charges go to a collection agency? | Unpaid charges stay on the pay link (`requires_payment`). | Say yes, so the option exists. |
| `OD-RETENTION-FINANCIAL` | Privacy, How long we keep it | Years to keep bookings, payments and receipts. | Bookings are never deleted (CLAUDE.md, "Money is a legal record"). | 7 years. The IRS generally needs 3, but 6–7 in some cases; Minnesota sales tax records need 3½. |
| `OD-RETENTION-ID` | Privacy, How long we keep it | How long licence details are kept after the last trip or account closure. | `customer_identities` is kept until the profile is deleted (`on delete cascade`). | 3 years after the last trip, matching the time a damage or toll claim can arrive. |
| `OD-RETENTION-MEDIA` | Privacy, How long we keep it | How long trip photos and videos are kept. | Kept forever today; deleted only with the booking. | 1 year after the trip, longer while a claim or dispute is open. Needs a cleanup job once decided. |

## Legal review (open)

For a Minnesota lawyer. Statute pointers are leads to check, not conclusions.

| ID | Page, section | What to check |
|---|---|---|
| `LR-PROHIBITED-USES` | Terms, Using the car | Standard prohibited-use list, drafted. Confirm it, and how a breach affects the renter's liability and any insurance. |
| `LR-DAMAGE-LIABILITY` | Terms, Accidents and damage | The renter's liability for damage "whoever caused it", charged at actual cost. Check against Minn. Stat. § 65B.49, subd. 5a (rented vehicles: what a renter's own policy covers, and limits on what a rental company can charge, including loss of use). |
| `LR-INSURANCE` | Terms, Insurance | Advice to check one's own insurer and card. Confirm against the business's own commercial policy and any statutory primary-coverage rules for rental vehicles. |
| `LR-RENTAL-AGREEMENT` | Terms, Insurance (and page 2 of every rental agreement, `src/lib/rental-agreement.ts#agreementTerms`) | Our edit of GMI's B-105 terms (GMI allowed edits, 2026-12-04). Each change and its reason is in `ImportantFiles/rental-agreement.md`, "What we changed and why". Check: §10's incorporation of the online terms and "the Terms of Service govern"; §4's loss of use, diminished value and administrative costs against Minn. Stat. § 65B.49 subd. 5a (also `LR-DAMAGE-LIABILITY`); §6 kept as GMI wrote it (secondary liability, the PIP and no-fault rejection, in a no-fault state); §1's "jointly and severally bound", now that every driver signs the same agreement; §5(s) animal damage as a breach while the terms welcome pets. |
| `LR-AGREEMENT-FEES` | Terms, Costs after your trip (and the agreement's §7(g)–(i)) | The recovery fee (<!-- const:RECOVERY_FEE_BASE -->$50<!-- /const --> plus <!-- const:RECOVERY_FEE_PER_MILE -->$5<!-- /const --> a mile, plus actual costs), collection and attorney costs, and the <!-- const:LATE_PAYMENT_FEE_PERCENT_PER_MONTH -->2<!-- /const -->%-a-month late fee, kept from GMI's form at the owners' choice. Check each is enforceable against a consumer in Minnesota (interest and late-fee limits), and whether attorney-fee shifting needs to be mutual. |
| `LR-NONDISCRIMINATION` | Terms, Refusing service | The protected classes are drafted from the Minnesota Human Rights Act; confirm the list matches § 363A.11 (public accommodations), and whether age belongs on it. |
| `LR-DISPUTES` | Terms, Disputes | Chargeback language, governing law, venue; conciliation court's limit (check the current figure). |
| `LR-LIABILITY` | Terms, Limits of liability | The exclusion of indirect losses, the cap at the trip price, the indemnity, and the carve-out for what can't be limited. Check enforceability for consumers in Minnesota. |
| `LR-BIOMETRIC` | Privacy, Identity verification (and the checkout ID step's notice) | Stripe Identity compares a selfie with the licence photo, which is biometric processing. Check notice and consent wording. Stripe shows its own consent screen. Check Illinois BIPA (740 ILCS 14) and Texas/Washington biometric laws for out-of-state renters, and who counts as the collector (us or Stripe). |
| `LR-STATE-PRIVACY` | Privacy, Your rights | Does the Minnesota Consumer Data Privacy Act (Minn. Stat. ch. 325M, in force since 31 July 2025) apply? It has volume thresholds and a small-business exemption, which very likely covers us, but the exemption has an exception for selling sensitive data (we don't). Also CCPA for California visitors (threshold-based; very likely not). |
| `LR-RESPONSE-TIME` | Privacy, Your rights | 45 days to answer a request, the MCDPA's period. Keep it as a promise even if exempt? |

## Drafted commitments to confirm

These aren't marked on the pages because they describe what the code does, or are ordinary
promises. They are still promises a customer can hold us to, so read them once:

- **Terms, Who we are:** if the terms and another page disagree, the terms win. The terms are
  accepted only at checkout (the agreement box). Sign-up shows no terms notice, so an account
  that never books has agreed to nothing; add a line under the sign-up button if that matters.
- **Terms, Pickup:** the car is returned where it was collected; a car not returned and
  unreachable may be reported stolen.
- **Terms, Using the car:** no repairs without asking first.
- **Terms, Refusing service:** examples of why we block (unpaid charges, damage, broken rules,
  disputing a valid charge, false information).
- **Terms, Reviews:** we don't remove reviews for being negative.
- **Terms, Changes:** a change applies only to bookings made after it.
- **Privacy, Changes:** account holders are emailed before a change to how existing data is used.
- **Privacy, Security:** customers are told of a breach "as the law requires" (Minn. Stat. § 325E.61
  covers a name together with a driver's licence number, which we now hold).
- **Privacy, Deletion:** what is kept after an account is deleted (financial records, open claims,
  block records). Deleting an account is a manual job today; there is no button.

## Facts the privacy policy depends on

The policy is only true while these hold. Change one and the page changes with it:

- No analytics, ad pixels or cross-site trackers anywhere in `src/` (checked 2026-10-12).
- Photos are re-encoded in the browser (`src/lib/trip-media.ts`), which strips EXIF including
  GPS. **Videos are uploaded untouched** and keep their metadata.
- ID photos and selfies are never copied to our storage; the CRM shows them through 30-second
  Stripe FileLinks (`src/lib/identity.server.ts#identityImageLinks`).
- Licence details live in `customer_identities` (service role only), excluded from the CRM's
  CSV export.
- Supabase project region: `us-east-2` (Ohio). Railway logs kept 7 days (Hobby).
- The contact form is emailed, not stored (`src/lib/contact.ts#submitContactMessage`).
- Reviews show the first name only (`src/lib/db.ts#createReview` writes `reviewer_name` from
  `firstName`).

## Resolved

| ID | Date | Decision |
|---|---|---|
| `OD-INSURANCE-COVERAGE` | 2026-12-04 | The renter's own policy must include liability, collision and comprehensive coverage, as the rental agreement's section 6 asks (Liam's answer: "require liability, collision and comprehensive"). The owners check it before approving (the approval checklist), and the insurance step, the terms and the FAQ say so. → `src/components/admin/InsuranceReviewSection.tsx`, `src/lib/rental-agreement.ts#agreementTerms` |
| `OD-FLEET-LIABILITY` | 2026-12-04 | B-105 section 6 is kept as GMI wrote it: where the law requires it or a renter has no liability insurance, "the Policy" gives secondary liability cover at the state's minimum limits (Liam: "keep GMI's §6 as written"). The terms, Insurance, describe it in those words; the lawyer reads it under `LR-RENTAL-AGREEMENT`. → `src/lib/rental-agreement.ts#agreementTerms` |
| `OD-LOSS-OF-USE` | 2026-12-04 | The renter pays loss of use (days out of service × the daily rental rate), diminished value, and our actual administrative costs of handling a claim, plus damage caused by a pet, each listed explicitly in the terms, Accidents and damage, and the agreement's section 4 (Liam: "loss of use, plus whatever else is common or in GMI's terms, each listed explicitly"). Charged by hand through Charge guest (Damage). Minnesota's limits are for the lawyer (`LR-DAMAGE-LIABILITY`, `LR-RENTAL-AGREEMENT`). → `src/lib/rental-agreement.ts#agreementTerms` |
| `OD-RIDESHARE` | 2026-12-04 | Rideshare and delivery driving are not allowed: B-105 section 5(e), "carrying persons or property for hire", kept and spelled out (Liam kept §5, and confirmed on 2026-12-07: "keep rideshare banned"). → `src/lib/rental-agreement.ts#agreementTerms`, terms Using the car |
| `OD-INSURANCE` | 2026-12-03 | The renter must carry their own auto insurance and prove it after booking: a declarations page, or a card photo and their agent's number. The owners verify it by hand (renter named, active through the trip's end) before anyone drives, and no lockbox code goes out until they have and the renter has signed the rental agreement (Liam: "Under no circumstances will we ever allow someone to drive before we verify their policy, and of course no code until then either"). Due 24h after booking or 12h before pickup if sooner; a trip without it is cancelled under the guest's own cancellation terms. Only the renter provides insurance. The coverage type and the fleet policy stay open as `OD-INSURANCE-COVERAGE` and `OD-FLEET-LIABILITY`. → `src/lib/trip-requirements.ts`, `src/lib/lockbox.server.ts#guestLockboxCode`, `src/lib/booking-status.ts#refundsAsBusiness` |
| `OD-MIN-AGE` | 2026-10-20 | Every driver, the renter and each additional driver, must be at least <!-- const:MIN_DRIVER_AGE_YEARS -->25<!-- /const --> on the day the trip starts (Liam: "It is 25", "25 for everyone"). Enforced at checkout on the verified licence's date of birth when we kept it, otherwise the one on the profile, and when a driver is added or accepts. → `src/lib/eligibility.server.ts#assertMeetsMinimumAge`, `src/lib/additional-drivers.ts#ageRefusal` |
| `OD-SMOKING` | 2026-10-20 | No smoking or vaping of anything. A car returned smelling of smoke, or with ash or burns, is charged a smoking fee of at least <!-- const:SMOKING_FEE_MINIMUM -->$250<!-- /const -->, more if cleaning costs more (Liam: "a smoking fee of $250 or more"). → `src/lib/charges.ts#CHARGE_CATEGORIES` |
| `OD-PETS` | 2026-10-20 | Pets are allowed. A car returned with excessive animal hair is charged at least <!-- const:PET_HAIR_FEE_MINIMUM -->$250<!-- /const -->, more if cleaning costs more (Liam: "Pets allowed, $250 if excess hair"). Service animals always welcome. → `src/lib/charges.ts#CHARGE_CATEGORIES` |
| Part of `OD-LICENSE-RULES` | 2026-10-13 | Only a driver's licence is accepted for ID verification; ID cards and passports aren't (Liam: "yes, only accept driver's licenses"). Stated in the terms, Who can rent. → `src/lib/db.ts#IDENTITY_DOCUMENT_TYPES` |
