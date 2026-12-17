-- Security S1: close public database writes and reads nothing uses.
--
-- 1. bookings_insert_anon let anyone holding the public anon key insert bookings directly
--    (any price, time, length or calendar link), skipping the API's checks. No page uses it:
--    every booking is created server-side with the service role.
-- 2. booking_time_windows (security_invoker off) exposed the start/end of every booking to
--    anon. The booking wizard no longer reads it (availability comes from /api/get-availability).
-- 3. job_check_step is only called server-side (api/_handlers/staff-job.js, service role).
--
-- Service-role access (all API code) is unchanged. Reversible: see the end of this file.

drop policy if exists bookings_insert_anon on public.bookings;
revoke insert on public.bookings from anon, authenticated;

revoke all on public.booking_time_windows from anon, authenticated;

revoke execute on function public.job_check_step from public, anon, authenticated;
grant execute on function public.job_check_step to service_role;

-- To undo (not expected to be needed):
--   grant insert on public.bookings to anon;  -- and recreate bookings_insert_anon from
--     supabase/baseline/schema.sql
--   grant select on public.booking_time_windows to anon, authenticated;
--   grant execute on function public.job_check_step to anon, authenticated;
