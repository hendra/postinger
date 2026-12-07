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

-- 2b. Prevent direct PostgREST mutations on quota-enforced tables (all writes go through API/service_role)
revoke insert, update, delete on public.workspaces from public, anon, authenticated;
grant select on public.workspaces to authenticated;
grant all on public.workspaces to service_role;

revoke insert, update, delete on public.workspace_members from public, anon, authenticated;
grant select on public.workspace_members to authenticated;
grant all on public.workspace_members to service_role;

revoke insert, update, delete on public.workspace_invitations from public, anon, authenticated;
grant select on public.workspace_invitations to authenticated;
grant all on public.workspace_invitations to service_role;

revoke insert, update, delete on public.workspace_agent_tokens from public, anon, authenticated;
grant select on public.workspace_agent_tokens to authenticated;
grant all on public.workspace_agent_tokens to service_role;

revoke insert, update, delete on public.posts from public, anon, authenticated;
grant select on public.posts to authenticated;
grant all on public.posts to service_role;

-- 2c. Drop legacy per-platform social account cap trigger (replaced by workspace total plan limits)
drop trigger if exists enforce_one_active_social_account on public.social_accounts;
drop function if exists public.enforce_one_active_social_account();

-- 2d. Effective workspace plan helper & atomic DB-level quota triggers
create or replace function public.effective_workspace_plan(p_workspace_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_plan text;
  v_status text;
  v_trial_ends_at timestamptz;
  v_plan_expires_at timestamptz;
begin
  select w.plan, w.plan_status, w.trial_ends_at, w.plan_expires_at
    into v_plan, v_status, v_trial_ends_at, v_plan_expires_at
  from public.workspaces w
  where w.id = p_workspace_id;

  if not found or v_plan is null or v_plan = 'free' then
    return 'free';
  end if;

  if v_status = 'expired' then
    return 'free';
  end if;

  if v_status = 'trialing' then
    if v_trial_ends_at is null or v_trial_ends_at <= now() then
      return 'free';
    end if;
    return v_plan;
  end if;

  if v_plan_expires_at is not null and v_plan_expires_at <= now() then
    return 'free';
  end if;

  return v_plan;
end;
$$;

revoke all on function public.effective_workspace_plan(uuid) from public, anon, authenticated;
grant execute on function public.effective_workspace_plan(uuid) to service_role;

create or replace function public.enforce_workspace_social_account_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan text;
  v_limit int;
  v_count int;
begin
  if new.status not in ('connected', 'expired', 'error') then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and old.status in ('connected', 'expired', 'error')
     and old.workspace_id = new.workspace_id then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtext('social_accounts'), hashtext(new.workspace_id::text));

  v_plan := public.effective_workspace_plan(new.workspace_id);
  v_limit := case v_plan
    when 'pro' then 20
    when 'standard' then 10
    else 5
  end;

  select count(*) into v_count
  from public.social_accounts a
  where a.workspace_id = new.workspace_id
    and a.status in ('connected', 'expired', 'error')
    and a.id <> new.id;

  if v_count >= v_limit then
    raise exception 'workspace social account limit exceeded'
      using errcode = 'PT409';
  end if;

  return new;
end;
$$;

drop trigger if exists enforce_workspace_social_account_limit on public.social_accounts;
create trigger enforce_workspace_social_account_limit
  before insert or update of status, workspace_id on public.social_accounts
  for each row execute function public.enforce_workspace_social_account_limit();

create or replace function public.enforce_workspace_api_key_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
begin
  if new.revoked_at is not null or (new.expires_at is not null and new.expires_at <= now()) then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and old.revoked_at is null
     and (old.expires_at is null or old.expires_at > now())
     and old.workspace_id = new.workspace_id then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtext('workspace_agent_tokens'), hashtext(new.workspace_id::text));

  select count(*) into v_count
  from public.workspace_agent_tokens t
  where t.workspace_id = new.workspace_id
    and t.revoked_at is null
    and (t.expires_at is null or t.expires_at > now())
    and t.id <> new.id;

  if v_count >= 5 then
    raise exception 'workspace api key limit exceeded'
      using errcode = 'PT409';
  end if;

  return new;
end;
$$;

drop trigger if exists enforce_workspace_api_key_limit on public.workspace_agent_tokens;
create trigger enforce_workspace_api_key_limit
  before insert or update of revoked_at, expires_at, workspace_id on public.workspace_agent_tokens
  for each row execute function public.enforce_workspace_api_key_limit();

create or replace function public.enforce_workspace_seat_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan text;
  v_limit int;
  v_member_count int;
  v_invite_count int;
  v_user_email text;
begin
  if tg_table_name = 'workspace_members' then
    if new.status <> 'active' then
      return new;
    end if;

    if tg_op = 'UPDATE'
       and old.status = 'active'
       and old.workspace_id = new.workspace_id
       and old.user_id = new.user_id then
      return new;
    end if;
  elsif tg_table_name = 'workspace_invitations' then
    if new.status <> 'pending' or new.expires_at <= now() then
      return new;
    end if;

    if tg_op = 'UPDATE'
       and old.status = 'pending'
       and old.expires_at > now()
       and old.workspace_id = new.workspace_id then
      return new;
    end if;
  else
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtext('workspace_seats'), hashtext(new.workspace_id::text));

  v_plan := public.effective_workspace_plan(new.workspace_id);
  v_limit := case v_plan
    when 'pro' then 5
    when 'standard' then 3
    else 1
  end;

  select count(*) into v_member_count
  from public.workspace_members m
  where m.workspace_id = new.workspace_id
    and m.status = 'active'
    and not (tg_table_name = 'workspace_members' and m.user_id = new.user_id);

  if tg_table_name = 'workspace_members' then
    select p.email into v_user_email
    from public.profiles p
    where p.id = new.user_id;
  end if;

  select count(*) into v_invite_count
  from public.workspace_invitations i
  where i.workspace_id = new.workspace_id
    and i.status = 'pending'
    and i.expires_at > now()
    and not (tg_table_name = 'workspace_invitations' and i.id = new.id)
    and (tg_table_name <> 'workspace_members' or v_user_email is null or lower(i.email) <> lower(v_user_email));

  if (v_member_count + v_invite_count) >= v_limit then
    raise exception 'workspace seat limit exceeded'
      using errcode = 'PT409';
  end if;

  return new;
end;
$$;

drop trigger if exists enforce_workspace_member_seat_limit on public.workspace_members;
create trigger enforce_workspace_member_seat_limit
  before insert or update of status, workspace_id, user_id on public.workspace_members
  for each row execute function public.enforce_workspace_seat_limit();

drop trigger if exists enforce_workspace_invitation_seat_limit on public.workspace_invitations;
create trigger enforce_workspace_invitation_seat_limit
  before insert or update of status, expires_at, workspace_id on public.workspace_invitations
  for each row execute function public.enforce_workspace_seat_limit();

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
