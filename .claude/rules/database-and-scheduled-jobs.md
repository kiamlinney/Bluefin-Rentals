---
paths:
  - "supabase/**"
  - "e2e/supabase/**"
  - "ImportantFiles/*.sql"
  - "ImportantFiles/go-live-checklist.md"
  - "ImportantFiles/pre-launch-audit.md"
  - "src/lib/database.types.ts"
  - "src/routes/api/cron/**"
  - "tests/fakes/supabase.ts"
---

### Scheduled jobs

Recurring work runs as **pg_cron jobs inside the linked Supabase project**, calling `security definer` SQL functions — `auto_complete_bookings()` and `expire_stale_pending_bookings()`, both hourly. There is no CI, no cron config in the repo, and no scheduler in the Node server, so **grepping the codebase will not tell you what is scheduled**; query `cron.job`. Both functions wrap their `UPDATE` in `set local session_replication_role = 'replica'` to bypass table triggers. Follow that pattern for new jobs rather than adding an app route or in-process timer.

**SQL for Liam must commit in the same run.** The Supabase SQL editor runs each script on its own
connection, so a `begin;` left open is rolled back when the run ends, and a `commit;` run separately
afterwards commits nothing. That's how the first version of `ImportantFiles/delete-test-bookings.sql`
deleted nothing. Put `commit;` at the end of the script (or `rollback;` for a dry run), and put any
check `select` after it. The editor also asks whether to enable RLS whenever a script contains
`create table`, including a temp table; for a temp table the answer doesn't matter.

**Changing a booking's status by hand** (rehearsals, fixing data) is refused even in the SQL
editor ("status is server-managed and cannot be changed by this role"), because the editor
isn't the service role. Wrap it the way the jobs do:
`begin; set local session_replication_role = 'replica'; update …; commit;`. That skips every
trigger for that transaction, transition rules included, so check the change makes sense.

**Read the live database, not `schema.sql`.** `npx supabase db query --linked "select …"` and
`npx supabase db advisors --linked --type security` work without Docker (`db dump` needs it).
Use them read-only; schema changes are Liam's to run. The 2026-10-07 audit
(`ImportantFiles/pre-launch-audit.md`) found, in the live database:

- **The bookings status trigger (`bookings_guard_status`) allowed `canceled → confirmed`
  outright.** After `20261007120000_prelaunch_hardening.sql` it's allowed only while
  `refund_id` is null on both sides — the one legitimate use is `cancelBooking` undoing a claim
  whose refund failed. It also adds `expired/failed → canceled` (late-payment refunds) and
  `'system'` to `bookings_canceled_by_chk`. `tests/fakes/supabase.ts` mirrors the trigger.
- **`is_admin` wasn't guarded.** `profiles_guard_server_columns` now covers it, and the
  `profiles_update_own` check (which compared `p.id = p.id`) is rewritten.
- `auto_complete_bookings` leaves a trip open up to 48 hours past its end while an extension
  request is unanswered; the job functions and trigger functions are no longer executable by
  `anon`/`authenticated`; `search_path` is pinned on all of them.
- **`get_available_cars` ran under the visitor's RLS and so excluded nothing for customers.**
  `/fleet` now uses `getAvailableCars` → `loadUnavailabilityRows` + `dateRangeIsBookable`;
  `20261007130000_drop_get_available_cars.sql` drops the function **after** deploy.

**Status:** `20261007120000` and `20261008120000_fix_signup.sql` (below) were both run
2026-10-08 (verified live). `20261007130000` (drop `get_available_cars`) has run too (function
gone, checked live 2026-10-25).
`20261013120000_customer_crm.sql` was run 2026-10-12 (verified live: four tables, RLS on, no
policies, no anon/authenticated grants, both partial unique indexes; regenerated types match
`database.types.ts` exactly). It had to run before the CRM deployed, because the block check
reads `customer_blocks` on every checkout and fails closed. **A check that tests a constraint
should report OK, not end on the expected error**: the first version of this file's check
finished with a duplicate-key error, which reads as a failure.

`20261014120000_vehicles_and_pricing_rules.sql` was run 2026-10-13. It was verified live:
- `car_secrets.vin`, `admin_changes`, `pricing_settings` (one row: 1.40 / 0.85 / 1.10, `{5,6,0}`)
  and `pricing_periods` with its `pricing_periods_no_overlap` constraint all exist.
- The regenerated types only added these.

Every quote reads `pricing_settings` and fails closed without its row, so never delete it: the
car page, checkout and the admin calendar would all stop working.

