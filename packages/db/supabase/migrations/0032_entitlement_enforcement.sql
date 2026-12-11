-- Phase 4 entitlement enforcement (D2, D9, D10, D13).
-- Forward-only. No destructive schema changes; existing customer data preserved.

-- ---------------------------------------------------------------------------
-- Shared plan helpers
-- ---------------------------------------------------------------------------
create or replace function public.plan_storage_limit_bytes(p_plan text)
returns bigint
language sql
immutable
as $$
  select case
    when p_plan = 'pro' then 20::bigint * 1024 * 1024 * 1024
    when p_plan in ('plus', 'standard') then 5::bigint * 1024 * 1024 * 1024
    else 500::bigint * 1024 * 1024
  end;
$$;

create or replace function public.plan_social_accounts_per_platform(p_plan text)
returns integer
language sql
immutable
as $$
  select case
    when p_plan = 'pro' then 10
    when p_plan in ('plus', 'standard') then 5
    else 3
  end;
$$;

create or replace function public.plan_ai_credits_per_month(p_plan text)
returns integer
language sql
immutable
as $$
  select case
    when p_plan = 'pro' then 1000
    when p_plan in ('plus', 'standard') then 300
    else 30
  end;
$$;

create or replace function public.plan_api_token_limit(p_plan text)
returns integer
language sql
immutable
as $$
  select case
    when p_plan = 'pro' then 10
    when p_plan in ('plus', 'standard') then 5
    else 5
  end;
$$;

revoke all on function public.plan_storage_limit_bytes(text) from public, anon, authenticated;
revoke all on function public.plan_social_accounts_per_platform(text) from public, anon, authenticated;
revoke all on function public.plan_ai_credits_per_month(text) from public, anon, authenticated;
revoke all on function public.plan_api_token_limit(text) from public, anon, authenticated;
grant execute on function public.plan_storage_limit_bytes(text) to service_role;
grant execute on function public.plan_social_accounts_per_platform(text) to service_role;
grant execute on function public.plan_ai_credits_per_month(text) to service_role;
grant execute on function public.plan_api_token_limit(text) to service_role;

-- ---------------------------------------------------------------------------
-- D2: total + per-platform connected account limits (billing-account scoped)
-- ---------------------------------------------------------------------------
create or replace function public.enforce_workspace_social_account_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_billing_account_id uuid;
  v_plan text;
  v_total_limit int;
  v_platform_limit int;
  v_total int;
  v_platform_count int;
begin
  if new.status not in ('connected', 'expired', 'error') then
    return new;
  end if;

  -- Reconnecting/updating an already-active account does not consume a new slot
  -- unless the platform or workspace changed.
  if tg_op = 'UPDATE'
     and old.status in ('connected', 'expired', 'error')
     and old.workspace_id = new.workspace_id
     and old.platform = new.platform then
    return new;
  end if;

  select w.billing_account_id into v_billing_account_id
  from public.workspaces w where w.id = new.workspace_id;

  perform pg_advisory_xact_lock(
    hashtext('billing_social_accounts'),
    hashtext(coalesce(v_billing_account_id::text, new.workspace_id::text))
  );

  v_plan := case
    when v_billing_account_id is null then public.effective_workspace_plan(new.workspace_id)
    else public.effective_billing_plan(v_billing_account_id)
  end;
  v_total_limit := case v_plan when 'pro' then 25 when 'plus' then 10 when 'standard' then 10 else 5 end;
  v_platform_limit := public.plan_social_accounts_per_platform(v_plan);

  if v_billing_account_id is null then
    select count(*) into v_total
    from public.social_accounts a
    where a.workspace_id = new.workspace_id
      and a.status in ('connected', 'expired', 'error')
      and a.id <> new.id;

    select count(*) into v_platform_count
    from public.social_accounts a
    where a.workspace_id = new.workspace_id
      and a.platform = new.platform
      and a.status in ('connected', 'expired', 'error')
      and a.id <> new.id;
  else
    select count(*) into v_total
    from public.social_accounts a
    join public.workspaces w on w.id = a.workspace_id
    where w.billing_account_id = v_billing_account_id
      and a.status in ('connected', 'expired', 'error')
      and a.id <> new.id;

    select count(*) into v_platform_count
    from public.social_accounts a
    join public.workspaces w on w.id = a.workspace_id
    where w.billing_account_id = v_billing_account_id
      and a.platform = new.platform
      and a.status in ('connected', 'expired', 'error')
      and a.id <> new.id;
  end if;

  if v_total >= v_total_limit then
    raise exception 'workspace social account limit exceeded'
      using errcode = 'PT409';
  end if;

  if v_platform_count >= v_platform_limit then
    raise exception 'workspace per-platform social account limit exceeded'
      using errcode = 'PT409';
  end if;

  return new;
