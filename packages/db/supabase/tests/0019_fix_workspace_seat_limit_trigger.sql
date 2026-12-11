-- Verify enforce_workspace_seat_limit() works on both workspace_members (signup)
-- and workspace_invitations without referencing missing new.id / new.user_id fields.
--
-- Run after the canonical migrations, e.g.:
--   psql "$TEST_DATABASE_URL" -f packages/db/supabase/tests/0019_fix_workspace_seat_limit_trigger.sql

begin;

-- 1. Simulate auth.users signup -> handle_new_user() -> profile, personal workspace, owner member.
insert into auth.users (id, email, raw_user_meta_data)
values (
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  'seat-test-owner@postinger.id',
  '{"full_name": "Seat Test Owner"}'::jsonb
)
on conflict (id) do nothing;

do $$
declare
  v_workspace_id uuid;
begin
  select active_workspace_id into v_workspace_id
  from public.profiles
  where id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

  if v_workspace_id is null then
    raise exception 'handle_new_user did not provision active_workspace_id';
  end if;

  if not exists (
    select 1 from public.workspace_members
    where workspace_id = v_workspace_id
      and user_id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
      and role = 'owner'
      and status = 'active'
  ) then
    raise exception 'handle_new_user did not add owner to workspace_members';
  end if;

  -- 2. Free workspace (limit 1) must reject adding an invitation with PT409 (not missing-field error).
  begin
    insert into public.workspace_invitations (
      workspace_id,
      email,
      role,
      token_hash,
      invited_by,
      status,
      expires_at
    )
    values (
      v_workspace_id,
      'invitee@postinger.id',
      'member',
      'test-token-hash-0019-free',
      'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      'pending',
      now() + interval '7 days'
    );
    raise exception 'expected free workspace invitation to fail with PT409';
  exception
    when sqlstate 'PT409' then
      null;
  end;

  -- 3. Plus workspace (limit 3) allows inserting an invitation without new.user_id error.
  update public.billing_accounts ba
  set plan = 'plus', plan_status = 'active'
  from public.workspaces w
  where w.id = v_workspace_id and ba.id = w.billing_account_id;

  insert into public.workspace_invitations (
    workspace_id,
    email,
    role,
    token_hash,
    invited_by,
    status,
    expires_at
  )
  values (
    v_workspace_id,
    'invitee@postinger.id',
    'member',
    'test-token-hash-0019-plus',
    'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'pending',
    now() + interval '7 days'
  );
end $$;

rollback;
