-- Additional drivers verify their own licence (src/lib/driver-invites.server.ts).
--
-- Adding a driver emails them an invite link. They sign in or create an
-- account, accept the invite, and go through the same Stripe Identity check
-- the renter does. Until they're verified they may not drive.
--
-- invite_token_hash: sha256 of the secret in the link. Only the hash is
--   stored, so reading this table doesn't hand out working links. Rotated on
--   every resend, so an old link stops working.
-- user_id: the account that accepted. A plain uuid on purpose, with no FK to
--   profiles: a second table referencing both bookings and profiles risks
--   making every profiles(...) embed from bookings ambiguous (PGRST201).
--
-- Run before deploying the code that reads these columns: the trip pages
-- select them, and fail without them.

begin;

alter table public.booking_additional_drivers
    add column if not exists user_id uuid,
    add column if not exists invite_token_hash text,
    add column if not exists invite_sent_at timestamp with time zone,
    add column if not exists accepted_at timestamp with time zone;

create unique index if not exists booking_additional_drivers_invite_token_idx
    on public.booking_additional_drivers (invite_token_hash);

-- One account can't be the same trip's driver twice.
create unique index if not exists booking_additional_drivers_user_idx
    on public.booking_additional_drivers (booking_id, user_id)
    where user_id is not null;

comment on column public.booking_additional_drivers.user_id is
    'The account that accepted the invite. Null until accepted. No FK to profiles on purpose (PGRST201).';
comment on column public.booking_additional_drivers.invite_token_hash is
    'sha256 (hex) of the invite link''s secret. Rotated on resend.';
comment on column public.booking_additional_drivers.invite_sent_at is
    'When the latest invite email was sent. Null if it has never been sent.';
comment on column public.booking_additional_drivers.accepted_at is
    'When the driver accepted the invite while signed in.';

commit;

-- ── Check (run after the above) ─────────────────────────────────────────────
-- Should return one row reading OK.
select case
         when (select count(*) from information_schema.columns
                where table_schema = 'public'
                  and table_name = 'booking_additional_drivers'
                  and column_name in ('user_id', 'invite_token_hash', 'invite_sent_at', 'accepted_at')) = 4
          and (select count(*) from pg_indexes
                where schemaname = 'public'
                  and indexname in ('booking_additional_drivers_invite_token_idx', 'booking_additional_drivers_user_idx')) = 2
         then 'OK'
         else 'MISSING a column or index'
       end as driver_invites;
