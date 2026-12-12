alter table public.post_targets
  add column if not exists provider_started_at timestamptz,
  add column if not exists claim_token text,
  add column if not exists daily_slot_day_utc date,
  add column if not exists ambiguous_outcome boolean not null default false;

-- A claimed job can be reclaimed after its lease expires only if no external
-- provider request had started. Ambiguous requests are resolved by the
-- publisher's stale-claim recovery and are never blindly sent again.
create or replace function public.claim_due_targets(p_limit int default 20)
returns setof public.post_targets
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with due as (
    select t.id
    from public.post_targets t
    join public.posts p on p.id = t.post_id
    where (
      (
        t.status = 'pending'
        and p.status in ('scheduled', 'processing')
        and p.scheduled_at <= now()
        and (t.next_retry_at is null or t.next_retry_at <= now())
      )
      or (
        t.status = 'processing'
        and t.provider_started_at is null
        and t.locked_at < now() - interval '20 minutes'
      )
    )
    order by coalesce(t.next_retry_at, p.scheduled_at), t.id
    limit greatest(1, least(coalesce(p_limit, 20), 20))
    for update of t skip locked
  ),
  claimed as (
    update public.post_targets t
    set status = 'processing',
        claim_token = null,
        locked_at = now(),
        updated_at = now()
    from due
    where t.id = due.id
    returning t.*
  ),
  touched as (
    select distinct post_id from claimed
  ),
  bumped as (
    update public.posts p
    set status = 'processing',
        locked_at = now(),
        updated_at = now()
    from touched
    where p.id = touched.post_id
      and p.status = 'scheduled'
    returning p.id
  )
  select * from claimed;
end;
$$;

revoke all on function public.claim_due_targets(int) from public, anon, authenticated;
grant execute on function public.claim_due_targets(int) to service_role;

-- A queue message claims only its own due deliveries. The scheduler continues
-- to use claim_due_targets for bounded recovery of all eligible work.
create or replace function public.claim_due_post_targets(p_post_id uuid, p_claim_token text, p_limit int default 20)
returns setof public.post_targets
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with due as (
    select t.id
    from public.post_targets t
    join public.posts p on p.id = t.post_id
    where t.post_id = p_post_id
      and p.status in ('scheduled', 'processing')
      and p.scheduled_at <= now()
      and (
        (t.status = 'pending' and (t.next_retry_at is null or t.next_retry_at <= now()))
        or (t.status = 'processing' and t.provider_started_at is null
            and (t.claim_token = p_claim_token or t.locked_at < now() - interval '20 minutes'))
      )
    order by t.id
    limit greatest(1, least(coalesce(p_limit, 20), 20))
    for update of t skip locked
  ),
  claimed as (
    update public.post_targets t
    set status = 'processing', claim_token = p_claim_token, locked_at = now(), updated_at = now()
    from due
    where t.id = due.id
    returning t.*
  ),
  bumped as (
    update public.posts p
    set status = 'processing', locked_at = now(), updated_at = now()
    where p.id = p_post_id and p.status = 'scheduled'
      and exists (select 1 from claimed)
    returning p.id
  )
  select * from claimed;
end;
$$;

revoke all on function public.claim_due_post_targets(uuid, text, int) from public, anon, authenticated;
grant execute on function public.claim_due_post_targets(uuid, text, int) to service_role;

-- Settle the delivery and its daily slot in the same transaction. Repeating a
-- call after success returns false, so a retried queue message cannot count it twice.
create or replace function public.resolve_ambiguous_publish_target(
  p_target_id uuid, p_expected_locked_at timestamptz, p_error text
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_target public.post_targets%rowtype;
begin
  select * into v_target from public.post_targets
  where id = p_target_id and status = 'processing'
    and provider_started_at is not null
    and (p_expected_locked_at is null or locked_at = p_expected_locked_at)
  for update;
  if not found then return false; end if;
  if v_target.daily_slot_day_utc is null then
    raise exception 'Publishing delivery % has no reserved daily slot day', p_target_id;
  end if;

  update public.account_daily_publish_usage
  set reserved_count = greatest(reserved_count - 1, 0),
      published_count = published_count + 1,
      updated_at = now()
  where social_account_id = v_target.social_account_id
    and day_utc = v_target.daily_slot_day_utc;
  if not found then
    raise exception 'Publishing delivery % has no reserved daily slot', p_target_id;
  end if;

  update public.post_targets
  set status = 'failed', attempts = attempts + 1, locked_at = null,
      provider_started_at = null, claim_token = null, next_retry_at = null,
      ambiguous_outcome = true, last_error = p_error, updated_at = now()
  where id = p_target_id;
  return true;
end;
$$;

revoke all on function public.resolve_ambiguous_publish_target(uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function public.resolve_ambiguous_publish_target(uuid, timestamptz, text) to service_role;

-- Persist a confirmed provider result and consume its reserved daily slot
-- together. A repeated call cannot increment the daily count again.
create or replace function public.confirm_published_target(
  p_target_id uuid, p_expected_locked_at timestamptz, p_external_post_id text
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_target public.post_targets%rowtype;
begin
  select * into v_target from public.post_targets
  where id = p_target_id and (
    (status = 'processing' and provider_started_at is not null
      and locked_at = p_expected_locked_at)
    or (status = 'failed' and ambiguous_outcome = true)
  )
  for update;
  if not found then return false; end if;
  if v_target.status = 'failed' then
    update public.post_targets
    set status = 'published', published_at = now(), external_post_id = p_external_post_id,
        ambiguous_outcome = false, last_error = null, updated_at = now()
    where id = p_target_id;
    return true;
  end if;
  if v_target.daily_slot_day_utc is null then
    raise exception 'Publishing delivery % has no reserved daily slot day', p_target_id;
  end if;

  update public.account_daily_publish_usage
  set reserved_count = greatest(reserved_count - 1, 0),
      published_count = published_count + 1,
      updated_at = now()
  where social_account_id = v_target.social_account_id
    and day_utc = v_target.daily_slot_day_utc;
  if not found then
    raise exception 'Publishing delivery % has no reserved daily slot', p_target_id;
  end if;

  update public.post_targets
  set status = 'published', published_at = now(), external_post_id = p_external_post_id,
      attempts = attempts + 1, locked_at = null, provider_started_at = null,
      claim_token = null, ambiguous_outcome = false, last_error = null, updated_at = now()
  where id = p_target_id;
  return true;
end;
$$;

revoke all on function public.confirm_published_target(uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function public.confirm_published_target(uuid, timestamptz, text) to service_role;
