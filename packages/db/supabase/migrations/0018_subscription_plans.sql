-- Subscription plans (Free, Standard, Pro), 14-day trial history,
-- daily workspace post usage counters, and monthly workspace API quota RPC.
-- Forward-only.

-- 1. Workspace subscription plan & trial metadata
alter table public.workspaces
  add column if not exists plan text not null default 'free'
    check (plan in ('free', 'standard', 'pro'));

alter table public.workspaces
  add column if not exists plan_status text not null default 'active'
    check (plan_status in ('active', 'trialing', 'expired'));

alter table public.workspaces
  add column if not exists trial_started_at timestamptz;

alter table public.workspaces
  add column if not exists trial_ends_at timestamptz;

alter table public.workspaces
  add column if not exists plan_expires_at timestamptz;

alter table public.workspaces
  add column if not exists trial_used_plans text[] not null default '{}';

create index if not exists workspaces_plan_status_idx
  on public.workspaces (plan, plan_status);

-- 2. Owner-level trial history (prevents bypassing 1-trial-per-plan across workspaces)
alter table public.profiles
  add column if not exists trial_used_plans text[] not null default '{}';

-- 2b. Prevent direct PostgREST workspace mutations (all workspace writes go through API/service_role)
revoke insert, update, delete on public.workspaces from public, anon, authenticated;
grant select on public.workspaces to authenticated;
grant all on public.workspaces to service_role;

-- 2c. Drop legacy per-platform social account cap trigger (replaced by workspace total plan limits)
drop trigger if exists enforce_one_active_social_account on public.social_accounts;
drop function if exists public.enforce_one_active_social_account();

-- 3. Daily workspace post usage counter (scheduled + instant posts in workspace timezone)
create table if not exists public.workspace_daily_post_usage (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  usage_date date not null,
  post_count integer not null default 0 check (post_count >= 0),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, usage_date)
);

create index if not exists workspace_daily_post_usage_date_idx
  on public.workspace_daily_post_usage (usage_date);

alter table public.workspace_daily_post_usage enable row level security;
revoke all on public.workspace_daily_post_usage from public, anon, authenticated;
grant all on public.workspace_daily_post_usage to service_role;

-- 4. Atomic daily post reservation RPC
create or replace function public.reserve_workspace_daily_post(
  p_workspace_id uuid,
  p_usage_date date,
  p_limit integer
)
returns table (
  allowed boolean,
  current_count integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  perform pg_advisory_xact_lock(hashtext(p_workspace_id::text), hashtext(p_usage_date::text));

  insert into public.workspace_daily_post_usage (workspace_id, usage_date, post_count, updated_at)
  values (p_workspace_id, p_usage_date, 0, now())
  on conflict (workspace_id, usage_date) do nothing;

  select u.post_count
    into v_count
  from public.workspace_daily_post_usage u
  where u.workspace_id = p_workspace_id
    and u.usage_date = p_usage_date
  for update;

  if p_limit is not null and v_count >= p_limit then
    allowed := false;
    current_count := v_count;
    return next;
    return;
  end if;

  update public.workspace_daily_post_usage u
  set post_count = u.post_count + 1,
      updated_at = now()
  where u.workspace_id = p_workspace_id
    and u.usage_date = p_usage_date
  returning u.post_count into v_count;

  allowed := true;
  current_count := v_count;
  return next;
end;
$$;

revoke all on function public.reserve_workspace_daily_post(uuid, date, integer) from public, anon, authenticated;
grant execute on function public.reserve_workspace_daily_post(uuid, date, integer) to service_role;

-- 5. Atomic daily post slot release RPC (on cancel, delete, or reschedule to another date)
create or replace function public.release_workspace_daily_post(
  p_workspace_id uuid,
  p_usage_date date
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  perform pg_advisory_xact_lock(hashtext(p_workspace_id::text), hashtext(p_usage_date::text));

  update public.workspace_daily_post_usage u
  set post_count = greatest(0, u.post_count - 1),
      updated_at = now()
  where u.workspace_id = p_workspace_id
    and u.usage_date = p_usage_date
  returning u.post_count into v_count;

  return coalesce(v_count, 0);
end;
$$;

revoke all on function public.release_workspace_daily_post(uuid, date) from public, anon, authenticated;
grant execute on function public.release_workspace_daily_post(uuid, date) to service_role;

-- 6. Atomic monthly workspace API quota counter RPC (reuses api_rate_limits)
create or replace function public.increment_monthly_api_quota(
  p_rate_key text,
  p_limit integer,
  p_month_start timestamptz,
  p_month_end timestamptz
)
returns table (
  allowed boolean,
  current_count integer,
  remaining integer,
  reset_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  perform pg_advisory_xact_lock(hashtext(p_rate_key), hashtext(p_month_start::text));

  select arl.request_count
    into v_count
  from public.api_rate_limits arl
  where arl.rate_key = p_rate_key
    and arl.window_start = p_month_start
  for update;

  if not found then
    if coalesce(p_limit, 0) <= 0 then
      allowed := false;
      current_count := 0;
      remaining := 0;
      reset_at := p_month_end;
      return next;
      return;
    end if;

    insert into public.api_rate_limits (rate_key, window_start, request_count)
    values (p_rate_key, p_month_start, 1)
    on conflict (rate_key, window_start)
    do update set request_count = api_rate_limits.request_count + 1
    returning api_rate_limits.request_count into v_count;

    allowed := v_count <= p_limit;
    current_count := v_count;
    remaining := greatest(0, p_limit - v_count);
    reset_at := p_month_end;
    return next;
    return;
  end if;

  if coalesce(p_limit, 0) <= 0 or v_count >= p_limit then
    allowed := false;
    current_count := v_count;
    remaining := 0;
    reset_at := p_month_end;
    return next;
    return;
  end if;

  update public.api_rate_limits arl
  set request_count = arl.request_count + 1
  where arl.rate_key = p_rate_key
    and arl.window_start = p_month_start
  returning arl.request_count into v_count;

  allowed := true;
  current_count := v_count;
  remaining := greatest(0, p_limit - v_count);
  reset_at := p_month_end;
  return next;
end;
$$;

revoke all on function public.increment_monthly_api_quota(text, integer, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.increment_monthly_api_quota(text, integer, timestamptz, timestamptz) to service_role;
