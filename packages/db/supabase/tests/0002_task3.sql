begin;
set local session_replication_role = replica;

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
  if not exists (select 1 from pg_proc where proname = 'claim_due_targets') then
    raise exception 'claim_due_targets missing';
  end if;
  if not exists (select 1 from pg_proc where proname = 'finalize_post') then
    raise exception 'finalize_post missing';
  end if;
end $$;

insert into public.social_accounts
  (id, user_id, platform, platform_account_id, account_name, encrypted_access_token)
values
  ('11111111-1111-4111-8111-111111111111',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   'instagram', 'ig-test', 'Test IG', 'v1:iv:cipher');

insert into public.posts (id, user_id, caption, scheduled_at, status)
values
  ('22222222-2222-4222-8222-222222222222',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   'Test', now() - interval '1 minute', 'scheduled');

insert into public.post_targets
  (id, post_id, user_id, social_account_id, platform, status, platform_options)
values
  ('33333333-3333-4333-8333-333333333333',
   '22222222-2222-4222-8222-222222222222',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   '11111111-1111-4111-8111-111111111111',
   'instagram', 'pending', '{}');

do $$ declare claimed int; polled text; final jsonb; begin
  select count(*) into claimed from public.claim_due_targets(10);
  if claimed <> 1 then raise exception 'claim_due_targets claimed %', claimed; end if;

  select status into polled from public.post_targets
   where id = '33333333-3333-4333-8333-333333333333';
  if polled <> 'processing' then raise exception 'target not processing: %', polled; end if;

  update public.post_targets set status = 'published'
   where id = '33333333-3333-4333-8333-333333333333';

  select public.finalize_post('22222222-2222-4222-8222-222222222222') into final;
  if final ->> 'status' <> 'published' or not (final ->> 'terminal')::boolean then
    raise exception 'finalize_post returned %', final;
  end if;
end $$;

-- Stale lease threshold is 20 minutes: 21 min is reclaimed, 19 min is not.
insert into public.posts (id, user_id, caption, scheduled_at, status)
values
  ('44444444-4444-4444-8444-444444444444',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   'Stale lease', now() - interval '1 minute', 'processing'),
  ('55555555-5555-4555-8555-555555555555',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   'Fresh lease', now() - interval '1 minute', 'processing');

insert into public.post_targets
  (id, post_id, user_id, social_account_id, platform, status, locked_at)
values
  ('66666666-6666-4666-8666-666666666666',
   '44444444-4444-4444-8444-444444444444',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   '11111111-1111-4111-8111-111111111111',
   'instagram', 'processing', now() - interval '21 minutes'),
  ('77777777-7777-4777-8777-777777777777',
   '55555555-5555-4555-8555-555555555555',
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   '11111111-1111-4111-8111-111111111111',
   'instagram', 'processing', now() - interval '19 minutes');

do $$ declare claimed int; stale_lock timestamptz; fresh_lock timestamptz; begin
  select count(*) into claimed from public.claim_due_targets(10);
  if claimed <> 1 then raise exception 'stale lease claimed % targets, expected 1', claimed; end if;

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

rollback;
