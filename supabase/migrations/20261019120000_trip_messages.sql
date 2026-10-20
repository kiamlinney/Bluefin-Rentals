-- Return instructions and the post-trip thank-you (src/lib/trip-messages.ts).
--
-- The payments sweep sends both (runPaymentsSweep, steps 7 and 8). Each is
-- claimed on its own column, exactly like guest_notified_at: a conditional
-- update decides which run sends, so a slow sweep overlapping the next one
-- can't send twice.
--
-- Run before deploying the code that reads these columns: the sweep selects
-- them, and fails without them.

begin;

alter table public.bookings
    add column if not exists return_notified_at timestamp with time zone,
    add column if not exists post_trip_notified_at timestamp with time zone;

comment on column public.bookings.return_notified_at is
    'Claim held by the sweep sending the return instructions (3/4 of the way through the trip). Null means unsent, or a send failed and released it.';
comment on column public.bookings.post_trip_notified_at is
    'Claim held by the sweep sending the post-trip thank-you once the trip is completed. Null means unsent, or a send failed and released it.';

-- Trips already finished were never owed a thank-you; without this the first
-- sweep would send one to every trip completed in the last week.
update public.bookings
   set post_trip_notified_at = now()
 where status = 'completed'
   and post_trip_notified_at is null;

commit;

-- ── Check (run after the above) ─────────────────────────────────────────────
-- Should return one row reading OK.
select case
         when count(*) = 2 then 'OK'
         else 'MISSING: ' || (2 - count(*))::text || ' column(s)'
       end as trip_message_columns
  from information_schema.columns
 where table_schema = 'public'
   and table_name = 'bookings'
   and column_name in ('return_notified_at', 'post_trip_notified_at');
