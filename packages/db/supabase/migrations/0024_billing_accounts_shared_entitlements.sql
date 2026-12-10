-- Billing account ownership + shared entitlements across workspaces.
-- One billing account per owner; workspaces belong to a billing account.
-- Subscription plan/quota ownership moves to billing_accounts.
-- Forward-only, idempotent backfill, no destructive data deletion.

create table if not exists public.billing_accounts (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references public.profiles(id) on delete cascade,
  plan text not null default 'free' check (plan in ('free', 'plus', 'pro', 'standard')),
  plan_status text not null default 'active' check (plan_status in ('active', 'trialing', 'expired')),
  trial_started_at timestamptz,
  trial_ends_at timestamptz,
  plan_expires_at timestamptz,
  trial_used_plans text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_user_id)
);

create index if not exists billing_accounts_owner_idx on public.billing_accounts(owner_user_id);
create index if not exists billing_accounts_plan_status_idx on public.billing_accounts(plan, plan_status);

alter table public.billing_accounts enable row level security;

-- Backfill one billing account per workspace owner.
insert into public.billing_accounts (
  owner_user_id, plan, plan_status, trial_started_at, trial_ends_at, plan_expires_at, trial_used_plans, created_at, updated_at
)
select distinct on (w.owner_user_id)
  w.owner_user_id,
  w.plan,
  w.plan_status,
  w.trial_started_at,
  w.trial_ends_at,
  w.plan_expires_at,
  coalesce(w.trial_used_plans, '{}'),
  now(),
  now()
from public.workspaces w
where w.owner_user_id is not null
order by
  w.owner_user_id,
  case when w.plan in ('pro','plus','standard') then 0 else 1 end,
  case when w.plan_status = 'active' then 0 when w.plan_status = 'trialing' then 1 else 2 end,
  w.created_at asc
on conflict (owner_user_id) do nothing;

-- Ensure every profile has a billing account (covers edge cases).
insert into public.billing_accounts (owner_user_id)
select p.id from public.profiles p
where not exists (
  select 1 from public.billing_accounts ba where ba.owner_user_id = p.id
)
on conflict (owner_user_id) do nothing;

-- Link workspaces to billing accounts.
alter table public.workspaces
  add column if not exists billing_account_id uuid references public.billing_accounts(id) on delete restrict;

update public.workspaces w
set billing_account_id = ba.id
from public.billing_accounts ba
where w.billing_account_id is null
  and ba.owner_user_id = w.owner_user_id;

create index if not exists workspaces_billing_account_id_idx on public.workspaces(billing_account_id);

-- Keep billing_account_id required for new/updated rows once backfilled.
do $$
begin
  if not exists (
    select 1 from public.workspaces where billing_account_id is null
  ) then
    alter table public.workspaces alter column billing_account_id set not null;
  end if;
end $$;

-- Normalize legacy standard values in billing accounts.
update public.billing_accounts set plan = 'plus', updated_at = now() where plan = 'standard';
update public.billing_accounts
set trial_used_plans = array_replace(trial_used_plans, 'standard', 'plus')
where trial_used_plans @> array['standard']::text[];

alter table public.billing_accounts drop constraint if exists billing_accounts_plan_check;
alter table public.billing_accounts
  add constraint billing_accounts_plan_check check (plan in ('free', 'plus', 'pro'));

-- Sync any remaining workspace plan values into billing account when billing account is still free
-- but workspace has a non-free paid/trial plan (idempotent safety net).
update public.billing_accounts ba
set
  plan = case when w.plan = 'standard' then 'plus' else w.plan end,
  plan_status = w.plan_status,
  trial_started_at = coalesce(ba.trial_started_at, w.trial_started_at),
  trial_ends_at = coalesce(ba.trial_ends_at, w.trial_ends_at),
  plan_expires_at = coalesce(ba.plan_expires_at, w.plan_expires_at),
  trial_used_plans = (
    select coalesce(array_agg(distinct p), '{}')
    from unnest(coalesce(ba.trial_used_plans,'{}') || coalesce(w.trial_used_plans,'{}')) as p
    where p in ('plus','pro')
  ),
  updated_at = now()
