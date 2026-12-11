-- Local integration coverage for signup provisioning and workspace RLS.
-- Run only after canonical migrations on an isolated database.

begin;

-- Supabase Auth triggers provision each synthetic user's profile, billing
-- account, personal workspace, and owner membership.
insert into auth.users (id, email, raw_user_meta_data)
values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31', 'rls-owner-a@postinger.invalid', '{"full_name":"RLS Owner A"}'::jsonb),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb031', 'rls-owner-b@postinger.invalid', '{"full_name":"RLS Owner B"}'::jsonb),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccc31', 'rls-member@postinger.invalid', '{"full_name":"RLS Member"}'::jsonb);

do $$
declare
  v_owner_a uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31';
  v_owner_b uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb031';
  v_member uuid := 'cccccccc-cccc-4ccc-8ccc-cccccccccc31';
  v_workspace_a uuid;
  v_workspace_b uuid;
  v_billing_a uuid;
  v_billing_b uuid;
begin
  select active_workspace_id into v_workspace_a from public.profiles where id = v_owner_a;
  select active_workspace_id into v_workspace_b from public.profiles where id = v_owner_b;
  select billing_account_id into v_billing_a from public.workspaces where id = v_workspace_a;
  select billing_account_id into v_billing_b from public.workspaces where id = v_workspace_b;
  perform set_config('audit.workspace_a', v_workspace_a::text, true);
  perform set_config('audit.workspace_b', v_workspace_b::text, true);
  perform set_config('audit.billing_a', v_billing_a::text, true);

  if v_workspace_a is null or v_workspace_b is null or v_workspace_a = v_workspace_b then
    raise exception 'signup did not provision independent personal workspaces';
  end if;
  if v_billing_a is null or v_billing_b is null or v_billing_a = v_billing_b then
    raise exception 'signup did not provision independent billing accounts';
  end if;
  if (select plan from public.billing_accounts where id = v_billing_a) <> 'free'
     or (select plan from public.billing_accounts where id = v_billing_b) <> 'free' then
    raise exception 'signup did not assign the Free default plan';
  end if;
  if not exists (select 1 from public.workspace_members where workspace_id=v_workspace_a and user_id=v_owner_a and role='owner' and status='active')
     or not exists (select 1 from public.workspace_members where workspace_id=v_workspace_b and user_id=v_owner_b and role='owner' and status='active') then
    raise exception 'signup did not create active owner membership';
  end if;

  -- Upgrade the synthetic owner so a separate member seat is available for
  -- the role-neutral workspace RLS check below.
  update public.billing_accounts set plan='plus', plan_status='active' where id=v_billing_a;
  insert into public.workspace_members (workspace_id, user_id, role, status)
  values (v_workspace_a, v_member, 'member', 'active');
  if not exists (
    select 1 from public.workspace_members
    where workspace_id=v_workspace_a and user_id=v_member and role='member' and status='active'
  ) then
    raise exception 'test fixture did not create the active member row';
  end if;

  insert into public.posts (id, user_id, workspace_id, caption, scheduled_at, status)
  values
    ('dddddddd-dddd-4ddd-8ddd-dddddddddd31', v_owner_a, v_workspace_a, 'Tenant A post', null, 'draft'),
    ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeee31', v_owner_b, v_workspace_b, 'Tenant B post', null, 'draft');

  insert into public.social_accounts
    (id, user_id, workspace_id, platform, platform_account_id, account_name, status, encrypted_access_token)
  values
    ('ffffffff-ffff-4fff-8fff-fffffffff031', v_owner_a, v_workspace_a, 'instagram', 'rls-ig-a', 'RLS IG A', 'connected', 'encrypted-fixture-only');
end $$;

-- Anonymous has no direct access to workspace posts.
set local role anon;
do $$
begin
  begin
    perform count(*) from public.posts;
    raise exception 'anonymous role unexpectedly read posts';
  exception when insufficient_privilege then
    null;
  end;
end $$;
reset role;

-- Owner A can read their workspace resources. Direct authenticated writes are
-- intentionally revoked; API writes go through server-side service-role
-- routes. Owners also cannot escalate profile role or read token columns.
set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31', true);
do $$
declare
  v_count integer;
  v_rows integer;
