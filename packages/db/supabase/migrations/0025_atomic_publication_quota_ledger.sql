-- Atomic/idempotent publication quota reservation ledger for billing accounts.
-- Covers monthly publications and active scheduled publications (shared across workspaces).
-- Source of truth for quota enforcement after migration. Existing data is backfilled.
-- Forward-only. No destructive changes.

create table if not exists public.billing_quota_reservations (
  id uuid primary key default gen_random_uuid(),
  billing_account_id uuid not null references public.billing_accounts(id) on delete cascade,
  quota_kind text not null check (quota_kind in ('monthly_publications', 'active_scheduled_publications')),
  period_key text not null,
  reservation_key text not null,
  amount integer not null check (amount > 0),
  status text not null default 'reserved' check (status in ('reserved', 'released', 'consumed')),
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (reservation_key)
);

create index if not exists billing_quota_reservations_account_kind_period_status_idx
  on public.billing_quota_reservations (billing_account_id, quota_kind, period_key, status);
create index if not exists billing_quota_reservations_billing_idx
  on public.billing_quota_reservations (billing_account_id, status);

alter table public.billing_quota_reservations enable row level security;
revoke all on public.billing_quota_reservations from public, anon, authenticated;
grant all on public.billing_quota_reservations to service_role;

-- Backfill active scheduled publication reservations from real rows (idempotent).
-- One reservation per post_target that is currently active scheduled.
insert into public.billing_quota_reservations (
  billing_account_id, quota_kind, period_key, reservation_key, amount, status, meta
)
select
  w.billing_account_id,
  'active_scheduled_publications',
  'active',
  'post_target:' || pt.id || ':active_scheduled',
  1,
  'reserved',
  jsonb_build_object('post_target_id', pt.id, 'post_id', pt.post_id, 'workspace_id', pt.workspace_id, 'backfill', true)
from public.post_targets pt
join public.posts p on p.id = pt.post_id
join public.workspaces w on w.id = pt.workspace_id
where w.billing_account_id is not null
  and pt.status in ('pending', 'processing')
  and p.status in ('scheduled', 'processing')
on conflict (reservation_key) do nothing;

-- Backfill monthly publication reservations from real rows (idempotent).
-- Counts targets that consume monthly publication quota: pending/processing/published targets
-- whose post is scheduled/processing/published/partial_failed/failed and created in that month.
insert into public.billing_quota_reservations (
  billing_account_id, quota_kind, period_key, reservation_key, amount, status, meta
)
select
  w.billing_account_id,
  'monthly_publications',
  to_char(date_trunc('month', pt.created_at at time zone 'UTC'), 'YYYY-MM'),
  'post_target:' || pt.id || ':monthly_publication',
  1,
  'consumed',
  jsonb_build_object('post_target_id', pt.id, 'post_id', pt.post_id, 'workspace_id', pt.workspace_id, 'backfill', true)
from public.post_targets pt
join public.posts p on p.id = pt.post_id
join public.workspaces w on w.id = pt.workspace_id
where w.billing_account_id is not null
  and pt.status in ('pending', 'processing', 'published')
  and p.status in ('scheduled', 'processing', 'published', 'partial_failed', 'failed')
on conflict (reservation_key) do nothing;