from public.workspaces w
where w.billing_account_id = ba.id
  and ba.plan = 'free'
  and w.plan in ('plus','pro','standard')
  and w.plan_status in ('active','trialing');

-- Access control: billing accounts are service-role managed; owners may read own row.
revoke all on public.billing_accounts from public, anon, authenticated;
grant select on public.billing_accounts to authenticated;
grant all on public.billing_accounts to service_role;

drop policy if exists billing_accounts_select_own on public.billing_accounts;
create policy billing_accounts_select_own
  on public.billing_accounts for select
  to authenticated
  using (owner_user_id = auth.uid());

-- Effective plan resolves through billing account (shared across workspaces).
create or replace function public.effective_billing_plan(p_billing_account_id uuid)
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
  select ba.plan, ba.plan_status, ba.trial_ends_at, ba.plan_expires_at
    into v_plan, v_status, v_trial_ends_at, v_plan_expires_at
  from public.billing_accounts ba
  where ba.id = p_billing_account_id;

  if v_plan = 'standard' then
    v_plan := 'plus';
  end if;

  if not found or v_plan is null or v_plan = 'free' then
    return 'free';
  end if;

  if v_plan not in ('plus', 'pro') then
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

revoke all on function public.effective_billing_plan(uuid) from public, anon, authenticated;
grant execute on function public.effective_billing_plan(uuid) to service_role;

