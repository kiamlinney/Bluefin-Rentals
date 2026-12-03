-- Runs the payments sweep 7 minutes after each Turo sync instead of at the same
-- second (:07, :22, :37, :52 rather than :00, :15, :30, :45).
--
-- On 2026-12-03, the day the sweep was first scheduled, about one Turo sync in
-- six failed on its first database read ("Could not load cars") while the sweep
-- ran alongside it. Two jobs hitting the server at once gains nothing, so they
-- are kept apart whatever that failure turns out to be. The healthchecks.io
-- "Payments sweep" check (period 15 minutes) needs no change.
--
-- Not copied into e2e/supabase/migrations: the browser tests' database has no
-- scheduled jobs, and this changes nothing the schema check compares.
--
-- Run in the Supabase SQL editor as one script. The select at the end should
-- show payments-sweep on '7,22,37,52 * * * *' and sync-turo-bookings still on
-- '*/15 * * * *'.

select cron.alter_job(
    (select jobid from cron.job where jobname = 'payments-sweep'),
    schedule := '7,22,37,52 * * * *'
);

select jobname, schedule, active from cron.job order by jobname;
