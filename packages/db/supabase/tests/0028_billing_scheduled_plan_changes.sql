-- Run after canonical migrations with psql "$TEST_DATABASE_URL" -f this file.
begin;

set local session_replication_role = replica;
insert into public.profiles (id, email, full_name)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa28', 'billing-schedule@test.invalid', 'Billing Schedule Test')
on conflict (id) do nothing;
set local session_replication_role = origin;

insert into public.billing_accounts (
  id, owner_user_id, plan, plan_status, current_period_start, current_period_end
)
values (
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb028',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa28',
  'pro', 'active', '2026-11-01T00:00:00Z', '2026-12-01T00:00:00Z'
);

set local session_replication_role = replica;
insert into public.workspaces (id, name, slug, owner_user_id, billing_account_id, plan, plan_status, plan_expires_at)
values
  ('dddddddd-dddd-4ddd-8ddd-dddddddddd28', 'Billing schedule A', 'billing-schedule-a-0028',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa28', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb028', 'pro', 'active', '2026-12-01T00:00:00Z'),
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeee28', 'Billing schedule B', 'billing-schedule-b-0028',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa28', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb028', 'pro', 'active', '2026-12-01T00:00:00Z');
set local session_replication_role = origin;

insert into public.billing_payments (
  id, billing_account_id, provider, provider_order_id, plan_id,
  billing_interval, billing_mode, amount_idr, currency, status
)
values (
  'cccccccc-cccc-4ccc-8ccc-cccccccccc28',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb028',
  'midtrans', 'billing-scheduled-plan-0028', 'plus',
  'monthly', 'manual', 149000, 'IDR', 'pending'
);

select public.apply_billing_payment_success(
  'cccccccc-cccc-4ccc-8ccc-cccccccccc28',
  'provider-tx-scheduled-0028', 'qris', '2026-11-25T00:00:00Z',
  '2026-11-25T00:00:00Z', '2026-12-25T00:00:00Z', '{}'::jsonb
);

select public.apply_billing_payment_success(
  'cccccccc-cccc-4ccc-8ccc-cccccccccc28',
  'provider-tx-scheduled-duplicate-0028', 'qris', '2026-11-26T00:00:00Z',
  '2026-11-26T00:00:00Z', '2026-12-26T00:00:00Z', '{}'::jsonb
);

do $$
declare
  v_account public.billing_accounts%rowtype;
  v_payment public.billing_payments%rowtype;
begin
  select * into v_account from public.billing_accounts
  where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb028';
  select * into v_payment from public.billing_payments
  where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccc28';

  if v_account.plan <> 'pro' or v_account.current_period_end <> '2026-12-01T00:00:00Z'::timestamptz then
    raise exception 'settled plan change replaced the active paid period early';
  end if;
  if v_account.scheduled_plan_id <> 'plus' then
    raise exception 'settled plan change was not scheduled';
  end if;
  if v_payment.status <> 'succeeded'
     or v_payment.period_start <> '2026-12-01T00:00:00Z'::timestamptz
     or v_payment.period_end <> '2027-01-01T00:00:00Z'::timestamptz then
    raise exception 'paid plan-change period was not recorded at period end';
  end if;
  if v_payment.provider_transaction_id <> 'provider-tx-scheduled-0028' then
    raise exception 'duplicate payment activation replaced the original transaction';
  end if;
end $$;

select * from public.apply_due_billing_plan_changes(100);

do $$
declare
  v_account public.billing_accounts%rowtype;
  v_workspace_count integer;
begin
  select * into v_account from public.billing_accounts
  where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb028';
  select count(*) into v_workspace_count from public.workspaces
  where billing_account_id = v_account.id and plan = 'plus'
    and plan_expires_at = '2027-01-01T00:00:00Z'::timestamptz;

  if v_account.plan <> 'plus'
     or v_account.current_period_start <> '2026-12-01T00:00:00Z'::timestamptz
     or v_account.current_period_end <> '2027-01-01T00:00:00Z'::timestamptz
     or v_account.scheduled_plan_id is not null then
    raise exception 'due plan change was not applied atomically';
  end if;
  if v_workspace_count <> 2 then
    raise exception 'scheduled plan change did not update all shared workspaces';
  end if;
end $$;

select * from public.apply_due_billing_plan_changes(100);

do $$
begin
  if (select count(*) from public.billing_accounts
      where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb028'
        and plan = 'plus' and current_period_end = '2027-01-01T00:00:00Z'::timestamptz) <> 1 then
    raise exception 'repeated due-plan processing changed the applied transition';
  end if;
end $$;

