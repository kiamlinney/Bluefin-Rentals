---
paths:
  - "src/lib/additional-driver*.ts"
  - "src/lib/driver-invite*.ts"
  - "src/lib/eligibility.server.ts"
  - "src/routes/_authed.drivers.$token.tsx"
  - "src/components/trip/AddDriverDialog.tsx"
  - "src/components/trip/AdditionalDriversSection.tsx"
  - "src/components/checkout/DriverInfoStep.tsx"
  - "src/components/checkout/IdentityStep.tsx"
  - "tests/drivers.test.ts"
  - "tests/fixtures.ts"
  - "supabase/migrations/*driver*"
---

### Additional drivers

`booking_additional_drivers`, one row per extra driver. The renter types name, email and date
of birth. Same write posture as `reviews`: no policies, service-role writes behind each server
function's own `assertBookingAccess`.

**Every driver verifies their own licence** (Liam, 2026-10-20; `src/lib/driver-invites.server.ts`).
- Adding a driver emails them `/drivers/$token` (`sendDriverInvite`). Only the token's sha256
  is stored (`invite_token_hash`). **Resend invite** rotates it, conditional on the hash it read,
  so the old link dies and two sends racing email one link. Resends inside a minute are refused.
- The driver signs in or signs up (the page is under `_authed`), then accepts. `acceptInvite`:
  - refuses the renter, a blocked account, a closed trip and an under-age account;
  - claims with `.is('user_id', null)`, so two accounts can't both win.
- Then the driver runs the ordinary `IdentityStep` on their own account (it now takes a
  `returnPath`). Licence-match blocking and the CRM copy therefore work for drivers unchanged.
- **Status is never stored.** `driverStatus` (pure) works it out on each load from the accepting
  account: `invited` → `needs-licence` → `verified`, or `too-young` / `blocked`.
  `withDriverStatuses` feeds both trip pages.
- `user_id` is a **plain uuid, no FK to profiles**, for the PGRST201 reason.
- **Each driver signs the trip's one rental agreement** on the invite page, once their
  licence is verified (`trip-documents.ts#signDriverAgreement`; built 2026-12-03, shared since
  2026-12-07). Signing adds a version carrying every signature so far; the first driver signs
  in page 1's Additional Driver box, every driver on page 3. The driver sees the renter's
  details (no separate driver's copy any more) and only the current version. It doesn't
  gate readiness or the lockbox code: the renter must be at pickup. Only the renter provides
  insurance. See `.claude/rules/insurance-and-rental-agreement.md`.

Pages use `TripDriver` from `src/lib/additional-drivers.ts`, not the generated Row type — it
leaves out `created_by` and `user_id`, which no page displays. Same reasoning as
`BOOKING_PROFILE_COLUMNS`.

`removeAdditionalDriver` and `resendDriverInvite` read the row to find its booking *before*
authorizing, because a driver id alone must not be enough to act on another guest's trip.

**Minimum age: `MIN_DRIVER_AGE_YEARS` (25), for the renter and every driver** (Liam,
2026-10-20).
- It's measured on the trip start's date **at the lot** (`ageOnTripStart` via
  `businessDateKey`). An 11 PM pickup is the next day in UTC.
- `assertMeetsMinimumAge` (`eligibility.server.ts`) runs in `createCheckoutSession` before
  both resume paths, and again on the bookingId path with the row's own start.
- It uses the verified licence DOB (`customer_identities.dob`) when we kept one, otherwise
  the profile's. Like blocks, it's **never on a confirmation path or pay link**.
- `DriverInfoStep` shows the same refusal before the ID step.
- Test fixtures give every account an adult `date_of_birth`. A new account in a checkout test
  needs one too.