begin
  select count(*) into v_count from public.posts where workspace_id=(select active_workspace_id from public.profiles where id=auth.uid());
  if v_count <> 1 then raise exception 'owner cannot read own workspace post'; end if;
  select count(*) into v_count from public.billing_accounts where owner_user_id=auth.uid();
  if v_count <> 1 then raise exception 'owner cannot read own billing account'; end if;

  begin
    insert into public.posts (id, user_id, workspace_id, caption, scheduled_at, status)
    values ('11111111-1111-4111-8111-111111111131', auth.uid(), (select active_workspace_id from public.profiles where id=auth.uid()), 'Direct write', null, 'draft');
    raise exception 'authenticated owner directly inserted a post';
  exception when insufficient_privilege then
    null;
  end;

  begin
    update public.posts set caption='Direct update' where id='dddddddd-dddd-4ddd-8ddd-dddddddddd31';
    raise exception 'authenticated owner directly updated a post';
  exception when insufficient_privilege then
    null;
  end;

  begin
    delete from public.posts where id='dddddddd-dddd-4ddd-8ddd-dddddddddd31';
    raise exception 'authenticated owner directly deleted a post';
  exception when insufficient_privilege then
    null;
  end;

  begin
    update public.profiles set role='admin' where id=auth.uid();
    raise exception 'profile role escalation was permitted';
  exception when insufficient_privilege then
    null;
  end;

  begin
    perform encrypted_access_token from public.social_accounts where id='ffffffff-ffff-4fff-8fff-fffffffff031';
    raise exception 'authenticated role read encrypted social token';
  exception when insufficient_privilege then
    null;
  end;

  begin
    perform * from public.reserve_billing_quota_slots(
      current_setting('audit.billing_a')::uuid,
      'monthly_publications', '2099-12', 100, 1, 'rls-forbidden-rpc', 'consumed_or_reserved'
    );
    raise exception 'authenticated role called service-only quota RPC';
  exception when insufficient_privilege then
    null;
  end;
end $$;

-- Owner B cannot see, insert, update, or delete Owner A's resources and cannot
-- read Owner A's billing account. RLS-invisible mutations affect zero rows.
select set_config('request.jwt.claim.sub', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbb031', true);
do $$
declare
  v_count integer;
  v_rows integer;
begin
  select count(*) into v_count from public.posts where workspace_id=current_setting('audit.workspace_a')::uuid;
  if v_count <> 0 then raise exception 'cross-workspace post read succeeded'; end if;
  select count(*) into v_count from public.billing_accounts where id=current_setting('audit.billing_a')::uuid;
  if v_count <> 0 then raise exception 'cross-owner billing read succeeded'; end if;

  begin
    insert into public.posts (id, user_id, workspace_id, caption, scheduled_at, status)
    values ('22222222-2222-4222-8222-222222222231', auth.uid(), current_setting('audit.workspace_a')::uuid, 'Unauthorized', null, 'draft');
    raise exception 'cross-workspace post insert was permitted';
  exception when insufficient_privilege then
    null;
  end;

  begin
    update public.posts set caption='Unauthorized update' where id='dddddddd-dddd-4ddd-8ddd-dddddddddd31';
    raise exception 'authenticated user directly updated a post';
  exception when insufficient_privilege then
    null;
  end;

  begin
    delete from public.posts where id='dddddddd-dddd-4ddd-8ddd-dddddddddd31';
    raise exception 'authenticated user directly deleted a post';
  exception when insufficient_privilege then
    null;
  end;
end $$;

-- An active workspace member can read workspace content under current RLS;
-- route-level role distinctions remain the API's responsibility.
select set_config('request.jwt.claim.sub', 'cccccccc-cccc-4ccc-8ccc-cccccccccc31', true);
do $$
declare v_count integer;
begin
  select count(*) into v_count from public.posts where workspace_id=current_setting('audit.workspace_a')::uuid;
  if v_count <> 1 then raise exception 'active member could not read member workspace content (user %, role %, is_member %, rows %)', auth.uid(), public.workspace_role(current_setting('audit.workspace_a')::uuid), public.is_workspace_member(current_setting('audit.workspace_a')::uuid), v_count; end if;
end $$;

reset role;
rollback;
