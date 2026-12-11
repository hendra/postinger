-- Verify post draft/pending_approval statuses, nullable scheduled_at constraints,
-- new approval/draft columns, get_admin_stats() counts, and cron claim exclusions.
--
-- Run after the canonical migrations, e.g.:
--   psql "$TEST_DATABASE_URL" -f packages/db/supabase/tests/0017_post_drafts_and_approval.sql

begin;

-- Bypass auth.users FK only while creating fixture profile and workspace.
set local session_replication_role = replica;
insert into public.profiles (id, email, full_name)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'draft-test@postinger.id', 'Draft Test')
on conflict (id) do nothing;

insert into public.billing_accounts (id, owner_user_id)
values ('cccccccc-cccc-4ccc-8ccc-cccccccccc17', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
on conflict (id) do nothing;

insert into public.workspaces (id, name, slug, owner_user_id, billing_account_id, is_personal)
values (
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'Draft Test Workspace',
  'draft-test-ws-0017',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'cccccccc-cccc-4ccc-8ccc-cccccccccc17',
  true
)
on conflict (id) do nothing;
set local session_replication_role = origin;

-- 1. Verify schema columns and index exist.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'posts' and column_name = 'platform_options'
  ) then
    raise exception 'posts.platform_options missing';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'posts' and column_name = 'submitted_by'
  ) then
    raise exception 'posts.submitted_by missing';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'posts' and column_name = 'submitted_at'
  ) then
    raise exception 'posts.submitted_at missing';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'posts' and column_name = 'reviewed_by'
  ) then
    raise exception 'posts.reviewed_by missing';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'posts' and column_name = 'reviewed_at'
  ) then
    raise exception 'posts.reviewed_at missing';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'posts' and column_name = 'rejection_reason'
  ) then
    raise exception 'posts.rejection_reason missing';
  end if;
  if not exists (
    select 1 from pg_indexes
    where schemaname = 'public' and tablename = 'posts' and indexname = 'posts_workspace_status_sort_idx'
  ) then
    raise exception 'posts_workspace_status_sort_idx missing';
  end if;
end $$;

-- 2. Inserting a draft post with scheduled_at = NULL and platform_options succeeds.
insert into public.posts (
  id,
  user_id,
  workspace_id,
  caption,
  scheduled_at,
  status,
  platform_options
)
values (
  '11111111-1111-4111-8111-111111111101',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'Draft idea',
  null,
  'draft',
  '{"youtube":{"title":"Idea"}}'::jsonb
);

do $$
declare
  v_status text;
  v_scheduled_at timestamptz;
  v_title text;
begin
  select status, scheduled_at, platform_options -> 'youtube' ->> 'title'
  into v_status, v_scheduled_at, v_title
  from public.posts
  where id = '11111111-1111-4111-8111-111111111101';

  if v_status <> 'draft' or v_scheduled_at is not null or v_title <> 'Idea' then
    raise exception 'draft insert mismatch: status=%, scheduled_at=%, title=%', v_status, v_scheduled_at, v_title;
  end if;
end $$;

-- 3. Inserting a pending_approval post with scheduled_at = NULL and review metadata succeeds.
insert into public.posts (
  id,
  user_id,
  workspace_id,
  caption,
  scheduled_at,
  status,
  submitted_by,
  submitted_at,
  reviewed_by,
  reviewed_at,
  rejection_reason
)
values (
  '11111111-1111-4111-8111-111111111102',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'Pending approval without schedule',
  null,
  'pending_approval',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  now(),
  null,
  null,
  null
);

-- 4. Inserting scheduled or processing post with scheduled_at = NULL fails check constraint.
do $$
begin
  begin
    insert into public.posts (
      id, user_id, workspace_id, caption, scheduled_at, status
    )
    values (
      '11111111-1111-4111-8111-111111111103',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      'Invalid scheduled post',
      null,
      'scheduled'
    );
    raise exception 'scheduled post with null scheduled_at was not rejected';
  exception when check_violation then
    null;
  end;

  begin
    insert into public.posts (
      id, user_id, workspace_id, caption, scheduled_at, status
    )
    values (
      '11111111-1111-4111-8111-111111111104',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      'Invalid processing post',
      null,
      'processing'
    );
    raise exception 'processing post with null scheduled_at was not rejected';
  exception when check_violation then
    null;
  end;
end $$;

-- 5. claim_due_posts and claim_due_targets ignore draft and pending_approval rows even when scheduled_at <= now().
insert into public.social_accounts (
  id,
  user_id,
  workspace_id,
  platform,
  platform_account_id,
  account_name,
  status,
  encrypted_access_token
)
values (
  '22222222-2222-4222-8222-222222222201',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'instagram',
  'ig-draft-test',
  'IG Draft Test',
  'connected',
  'v1:iv:cipher'
);

insert into public.posts (
  id, user_id, workspace_id, caption, scheduled_at, status
)
values
  (
    '11111111-1111-4111-8111-111111111105',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'Past-due draft',
    now() - interval '5 minutes',
    'draft'
  ),
  (
    '11111111-1111-4111-8111-111111111106',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'Past-due pending approval',
    now() - interval '5 minutes',
    'pending_approval'
  );

insert into public.post_targets (
  id, post_id, user_id, workspace_id, social_account_id, platform, status
)
values
  (
    '33333333-3333-4333-8333-333333333301',
    '11111111-1111-4111-8111-111111111105',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    '22222222-2222-4222-8222-222222222201',
    'instagram',
    'pending'
  ),
  (
    '33333333-3333-4333-8333-333333333302',
    '11111111-1111-4111-8111-111111111106',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    '22222222-2222-4222-8222-222222222201',
    'instagram',
    'pending'
  );

do $$
declare
  v_claimed_posts int;
  v_claimed_targets int;
begin
  select count(*) into v_claimed_posts
  from public.claim_due_posts(10)
  where id in (
    '11111111-1111-4111-8111-111111111105',
    '11111111-1111-4111-8111-111111111106'
  );

  if v_claimed_posts <> 0 then
    raise exception 'claim_due_posts claimed % draft/pending_approval posts', v_claimed_posts;
  end if;

  select count(*) into v_claimed_targets
  from public.claim_due_targets(20)
  where id in (
    '33333333-3333-4333-8333-333333333301',
    '33333333-3333-4333-8333-333333333302'
  );

  if v_claimed_targets <> 0 then
    raise exception 'claim_due_targets claimed % draft/pending_approval targets', v_claimed_targets;
  end if;
end $$;

-- 6. get_admin_stats() exposes draft_posts and pending_approval_posts.
do $$
declare
  v_stats jsonb;
begin
  select public.get_admin_stats() into v_stats;
  if not (v_stats ? 'draft_posts') or not (v_stats ? 'pending_approval_posts') then
    raise exception 'get_admin_stats missing draft_posts or pending_approval_posts: %', v_stats;
  end if;
  if (v_stats ->> 'draft_posts')::int < 2 or (v_stats ->> 'pending_approval_posts')::int < 2 then
    raise exception 'get_admin_stats counts unexpected: %', v_stats;
  end if;
end $$;

rollback;
