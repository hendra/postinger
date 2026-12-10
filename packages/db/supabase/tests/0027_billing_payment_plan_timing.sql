-- Run after canonical migrations with psql "$TEST_DATABASE_URL" -f this file.
-- An early renewal of the same plan extends from the already paid period end.
begin;

set local session_replication_role = replica;
insert into public.profiles (id, email, full_name)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa27', 'billing-timing@test.invalid', 'Billing Timing Test')
on conflict (id) do nothing;
set local session_replication_role = origin;

insert into public.billing_accounts (
  id, owner_user_id, plan, plan_status, current_period_start, current_period_end
)
values (
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb027',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa27',
  'pro', 'active', '2099-01-01T00:00:00Z', '2099-01-06T00:00:00Z'
)
on conflict (id) do nothing;

insert into public.billing_payments (
  id, billing_account_id, provider, provider_order_id, plan_id,
  billing_interval, billing_mode, amount_idr, currency, status
)
values (
  'cccccccc-cccc-4ccc-8ccc-cccccccccc27',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb027',
  'midtrans', 'plan-timing-renewal-0027', 'pro',
  'monthly', 'manual', 299000, 'IDR', 'pending'
);

select public.apply_billing_payment_success(
  'cccccccc-cccc-4ccc-8ccc-cccccccccc27',
  'provider-tx-0027', 'qris', now(), now(), now() + interval '1 month', '{}'::jsonb
);

do $$
declare
  v_payment_start timestamptz;
  v_account_period_end timestamptz;
  v_account_plan text;
begin
  select period_start into v_payment_start
  from public.billing_payments
  where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccc27';

  select plan, current_period_end into v_account_plan, v_account_period_end
  from public.billing_accounts
  where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb027';

  if v_payment_start <> '2099-01-06T00:00:00Z'::timestamptz then
    raise exception 'early same-plan renewal did not begin at the existing period end';
  end if;
  if v_account_plan <> 'pro' then
    raise exception 'early same-plan renewal changed the active plan';
  end if;
  if v_account_period_end <> '2099-02-06T00:00:00Z'::timestamptz then
    raise exception 'renewed period end was not based on the preserved period end';
  end if;
end $$;

rollback;
