begin;
set local session_replication_role = replica;

insert into public.profiles (id, email, full_name)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa36', 'admin-plan-sync-0036@example.invalid', 'Plan Sync Test');
insert into public.billing_accounts (id, owner_user_id)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbaa36', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa36');
insert into public.workspaces (id, name, slug, owner_user_id, billing_account_id, is_personal)
values
  ('cccccccc-cccc-4ccc-8ccc-ccccccccaa36', 'Plan Sync Personal', 'admin-plan-sync-personal-0036', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa36', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbaa36', true),
  ('cccccccc-cccc-4ccc-8ccc-ccccccccaa37', 'Plan Sync Team', 'admin-plan-sync-team-0036', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa36', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbaa36', false);
set local session_replication_role = origin;

select public.admin_update_workspace_plan(
  'cccccccc-cccc-4ccc-8ccc-ccccccccaa36',
  'plus',
  'active',
  '{"plan":"plus","plan_status":"active","plan_expires_at":null,"updated_at":"2026-12-12T00:00:00Z"}'::jsonb
);

do $$
begin
  if (select plan from public.billing_accounts where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbaa36') <> 'plus' then
    raise exception 'canonical billing account plan was not updated';
  end if;
  if (select count(*) from public.workspaces where billing_account_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbaa36' and plan = 'plus') <> 2 then
    raise exception 'shared workspaces were not synchronized to Plus';
  end if;
end $$;

select public.admin_update_workspace_plan(
  'cccccccc-cccc-4ccc-8ccc-ccccccccaa37',
  'free',
  'active',
  '{"plan":"free","plan_status":"active","plan_expires_at":null,"trial_ends_at":null,"updated_at":"2026-12-12T00:00:00Z"}'::jsonb
);

do $$
begin
  if (select plan from public.billing_accounts where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbaa36') <> 'free' then
    raise exception 'billing account downgrade to Free was not applied';
  end if;
  if (select count(*) from public.workspaces where billing_account_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbaa36' and plan = 'free' and trial_ends_at is null and plan_expires_at is null) <> 2 then
    raise exception 'shared workspaces were not synchronized to Free';
  end if;
end $$;

rollback;