end;
$$;

drop trigger if exists enforce_workspace_social_account_limit on public.social_accounts;
create trigger enforce_workspace_social_account_limit
  before insert or update of status, workspace_id, platform on public.social_accounts
  for each row execute function public.enforce_workspace_social_account_limit();

-- ---------------------------------------------------------------------------
-- D10: billing-account storage quota, enforced at media reservation (insert)
-- Existing objects are preserved; the trigger only blocks new capacity.
-- ---------------------------------------------------------------------------
create or replace function public.enforce_billing_storage_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_billing_account_id uuid;
  v_plan text;
  v_limit bigint;
  v_used bigint;
begin
  if new.status = 'deleted' then
    return new;
  end if;

  select w.billing_account_id into v_billing_account_id
  from public.workspaces w where w.id = new.workspace_id;

  if v_billing_account_id is null then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtext('billing_storage'), hashtext(v_billing_account_id::text));

  v_plan := public.effective_billing_plan(v_billing_account_id);
  v_limit := public.plan_storage_limit_bytes(v_plan);

  select coalesce(sum(a.size_bytes), 0) into v_used
  from public.media_assets a
  join public.workspaces w on w.id = a.workspace_id
  where w.billing_account_id = v_billing_account_id
    and a.status <> 'deleted'
    and a.id <> new.id;

  if v_used + coalesce(new.size_bytes, 0) > v_limit then
    raise exception 'billing storage limit exceeded'
      using errcode = 'PT429';
  end if;

  return new;
end;
$$;

drop trigger if exists enforce_billing_storage_limit on public.media_assets;
create trigger enforce_billing_storage_limit
  before insert or update of size_bytes on public.media_assets
  for each row execute function public.enforce_billing_storage_limit();