insert into public.billing_payments (
  id, billing_account_id, provider, provider_order_id, plan_id,
  billing_interval, billing_mode, amount_idr, currency, status
)
values (
  'cccccccc-cccc-4ccc-8ccc-cccccccccc29',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb028',
  'midtrans', 'billing-same-plan-renewal-0028', 'plus',
  'monthly', 'manual', 149000, 'IDR', 'pending'
);

select public.apply_billing_payment_success(
  'cccccccc-cccc-4ccc-8ccc-cccccccccc29',
  'provider-tx-renewal-0028', 'qris', '2026-12-10T00:00:00Z',
  '2026-12-10T00:00:00Z', '2027-01-10T00:00:00Z', '{}'::jsonb
);

do $$
begin
  if (select count(*) from public.billing_payments
      where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccc29'
        and period_start = '2027-01-01T00:00:00Z'::timestamptz
        and period_end = '2027-02-01T00:00:00Z'::timestamptz) <> 1 then
    raise exception 'same-plan early renewal did not extend from the current period end';
  end if;
end $$;

select * from public.apply_due_billing_plan_changes(100);

do $$
begin
  if (select count(*) from public.billing_accounts
      where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb028'
        and plan = 'plus' and current_period_end = '2027-02-01T00:00:00Z'::timestamptz) <> 1 then
    raise exception 'due-plan processing altered a future same-plan renewal';
  end if;
end $$;

-- A new payment on a free account activates immediately and duplicate calls
-- cannot overwrite its provider transaction ID.
set local session_replication_role = replica;
insert into public.profiles (id, email, full_name)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa32', 'billing-immediate@test.invalid', 'Billing Immediate Test')
on conflict (id) do nothing;
set local session_replication_role = origin;

insert into public.billing_accounts (id, owner_user_id, plan, plan_status)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb032', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa32', 'free', 'active');

set local session_replication_role = replica;
insert into public.workspaces (id, name, slug, owner_user_id, billing_account_id, plan, plan_status)
values ('dddddddd-dddd-4ddd-8ddd-dddddddddd32', 'Billing immediate', 'billing-immediate-0032',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa32', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb032', 'free', 'active');
set local session_replication_role = origin;

insert into public.billing_payments (
  id, billing_account_id, provider, provider_order_id, plan_id,
  billing_interval, billing_mode, amount_idr, currency, status
)
values (
  'cccccccc-cccc-4ccc-8ccc-cccccccccc32', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb032',
  'midtrans', 'billing-immediate-0032', 'plus', 'monthly', 'manual', 149000, 'IDR', 'pending'
);

select public.apply_billing_payment_success(
  'cccccccc-cccc-4ccc-8ccc-cccccccccc32', 'provider-tx-immediate-0032', 'qris',
  now(), now(), now() + interval '1 month', '{}'::jsonb
);
select public.apply_billing_payment_success(
  'cccccccc-cccc-4ccc-8ccc-cccccccccc32', 'provider-tx-immediate-duplicate-0032', 'qris',
  now(), now(), now() + interval '1 month', '{}'::jsonb
);

do $$
begin
  if (select count(*) from public.billing_accounts
      where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb032' and plan = 'plus') <> 1 then
    raise exception 'successful payment did not immediately activate the account';
  end if;
  if (select count(*) from public.workspaces
      where id = 'dddddddd-dddd-4ddd-8ddd-dddddddddd32' and plan = 'plus') <> 1 then
    raise exception 'immediate payment activation did not sync workspace entitlements';
  end if;
  if (select count(*) from public.billing_payments
      where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccc32'
        and provider_transaction_id = 'provider-tx-immediate-0032') <> 1 then
    raise exception 'duplicate immediate activation overwrote the original transaction';
  end if;
end $$;

-- Simulate a transaction failure after activation and ensure both payment
-- state and plan entitlements roll back together.
insert into public.billing_payments (
  id, billing_account_id, provider, provider_order_id, plan_id,
  billing_interval, billing_mode, amount_idr, currency, status
)
values (
  'cccccccc-cccc-4ccc-8ccc-cccccccccc33', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb032',
  'midtrans', 'billing-rollback-0033', 'pro', 'monthly', 'manual', 299000, 'IDR', 'pending'
);

do $$
begin
  begin
    perform * from public.apply_billing_payment_success(
      'cccccccc-cccc-4ccc-8ccc-cccccccccc33', 'provider-tx-rollback-0033', 'qris',
      now(), now(), now() + interval '1 month', '{}'::jsonb
    );
    raise exception 'rollback-sentinel';
  exception when others then
    if sqlerrm <> 'rollback-sentinel' then raise; end if;
  end;
  if (select status from public.billing_payments where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccc33') <> 'pending' then
    raise exception 'failed transaction did not roll back payment activation';
  end if;
  if (select plan from public.billing_accounts where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb032') <> 'plus' then
    raise exception 'failed transaction did not roll back entitlement changes';
  end if;
end $$;

rollback;
