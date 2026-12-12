begin;
set local session_replication_role = replica;

-- Test-only owner, billing account, and workspace fixture. Later migrations
-- require every workspace-owned resource to carry a workspace_id.
insert into public.profiles (id, email, full_name)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'publisher-test@postinger.invalid', 'Publisher Test');
insert into public.billing_accounts (id, owner_user_id)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb002', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
insert into public.workspaces (id, name, slug, owner_user_id, billing_account_id, is_personal)
values ('cccccccc-cccc-4ccc-8ccc-cccccccccc02', 'Publisher Test', 'publisher-test-0002',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb002', true);

do $$ begin
  if not exists (select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'post_targets'
      and column_name = 'platform_options') then
    raise exception 'post_targets.platform_options missing';
  end if;
  if not exists (select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'media_assets'
      and column_name = 'attached_post_id') then
    raise exception 'media_assets.attached_post_id missing';
  end if;
  if not exists (select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'post_targets'
      and column_name = 'provider_started_at') then
    raise exception 'post_targets.provider_started_at missing';
  end if;
  if not exists (select 1 from pg_proc where proname = 'claim_due_targets') then
    raise exception 'claim_due_targets missing';
  end if;
  if not exists (select 1 from pg_proc where proname = 'finalize_post') then
    raise exception 'finalize_post missing';
  end if;
end $$;

insert into public.social_accounts
  (id, user_id, workspace_id, platform, platform_account_id, account_name, encrypted_access_token)
values
  ('11111111-1111-4111-8111-111111111111',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   'cccccccc-cccc-4ccc-8ccc-cccccccccc02',
   'instagram', 'ig-test', 'Test IG', 'v1:iv:cipher');

insert into public.posts (id, user_id, workspace_id, caption, scheduled_at, status)
values
  ('22222222-2222-4222-8222-222222222222',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   'cccccccc-cccc-4ccc-8ccc-cccccccccc02',
   'Test', now() - interval '1 minute', 'scheduled');

insert into public.post_targets
  (id, post_id, user_id, workspace_id, social_account_id, platform, status, platform_options)
values
  ('33333333-3333-4333-8333-333333333333',
   '22222222-2222-4222-8222-222222222222',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   'cccccccc-cccc-4ccc-8ccc-cccccccccc02',
   '11111111-1111-4111-8111-111111111111',
   'instagram', 'pending', '{}');

insert into public.posts (id, user_id, workspace_id, caption, scheduled_at, status)
values ('abababab-abab-4bab-8bab-abababababab',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        'cccccccc-cccc-4ccc-8ccc-cccccccccc02',
        'Future post', now() + interval '1 day', 'scheduled');
insert into public.post_targets
  (id, post_id, user_id, workspace_id, social_account_id, platform, status, platform_options)
values ('babababa-baba-4aba-8aba-babababababa',
        'abababab-abab-4bab-8bab-abababababab',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        'cccccccc-cccc-4ccc-8ccc-cccccccccc02',
        '11111111-1111-4111-8111-111111111111',
        'instagram', 'pending', '{}');

do $$ declare polled text; final jsonb; begin
  -- The local disposable database may also contain due targets owned by other
  -- synthetic browser scenarios. Assert this fixture's target state instead of
  -- assuming the global worker queue contains exactly one row.
  perform * from public.claim_due_post_targets('abababab-abab-4bab-8bab-abababababab', 'queue-future', 10);
  select status into polled from public.post_targets
   where id = '33333333-3333-4333-8333-333333333333';
  if polled <> 'pending' then raise exception 'targeted claim processed unrelated post'; end if;

  perform * from public.claim_due_post_targets('22222222-2222-4222-8222-222222222222', 'queue-due', 10);
  perform * from public.claim_due_targets(10);

  select status into polled from public.post_targets
   where id = '33333333-3333-4333-8333-333333333333';
  if polled <> 'processing' then raise exception 'target not processing: %', polled; end if;

  select status into polled from public.post_targets
   where id = 'babababa-baba-4aba-8aba-babababababa';
  if polled <> 'pending' then raise exception 'future target was claimed early: %', polled; end if;

  update public.post_targets set status = 'published'
   where id = '33333333-3333-4333-8333-333333333333';

  select public.finalize_post('22222222-2222-4222-8222-222222222222') into final;
  if final ->> 'status' <> 'published' or not (final ->> 'terminal')::boolean then
    raise exception 'finalize_post returned %', final;
  end if;
end $$;

-- Stale lease threshold is 20 minutes: 21 min is reclaimed, 19 min is not.
insert into public.posts (id, user_id, workspace_id, caption, scheduled_at, status)
values
  ('44444444-4444-4444-8444-444444444444',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   'cccccccc-cccc-4ccc-8ccc-cccccccccc02',
   'Stale lease', now() - interval '1 minute', 'processing'),
  ('55555555-5555-4555-8555-555555555555',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   'cccccccc-cccc-4ccc-8ccc-cccccccccc02',
   'Fresh lease', now() - interval '1 minute', 'processing');

insert into public.post_targets
  (id, post_id, user_id, workspace_id, social_account_id, platform, status, locked_at)
values
  ('66666666-6666-4666-8666-666666666666',
   '44444444-4444-4444-8444-444444444444',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   'cccccccc-cccc-4ccc-8ccc-cccccccccc02',
   '11111111-1111-4111-8111-111111111111',
   'instagram', 'processing', now() - interval '21 minutes'),
  ('77777777-7777-4777-8777-777777777777',
   '55555555-5555-4555-8555-555555555555',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   'cccccccc-cccc-4ccc-8ccc-cccccccccc02',
   '11111111-1111-4111-8111-111111111111',
   'instagram', 'processing', now() - interval '19 minutes');

do $$ declare stale_lock timestamptz; fresh_lock timestamptz; begin
  perform * from public.claim_due_targets(10);

  select locked_at into stale_lock from public.post_targets
   where id = '66666666-6666-4666-8666-666666666666';
  if stale_lock < now() - interval '1 minute' then
    raise exception '21-minute lease was not reclaimed: %', stale_lock;
  end if;

  select locked_at into fresh_lock from public.post_targets
   where id = '77777777-7777-4777-8777-777777777777';
  if fresh_lock > now() - interval '18 minutes' then
    raise exception '19-minute lease was reclaimed: %', fresh_lock;
  end if;
end $$;

-- A stale lease after a provider request began is ambiguous and must not be
-- automatically reclaimed for another external publish attempt.
insert into public.posts (id, user_id, workspace_id, caption, scheduled_at, status)
values ('88888888-8888-4888-8888-888888888888',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        'cccccccc-cccc-4ccc-8ccc-cccccccccc02',
        'Ambiguous provider result', now() - interval '1 minute', 'processing');

insert into public.post_targets
  (id, post_id, user_id, workspace_id, social_account_id, platform, status, locked_at, provider_started_at)
values ('99999999-9999-4999-8999-999999999999',
        '88888888-8888-4888-8888-888888888888',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        'cccccccc-cccc-4ccc-8ccc-cccccccccc02',
        '11111111-1111-4111-8111-111111111111',
        'instagram', 'processing', now() - interval '21 minutes', now() - interval '21 minutes');

do $$ declare stale_provider_lock timestamptz; stale_provider_start timestamptz; begin
  perform * from public.claim_due_targets(10);

  select locked_at, provider_started_at into stale_provider_lock, stale_provider_start
    from public.post_targets
   where id = '99999999-9999-4999-8999-999999999999';
  if stale_provider_lock >= now() - interval '1 minute' then
    raise exception 'ambiguous provider request was reclaimed';
  end if;
  if stale_provider_start is null then
    raise exception 'provider start timestamp was cleared before reconciliation';
  end if;
end $$;

-- Ambiguous recovery settles the reserved daily slot once, even on replay.
insert into public.account_daily_publish_usage (social_account_id, day_utc, published_count, reserved_count)
values ('11111111-1111-4111-8111-111111111111', (now() at time zone 'utc')::date, 0, 1)
on conflict (social_account_id, day_utc) do update
  set published_count = 0, reserved_count = 1;
update public.post_targets
set daily_slot_day_utc = (now() at time zone 'utc')::date
where id = '99999999-9999-4999-8999-999999999999';

do $$ declare first_result boolean; second_result boolean; published int; reserved int; begin
  select public.resolve_ambiguous_publish_target(
    '99999999-9999-4999-8999-999999999999', null, 'Provider result unknown'
  ) into first_result;
  select public.resolve_ambiguous_publish_target(
    '99999999-9999-4999-8999-999999999999', null, 'Provider result unknown'
  ) into second_result;
  select published_count, reserved_count into published, reserved
    from public.account_daily_publish_usage
   where social_account_id = '11111111-1111-4111-8111-111111111111'
     and day_utc = (now() at time zone 'utc')::date;
  if first_result is distinct from true or second_result is distinct from false
     or published <> 1 or reserved <> 0 then
    raise exception 'ambiguous daily slot was not settled exactly once';
  end if;
end $$;

-- A later provider confirmation upgrades an ambiguous failure without
-- consuming the daily slot a second time.
do $$ declare upgraded boolean; published int; target_status text; begin
  select public.confirm_published_target(
    '99999999-9999-4999-8999-999999999999', now() - interval '21 minutes', 'provider-late-confirmation'
  ) into upgraded;
  select published_count into published from public.account_daily_publish_usage
   where social_account_id = '11111111-1111-4111-8111-111111111111'
     and day_utc = (now() at time zone 'utc')::date;
  select status into target_status from public.post_targets
   where id = '99999999-9999-4999-8999-999999999999';
  if upgraded is distinct from true or published <> 1 or target_status <> 'published' then
    raise exception 'late provider confirmation was not reconciled';
  end if;
end $$;

-- A queue redelivery can reclaim its own unstarted lease after a failed read.
insert into public.posts (id, user_id, workspace_id, caption, scheduled_at, status)
values ('12121212-1212-4212-8212-121212121212',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        'cccccccc-cccc-4ccc-8ccc-cccccccccc02',
        'Queue redelivery', now() - interval '1 minute', 'processing');
insert into public.post_targets
  (id, post_id, user_id, workspace_id, social_account_id, platform, status, locked_at, claim_token)
values ('13131313-1313-4313-8313-131313131313',
        '12121212-1212-4212-8212-121212121212',
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        'cccccccc-cccc-4ccc-8ccc-cccccccccc02',
        '11111111-1111-4111-8111-111111111111',
        'instagram', 'processing', now(), 'queue-retry-1');
do $$ declare reclaimed int; begin
  select count(*) into reclaimed from public.claim_due_post_targets(
    '12121212-1212-4212-8212-121212121212', 'queue-retry-1', 10
  );
  if reclaimed <> 1 then raise exception 'same queue message could not reclaim unstarted lease'; end if;
end $$;

-- Confirmed publishing settles the delivery and daily slot exactly once.
insert into public.account_daily_publish_usage (social_account_id, day_utc, published_count, reserved_count)
values ('11111111-1111-4111-8111-111111111111', (now() at time zone 'utc')::date + 1, 0, 1)
on conflict (social_account_id, day_utc) do update
  set published_count = 0, reserved_count = 1;
update public.post_targets
set provider_started_at = now(), daily_slot_day_utc = (now() at time zone 'utc')::date + 1
where id = '13131313-1313-4313-8313-131313131313';
do $$ declare lease_at timestamptz; first_result boolean; second_result boolean; published int; reserved int; target_status text; begin
  select locked_at into lease_at from public.post_targets
   where id = '13131313-1313-4313-8313-131313131313';
  select public.confirm_published_target('13131313-1313-4313-8313-131313131313', lease_at, 'provider-post-1') into first_result;
  select public.confirm_published_target('13131313-1313-4313-8313-131313131313', lease_at, 'provider-post-1') into second_result;
  select published_count, reserved_count into published, reserved
    from public.account_daily_publish_usage
   where social_account_id = '11111111-1111-4111-8111-111111111111'
     and day_utc = (now() at time zone 'utc')::date + 1;
  select status into target_status from public.post_targets
   where id = '13131313-1313-4313-8313-131313131313';
  if first_result is distinct from true or second_result is distinct from false
     or target_status <> 'published' or published <> 1 or reserved <> 0 then
    raise exception 'confirmed daily slot was not settled exactly once';
  end if;
end $$;

rollback;
