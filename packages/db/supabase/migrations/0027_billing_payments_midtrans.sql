-- Payment gateway integration (Midtrans) - sandbox-first.
-- Adds billing account billing fields + payment/webhook tables.
-- Forward-only, idempotent.

alter table public.billing_accounts
  add column if not exists billing_mode text not null default 'manual' check (billing_mode in ('manual', 'automatic')),
  add column if not exists billing_interval text check (billing_interval in ('monthly', 'yearly')),
  add column if not exists current_period_start timestamptz,
  add column if not exists current_period_end timestamptz,
  add column if not exists next_billing_at timestamptz,
  add column if not exists cancel_at_period_end boolean not null default false,
  add column if not exists grace_period_ends_at timestamptz,
  add column if not exists pending_downgrade_plan text check (pending_downgrade_plan in ('free', 'plus', 'pro')),
  add column if not exists provider text,
  add column if not exists provider_customer_id text,
  add column if not exists provider_subscription_id text,
  add column if not exists last_payment_at timestamptz;

create table if not exists public.billing_payments (
  id uuid primary key default gen_random_uuid(),
  billing_account_id uuid not null references public.billing_accounts(id) on delete restrict,
  workspace_id uuid references public.workspaces(id) on delete set null,
  created_by_user_id uuid references public.profiles(id) on delete set null,
  provider text not null default 'midtrans',
  provider_order_id text not null,
  provider_transaction_id text,
  provider_payment_type text,
  provider_subscription_id text,
  idempotency_key text,
  plan_id text not null check (plan_id in ('plus', 'pro')),
  billing_interval text not null check (billing_interval in ('monthly', 'yearly')),
  billing_mode text not null check (billing_mode in ('manual', 'automatic')),
  amount_idr integer not null check (amount_idr > 0),
  currency text not null default 'IDR' check (currency = 'IDR'),
  status text not null default 'pending' check (status in ('pending', 'processing', 'succeeded', 'failed', 'expired', 'canceled', 'refunded', 'partially_refunded')),
  checkout_url text,
  snap_token text,
  snap_redirect_url text,
  expires_at timestamptz,
  paid_at timestamptz,
  period_start timestamptz,
  period_end timestamptz,
  failure_reason text,
  raw_provider_response jsonb not null default '{}'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider_order_id),
  unique (idempotency_key)
);

create index if not exists billing_payments_billing_account_idx on public.billing_payments(billing_account_id, created_at desc);
create index if not exists billing_payments_status_idx on public.billing_payments(status, created_at desc);
create index if not exists billing_payments_provider_tx_idx on public.billing_payments(provider_transaction_id);
-- A billing account may have only one checkout that can still be paid. This is
-- the database-level guard for retries and concurrent checkout requests.
create unique index if not exists billing_payments_one_open_checkout_per_account_idx
  on public.billing_payments(billing_account_id)
  where status in ('pending', 'processing');

alter table public.billing_payments enable row level security;
revoke all on public.billing_payments from public, anon, authenticated;
-- Grant select only on non-sensitive columns (owner RLS still applies). Server uses service_role.
grant select (
  id, billing_account_id, workspace_id, created_by_user_id, provider, provider_order_id,
  provider_transaction_id, provider_payment_type, provider_subscription_id, plan_id,
  billing_interval, billing_mode, amount_idr, currency, status, checkout_url,
  expires_at, paid_at, period_start, period_end, failure_reason, created_at, updated_at
) on public.billing_payments to authenticated;
grant all on public.billing_payments to service_role;

drop policy if exists billing_payments_select_own on public.billing_payments;
create policy billing_payments_select_own
  on public.billing_payments for select
  to authenticated
  using (
    exists (
      select 1 from public.billing_accounts ba
      where ba.id = billing_payments.billing_account_id
        and ba.owner_user_id = auth.uid()
    )
  );

create table if not exists public.billing_webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  event_key text not null,
  provider_order_id text,
  provider_transaction_id text,
  payment_id uuid references public.billing_payments(id) on delete set null,
  payload jsonb not null default '{}'::jsonb,
  processing_status text not null default 'received' check (processing_status in ('received', 'processing', 'processed', 'ignored', 'failed')),
  error_message text,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (provider, event_key)
);

create index if not exists billing_webhook_events_order_idx on public.billing_webhook_events(provider_order_id);
alter table public.billing_webhook_events enable row level security;
revoke all on public.billing_webhook_events from public, anon, authenticated;
grant all on public.billing_webhook_events to service_role;

-- Atomic activation: mark payment succeeded and activate billing account period.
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

  -- Idempotent: if already succeeded for same payment, return no-op.
  if v_payment.status = 'succeeded' then
    return query select false, v_payment.billing_account_id, v_payment.plan_id, v_payment.billing_interval, v_payment.billing_mode;
    return;
  end if;

  -- Don't apply stale success to terminal non-success states except pending/processing.
  if v_payment.status not in ('pending', 'processing') then
    return query select false, v_payment.billing_account_id, v_payment.plan_id, v_payment.billing_interval, v_payment.billing_mode;
    return;
  end if;

  v_start := coalesce(p_period_start, v_payment.period_start, p_paid_at, now());
  v_end := coalesce(p_period_end, v_payment.period_end);

  -- If account already has active paid period for same or higher plan, extend from current period end.
  if v_ba.current_period_end is not null and v_ba.current_period_end > v_start
     and v_ba.plan in ('plus','pro') and v_ba.plan_status = 'active' then
    v_start := v_ba.current_period_end;
    -- recompute end based on interval from v_start (keep timestamptz arithmetic; avoid session-timezone casts)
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
      next_billing_at = case when v_payment.billing_mode = 'manual' then v_end else v_end end,
      cancel_at_period_end = false,
      grace_period_ends_at = null,
      pending_downgrade_plan = null,
      provider = v_payment.provider,
      provider_subscription_id = coalesce(v_payment.provider_subscription_id, provider_subscription_id),
      last_payment_at = coalesce(p_paid_at, now()),
      updated_at = now()
  where id = v_payment.billing_account_id;

  -- Mirror to workspaces for backward compat.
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
