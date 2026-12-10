-- Regression coverage for workspace billing ownership and the 0025 backfill keys.
-- Run after canonical migrations with psql "$TEST_DATABASE_URL" -f this file.

begin;

set local session_replication_role = replica;
insert into public.profiles (id, email, full_name)
values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01', 'billing-owner-a@test.invalid', 'Billing Owner A'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02', 'billing-owner-b@test.invalid', 'Billing Owner B')
on conflict (id) do nothing;
set local session_replication_role = origin;

insert into public.billing_accounts (id, owner_user_id)
values
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb002', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02')
on conflict (owner_user_id) do nothing;

do $$
begin
  begin
    insert into public.workspaces (name, slug, owner_user_id, billing_account_id)
    values ('Cross-owner workspace', 'billing-cross-owner-test',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb002');
    raise exception 'cross-owner billing account assignment was not rejected';
  exception when sqlstate 'PT403' then
    null;
  end;
end $$;

insert into public.billing_quota_reservations (
  billing_account_id, quota_kind, period_key, reservation_key, amount, status, meta
)
values
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb001', 'active_scheduled_publications', 'active',
   'post_target:cccccccc-cccc-4ccc-8ccc-cccccccccc01:active_scheduled', 1, 'reserved',
   '{"post_id":"dddddddd-dddd-4ddd-8ddd-dddddddddd01","backfill":true}'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb001', 'monthly_publications', '2026-12',
   'post_target:cccccccc-cccc-4ccc-8ccc-cccccccccc01:monthly_publication', 1, 'reserved',
   '{"post_id":"dddddddd-dddd-4ddd-8ddd-dddddddddd01","backfill":true}');

select public.finalize_billing_quota_slots_for_post(
  'dddddddd-dddd-4ddd-8ddd-dddddddddd01', 'consumed'
);

do $$
begin
  if (select count(*) from public.billing_quota_reservations
      where meta ->> 'post_id' = 'dddddddd-dddd-4ddd-8ddd-dddddddddd01'
        and quota_kind = 'active_scheduled_publications' and status = 'released') <> 1 then
    raise exception 'backfilled active reservation was not released';
  end if;
  if (select count(*) from public.billing_quota_reservations
      where meta ->> 'post_id' = 'dddddddd-dddd-4ddd-8ddd-dddddddddd01'
        and quota_kind = 'monthly_publications' and status = 'consumed') <> 1 then
    raise exception 'backfilled monthly reservation was not consumed';
  end if;
end $$;

rollback;
