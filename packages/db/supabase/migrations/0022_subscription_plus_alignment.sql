-- Align subscription plans with Free/Plus/Pro spec (IDs: free, plus, pro).
-- Migrates legacy "standard" -> "plus" and updates quota trigger limits.
-- Forward-only.

-- 1) Widen plan checks to allow 'plus' (keep 'standard' readable during migration).
alter table public.workspaces drop constraint if exists workspaces_plan_check;
alter table public.workspaces
  add constraint workspaces_plan_check check (plan in ('free', 'plus', 'pro', 'standard'));

alter table public.owner_trial_claims drop constraint if exists owner_trial_claims_plan_check;
alter table public.owner_trial_claims
  add constraint owner_trial_claims_plan_check check (plan in ('plus', 'pro', 'standard'));

-- 2) Migrate existing data.
update public.workspaces
set plan = 'plus', updated_at = now()
where plan = 'standard';

update public.profiles
set trial_used_plans = array_replace(trial_used_plans, 'standard', 'plus')
where trial_used_plans @> array['standard']::text[];

update public.workspaces
set trial_used_plans = array_replace(trial_used_plans, 'standard', 'plus')
where trial_used_plans @> array['standard']::text[];

update public.owner_trial_claims
set plan = 'plus'
where plan = 'standard';

-- 3) Tighten checks to canonical IDs.
alter table public.workspaces drop constraint if exists workspaces_plan_check;
alter table public.workspaces
  add constraint workspaces_plan_check check (plan in ('free', 'plus', 'pro'));

alter table public.owner_trial_claims drop constraint if exists owner_trial_claims_plan_check;
alter table public.owner_trial_claims
  add constraint owner_trial_claims_plan_check check (plan in ('plus', 'pro'));

-- 4) Effective plan helper (treat legacy/unknown as free).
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

revoke all on function public.effective_workspace_plan(uuid) from public, anon, authenticated;
grant execute on function public.effective_workspace_plan(uuid) to service_role;

-- 5) Social account limits (Free 5, Plus 10, Pro 25).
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
    when 'pro' then 25
    when 'plus' then 10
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

-- 6) API key limits (Free 5, Plus 5, Pro 10).
create or replace function public.enforce_workspace_api_key_limit()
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

  v_plan := public.effective_workspace_plan(new.workspace_id);
  v_limit := case v_plan
    when 'pro' then 10
    else 5
  end;

  select count(*) into v_count
  from public.workspace_agent_tokens t
  where t.workspace_id = new.workspace_id
    and t.revoked_at is null
    and (t.expires_at is null or t.expires_at > now())
    and t.id <> new.id;

  if v_count >= v_limit then
    raise exception 'workspace api key limit exceeded'
      using errcode = 'PT409';
  end if;

  return new;
end;
$$;

-- 7) Seat limits (Free 1, Plus 3, Pro 10).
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

  perform pg_advisory_xact_lock(hashtext('workspace_seats'), hashtext(new.workspace_id::text));

  v_plan := public.effective_workspace_plan(new.workspace_id);
  v_limit := case v_plan
    when 'pro' then 10
    when 'plus' then 3
    else 1
  end;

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

  if (v_member_count + v_invite_count) >= v_limit then
    raise exception 'workspace seat limit exceeded'
      using errcode = 'PT409';
  end if;

  return new;
end;
$$;

-- 8) Trial claim trigger accepts plus/pro (canonical) and normalizes standard.
create or replace function public.enforce_owner_trial_claim()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new_plan text := case when new.plan = 'standard' then 'plus' else new.plan end;
  v_old_plan text := case when old.plan = 'standard' then 'plus' else old.plan end;
begin
  if new.plan_status = 'trialing'
     and not (v_new_plan = any(old.trial_used_plans))
     and (old.plan_status is distinct from 'trialing'
       or v_old_plan is distinct from v_new_plan
       or old.trial_ends_at is distinct from new.trial_ends_at) then
    insert into public.owner_trial_claims (owner_user_id, plan, workspace_id)
    values (new.owner_user_id, v_new_plan, new.id)
    on conflict do nothing;
    if not found then
      raise exception 'owner has already used this plan trial' using errcode = 'PT409';
    end if;
  elsif old.plan_status = 'trialing'
     and new.plan_status is distinct from 'trialing'
     and not (v_old_plan = any(new.trial_used_plans))
     and not exists (
       select 1 from public.profiles p
       where p.id = old.owner_user_id and v_old_plan = any(p.trial_used_plans)
     ) then
    delete from public.owner_trial_claims c
    where c.owner_user_id = old.owner_user_id
      and c.plan = v_old_plan
      and c.workspace_id = old.id;
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_owner_trial_claim on public.workspaces;
create trigger enforce_owner_trial_claim
  before update of plan, plan_status, trial_used_plans on public.workspaces
  for each row execute function public.enforce_owner_trial_claim();
