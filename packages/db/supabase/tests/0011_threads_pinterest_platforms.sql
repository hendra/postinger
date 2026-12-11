-- Verify Threads/Pinterest platform values are accepted by constraints.
begin;

insert into auth.users (id, email)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'tp@example.com')
on conflict (id) do nothing;

insert into public.social_accounts (id, user_id, workspace_id, platform, platform_account_id, account_name, status, encrypted_access_token)
values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', (select id from public.workspaces where owner_user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and is_personal limit 1), 'threads', 'th-1', 'Threads', 'connected', 'token'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', (select id from public.workspaces where owner_user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and is_personal limit 1), 'pinterest', 'pin-1', 'Pinterest', 'connected', 'token');

insert into public.posts (id, user_id, workspace_id, caption, scheduled_at, status)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa10', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', (select id from public.workspaces where owner_user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and is_personal limit 1), 'hello', now() + interval '1 hour', 'scheduled');

insert into public.post_targets (id, post_id, user_id, workspace_id, social_account_id, platform, status, platform_options)
values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa20', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa10', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', (select id from public.workspaces where owner_user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and is_personal limit 1), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01', 'threads', 'pending', '{}'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa21', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa10', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', (select id from public.workspaces where owner_user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and is_personal limit 1), 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02', 'pinterest', 'pending', '{"boardId":"b1","link":"https://example.com"}');

rollback;
