-- Security S5: rate limits that hold their count across serverless instances.
--
-- api/_rateLimit.js used a Map in each function instance, so every cold start or second
-- instance reset the count. Now each hit goes through rate_limit_hit(), one atomic upsert
-- on a fixed window. Keys are "<limit name>:<sha256 of ip or email/id>", never raw values.
-- Only the server (service role) can touch either object.
--
-- APPLY BEFORE the S5 code goes live (the new code calls the function; until it exists the
-- code falls back to the old in-memory limiter, so nothing breaks either way).

create table if not exists public.rate_limits (
  key text primary key,
  window_start timestamptz not null default now(),
  count integer not null default 0
);

alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon, authenticated;

create or replace function public.rate_limit_hit(p_key text, p_limit integer, p_window_seconds integer)
returns table (allowed boolean, hit_count integer, retry_after_seconds integer)
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_window interval := make_interval(secs => greatest(p_window_seconds, 1));
  v_count integer;
  v_start timestamptz;
begin
  insert into public.rate_limits as r (key, window_start, count)
  values (p_key, now(), 1)
  on conflict (key) do update set
    window_start = case when r.window_start + v_window <= now() then now() else r.window_start end,
    count        = case when r.window_start + v_window <= now() then 1 else r.count + 1 end
  returning r.count, r.window_start into v_count, v_start;

  -- Light housekeeping: now and then drop keys idle for a day.
  if random() < 0.01 then
    delete from public.rate_limits where window_start < now() - interval '1 day';
  end if;

  allowed := v_count <= p_limit;
  hit_count := v_count;
  retry_after_seconds := greatest(0, ceil(extract(epoch from (v_start + v_window - now())))::integer);
  return next;
end;
$$;

revoke all on function public.rate_limit_hit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.rate_limit_hit(text, integer, integer) to service_role;

-- To undo: drop function public.rate_limit_hit(text, integer, integer); drop table public.rate_limits;
-- (the code then falls back to the in-memory limiter).