create or replace function public.billing_account_for_workspace(p_workspace_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select w.billing_account_id from public.workspaces w where w.id = p_workspace_id
$$;

revoke all on function public.billing_account_for_workspace(uuid) from public, anon, authenticated;
grant execute on function public.billing_account_for_workspace(uuid) to service_role;

-- Backward-compatible workspace plan resolver now delegates to billing account.
create or replace function public.effective_workspace_plan(p_workspace_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_billing_account_id uuid;
begin
  select w.billing_account_id into v_billing_account_id
  from public.workspaces w
  where w.id = p_workspace_id;

  if v_billing_account_id is null then
    return 'free';
  end if;

  return public.effective_billing_plan(v_billing_account_id);
end;
$$;

revoke all on function public.effective_workspace_plan(uuid) from public, anon, authenticated;
grant execute on function public.effective_workspace_plan(uuid) to service_role;

-- Shared social account limit across billing account.
create or replace function public.enforce_workspace_social_account_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_billing_account_id uuid;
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

  select w.billing_account_id into v_billing_account_id
  from public.workspaces w where w.id = new.workspace_id;

  if v_billing_account_id is null then
    -- Legacy safety: fall back to workspace behavior.
    v_billing_account_id := null;
  end if;

  perform pg_advisory_xact_lock(hashtext('billing_social_accounts'), hashtext(coalesce(v_billing_account_id::text, new.workspace_id::text)));

  v_plan := case
    when v_billing_account_id is null then public.effective_workspace_plan(new.workspace_id)
    else public.effective_billing_plan(v_billing_account_id)
  end;
  v_limit := case v_plan
    when 'pro' then 25
    when 'plus' then 10
    else 5
  end;

  if v_billing_account_id is null then
    select count(*) into v_count
    from public.social_accounts a
    where a.workspace_id = new.workspace_id
      and a.status in ('connected', 'expired', 'error')
      and a.id <> new.id;
  else
    select count(*) into v_count
    from public.social_accounts a
    join public.workspaces w on w.id = a.workspace_id
    where w.billing_account_id = v_billing_account_id
      and a.status in ('connected', 'expired', 'error')
      and a.id <> new.id;
  end if;

  if v_count >= v_limit then
    raise exception 'workspace social account limit exceeded'
      using errcode = 'PT409';
  end if;

  return new;
end;
$$;

-- Shared API key limit across billing account.
create or replace function public.enforce_workspace_api_key_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_billing_account_id uuid;
  v_plan text;
  v_limit int;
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

  select w.billing_account_id into v_billing_account_id
  from public.workspaces w where w.id = new.workspace_id;

  perform pg_advisory_xact_lock(hashtext('billing_api_keys'), hashtext(coalesce(v_billing_account_id::text, new.workspace_id::text)));

  v_plan := case
    when v_billing_account_id is null then public.effective_workspace_plan(new.workspace_id)
    else public.effective_billing_plan(v_billing_account_id)
  end;
  v_limit := case v_plan
    when 'pro' then 10
    else 5
  end;

  if v_billing_account_id is null then
    select count(*) into v_count
    from public.workspace_agent_tokens t
    where t.workspace_id = new.workspace_id
      and t.revoked_at is null
      and (t.expires_at is null or t.expires_at > now())
      and t.id <> new.id;
  else
    select count(*) into v_count
    from public.workspace_agent_tokens t
    join public.workspaces w on w.id = t.workspace_id
    where w.billing_account_id = v_billing_account_id
      and t.revoked_at is null
      and (t.expires_at is null or t.expires_at > now())
      and t.id <> new.id;
  end if;

  if v_count >= v_limit then
    raise exception 'workspace api key limit exceeded'
      using errcode = 'PT409';
  end if;

  return new;
end;
$$;

-- Shared seat limit across billing account (distinct active users + pending invites).
create or replace function public.enforce_workspace_seat_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_billing_account_id uuid;
  v_plan text;
  v_limit int;
  v_member_count int;
  v_invite_count int;
  v_user_email text;
  v_excluded_user_id uuid;
  v_excluded_invite_id uuid;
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

    v_excluded_user_id := new.user_id;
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

    v_excluded_invite_id := new.id;
  else
    return new;
  end if;

  select w.billing_account_id into v_billing_account_id
  from public.workspaces w where w.id = new.workspace_id;

  perform pg_advisory_xact_lock(hashtext('billing_seats'), hashtext(coalesce(v_billing_account_id::text, new.workspace_id::text)));

  v_plan := case
    when v_billing_account_id is null then public.effective_workspace_plan(new.workspace_id)
    else public.effective_billing_plan(v_billing_account_id)
  end;
  v_limit := case v_plan
    when 'pro' then 10
    when 'plus' then 3
    else 1
  end;

  if v_billing_account_id is null then
    select count(*) into v_member_count
    from public.workspace_members m
    where m.workspace_id = new.workspace_id
      and m.status = 'active'
      and (v_excluded_user_id is null or m.user_id <> v_excluded_user_id);

    if v_excluded_user_id is not null then
      select p.email into v_user_email
      from public.profiles p
      where p.id = v_excluded_user_id;
    end if;

    select count(*) into v_invite_count
    from public.workspace_invitations i
    where i.workspace_id = new.workspace_id
      and i.status = 'pending'
      and i.expires_at > now()
      and (v_excluded_invite_id is null or i.id <> v_excluded_invite_id)
      and (v_excluded_user_id is null or v_user_email is null or lower(i.email) <> lower(v_user_email));
  else
    select count(distinct m.user_id) into v_member_count
    from public.workspace_members m
    join public.workspaces w on w.id = m.workspace_id
    where w.billing_account_id = v_billing_account_id
      and m.status = 'active'
      and (v_excluded_user_id is null or m.user_id <> v_excluded_user_id);

    if v_excluded_user_id is not null then
      select p.email into v_user_email
      from public.profiles p
      where p.id = v_excluded_user_id;
    end if;

    select count(distinct lower(i.email)) into v_invite_count
    from public.workspace_invitations i
    join public.workspaces w on w.id = i.workspace_id
    where w.billing_account_id = v_billing_account_id
      and i.status = 'pending'
      and i.expires_at > now()
      and (v_excluded_invite_id is null or i.id <> v_excluded_invite_id)
      and (v_user_email is null or lower(i.email) <> lower(v_user_email))
      and not exists (
        select 1
        from public.workspace_members m2
        join public.workspaces w2 on w2.id = m2.workspace_id
        join public.profiles p2 on p2.id = m2.user_id
        where w2.billing_account_id = v_billing_account_id
          and m2.status = 'active'
          and (v_excluded_user_id is null or m2.user_id <> v_excluded_user_id)
          and lower(p2.email) = lower(i.email)
      );
  end if;

  if (v_member_count + v_invite_count) >= v_limit then
    raise exception 'workspace seat limit exceeded'
      using errcode = 'PT409';
  end if;

  return new;
end;
$$;

-- NOTE: billing account link is ensured inside enforce_workspace_limit() below.

-- Workspace creation limit now resolves plan from billing account (shared owner entitlement).
create or replace function public.enforce_workspace_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner_id uuid;
  v_billing_account_id uuid;
  v_plan text;
  v_limit int;
  v_count int;
begin
  v_owner_id := new.owner_user_id;
  if v_owner_id is null then
    return new;
  end if;

  -- Ensure billing account exists/link is known.
  if new.billing_account_id is null then
    insert into public.billing_accounts (owner_user_id)
    values (v_owner_id)
    on conflict (owner_user_id) do nothing;
    select id into v_billing_account_id from public.billing_accounts where owner_user_id = v_owner_id;
    new.billing_account_id := v_billing_account_id;
  else
    v_billing_account_id := new.billing_account_id;
  end if;

  perform pg_advisory_xact_lock(hashtext('billing_workspaces'), hashtext(coalesce(v_billing_account_id::text, v_owner_id::text)));

  v_plan := case
    when v_billing_account_id is null then public.effective_workspace_plan(new.id)
    else public.effective_billing_plan(v_billing_account_id)
  end;
  v_limit := case v_plan
    when 'pro' then 10
    when 'plus' then 3
    else 1
  end;

  select count(*) into v_count
  from public.workspaces w
  where w.owner_user_id = v_owner_id
    and w.id <> new.id;

  if (v_count + 1) > v_limit then
    raise exception 'workspace limit exceeded'
      using errcode = 'PT409';
  end if;

  return new;
end;
$$;

drop trigger if exists enforce_workspace_limit_trigger on public.workspaces;
create trigger enforce_workspace_limit_trigger
  before insert on public.workspaces
  for each row execute function public.enforce_workspace_limit();

-- Shared daily publication usage across billing account.
create table if not exists public.billing_daily_publication_usage (
  billing_account_id uuid not null references public.billing_accounts(id) on delete cascade,
  usage_date date not null,
  publication_count integer not null default 0 check (publication_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (billing_account_id, usage_date)
);

alter table public.billing_daily_publication_usage enable row level security;
revoke all on public.billing_daily_publication_usage from public, anon, authenticated;
grant all on public.billing_daily_publication_usage to service_role;

-- Backfill from workspace_daily_post_usage (sum per billing account/date).
-- Older installations created this table in migration 0018 without created_at.
-- Initialize the missing timestamp at upgrade time; its historical value cannot
-- be reconstructed, while new rows receive the actual insertion timestamp.
alter table public.workspace_daily_post_usage
  add column if not exists created_at timestamptz not null default now();

insert into public.billing_daily_publication_usage (billing_account_id, usage_date, publication_count, created_at, updated_at)
select w.billing_account_id, u.usage_date, sum(u.post_count)::integer, min(u.created_at), max(u.updated_at)
from public.workspace_daily_post_usage u
join public.workspaces w on w.id = u.workspace_id
where w.billing_account_id is not null
group by w.billing_account_id, u.usage_date
on conflict (billing_account_id, usage_date) do update
set publication_count = greatest(public.billing_daily_publication_usage.publication_count, excluded.publication_count),
    updated_at = now();

create or replace function public.reserve_billing_daily_publication(
  p_billing_account_id uuid,
  p_usage_date date,
  p_limit integer
)
returns table (
  allowed boolean,
  current_count integer,
  remaining integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  perform pg_advisory_xact_lock(hashtext(p_billing_account_id::text), hashtext(p_usage_date::text));

  insert into public.billing_daily_publication_usage (billing_account_id, usage_date, publication_count)
  values (p_billing_account_id, p_usage_date, 0)
  on conflict (billing_account_id, usage_date) do nothing;

  select u.publication_count
    into v_count
  from public.billing_daily_publication_usage u
  where u.billing_account_id = p_billing_account_id
    and u.usage_date = p_usage_date
  for update;

  if v_count >= p_limit then
    return query
    select false, v_count, greatest(0, p_limit - v_count);
    return;
  end if;

  update public.billing_daily_publication_usage u
  set publication_count = v_count + 1,
      updated_at = now()
  where u.billing_account_id = p_billing_account_id
    and u.usage_date = p_usage_date
  returning u.publication_count into v_count;

  return query
  select true, v_count, greatest(0, p_limit - v_count);
end;
$$;

revoke all on function public.reserve_billing_daily_publication(uuid, date, integer) from public, anon, authenticated;
grant execute on function public.reserve_billing_daily_publication(uuid, date, integer) to service_role;

create or replace function public.reserve_billing_daily_publications(
  p_billing_account_id uuid,
  p_usage_date date,
  p_limit integer,
  p_amount integer default 1
)
returns table (
  allowed boolean,
  current_count integer,
  remaining integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
  v_amount integer := greatest(1, coalesce(p_amount, 1));
begin
  perform pg_advisory_xact_lock(hashtext(p_billing_account_id::text), hashtext(p_usage_date::text));

  insert into public.billing_daily_publication_usage (billing_account_id, usage_date, publication_count)
  values (p_billing_account_id, p_usage_date, 0)
  on conflict (billing_account_id, usage_date) do nothing;

  select u.publication_count
    into v_count
  from public.billing_daily_publication_usage u
  where u.billing_account_id = p_billing_account_id
    and u.usage_date = p_usage_date
  for update;

  if v_count + v_amount > p_limit then
    return query
    select false, v_count, greatest(0, p_limit - v_count);
    return;
  end if;

  update public.billing_daily_publication_usage u
  set publication_count = v_count + v_amount,
      updated_at = now()
  where u.billing_account_id = p_billing_account_id
    and u.usage_date = p_usage_date
  returning u.publication_count into v_count;

  return query
  select true, v_count, greatest(0, p_limit - v_count);
end;
$$;

revoke all on function public.reserve_billing_daily_publications(uuid, date, integer, integer) from public, anon, authenticated;
grant execute on function public.reserve_billing_daily_publications(uuid, date, integer, integer) to service_role;

create or replace function public.release_billing_daily_publication(
  p_billing_account_id uuid,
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
  perform pg_advisory_xact_lock(hashtext(p_billing_account_id::text), hashtext(p_usage_date::text));

  update public.billing_daily_publication_usage u
  set publication_count = greatest(0, u.publication_count - 1),
      updated_at = now()
  where u.billing_account_id = p_billing_account_id
    and u.usage_date = p_usage_date
  returning u.publication_count into v_count;

  return coalesce(v_count, 0);
end;
$$;

revoke all on function public.release_billing_daily_publication(uuid, date) from public, anon, authenticated;
grant execute on function public.release_billing_daily_publication(uuid, date) to service_role;

create or replace function public.release_billing_daily_publications(
  p_billing_account_id uuid,
  p_usage_date date,
  p_amount integer default 1
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
  v_amount integer := greatest(1, coalesce(p_amount, 1));
begin
  perform pg_advisory_xact_lock(hashtext(p_billing_account_id::text), hashtext(p_usage_date::text));

  update public.billing_daily_publication_usage u
  set publication_count = greatest(0, u.publication_count - v_amount),
      updated_at = now()
  where u.billing_account_id = p_billing_account_id
    and u.usage_date = p_usage_date
  returning u.publication_count into v_count;

  return coalesce(v_count, 0);
end;
$$;

revoke all on function public.release_billing_daily_publications(uuid, date, integer) from public, anon, authenticated;
grant execute on function public.release_billing_daily_publications(uuid, date, integer) to service_role;

-- Keep workspace plan/trial mirrors in sync when billing account changes (backward compat).
create or replace function public.sync_workspace_plan_from_billing_account()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.workspaces
  set
    plan = new.plan,
    plan_status = new.plan_status,
    trial_started_at = new.trial_started_at,
    trial_ends_at = new.trial_ends_at,
    plan_expires_at = new.plan_expires_at,
    trial_used_plans = coalesce(new.trial_used_plans, '{}'),
    updated_at = now()
  where billing_account_id = new.id;
  return new;
end;
$$;

drop trigger if exists sync_workspace_plan_from_billing_account_trigger on public.billing_accounts;
create trigger sync_workspace_plan_from_billing_account_trigger
  after update of plan, plan_status, trial_started_at, trial_ends_at, plan_expires_at, trial_used_plans
  on public.billing_accounts
  for each row execute function public.sync_workspace_plan_from_billing_account();
