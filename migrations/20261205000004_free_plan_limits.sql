-- Free plan update:
-- - unlimited scheduled content (remove monthly post quota trigger)
-- - 3 active social accounts per platform (was 1)
-- - daily per-account publishing limits with atomic reservation counters

-- 1) Unlimited scheduled content: remove monthly quota enforcement.
drop trigger if exists enforce_monthly_post_quota on public.posts;
drop function if exists public.enforce_monthly_post_quota();

-- 2) Allow up to 3 active social accounts per user/platform.
create or replace function public.enforce_one_active_social_account()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
begin
  if new.status not in ('connected', 'expired', 'error') then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and old.status in ('connected', 'expired', 'error')
     and old.user_id = new.user_id
     and old.platform = new.platform then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtext(new.user_id::text), hashtext(new.platform));

  select count(*) into v_count
  from public.social_accounts a
  where a.user_id = new.user_id
    and a.platform = new.platform
    and a.status in ('connected', 'expired', 'error')
    and a.id <> new.id;

  if v_count >= 3 then
    raise exception 'active social account limit exceeded for platform'
      using errcode = 'PT409';
  end if;

  return new;
end;
$$;

drop trigger if exists enforce_one_active_social_account on public.social_accounts;
create trigger enforce_one_active_social_account
  before insert or update of status, user_id, platform on public.social_accounts
  for each row execute function public.enforce_one_active_social_account();

-- 3) Daily publishing usage (UTC day, per connected social account).
create table if not exists public.account_daily_publish_usage (
  social_account_id uuid not null references public.social_accounts(id) on delete cascade,
  day_utc date not null,
  published_count int not null default 0 check (published_count >= 0),
  reserved_count int not null default 0 check (reserved_count >= 0),
  updated_at timestamptz not null default now(),
  primary key (social_account_id, day_utc)
);

create index if not exists idx_account_daily_publish_usage_day
  on public.account_daily_publish_usage (day_utc);

alter table public.account_daily_publish_usage enable row level security;

-- No direct client access; service role / RPC only.

create or replace function public.reserve_daily_publish_slot(
  p_social_account_id uuid,
  p_day_utc date,
  p_limit int
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_published int;
  v_reserved int;
begin
  perform pg_advisory_xact_lock(hashtext(p_social_account_id::text), hashtext(p_day_utc::text));

  insert into public.account_daily_publish_usage (social_account_id, day_utc, published_count, reserved_count, updated_at)
  values (p_social_account_id, p_day_utc, 0, 0, now())
  on conflict (social_account_id, day_utc) do nothing;

  select published_count, reserved_count into v_published, v_reserved
  from public.account_daily_publish_usage
  where social_account_id = p_social_account_id and day_utc = p_day_utc
  for update;

  if coalesce(v_published, 0) + coalesce(v_reserved, 0) >= p_limit then
    return false;
  end if;

  update public.account_daily_publish_usage
  set reserved_count = reserved_count + 1, updated_at = now()
  where social_account_id = p_social_account_id and day_utc = p_day_utc;
  return true;
end;
$$;

create or replace function public.release_daily_publish_slot(
  p_social_account_id uuid,
  p_day_utc date
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform pg_advisory_xact_lock(hashtext(p_social_account_id::text), hashtext(p_day_utc::text));
  update public.account_daily_publish_usage
  set reserved_count = greatest(reserved_count - 1, 0), updated_at = now()
  where social_account_id = p_social_account_id and day_utc = p_day_utc;
end;
$$;

create or replace function public.finalize_daily_publish_slot(
  p_social_account_id uuid,
  p_day_utc date
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform pg_advisory_xact_lock(hashtext(p_social_account_id::text), hashtext(p_day_utc::text));
  update public.account_daily_publish_usage
  set reserved_count = greatest(reserved_count - 1, 0),
      published_count = published_count + 1,
      updated_at = now()
  where social_account_id = p_social_account_id and day_utc = p_day_utc;
end;
$$;

revoke all on function public.reserve_daily_publish_slot(uuid, date, int) from public, anon, authenticated;
revoke all on function public.release_daily_publish_slot(uuid, date) from public, anon, authenticated;
revoke all on function public.finalize_daily_publish_slot(uuid, date) from public, anon, authenticated;
grant execute on function public.reserve_daily_publish_slot(uuid, date, int) to service_role;
grant execute on function public.release_daily_publish_slot(uuid, date) to service_role;
grant execute on function public.finalize_daily_publish_slot(uuid, date) to service_role;
