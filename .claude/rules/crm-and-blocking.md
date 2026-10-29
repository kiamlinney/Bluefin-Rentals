---
paths:
  - "src/lib/crm*.ts"
  - "src/lib/blocks*.ts"
  - "src/lib/identity*.ts"
  - "src/lib/open-checkouts.server.ts"
  - "src/lib/eligibility.server.ts"
  - "src/routes/admin/customers/**"
  - "src/routes/admin/user.$userId.tsx"
  - "src/components/admin/BlockCustomerModal.tsx"
  - "src/components/admin/CustomerFlags.tsx"
  - "tests/crm.test.ts"
  - "supabase/migrations/*crm*"
---

### Customer CRM and blocking (`src/lib/crm.ts`, `blocks.ts`, `blocks.server.ts`, `identity.server.ts`)

`/admin/customers` lists every account (search, filters, sort, CSV export) and
`/admin/customers/$userId` is one customer: licence, contact, trips, money, reviews, notes,
tags, block history. `/admin/user/$userId` now redirects there. Built 2026-10-12. Server
functions are in `crm.ts`, and each calls `requireAdmin()` first.

- **The licence is copied when verification succeeds, because Stripe won't give it to us
  later.** Stripe returns the licence number, DOB, expiry and photos only to a *restricted* key
  (`STRIPE_IDENTITY_RESTRICTED_KEY`, `rk_…`) and only for **48 hours** after verification.
  Reading them later needs an IP-restricted key, and Railway has fixed outgoing IPs only on Pro.
  `recordVerifiedIdentity` runs from the webhook (`identity.verification_session.verified`,
  which answers 500 on failure so Stripe retries inside the window) and from
  `finalizeIdentitySession`. It upserts `customer_identities`. **The sensitive columns are
  only written by a read that got them**, so a refresh after 48 hours never nulls them.
  Photos are never copied: the CRM shows 30-second FileLinks inside 48 hours, then links to the
  Stripe Dashboard. Without the key, verification still works but no licence number is kept.
  Guests verified before 2026-10-12 have none; an owner can type it in from the Dashboard
  (`setCustomerLicenseNumber`).
- **CRM data is never on `profiles`.** `customer_identities`, `customer_blocks`,
  `customer_notes` and `customer_tags` are service-role only, with no policies. A guest
  reads their own profile with `select('*')`, so a "Caution" tag or a licence column there
  would ship to them. None of the tables references `bookings` (the PGRST201 trap).
- **A block stops new activity, not sign-in.** `assertNotBlocked` is called in
  `createCheckoutSession` (before both resume paths), `createIdentitySession`, the guest path of
  `requestTripExtension` and `requestTripExtras`, and `createReview`. **Never on a confirmation
  path, a pay link or a trip page**: a blocked guest must still be able to pay what they owe.
  It fails closed: if the blocklist can't be read, the action fails. A new action a guest can
  start needs the check too.
- **A block matches the account or its licence number** (normalized by `normalizeLicense`).
  When a new account verifies a blocked licence, `checkLicenseAgainstBlocks` blocks it
  (`source: 'license_match'`) and emails the owners once. The partial unique indexes (one
  active block per user, one per licence) are what make that race-safe. Unblocking lifts
  every block on the person, including the original and its copies. Admins can't be blocked.
  Liam chose licence-only matching (no email, phone, card or IP).
- **Blocking never cancels a confirmed trip.** It returns the upcoming trips for the dialog to
  list. It does cancel the PaymentIntent of every `pending`, `expired` and `failed` checkout
  (`releaseOpenCheckouts`, in `open-checkouts.server.ts`, shared with unlisting a car), because
  the webhook revives expired and failed rows on a late payment.
- Tags and the Blocked chip show on the reservation page and the Booked/History trip cards
  (`getCustomerFlags`). The CSV export leaves out licence number and DOB on purpose.
- Tests: `tests/crm.test.ts`. Every guard was mutation-checked when written.
