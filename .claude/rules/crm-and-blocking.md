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
  - "tests/crm-coverage.test.ts"
  - "supabase/migrations/**"
  - "supabase/migrations/*crm*"
---

### Customer CRM and blocking (`src/lib/crm.ts`, `blocks.ts`, `blocks.server.ts`, `identity.server.ts`)

`/admin/customers` lists every account (search, filters, sort, CSV export) and
`/admin/customers/$userId` is one customer: licence, contact, trips, money, reviews, notes,
tags, block history. `/admin/user/$userId` now redirects there. Built 2026-10-12. Server
functions are in `crm.ts`, and each calls `requireAdmin()` first.

- **The CRM says everything about a customer** (Liam, 2026-12-08: "The CRM should say
  everything about a customer and be extensive"). Nothing we hold about a person is left
  off their page, and nothing is cut short there (full policy numbers, every submission,
  rejected ones too). Since 2026-12-08 it also shows:
  - **Insurance:** every submission, newest first: company, full policy number, end date,
    agent, proof kind, who sent it, who verified or rejected it (and why), the files
    (10-minute links, `insuranceDocumentLinks` in `trip-requirements.server.ts`, shared with
    the reservation page), and which trips used it. "Active" means their newest submission
    (`currentInsurance`), verified, with the policy end date not yet passed; older ones show
    "Replaced" (2026-12-08).
  - **Rental agreements:** one line per trip they signed, as the renter or as a driver, with
    the trip's current version (every signature on it) and how many versions there are.
  - **Additional driver on:** other renters' trips they were added to, invited or accepted.

  All of it is loaded in `crm.ts#loadCustomerPaperwork`. Every card on the customer page
  folds by its heading (`Card`, open on load, body `hidden` so typed notes survive; Liam,
  2026-12-08). The header's trip count is finished trips only, on purpose. **`tests/crm-coverage.test.ts` fails
  when a table with a `user_id` or `signer_user_id` column isn't read by `crm.ts`.** A new
  table of customer data needs a place on the page, or an entry in its `NOT_CUSTOMER_DATA`
  with the reason.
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
- Tests: `tests/crm.test.ts`, `tests/crm-coverage.test.ts`. Every guard was mutation-checked
  when written.
