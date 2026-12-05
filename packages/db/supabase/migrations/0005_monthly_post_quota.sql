-- Enforce the free-tier monthly scheduled-post quota in the database.
--
-- The API previously counted posts and then inserted in a separate request, so
-- two concurrent creates could both observe "one slot left" and exceed the quota.
-- This trigger serializes the quota check per (user, UTC month) for the duration
-- of the insert/update transaction, so concurrent creators cannot both read the
-- same pre-insert count.
--
-- The limit mirrors FREE_TIER_QUOTAS.maxScheduledPostsPerMonth in
-- packages/shared/src/constants.ts. Cancelled posts are excluded so cancelling a
-- post frees its slot exactly like the application-level check did.

create or replace function public.enforce_monthly_post_quota()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_month_start timestamptz;
  v_month_end timestamptz;
  v_count int;
begin
  -- Cancellation never consumes quota.
  if new.status = 'cancelled' then
    return new;
  end if;

  -- Updates that leave the schedule month unchanged (and do not revive a
  -- cancelled post) cannot change quota usage.
  if tg_op = 'UPDATE'
     and new.scheduled_at is not distinct from old.scheduled_at
     and not (old.status = 'cancelled' and new.status <> 'cancelled') then
    return new;
  end if;

  v_month_start := date_trunc('month', timezone('UTC', new.scheduled_at)) at time zone 'UTC';
  v_month_end := v_month_start + interval '1 month';

  -- Two-key advisory lock: user + month. Concurrent inserts for the same user
  -- and month queue here instead of reading the same pre-insert count.
  perform pg_advisory_xact_lock(
    hashtext(new.user_id::text),
    (extract(year from v_month_start)::int * 100 + extract(month from v_month_start)::int)
  );

  select count(*)
    into v_count
  from public.posts p
  where p.user_id = new.user_id
    and p.status <> 'cancelled'
    and p.scheduled_at >= v_month_start
    and p.scheduled_at < v_month_end
    and p.id <> new.id;

  if v_count >= 15 then
    raise exception 'monthly post quota exceeded' using errcode = 'PT429';
  end if;

  return new;
end;
$$;

drop trigger if exists enforce_monthly_post_quota on public.posts;
create trigger enforce_monthly_post_quota
  before insert or update of scheduled_at, status on public.posts
  for each row execute function public.enforce_monthly_post_quota();
