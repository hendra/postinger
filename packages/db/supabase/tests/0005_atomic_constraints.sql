-- Regression coverage for the current quota ledger and subscription account cap.
-- Run after the canonical migrations on an isolated database.

begin;

-- Create a synthetic owner, Free billing account, and personal workspace.
set local session_replication_role = replica;
insert into public.profiles (id, email, full_name)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'atomic-test@postinger.invalid', 'Atomic Test')
on conflict (id) do nothing;
insert into public.billing_accounts (id, owner_user_id)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb005', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
on conflict (id) do nothing;
insert into public.workspaces (id, name, slug, owner_user_id, billing_account_id, is_personal)
values ('cccccccc-cccc-4ccc-8ccc-cccccccccc05', 'Atomic Test', 'atomic-test-ws-0005',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb005', true)
on conflict (id) do nothing;
set local session_replication_role = origin;

-- Free daily workspace publication cap is 10.
do $$
declare
  v_allowed boolean;
  v_count integer;
  i integer;
begin
  for i in 1..10 loop
    select allowed, current_count into v_allowed, v_count
    from public.reserve_workspace_daily_post('cccccccc-cccc-4ccc-8ccc-cccccccccc05', '2099-12-11', 10);
    if not v_allowed or v_count <> i then
      raise exception 'daily slot % not reserved: allowed %, count %', i, v_allowed, v_count;
    end if;
  end loop;

  select allowed, current_count into v_allowed, v_count
  from public.reserve_workspace_daily_post('cccccccc-cccc-4ccc-8ccc-cccccccccc05', '2099-12-11', 10);
  if v_allowed or v_count <> 10 then
    raise exception 'daily slot above Free limit was allowed: %, count %', v_allowed, v_count;
  end if;

  if public.release_workspace_daily_post('cccccccc-cccc-4ccc-8ccc-cccccccccc05', '2099-12-11') <> 9 then
    raise exception 'daily slot release did not decrement usage';
  end if;
end $$;

-- Free monthly publication cap is 100. Verify boundary, release, idempotent
-- reservation-key reuse, and reset when the UTC month key changes.
do $$
declare
  v_allowed boolean;
  v_count integer;
  i integer;
begin
  for i in 1..100 loop
    select allowed, current_count into v_allowed, v_count
    from public.reserve_billing_quota_slots(
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb005', 'monthly_publications', '2099-12',
      100, 1, 'free-monthly-0005-' || i, 'consumed_or_reserved'
    );
    if not v_allowed or v_count <> i then
      raise exception 'monthly slot % not reserved: allowed %, count %', i, v_allowed, v_count;
    end if;
  end loop;

  select allowed, current_count into v_allowed, v_count
  from public.reserve_billing_quota_slots(
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb005', 'monthly_publications', '2099-12',
    100, 1, 'free-monthly-overflow-0005', 'consumed_or_reserved'
  );
  if v_allowed or v_count <> 100 then
    raise exception 'monthly slot above Free limit was allowed: %, count %', v_allowed, v_count;
  end if;

  perform * from public.release_billing_quota_slots('free-monthly-0005-1');
  select allowed, current_count into v_allowed, v_count
  from public.reserve_billing_quota_slots(
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb005', 'monthly_publications', '2099-12',
    100, 1, 'free-monthly-0005-1', 'consumed_or_reserved'
  );
  if not v_allowed or v_count <> 100 then
    raise exception 'released monthly slot could not be reserved again';
  end if;

  select allowed, current_count into v_allowed, v_count
  from public.reserve_billing_quota_slots(
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb005', 'monthly_publications', '2100-01',
    100, 1, 'free-monthly-next-period-0005', 'consumed_or_reserved'
  );
  if not v_allowed or v_count <> 1 then
    raise exception 'new monthly period did not start with an empty quota';
  end if;
end $$;

-- D2: Free plan allows 5 connected accounts total and 3 per platform
-- (billing-account scope). The 4th YouTube account is rejected by the
-- per-platform cap; a different platform can still use remaining total slots.
insert into public.social_accounts
  (id, user_id, workspace_id, platform, platform_account_id, account_name, status, encrypted_access_token)
values
  ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'cccccccc-cccc-4ccc-8ccc-cccccccccc05', 'youtube', 'yt-1', 'YT 1', 'connected', 'token'),
  ('22222222-2222-4222-8222-222222222222', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'cccccccc-cccc-4ccc-8ccc-cccccccccc05', 'youtube', 'yt-2', 'YT 2', 'connected', 'token'),
  ('33333333-3333-4333-8333-333333333333', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'cccccccc-cccc-4ccc-8ccc-cccccccccc05', 'youtube', 'yt-3', 'YT 3', 'connected', 'token');

do $$
begin
  begin
    insert into public.social_accounts
      (id, user_id, workspace_id, platform, platform_account_id, account_name, status, encrypted_access_token)
    values
      ('44444444-4444-4444-8444-444444444444', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
       'cccccccc-cccc-4ccc-8ccc-cccccccccc05', 'youtube', 'yt-4', 'YT 4', 'connected', 'token');
    raise exception 'fourth same-platform Free account was not rejected';
  exception when sqlstate 'PT409' then
    null;
  end;
end $$;

insert into public.social_accounts
  (id, user_id, workspace_id, platform, platform_account_id, account_name, status, encrypted_access_token)
values
  ('55555555-5555-4555-8555-555555555555', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'cccccccc-cccc-4ccc-8ccc-cccccccccc05', 'instagram', 'ig-1', 'IG 1', 'connected', 'token'),
  ('66666666-6666-4666-8666-666666666666', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'cccccccc-cccc-4ccc-8ccc-cccccccccc05', 'facebook', 'fb-1', 'FB 1', 'connected', 'token');

do $$
begin
  begin
    insert into public.social_accounts
      (id, user_id, workspace_id, platform, platform_account_id, account_name, status, encrypted_access_token)
    values
      ('66666666-6666-4666-8666-666666666667', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
       'cccccccc-cccc-4ccc-8ccc-cccccccccc05', 'tiktok', 'tt-1', 'TT 1', 'connected', 'token');
    raise exception 'sixth total Free account was not rejected';
  exception when sqlstate 'PT409' then
    null;
  end;
end $$;

-- Pending OAuth candidates may be staged. Activation is permitted after one
-- connected account is revoked and frees a slot.
insert into public.social_accounts
  (id, user_id, workspace_id, platform, platform_account_id, account_name, status, pending_group_id)
values
  ('77777777-7777-4777-8777-777777777777', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   'cccccccc-cccc-4ccc-8ccc-cccccccccc05', 'youtube', 'yt-pending', 'YT Pending',
   'pending', '88888888-8888-4888-8888-888888888888');

do $$
begin
  update public.social_accounts
  set status = 'revoked', encrypted_access_token = null
  where id = '11111111-1111-4111-8111-111111111111';

  update public.social_accounts
  set status = 'connected', pending_group_id = null
  where id = '77777777-7777-4777-8777-777777777777';

  if not exists (
    select 1 from public.social_accounts
    where id = '77777777-7777-4777-8777-777777777777' and status = 'connected'
  ) then
    raise exception 'pending account did not activate after a slot was freed';
  end if;
end $$;

rollback;
