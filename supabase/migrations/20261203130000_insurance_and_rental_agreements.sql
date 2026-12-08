-- Insurance verification, the signed rental agreement, and the owners' pickup
-- and return checks (decided 2026-12-03; .claude/rules/insurance-and-rental-agreement.md).
--
-- After booking, the renter adds proof of auto insurance (their declarations
-- page, or a card photo and their agent's number) and signs the rental
-- agreement, already filled in. The owners verify the insurance by hand. The
-- lockbox code is withheld until both are done.
--
-- Every table here is service-role only, like customer_identities: RLS on, no
-- policies, no grants to anon or authenticated. The server checks who may see
-- what before reading.
--
-- No second FK from anything to profiles alongside bookings: the people
-- columns (signer_user_id, recorded_by, reviewed_by) and bookings.insurance_id
-- are plain uuids, and car_id is a plain integer. A table referencing both
-- bookings and profiles (or cars) risks making every profiles(...) or cars(...)
-- embed from bookings ambiguous (PGRST201), which took production down on
-- 2026-09-27.
--
-- Run before deploying the code that reads these: the trip pages select them.
-- Run as one script in the Supabase SQL editor; it commits at the end, then
-- the check below it should read OK.

begin;

-- ── Insurance submissions ───────────────────────────────────────────────────
-- One row per submission, kept as history. A rejected one stays; the renter's
-- next submission is a new row. A verified row whose policy_end_date covers a
-- later trip is reused for it (trip-requirements.ts#insuranceCovers).
create table if not exists public.customer_insurance (
    id               uuid primary key default gen_random_uuid(),
    user_id          uuid not null references public.profiles(id) on delete cascade,
    company          text not null,
    policy_number    text not null,
    contact_name     text,
    contact_phone    text not null,
    -- 'declarations': the declarations page. 'card': an insurance card photo,
    -- and the owners call contact_phone.
    proof_kind       text not null check (proof_kind in ('declarations', 'card')),
    -- Paths in the insurance-documents bucket, front first.
    document_paths   text[] not null default '{}',
    status           text not null default 'submitted' check (status in ('submitted', 'verified', 'rejected')),
    -- Read off the declarations page by the owner who verifies it.
    policy_end_date  date,
    reviewed_by      uuid,
    reviewed_at      timestamp with time zone,
    rejection_reason text,
    -- A declarations page the agent emailed the owners, uploaded on approval.
    owner_document_path text,
    -- Who sent it: the renter, or an owner adding it for them. Plain uuid.
    submitted_by     uuid,
    created_at       timestamp with time zone not null default now(),
    constraint customer_insurance_verified_has_end check (status <> 'verified' or policy_end_date is not null)
);

create index if not exists customer_insurance_user_idx
    on public.customer_insurance (user_id, created_at desc);

-- ── Bookings ────────────────────────────────────────────────────────────────
alter table public.bookings
    -- The submission this trip relies on. Plain uuid (see above).
    add column if not exists insurance_id uuid,
    -- Claim columns for the reminders, set before sending, like guest_notified_at.
    add column if not exists requirements_reminded_at timestamp with time zone,
    add column if not exists requirements_final_notice_at timestamp with time zone,
    add column if not exists requirements_overdue_alerted_at timestamp with time zone,
    add column if not exists requirements_pickup_alerted_at timestamp with time zone,
    -- The "you're all set" email, sent when the owners verify.
    add column if not exists ready_notified_at timestamp with time zone,
    -- Whose cancellation terms an owner's cancellation used. Null for a guest's
    -- own cancellation (and every cancellation before this column).
    -- 'guest': cancelled for not providing or failing insurance, refunded as if
    -- the guest had cancelled at that moment.
    add column if not exists cancellation_terms text;

alter table public.bookings drop constraint if exists bookings_cancellation_terms_chk;
alter table public.bookings add constraint bookings_cancellation_terms_chk
    check (cancellation_terms is null or cancellation_terms in ('business', 'guest'));

-- Trips booked before this existed (all of them sandbox tests) have nothing
-- to remind anyone about.
update public.bookings
   set requirements_reminded_at = now(),
       requirements_final_notice_at = now(),
       requirements_overdue_alerted_at = now(),
       requirements_pickup_alerted_at = now()
 where requirements_reminded_at is null;

-- ── The rental agreement ────────────────────────────────────────────────────
-- One row per generated document. Never updated once written: a change (the
-- owners' countersignature, a swapped car, an extension, the pickup and return
-- checks) is a new row. The signed original stays as it was signed.
create table if not exists public.rental_agreements (
    id                uuid primary key default gen_random_uuid(),
    booking_id        uuid not null references public.bookings(id) on delete cascade,
    -- 'renter', or 'driver' with driver_id (booking_additional_drivers.id).
    role              text not null check (role in ('renter', 'driver')),
    driver_id         uuid,
    signer_user_id    uuid not null,
    -- 'signed': what the signer signed. 'countersigned': the same document with
    -- the owners' signature added. 'amendment': regenerated after a change.
    -- 'closeout': after the return check.
    kind              text not null check (kind in ('signed', 'countersigned', 'amendment', 'closeout')),
    insurance_id      uuid,
    pdf_path          text not null,
    pdf_sha256        text not null,
    fields            jsonb not null,
    terms_version     text not null,
    signed_name       text,
    signed_at         timestamp with time zone,
    signer_ip         text,
    signer_user_agent text,
    -- Who made a countersigned, amendment or closeout version.
    created_by        uuid,
    created_at        timestamp with time zone not null default now(),
    constraint rental_agreements_driver_has_id check (role <> 'driver' or driver_id is not null),
    constraint rental_agreements_signed_has_signature check (kind <> 'signed' or (signed_name is not null and signed_at is not null))
);

create index if not exists rental_agreements_booking_idx
    on public.rental_agreements (booking_id, created_at desc);

-- One signature per renter per insurance submission, and one per driver: a
-- double click or two tabs can't both sign.
create unique index if not exists rental_agreements_one_renter_signature
    on public.rental_agreements (booking_id, insurance_id)
    where kind = 'signed' and role = 'renter';
create unique index if not exists rental_agreements_one_driver_signature
    on public.rental_agreements (booking_id, driver_id)
    where kind = 'signed' and role = 'driver';

-- ── Pickup and return checks ────────────────────────────────────────────────
create table if not exists public.trip_inspections (
    id           uuid primary key default gen_random_uuid(),
    booking_id   uuid not null references public.bookings(id) on delete cascade,
    car_id       integer not null,
    kind         text not null check (kind in ('pickup', 'return')),
    odometer     integer not null check (odometer >= 0),
    -- The boxes the rental agreement prints.
    fuel         text not null check (fuel in ('E', '1/8', '1/4', '3/8', '1/2', '5/8', '3/4', '7/8', 'F')),
    -- One line per item of damage.
    damage_notes text,
    -- Return check only: when the car came back.
    returned_at  timestamp with time zone,
    recorded_by  uuid not null,
    recorded_at  timestamp with time zone not null default now(),
    constraint trip_inspections_return_has_time check (kind <> 'return' or returned_at is not null)
);

create unique index if not exists trip_inspections_one_per_kind
    on public.trip_inspections (booking_id, kind);
create index if not exists trip_inspections_car_idx
    on public.trip_inspections (car_id, recorded_at desc);

-- ── Access ──────────────────────────────────────────────────────────────────
alter table public.customer_insurance enable row level security;
alter table public.rental_agreements  enable row level security;
alter table public.trip_inspections   enable row level security;

revoke all on public.customer_insurance from anon, authenticated;
revoke all on public.rental_agreements  from anon, authenticated;
revoke all on public.trip_inspections   from anon, authenticated;

grant all on public.customer_insurance to service_role;
grant all on public.rental_agreements  to service_role;
grant all on public.trip_inspections   to service_role;

-- ── Storage ─────────────────────────────────────────────────────────────────
-- Private, no storage.objects policies: every read and write is a signed URL
-- made by the server after its own check, like trip-media.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('insurance-documents', 'insurance-documents', false, 15728640,
        array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'])
on conflict (id) do update
    set public = false,
        file_size_limit = 15728640,
        allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'];

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rental-agreements', 'rental-agreements', false, 10485760, array['application/pdf'])
on conflict (id) do update
    set public = false,
        file_size_limit = 10485760,
        allowed_mime_types = array['application/pdf'];

commit;

-- ── Check (runs after the commit) ───────────────────────────────────────────
-- Should return one row reading OK.
select case
         when (select count(*) from pg_tables
                where schemaname = 'public'
                  and tablename in ('customer_insurance', 'rental_agreements', 'trip_inspections')
                  and rowsecurity) = 3
          and (select count(*) from information_schema.columns
                where table_schema = 'public' and table_name = 'bookings'
                  and column_name in ('insurance_id', 'requirements_reminded_at', 'requirements_final_notice_at',
                                      'requirements_overdue_alerted_at', 'requirements_pickup_alerted_at',
                                      'ready_notified_at', 'cancellation_terms')) = 7
          and (select count(*) from pg_indexes
                where schemaname = 'public'
                  and indexname in ('rental_agreements_one_renter_signature', 'rental_agreements_one_driver_signature',
                                    'trip_inspections_one_per_kind')) = 3
          and (select count(*) from storage.buckets
                where id in ('insurance-documents', 'rental-agreements') and not public) = 2
          and (select count(*) from information_schema.role_table_grants
                where table_schema = 'public'
                  and table_name in ('customer_insurance', 'rental_agreements', 'trip_inspections')
                  and grantee in ('anon', 'authenticated')) = 0
         then 'OK'
         else 'MISSING a table, column, index, bucket, or a table is readable by the public roles'
       end as insurance_and_rental_agreements;
