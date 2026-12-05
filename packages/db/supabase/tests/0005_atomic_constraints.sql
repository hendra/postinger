-- Regression test for the database-level quota and active-account invariants.
--
-- Run after the canonical migrations, e.g.:
--   psql "$TEST_DATABASE_URL" -f packages/db/supabase/tests/0005_atomic_constraints.sql
--
-- The advisory locks in 0005/0006 are what make these checks safe under
-- concurrency; this test proves the trigger path and terminal semantics.

begin;

-- Bypass FK/auth setup only while creating the test profile. Runtime inserts
-- below run with normal trigger + FK behaviour.
set local session_replication_role = replica;
insert into public.profiles (id, email, full_name)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'atomic-test@postinger.id', 'Atomic Test')
on conflict (id) do nothing;
set local session_replication_role = origin;

-- 15 scheduled posts fill the December 2026 quota.
insert into public.posts (user_id, caption, scheduled_at, status)
select
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'quota ' || n,
  '2026-12-01T00:00:00Z'::timestamptz + (n || ' hours')::interval,
  'scheduled'
from generate_series(0, 14) as n;

do $$
begin
  begin
    insert into public.posts (user_id, caption, scheduled_at, status)
    values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'overflow', '2026-12-20T00:00:00Z', 'scheduled');
    raise exception '16th post was not rejected';
  exception when sqlstate 'PT429' then
    null;
  end;
end $$;

-- Cancelling frees a slot.
update public.posts
set status = 'cancelled'
where id = (
  select id from public.posts
  where user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  order by scheduled_at
  limit 1
);

insert into public.posts (user_id, caption, scheduled_at, status)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'replacement', '2026-12-21T00:00:00Z', 'scheduled');

-- A different month has its own quota.
insert into public.posts (user_id, caption, scheduled_at, status)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'january', '2027-01-02T00:00:00Z', 'scheduled');

-- One active account per platform.
insert into public.social_accounts
  (id, user_id, platform, platform_account_id, account_name, status, encrypted_access_token)
values
  ('11111111-1111-4111-8111-111111111111',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   'youtube', 'yt-active', 'Active', 'connected', 'token');

do $$
begin
  begin
    insert into public.social_accounts
      (id, user_id, platform, platform_account_id, account_name, status, encrypted_access_token)
    values
      ('22222222-2222-4222-8222-222222222222',
       'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
       'youtube', 'yt-second', 'Second', 'connected', 'token');
    raise exception 'second active account was not rejected';
  exception when sqlstate 'PT409' then
    null;
  end;
end $$;

-- Pending candidates are still allowed and can be activated after revoking.
insert into public.social_accounts
  (id, user_id, platform, platform_account_id, account_name, status, pending_group_id)
values
  ('33333333-3333-4333-8333-333333333333',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   'youtube', 'yt-pending', 'Pending', 'pending', '44444444-4444-4444-8444-444444444444');

do $$
begin
  begin
    update public.social_accounts
    set status = 'connected'
    where id = '33333333-3333-4333-8333-333333333333';
    raise exception 'activating a second active account was not rejected';
  exception when sqlstate 'PT409' then
    null;
  end;
end $$;

update public.social_accounts
set status = 'revoked', encrypted_access_token = null
where id = '11111111-1111-4111-8111-111111111111';

update public.social_accounts
set status = 'connected', pending_group_id = null
where id = '33333333-3333-4333-8333-333333333333';

-- A different platform is independent.
insert into public.social_accounts
  (id, user_id, platform, platform_account_id, account_name, status, encrypted_access_token)
values
  ('55555555-5555-4555-8555-555555555555',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   'instagram', 'ig-active', 'IG', 'connected', 'token');

rollback;