-- Reserve N slots atomically. Idempotent by reservation_key.
-- p_count_mode:
--   'reserved' => count only reserved rows (for active scheduled)
--   'consumed_or_reserved' => count reserved+consumed rows (for monthly publications)
create or replace function public.reserve_billing_quota_slots(
  p_billing_account_id uuid,
  p_quota_kind text,
  p_period_key text,
  p_limit integer,
  p_amount integer,
  p_reservation_key text,
  p_count_mode text default 'reserved'
)
returns table (
  allowed boolean,
  current_count integer,
  remaining integer,
  already_applied boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_amount integer := greatest(1, coalesce(p_amount, 1));
  v_existing public.billing_quota_reservations%rowtype;
  v_used integer := 0;
  v_statuses text[];
begin
  if p_quota_kind not in ('monthly_publications', 'active_scheduled_publications') then
    raise exception 'invalid quota kind: %', p_quota_kind;
  end if;
  if p_count_mode = 'consumed_or_reserved' then
    v_statuses := array['reserved','consumed'];
  else
    v_statuses := array['reserved'];
  end if;

  perform pg_advisory_xact_lock(hashtext(p_billing_account_id::text), hashtext(p_quota_kind || ':' || p_period_key));

  select * into v_existing
  from public.billing_quota_reservations r
  where r.reservation_key = p_reservation_key
  for update;

  if found then
    if v_existing.billing_account_id = p_billing_account_id
       and v_existing.quota_kind = p_quota_kind
       and v_existing.period_key = p_period_key
       and v_existing.status = any(v_statuses) then
      select coalesce(sum(r.amount), 0)::integer into v_used
      from public.billing_quota_reservations r
      where r.billing_account_id = p_billing_account_id
        and r.quota_kind = p_quota_kind
        and r.period_key = p_period_key
        and r.status = any(v_statuses);
      return query select true, v_used, greatest(0, p_limit - v_used), true;
      return;
    end if;

    if v_existing.billing_account_id = p_billing_account_id
       and v_existing.quota_kind = p_quota_kind
       and v_existing.period_key = p_period_key
       and v_existing.status = 'released' then
      select coalesce(sum(r.amount), 0)::integer into v_used
      from public.billing_quota_reservations r
      where r.billing_account_id = p_billing_account_id
        and r.quota_kind = p_quota_kind
        and r.period_key = p_period_key
        and r.status = any(v_statuses);

      if v_used + v_amount > p_limit then
        return query select false, v_used, greatest(0, p_limit - v_used), false;
        return;
      end if;

      update public.billing_quota_reservations
      set status = 'reserved', amount = v_amount, updated_at = now()
      where reservation_key = p_reservation_key;

      return query select true, (v_used + v_amount)::integer, greatest(0, p_limit - (v_used + v_amount)), false;
      return;
    end if;

    raise exception 'reservation key conflict'
      using errcode = '23505';
  end if;

  select coalesce(sum(r.amount), 0)::integer into v_used
  from public.billing_quota_reservations r
  where r.billing_account_id = p_billing_account_id
    and r.quota_kind = p_quota_kind
    and r.period_key = p_period_key
    and r.status = any(v_statuses);

  if v_used + v_amount > p_limit then
    return query select false, v_used, greatest(0, p_limit - v_used), false;
    return;
  end if;

  insert into public.billing_quota_reservations (
    billing_account_id, quota_kind, period_key, reservation_key, amount, status
  ) values (
    p_billing_account_id, p_quota_kind, p_period_key, p_reservation_key, v_amount, 'reserved'
  );

  return query select true, (v_used + v_amount)::integer, greatest(0, p_limit - (v_used + v_amount)), false;
end;
$$;

revoke all on function public.reserve_billing_quota_slots(uuid, text, text, integer, integer, text, text) from public, anon, authenticated;
grant execute on function public.reserve_billing_quota_slots(uuid, text, text, integer, integer, text, text) to service_role;

-- Release reservation (idempotent). Used when scheduled item is cancelled/failed/deleted before consumption.
create or replace function public.release_billing_quota_slots(
  p_reservation_key text
)
returns table (
  released boolean,
  billing_account_id uuid,
  quota_kind text,
  period_key text,
  amount integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.billing_quota_reservations%rowtype;
begin
  select * into v_row
  from public.billing_quota_reservations r
  where r.reservation_key = p_reservation_key
  for update;

  if not found then
    return query select false, null::uuid, null::text, null::text, 0::integer;
    return;
  end if;

  if v_row.status = 'released' then
    return query select false, v_row.billing_account_id, v_row.quota_kind, v_row.period_key, v_row.amount;
    return;
  end if;

  update public.billing_quota_reservations r
  set status = 'released', updated_at = now()
  where r.reservation_key = p_reservation_key;

  return query select true, v_row.billing_account_id, v_row.quota_kind, v_row.period_key, v_row.amount;
end;
$$;

revoke all on function public.release_billing_quota_slots(text) from public, anon, authenticated;
grant execute on function public.release_billing_quota_slots(text) to service_role;

-- Mark reservation as consumed (idempotent). Used when active scheduled publication is actually published.
create or replace function public.consume_billing_quota_slots(
  p_reservation_key text
)
returns table (
  consumed boolean,
  billing_account_id uuid,
  quota_kind text,
  period_key text,
  amount integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.billing_quota_reservations%rowtype;
begin
  select * into v_row
  from public.billing_quota_reservations r
  where r.reservation_key = p_reservation_key
  for update;

  if not found then
    return query select false, null::uuid, null::text, null::text, 0::integer;
    return;
  end if;

  if v_row.status = 'consumed' then
    return query select false, v_row.billing_account_id, v_row.quota_kind, v_row.period_key, v_row.amount;
    return;
  end if;

  update public.billing_quota_reservations r
  set status = 'consumed', updated_at = now()
  where r.reservation_key = p_reservation_key;

  return query select true, v_row.billing_account_id, v_row.quota_kind, v_row.period_key, v_row.amount;
end;
$$;

revoke all on function public.consume_billing_quota_slots(text) from public, anon, authenticated;
grant execute on function public.consume_billing_quota_slots(text) to service_role;

-- Atomic quota check using advisory lock + reservation ledger counts across a billing account.
-- Returns allowed=false when adding p_amount would exceed limit.
create or replace function public.check_billing_publication_quota(
  p_billing_account_id uuid,
  p_quota_kind text,
  p_limit integer,
  p_amount integer default 1,
  p_month_start timestamptz default null,
  p_month_end timestamptz default null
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
  v_amount integer := greatest(1, coalesce(p_amount, 1));
  v_used integer := 0;
  v_period_key text;
  v_statuses text[];
begin
  if p_quota_kind not in ('monthly_publications', 'active_scheduled_publications') then
    raise exception 'invalid quota kind: %', p_quota_kind;
  end if;

  if p_quota_kind = 'active_scheduled_publications' then
    v_period_key := 'active';
    v_statuses := array['reserved'];
  else
    v_period_key := coalesce(to_char(p_month_start at time zone 'UTC', 'YYYY-MM'), to_char(now() at time zone 'UTC', 'YYYY-MM'));
    v_statuses := array['reserved','consumed'];
  end if;

  perform pg_advisory_xact_lock(hashtext(p_billing_account_id::text), hashtext(p_quota_kind || ':' || v_period_key));

  select coalesce(sum(r.amount), 0)::integer into v_used
  from public.billing_quota_reservations r
  where r.billing_account_id = p_billing_account_id
    and r.quota_kind = p_quota_kind
    and r.period_key = v_period_key
    and r.status = any(v_statuses);

  if v_used + v_amount > p_limit then
    return query select false, v_used, greatest(0, p_limit - v_used);
    return;
  end if;

  return query select true, v_used, greatest(0, p_limit - v_used);
end;
$$;

revoke all on function public.check_billing_publication_quota(uuid, text, integer, integer, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.check_billing_publication_quota(uuid, text, integer, integer, timestamptz, timestamptz) to service_role;

-- Finalize quota reservations for a post (idempotent cleanup).
-- Active scheduled reservations are released (slot freed). Monthly publication reservations are consumed.
create or replace function public.finalize_billing_quota_slots_for_post(
  p_post_id uuid,
  p_outcome text default 'released'
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
  v_tmp integer := 0;
begin
  -- Active scheduled slot is always freed when post leaves scheduled state.
  update public.billing_quota_reservations
  set status = 'released', updated_at = now()
  where reservation_key like ('post:' || p_post_id::text || ':%')
    and quota_kind = 'active_scheduled_publications'
    and status = 'reserved';
  get diagnostics v_tmp = row_count;
  v_count := v_count + coalesce(v_tmp, 0);

  if p_outcome = 'consumed' then
    update public.billing_quota_reservations
    set status = 'consumed', updated_at = now()
    where reservation_key like ('post:' || p_post_id::text || ':%')
      and quota_kind = 'monthly_publications'
      and status = 'reserved';
  else
    update public.billing_quota_reservations
    set status = 'released', updated_at = now()
    where reservation_key like ('post:' || p_post_id::text || ':%')
      and quota_kind = 'monthly_publications'
      and status = 'reserved';
  end if;
  get diagnostics v_tmp = row_count;
  v_count := v_count + coalesce(v_tmp, 0);
  return v_count;
end;
$$;

revoke all on function public.finalize_billing_quota_slots_for_post(uuid, text) from public, anon, authenticated;
grant execute on function public.finalize_billing_quota_slots_for_post(uuid, text) to service_role;
