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

rollback;