`20261014130000_turo_trip_counts.sql` was run 2026-10-14. All nine cars' Turo counts were
entered the same day (verified live), and the types were regenerated.
- **To correct a count later,** set both columns in one statement:
  `update cars set turo_trip_count = N, turo_trip_count_at = now() where id = X`.
- **Setting only the number is refused** (`cars_turo_trip_count_pair_chk`). That's what
  happened on Liam's first attempt, and nothing was saved.

`20261020120000_driver_invites.sql` (driver invites) was run 2026-10-20, and its check printed
OK. The regenerated types matched the hand-added columns exactly. Rehearsal: Test 24.

**Sign-ups were broken from 2026-09-27 to 2026-10-08** ("Database error saving new user"; no
account created in between). `profiles_guard_server_columns` refused a new profile whose
`stripe_identity_session_id` was not null, and **that column defaults to `''`, not null**, so
the profile `handle_new_user` creates for every account tripped it. Fixed with `nullif(…, '')`.
Two lessons: **text columns here may default to `''` — never test "is it set" with `is not null`
alone**; and **`npm test` can't catch SQL bugs** (the fakes don't run Postgres). Every SQL
change ships with a check Liam can run in the SQL editor inside `begin; … rollback;` (see the
bottom of `20261008120000_fix_signup.sql`), and sign-up is part of rehearsal Test 15. Also:
`revoke … from public` on a function takes it from Supabase's own roles too
(`supabase_auth_admin` runs the auth triggers) — grant back what they need.

The exception is work that needs app code, like reaching Gmail. `sync-turo-bookings` runs every 15 minutes and uses `pg_net` to `POST` to `/api/cron/sync-turo` (`src/routes/api/cron/sync-turo.ts`), authenticated by `CRON_SECRET`. The URL and secret live in Supabase Vault, not in the job's command, because `cron.job` stores commands as plain text. See `supabase/migrations/20260915130000_schedule_turo_sync.sql`, which only works once the site is deployed at a public URL.

`payments-sweep` is the same shape: every 15 minutes to `/api/cron/payments`
(`runPaymentsSweep`), same `CRON_SECRET` (it reuses the `turo_sync_cron_secret` Vault entry)
plus a `payments_sweep_url` Vault entry. It needs the Stripe API, hence an app route.
`supabase/migrations/20260927130000_schedule_payments_sweep.sql` **was run on 2026-12-03** (job 4,
`*/15 * * * *`). **It's moved to `7,22,37,52 * * * *`** by
`20261203120000_stagger_payments_sweep.sql`, so it never fires in the same second as the Turo sync.
That day about one sync in six failed on its first database read while both ran together (see
`.claude/rules/turo-sync.md`). **Keep scheduled jobs off each other's minutes.** The first run, at 09:30 UTC, answered 200 with no errors (verified in
`net._http_response`). Its healthchecks.io check ("Payments sweep", period 15, grace 45) and
`HEALTHCHECK_PAYMENTS_SWEEP_URL` in Railway were set up the same day; the Turo sync's check
has existed since 2026-12-01.
- **Since laptop and Railway share one database, the scheduled sweep acts on every sandbox
  booking.** Never run the sweep by hand during a laptop rehearsal; the scheduled one would
  race it. **And it runs the *deployed* code, which can be older than the laptop's.** During
  Test 28 (2026-12-04, 8:07 PM, a :07 run) the live sweep placed a $1,500 hold on a test
  booking and emailed about it, because the $250 change was committed but not pushed. A
  hold placed at :07/:22/:37/:52 came from Railway. To rehearse unpushed money changes,
  pause the job (`select cron.alter_job(4, active := false);`) and turn it back on after
  deploying (`active := true`).
- **Check a Vault entry by its name.** `vault.create_secret(value, name)` takes the value
  first. On 2026-12-03 the entry was first saved with the healthchecks.io URL as its name, so
  the job found no `payments_sweep_url` and its request had no address. It was fixed with
  `vault.update_secret(id, new_name => …)`. After creating one, run
  `select name from vault.secrets`.

**The go-live checklist is in five phases** (rewritten 2026-10-25, because it had grown to
mix rehearsals, prep, the swap and owner decisions): 1 rehearse, 2 do now on sandbox keys,
3 prepare live Stripe, 4 swap day, 5 owners' decisions. Only phase 5 waits on the owners
(insurance, terms, tax permit). Its "Where we are" table is the status; keep it current.
