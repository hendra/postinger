-- A settled plan change during an active period takes effect at that period's
-- end. The payment ledger stores the future period; billing_accounts stores the
-- next plan for display and bounded scheduled activation.
alter table public.billing_accounts
  add column if not exists scheduled_plan_id text
    check (scheduled_plan_id is null or scheduled_plan_id in ('free', 'plus', 'pro'));

create index if not exists billing_accounts_scheduled_plan_due_idx
  on public.billing_accounts(current_period_end, id)
  where scheduled_plan_id is not null;

create or replace function public.apply_billing_payment_success(
  p_payment_id uuid,
  p_provider_transaction_id text,
  p_provider_payment_type text,
  p_paid_at timestamptz,
  p_period_start timestamptz,
  p_period_end timestamptz,
  p_raw jsonb default '{}'::jsonb
)
returns table (
  applied boolean,
  billing_account_id uuid,
  plan_id text,
  billing_interval text,
  billing_mode text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payment public.billing_payments%rowtype;
  v_account public.billing_accounts%rowtype;
  v_start timestamptz;
  v_end timestamptz;
  v_scheduled_until timestamptz;
  v_schedule boolean := false;
begin
  select * into v_payment
  from public.billing_payments
  where id = p_payment_id
  for update;
  if not found then
    raise exception 'payment not found';
  end if;

  select * into v_account
  from public.billing_accounts
  where id = v_payment.billing_account_id
  for update;
  if not found then
    raise exception 'billing account not found';
  end if;

  if v_payment.status = 'succeeded' then
    return query select false, v_payment.billing_account_id, v_payment.plan_id, v_payment.billing_interval, v_payment.billing_mode;
    return;
  end if;
  if v_payment.status not in ('pending', 'processing') then
    return query select false, v_payment.billing_account_id, v_payment.plan_id, v_payment.billing_interval, v_payment.billing_mode;
    return;
  end if;

  v_start := coalesce(p_period_start, v_payment.period_start, p_paid_at, now());
  v_end := coalesce(p_period_end, v_payment.period_end);

  -- Queue behind any future paid period already in the ledger. The account
  -- row lock serializes simultaneous confirmations for this billing account.
  select max(bp.period_end) into v_scheduled_until
  from public.billing_payments bp
  where bp.billing_account_id = v_account.id
    and bp.status = 'succeeded'
    and bp.period_end > coalesce(v_account.current_period_end, '-infinity'::timestamptz);

  if v_scheduled_until is not null or v_account.scheduled_plan_id is not null then
    v_schedule := true;
    v_start := greatest(
      coalesce(v_scheduled_until, v_account.current_period_end, v_start),
      v_start
    );
  elsif v_account.current_period_end is not null
        and v_account.current_period_end > v_start
        and v_account.plan in ('plus', 'pro')
        and v_account.plan_status in ('active', 'trialing') then
    if v_account.plan = v_payment.plan_id then
      -- Same-plan early renewal preserves the existing paid time.
      v_start := v_account.current_period_end;
    else
      -- A previously open checkout can settle after a plan change was
      -- blocked in the API. Record it as the next paid period, not as an
      -- immediate entitlement change.
      v_schedule := true;
      v_start := v_account.current_period_end;
    end if;
  end if;

  if v_payment.billing_interval = 'yearly' then
    v_end := v_start + interval '1 year';
  else
    v_end := v_start + interval '1 month';
  end if;

  update public.billing_payments
  set status = 'succeeded',
      provider_transaction_id = coalesce(p_provider_transaction_id, provider_transaction_id),
      provider_payment_type = coalesce(p_provider_payment_type, provider_payment_type),
      paid_at = coalesce(p_paid_at, paid_at, now()),
      period_start = v_start,
      period_end = v_end,
      raw_provider_response = coalesce(p_raw, raw_provider_response),
      updated_at = now()
  where id = p_payment_id;

  if v_schedule then
    update public.billing_accounts
    set scheduled_plan_id = coalesce(scheduled_plan_id, v_payment.plan_id),
        pending_downgrade_plan = case
          when scheduled_plan_id is null and plan = 'pro' and v_payment.plan_id = 'plus' then 'plus'
          else pending_downgrade_plan
        end,
        provider = v_payment.provider,
        last_payment_at = coalesce(p_paid_at, now()),
        updated_at = now()
    where id = v_account.id;

    -- `applied` means current entitlements changed. The payment is succeeded,
    -- but its future plan remains scheduled until the period boundary.
    return query select false, v_payment.billing_account_id, v_payment.plan_id, v_payment.billing_interval, v_payment.billing_mode;
    return;
  end if;

  update public.billing_accounts
  set plan = v_payment.plan_id,
      plan_status = 'active',
      billing_mode = v_payment.billing_mode,
      billing_interval = v_payment.billing_interval,
      current_period_start = v_start,
      current_period_end = v_end,
      next_billing_at = v_end,
      cancel_at_period_end = false,
      grace_period_ends_at = null,
      pending_downgrade_plan = null,
      scheduled_plan_id = null,
      provider = v_payment.provider,
      provider_subscription_id = coalesce(v_payment.provider_subscription_id, provider_subscription_id),
      last_payment_at = coalesce(p_paid_at, now()),
      updated_at = now()
  where id = v_account.id;

  update public.workspaces
  set plan = v_payment.plan_id,
      plan_status = 'active',
      plan_expires_at = v_end,
      updated_at = now()
  where public.workspaces.billing_account_id = v_account.id;

  return query select true, v_payment.billing_account_id, v_payment.plan_id, v_payment.billing_interval, v_payment.billing_mode;
end;
$$;

create or replace function public.apply_due_billing_plan_changes(p_limit integer default 100)
returns table (
  applied boolean,
  billing_account_id uuid,
  plan_id text,
  effective_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_due record;
  v_next_plan text;
begin
  for v_due in
    select
      ba.id as account_id,
      ba.plan as current_plan,
      ba.current_period_end as effective_at,
      bp.period_start,
      bp.period_end,
      bp.plan_id,
      bp.billing_interval,
      bp.billing_mode
    from public.billing_accounts ba
    join lateral (
      select p.period_start, p.period_end, p.plan_id, p.billing_interval, p.billing_mode
      from public.billing_payments p
      where p.billing_account_id = ba.id
        and p.status = 'succeeded'
        and p.period_start = ba.current_period_end
        and p.plan_id = ba.scheduled_plan_id
      order by p.paid_at, p.created_at
      limit 1
    ) bp on true
    where ba.scheduled_plan_id is not null
      and ba.current_period_end <= now()
    order by ba.current_period_end, ba.id
    limit greatest(1, least(coalesce(p_limit, 100), 500))
    for update of ba skip locked
  loop
    select p.plan_id into v_next_plan
    from public.billing_payments p
    where p.billing_account_id = v_due.account_id
      and p.status = 'succeeded'
      and p.period_start = v_due.period_end
    order by p.paid_at, p.created_at
    limit 1;

    update public.billing_accounts
    set plan = v_due.plan_id,
        plan_status = 'active',
        billing_mode = v_due.billing_mode,
        billing_interval = v_due.billing_interval,
        current_period_start = v_due.period_start,
        current_period_end = v_due.period_end,
        next_billing_at = v_due.period_end,
        scheduled_plan_id = v_next_plan,
        pending_downgrade_plan = case
          when v_due.plan_id = 'pro' and v_next_plan = 'plus' then 'plus'
          else null
        end,
        updated_at = now()
    where id = v_due.account_id;

    update public.workspaces
    set plan = v_due.plan_id,
        plan_status = 'active',
        plan_expires_at = v_due.period_end,
        updated_at = now()
    where public.workspaces.billing_account_id = v_due.account_id;

    return query select true, v_due.account_id, v_due.plan_id, v_due.effective_at;
  end loop;
end;
$$;

revoke all on function public.apply_billing_payment_success(uuid, text, text, timestamptz, timestamptz, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.apply_billing_payment_success(uuid, text, text, timestamptz, timestamptz, timestamptz, jsonb) to service_role;
revoke all on function public.apply_due_billing_plan_changes(integer) from public, anon, authenticated;
grant execute on function public.apply_due_billing_plan_changes(integer) to service_role;