-- ---------------------------------------------------------------------------
-- D9: monthly AI credit ledger (shared across billing account, no rollover)
-- ---------------------------------------------------------------------------
create table if not exists public.billing_ai_credit_reservations (
  id uuid primary key default gen_random_uuid(),
  billing_account_id uuid not null references public.billing_accounts(id) on delete cascade,
  period_key text not null,
  reservation_key text not null unique,
  amount integer not null default 1 check (amount > 0),
  status text not null default 'reserved' check (status in ('reserved', 'consumed', 'released')),
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists billing_ai_credit_account_period_status_idx
  on public.billing_ai_credit_reservations (billing_account_id, period_key, status);

alter table public.billing_ai_credit_reservations enable row level security;
revoke all on public.billing_ai_credit_reservations from public, anon, authenticated;
grant all on public.billing_ai_credit_reservations to service_role;

create or replace function public.reserve_billing_ai_credits(
  p_billing_account_id uuid,
  p_period_key text,
  p_limit integer,
  p_amount integer,
  p_reservation_key text
)
returns table (allowed boolean, current_count integer, remaining integer, already_applied boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_amount integer := greatest(1, coalesce(p_amount, 1));
  v_existing public.billing_ai_credit_reservations%rowtype;
  v_used integer := 0;
begin
  perform pg_advisory_xact_lock(hashtext(p_billing_account_id::text), hashtext('ai_credits:' || p_period_key));

  select * into v_existing
  from public.billing_ai_credit_reservations r
  where r.reservation_key = p_reservation_key
  for update;

  if found then
    if v_existing.billing_account_id <> p_billing_account_id
       or v_existing.period_key <> p_period_key then
      raise exception 'reservation key conflict' using errcode = '23505';
    end if;

    if v_existing.status in ('reserved', 'consumed') then
      select coalesce(sum(r.amount), 0)::integer into v_used
      from public.billing_ai_credit_reservations r
      where r.billing_account_id = p_billing_account_id
        and r.period_key = p_period_key
        and r.status in ('reserved', 'consumed');
      return query select true, v_used, greatest(0, p_limit - v_used), true;
      return;
    end if;

    -- Released reservation: allow re-reserving when capacity remains.
    select coalesce(sum(r.amount), 0)::integer into v_used
    from public.billing_ai_credit_reservations r
    where r.billing_account_id = p_billing_account_id
      and r.period_key = p_period_key
      and r.status in ('reserved', 'consumed');

    if v_used + v_amount > p_limit then
      return query select false, v_used, greatest(0, p_limit - v_used), false;
      return;
    end if;

    update public.billing_ai_credit_reservations
    set status = 'reserved', amount = v_amount, updated_at = now()
    where reservation_key = p_reservation_key;

    return query select true, (v_used + v_amount)::integer, greatest(0, p_limit - (v_used + v_amount)), false;
    return;
  end if;

  select coalesce(sum(r.amount), 0)::integer into v_used
  from public.billing_ai_credit_reservations r
  where r.billing_account_id = p_billing_account_id
    and r.period_key = p_period_key
    and r.status in ('reserved', 'consumed');

  if v_used + v_amount > p_limit then
    return query select false, v_used, greatest(0, p_limit - v_used), false;
    return;
  end if;

  insert into public.billing_ai_credit_reservations (
    billing_account_id, period_key, reservation_key, amount, status
  ) values (
    p_billing_account_id, p_period_key, p_reservation_key, v_amount, 'reserved'
  );

  return query select true, (v_used + v_amount)::integer, greatest(0, p_limit - (v_used + v_amount)), false;
end;
$$;

create or replace function public.finalize_billing_ai_credits(
  p_reservation_key text,
  p_outcome text default 'consumed'
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_outcome not in ('consumed', 'released') then
    raise exception 'invalid ai credit outcome: %', p_outcome;
  end if;

  update public.billing_ai_credit_reservations r
  set status = p_outcome, updated_at = now()
  where r.reservation_key = p_reservation_key
    and r.status = 'reserved';

  return found;
end;
$$;

create or replace function public.count_billing_ai_credits_used(
  p_billing_account_id uuid,
  p_period_key text
)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(sum(r.amount), 0)::integer
  from public.billing_ai_credit_reservations r
  where r.billing_account_id = p_billing_account_id
    and r.period_key = p_period_key
    and r.status = 'consumed';
$$;

revoke all on function public.reserve_billing_ai_credits(uuid, text, integer, integer, text) from public, anon, authenticated;
revoke all on function public.finalize_billing_ai_credits(text, text) from public, anon, authenticated;
revoke all on function public.count_billing_ai_credits_used(uuid, text) from public, anon, authenticated;
grant execute on function public.reserve_billing_ai_credits(uuid, text, integer, integer, text) to service_role;
grant execute on function public.finalize_billing_ai_credits(text, text) to service_role;
grant execute on function public.count_billing_ai_credits_used(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- D13: deterministic token + workspace downgrade enforcement
-- ---------------------------------------------------------------------------
create or replace function public.enforce_billing_token_entitlement(p_billing_account_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan text;
  v_limit int;
begin
  v_plan := public.effective_billing_plan(p_billing_account_id);
  v_limit := public.plan_api_token_limit(v_plan);

  with ranked as (
    select t.id,
           row_number() over (order by t.created_at asc, t.id asc) as rn
    from public.workspace_agent_tokens t
    join public.workspaces w on w.id = t.workspace_id
    where w.billing_account_id = p_billing_account_id
      and t.revoked_at is null
      and (t.expires_at is null or t.expires_at > now())
  )
  update public.workspace_agent_tokens t
  set revoked_at = now(), updated_at = now()
  where t.id in (select id from ranked where rn > v_limit);
end;
$$;

alter table public.workspaces
  add column if not exists is_read_only boolean not null default false;

create or replace function public.enforce_billing_workspace_entitlement(p_billing_account_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan text;
  v_limit int;
begin
  v_plan := public.effective_billing_plan(p_billing_account_id);
  v_limit := case v_plan when 'pro' then 10 when 'plus' then 3 when 'standard' then 3 else 1 end;

  with ranked as (
    select w.id,
           row_number() over (
             order by w.is_personal desc, w.created_at asc, w.id asc
           ) as rn
    from public.workspaces w
    where w.billing_account_id = p_billing_account_id
  )
  update public.workspaces w
  set is_read_only = (ranked.rn > v_limit)
  from ranked
  where w.id = ranked.id
    and w.is_read_only is distinct from (ranked.rn > v_limit);
end;
$$;

-- D13: pause (never delete) scheduled targets owned by accounts that exceed the
-- billing account's current total/per-platform entitlement. Paused targets are
-- excluded from publisher claims and are not auto-resumed on upgrade; the user
-- must explicitly re-enable them.
alter table public.post_targets
  drop constraint if exists post_targets_status_check;
alter table public.post_targets
  add constraint post_targets_status_check
  check (status in ('pending', 'processing', 'published', 'failed', 'cancelled', 'paused'));

create or replace function public.enforce_billing_scheduled_target_pause(p_billing_account_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan text;
  v_total_limit int;
  v_platform_limit int;
begin
  v_plan := public.effective_billing_plan(p_billing_account_id);
  v_total_limit := case v_plan when 'pro' then 25 when 'plus' then 10 when 'standard' then 10 else 5 end;
  v_platform_limit := public.plan_social_accounts_per_platform(v_plan);

  update public.post_targets t
  set status = 'paused',
      locked_at = null,
      next_retry_at = null,
      updated_at = now(),
      last_error = coalesce(t.last_error, 'Dijeda karena melebihi batas paket. Aktifkan kembali setelah menyesuaikan akun.')
  from public.posts p
  where t.post_id = p.id
    and t.status = 'pending'
    and p.status = 'scheduled'
    and t.social_account_id in (
      select a.id
      from public.social_accounts a
      join public.workspaces w on w.id = a.workspace_id
      where w.billing_account_id = p_billing_account_id
        and a.status in ('connected', 'expired', 'error')
        and a.id not in (
          select kept.id
          from (
            select a2.id,
                   row_number() over (order by a2.created_at asc, a2.id asc) as total_rn,
                   row_number() over (partition by a2.platform order by a2.created_at asc, a2.id asc) as platform_rn
            from public.social_accounts a2
            join public.workspaces w2 on w2.id = a2.workspace_id
            where w2.billing_account_id = p_billing_account_id
              and a2.status in ('connected', 'expired', 'error')
          ) kept
          where kept.total_rn <= v_total_limit
            and kept.platform_rn <= v_platform_limit
        )
    );
end;
$$;

create or replace function public.on_billing_account_plan_changed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.enforce_billing_token_entitlement(new.id);
  perform public.enforce_billing_workspace_entitlement(new.id);
  perform public.enforce_billing_scheduled_target_pause(new.id);
  return new;
end;
$$;

drop trigger if exists on_billing_account_plan_changed on public.billing_accounts;
create trigger on_billing_account_plan_changed
  after update of plan, plan_status, plan_expires_at on public.billing_accounts
  for each row
  when (
    old.plan is distinct from new.plan
    or old.plan_status is distinct from new.plan_status
    or old.plan_expires_at is distinct from new.plan_expires_at
  )
  execute function public.on_billing_account_plan_changed();

revoke all on function public.enforce_billing_token_entitlement(uuid) from public, anon, authenticated;
revoke all on function public.enforce_billing_workspace_entitlement(uuid) from public, anon, authenticated;
revoke all on function public.enforce_billing_scheduled_target_pause(uuid) from public, anon, authenticated;
grant execute on function public.enforce_billing_token_entitlement(uuid) to service_role;
grant execute on function public.enforce_billing_workspace_entitlement(uuid) to service_role;
grant execute on function public.enforce_billing_scheduled_target_pause(uuid) to service_role;

-- Backfill current downgrade state deterministically without deleting data.
do $$
declare
  v_billing_account_id uuid;
begin
  for v_billing_account_id in select id from public.billing_accounts loop
    perform public.enforce_billing_token_entitlement(v_billing_account_id);
    perform public.enforce_billing_workspace_entitlement(v_billing_account_id);
    perform public.enforce_billing_scheduled_target_pause(v_billing_account_id);
  end loop;
end;
$$;
