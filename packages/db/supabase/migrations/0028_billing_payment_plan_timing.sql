-- Preserve an active period only when an early payment renews the same plan.
-- Checkout rejects plan changes during an active paid/trial period; once that
-- period ends, a new plan starts at the authoritative payment time.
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
  v_ba public.billing_accounts%rowtype;
  v_start timestamptz;
  v_end timestamptz;
begin
  select * into v_payment from public.billing_payments where id = p_payment_id for update;
  if not found then
    raise exception 'payment not found';
  end if;

  select * into v_ba from public.billing_accounts where id = v_payment.billing_account_id for update;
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

  -- An early renewal of the same plan extends its period. A plan change must
  -- start at its actual paid-at date after the previous period has ended.
  if v_ba.current_period_end is not null and v_ba.current_period_end > v_start
     and v_ba.plan = v_payment.plan_id and v_ba.plan_status = 'active' then
    v_start := v_ba.current_period_end;
    if v_payment.billing_interval = 'yearly' then
      v_end := v_start + interval '1 year';
    else
      v_end := v_start + interval '1 month';
    end if;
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
      provider = v_payment.provider,
      provider_subscription_id = coalesce(v_payment.provider_subscription_id, provider_subscription_id),
      last_payment_at = coalesce(p_paid_at, now()),
      updated_at = now()
  where id = v_payment.billing_account_id;

  update public.workspaces
  set plan = v_payment.plan_id,
      plan_status = 'active',
      plan_expires_at = v_end,
      updated_at = now()
  where billing_account_id = v_payment.billing_account_id;

  return query select true, v_payment.billing_account_id, v_payment.plan_id, v_payment.billing_interval, v_payment.billing_mode;
end;
$$;

revoke all on function public.apply_billing_payment_success(uuid, text, text, timestamptz, timestamptz, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.apply_billing_payment_success(uuid, text, text, timestamptz, timestamptz, timestamptz, jsonb) to service_role;
