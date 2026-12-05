-- Workspaces, memberships, invitations, agent tokens, audit logs, and workspace ownership.
-- Forward-only. Backfills existing user-owned resources into a default personal workspace.

create extension if not exists pgcrypto;

-- 1. Workspaces
create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  owner_user_id uuid not null references public.profiles(id) on delete restrict,
  is_personal boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint workspaces_name_length check (char_length(trim(name)) between 1 and 80)
);

create unique index if not exists workspaces_one_personal_per_owner
  on public.workspaces (owner_user_id)
  where is_personal = true;

-- 2. Workspace members
create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'member')),
  status text not null default 'active' check (status in ('active')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create index if not exists workspace_members_user_idx on public.workspace_members (user_id, workspace_id);

-- 3. Invitations
create table if not exists public.workspace_invitations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  email text not null,
  role text not null check (role in ('admin', 'member')),
  token_hash text not null unique,
  invited_by uuid not null references public.profiles(id) on delete restrict,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'revoked', 'expired')),
  expires_at timestamptz not null,
  accepted_by uuid references public.profiles(id) on delete set null,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists workspace_invitations_workspace_idx
  on public.workspace_invitations (workspace_id, status, created_at desc);
create index if not exists workspace_invitations_email_idx
  on public.workspace_invitations (lower(email), status);

-- 4. Agent tokens (hash only)
create table if not exists public.workspace_agent_tokens (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  created_by uuid not null references public.profiles(id) on delete restrict,
  name text not null,
  token_hash text not null unique,
  token_prefix text not null,
  scopes text[] not null default '{}',
  last_used_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint workspace_agent_tokens_name_length check (char_length(trim(name)) between 1 and 80),
  constraint workspace_agent_tokens_scopes_valid check (
    cardinality(scopes) > 0
    and scopes <@ array['read', 'draft', 'schedule']::text[]
  )
);

create index if not exists workspace_agent_tokens_workspace_idx
  on public.workspace_agent_tokens (workspace_id, created_at desc);
create index if not exists workspace_agent_tokens_hash_idx
  on public.workspace_agent_tokens (token_hash);

-- 5. Audit logs
create table if not exists public.workspace_audit_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  actor_user_id uuid references public.profiles(id) on delete set null,
  token_id uuid references public.workspace_agent_tokens(id) on delete set null,
  action text not null,
  target_type text,
  target_id text,
  status text not null check (status in ('success', 'failure')),
  error_category text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists workspace_audit_logs_workspace_idx
  on public.workspace_audit_logs (workspace_id, created_at desc);
create index if not exists workspace_audit_logs_token_idx
  on public.workspace_audit_logs (token_id, created_at desc);

-- 6. Active workspace on profiles (used by app session switching)
alter table public.profiles
  add column if not exists active_workspace_id uuid references public.workspaces(id) on delete set null;

-- 7. Backfill: one personal workspace per existing user/profile
insert into public.workspaces (name, slug, owner_user_id, is_personal)
select
  coalesce(nullif(trim(p.full_name), ''), split_part(coalesce(p.email, 'workspace'), '@', 1), 'Personal Workspace') as name,
  'personal-' || replace(p.id::text, '-', '') as slug,
  p.id,
  true
from public.profiles p
where not exists (
  select 1 from public.workspaces w where w.owner_user_id = p.id and w.is_personal = true
);

insert into public.workspace_members (workspace_id, user_id, role, status)
select w.id, w.owner_user_id, 'owner', 'active'
from public.workspaces w
where w.is_personal = true
on conflict (workspace_id, user_id) do nothing;

update public.profiles p
set active_workspace_id = w.id
from public.workspaces w
where w.owner_user_id = p.id and w.is_personal = true
  and p.active_workspace_id is null;

-- 8. Add workspace_id to owned resources
alter table public.social_accounts add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.media_assets add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.posts add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.post_targets add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.caption_templates add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.bulk_imports add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.bulk_import_rows add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;
alter table public.publish_logs add column if not exists workspace_id uuid references public.workspaces(id) on delete cascade;

-- 9. Backfill workspace_id from personal workspace
update public.social_accounts sa
set workspace_id = w.id
from public.workspaces w
where w.owner_user_id = sa.user_id and w.is_personal = true and sa.workspace_id is null;

update public.media_assets ma
set workspace_id = w.id
from public.workspaces w
where w.owner_user_id = ma.user_id and w.is_personal = true and ma.workspace_id is null;

update public.posts p
set workspace_id = w.id
from public.workspaces w
where w.owner_user_id = p.user_id and w.is_personal = true and p.workspace_id is null;

update public.post_targets pt
set workspace_id = coalesce(
  p.workspace_id,
  (
    select w.id
    from public.workspaces w
    where w.owner_user_id = pt.user_id
      and w.is_personal = true
  )
)
from public.posts p
where p.id = pt.post_id
  and pt.workspace_id is null;

update public.caption_templates ct
set workspace_id = w.id
from public.workspaces w
where w.owner_user_id = ct.user_id and w.is_personal = true and ct.workspace_id is null;

update public.bulk_imports bi
set workspace_id = w.id
from public.workspaces w
where w.owner_user_id = bi.user_id and w.is_personal = true and bi.workspace_id is null;

update public.bulk_import_rows bir
set workspace_id = coalesce(
  bi.workspace_id,
  (
    select w.id
    from public.workspaces w
    where w.owner_user_id = bir.user_id
      and w.is_personal = true
  )
)
from public.bulk_imports bi
where bi.id = bir.import_id
  and bir.workspace_id is null;

update public.publish_logs pl
set workspace_id = coalesce(p.workspace_id, w.id)
from public.posts p
left join public.workspaces w on w.owner_user_id = p.user_id and w.is_personal = true
where p.id = pl.post_id and pl.workspace_id is null;

-- 10. Enforce workspace_id (after backfill)
alter table public.social_accounts alter column workspace_id set not null;
alter table public.media_assets alter column workspace_id set not null;
alter table public.posts alter column workspace_id set not null;
alter table public.post_targets alter column workspace_id set not null;
alter table public.caption_templates alter column workspace_id set not null;
alter table public.bulk_imports alter column workspace_id set not null;
alter table public.bulk_import_rows alter column workspace_id set not null;
alter table public.publish_logs alter column workspace_id set not null;

-- 11. Indexes for workspace scoping
create index if not exists social_accounts_workspace_idx on public.social_accounts (workspace_id, status, platform);
create index if not exists media_assets_workspace_idx on public.media_assets (workspace_id, status, created_at desc);
create index if not exists posts_workspace_cursor_idx on public.posts (workspace_id, scheduled_at desc, id desc);
create index if not exists post_targets_workspace_idx on public.post_targets (workspace_id, post_id);
create index if not exists caption_templates_workspace_idx on public.caption_templates (workspace_id, created_at desc);
create index if not exists bulk_imports_workspace_idx on public.bulk_imports (workspace_id, created_at desc);
create index if not exists bulk_import_rows_workspace_idx on public.bulk_import_rows (workspace_id, import_id);
create index if not exists publish_logs_workspace_idx on public.publish_logs (workspace_id, created_at desc);

-- 12. Helper functions
create or replace function public.is_workspace_member(p_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = p_workspace_id
      and wm.user_id = auth.uid()
      and wm.status = 'active'
  );
$$;

create or replace function public.workspace_role(p_workspace_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select wm.role
  from public.workspace_members wm
  where wm.workspace_id = p_workspace_id
    and wm.user_id = auth.uid()
    and wm.status = 'active'
  limit 1;
$$;

revoke all on function public.is_workspace_member(uuid) from public, anon, authenticated;
grant execute on function public.is_workspace_member(uuid) to authenticated;
revoke all on function public.workspace_role(uuid) from public, anon, authenticated;
grant execute on function public.workspace_role(uuid) to authenticated;

-- 13. RLS for workspace tables
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.workspace_invitations enable row level security;
alter table public.workspace_agent_tokens enable row level security;
alter table public.workspace_audit_logs enable row level security;

drop policy if exists "workspaces_select_member" on public.workspaces;
create policy "workspaces_select_member" on public.workspaces
  for select using (public.is_workspace_member(id));

drop policy if exists "workspaces_insert_owner" on public.workspaces;
create policy "workspaces_insert_owner" on public.workspaces
  for insert with check (owner_user_id = auth.uid());

drop policy if exists "workspaces_update_admin" on public.workspaces;
create policy "workspaces_update_admin" on public.workspaces
  for update using (public.workspace_role(id) in ('owner','admin'))
  with check (public.workspace_role(id) in ('owner','admin'));

drop policy if exists "workspace_members_select_member" on public.workspace_members;
create policy "workspace_members_select_member" on public.workspace_members
  for select using (public.is_workspace_member(workspace_id));

drop policy if exists "workspace_members_insert_admin" on public.workspace_members;
create policy "workspace_members_insert_admin" on public.workspace_members
  for insert with check (public.workspace_role(workspace_id) in ('owner','admin') or (user_id = auth.uid() and role = 'owner'));

drop policy if exists "workspace_members_update_admin" on public.workspace_members;
create policy "workspace_members_update_admin" on public.workspace_members
  for update using (public.workspace_role(workspace_id) in ('owner','admin'))
  with check (public.workspace_role(workspace_id) in ('owner','admin'));

drop policy if exists "workspace_members_delete_admin" on public.workspace_members;
create policy "workspace_members_delete_admin" on public.workspace_members
  for delete using (public.workspace_role(workspace_id) in ('owner','admin') or user_id = auth.uid());

drop policy if exists "workspace_invitations_select_member" on public.workspace_invitations;
create policy "workspace_invitations_select_member" on public.workspace_invitations
  for select using (public.is_workspace_member(workspace_id) or lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));

drop policy if exists "workspace_invitations_insert_admin" on public.workspace_invitations;
create policy "workspace_invitations_insert_admin" on public.workspace_invitations
  for insert with check (public.workspace_role(workspace_id) in ('owner','admin'));

drop policy if exists "workspace_invitations_update_admin_or_invitee" on public.workspace_invitations;
create policy "workspace_invitations_update_admin_or_invitee" on public.workspace_invitations
  for update using (
    public.workspace_role(workspace_id) in ('owner','admin')
    or lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  )
  with check (
    public.workspace_role(workspace_id) in ('owner','admin')
    or lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );

drop policy if exists "workspace_agent_tokens_select_member" on public.workspace_agent_tokens;
create policy "workspace_agent_tokens_select_member" on public.workspace_agent_tokens
  for select using (public.is_workspace_member(workspace_id));

drop policy if exists "workspace_agent_tokens_insert_admin" on public.workspace_agent_tokens;
create policy "workspace_agent_tokens_insert_admin" on public.workspace_agent_tokens
  for insert with check (public.workspace_role(workspace_id) in ('owner','admin'));

drop policy if exists "workspace_agent_tokens_update_admin" on public.workspace_agent_tokens;
create policy "workspace_agent_tokens_update_admin" on public.workspace_agent_tokens
  for update using (public.workspace_role(workspace_id) in ('owner','admin'))
  with check (public.workspace_role(workspace_id) in ('owner','admin'));

drop policy if exists "workspace_agent_tokens_delete_admin" on public.workspace_agent_tokens;
create policy "workspace_agent_tokens_delete_admin" on public.workspace_agent_tokens
  for delete using (public.workspace_role(workspace_id) in ('owner','admin'));

drop policy if exists "workspace_audit_logs_select_member" on public.workspace_audit_logs;
create policy "workspace_audit_logs_select_member" on public.workspace_audit_logs
  for select using (public.is_workspace_member(workspace_id));

drop policy if exists "workspace_audit_logs_insert_member" on public.workspace_audit_logs;
create policy "workspace_audit_logs_insert_member" on public.workspace_audit_logs
  for insert with check (public.is_workspace_member(workspace_id));

-- 14. Replace resource RLS with workspace-membership-based policies
-- social_accounts
drop policy if exists "social_accounts_select_own" on public.social_accounts;
drop policy if exists "social_accounts_delete_own" on public.social_accounts;
drop policy if exists "social_accounts_select_workspace" on public.social_accounts;
drop policy if exists "social_accounts_insert_workspace" on public.social_accounts;
drop policy if exists "social_accounts_update_workspace" on public.social_accounts;
drop policy if exists "social_accounts_delete_workspace" on public.social_accounts;
create policy "social_accounts_select_workspace" on public.social_accounts
  for select using (public.is_workspace_member(workspace_id));
create policy "social_accounts_insert_workspace" on public.social_accounts
  for insert with check (public.is_workspace_member(workspace_id));
create policy "social_accounts_update_workspace" on public.social_accounts
  for update using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
create policy "social_accounts_delete_workspace" on public.social_accounts
  for delete using (public.is_workspace_member(workspace_id));
revoke all on public.social_accounts from anon, authenticated;
grant select (
  id, user_id, workspace_id, platform, platform_account_id, account_name, avatar_url, status, token_expires_at, created_at, updated_at, pending_group_id
) on public.social_accounts to authenticated;
grant delete on public.social_accounts to authenticated;

-- media_assets
drop policy if exists "media_assets_own_all" on public.media_assets;
drop policy if exists "media_assets_workspace_all" on public.media_assets;
create policy "media_assets_workspace_all" on public.media_assets
  for all using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));

-- posts
drop policy if exists "posts_own_all" on public.posts;
drop policy if exists "posts_workspace_all" on public.posts;
create policy "posts_workspace_all" on public.posts
  for all using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));

-- post_targets
drop policy if exists "post_targets_own_all" on public.post_targets;
drop policy if exists "post_targets_workspace_all" on public.post_targets;
create policy "post_targets_workspace_all" on public.post_targets
  for all using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));

-- publish_logs (readable by workspace members)
drop policy if exists "publish_logs_select_own" on public.publish_logs;
drop policy if exists "publish_logs_select_workspace" on public.publish_logs;
create policy "publish_logs_select_workspace" on public.publish_logs
  for select using (public.is_workspace_member(workspace_id));

-- caption_templates
drop policy if exists "caption_templates_select_own" on public.caption_templates;
drop policy if exists "caption_templates_insert_own" on public.caption_templates;
drop policy if exists "caption_templates_update_own" on public.caption_templates;
drop policy if exists "caption_templates_delete_own" on public.caption_templates;
drop policy if exists "caption_templates_workspace_select" on public.caption_templates;
drop policy if exists "caption_templates_workspace_insert" on public.caption_templates;
drop policy if exists "caption_templates_workspace_update" on public.caption_templates;
drop policy if exists "caption_templates_workspace_delete" on public.caption_templates;
create policy "caption_templates_workspace_select" on public.caption_templates for select using (public.is_workspace_member(workspace_id));
create policy "caption_templates_workspace_insert" on public.caption_templates for insert with check (public.is_workspace_member(workspace_id));
create policy "caption_templates_workspace_update" on public.caption_templates for update using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));
create policy "caption_templates_workspace_delete" on public.caption_templates for delete using (public.is_workspace_member(workspace_id));

-- bulk imports
drop policy if exists "bulk_imports_select_own" on public.bulk_imports;
drop policy if exists "bulk_imports_insert_own" on public.bulk_imports;
drop policy if exists "bulk_imports_update_own" on public.bulk_imports;
drop policy if exists "bulk_imports_workspace_select" on public.bulk_imports;
drop policy if exists "bulk_imports_workspace_insert" on public.bulk_imports;
drop policy if exists "bulk_imports_workspace_update" on public.bulk_imports;
create policy "bulk_imports_workspace_select" on public.bulk_imports for select using (public.is_workspace_member(workspace_id));
create policy "bulk_imports_workspace_insert" on public.bulk_imports for insert with check (public.is_workspace_member(workspace_id));
create policy "bulk_imports_workspace_update" on public.bulk_imports for update using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));

drop policy if exists "bulk_import_rows_select_own" on public.bulk_import_rows;
drop policy if exists "bulk_import_rows_insert_own" on public.bulk_import_rows;
drop policy if exists "bulk_import_rows_update_own" on public.bulk_import_rows;
drop policy if exists "bulk_import_rows_workspace_select" on public.bulk_import_rows;
drop policy if exists "bulk_import_rows_workspace_insert" on public.bulk_import_rows;
drop policy if exists "bulk_import_rows_workspace_update" on public.bulk_import_rows;
create policy "bulk_import_rows_workspace_select" on public.bulk_import_rows for select using (public.is_workspace_member(workspace_id));
create policy "bulk_import_rows_workspace_insert" on public.bulk_import_rows for insert with check (public.is_workspace_member(workspace_id));
create policy "bulk_import_rows_workspace_update" on public.bulk_import_rows for update using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id));

-- 15. Grants
grant select, insert, update, delete on public.workspaces to authenticated;
grant select, insert, update, delete on public.workspace_members to authenticated;
grant select, insert, update, delete on public.workspace_invitations to authenticated;
grant select, insert, update, delete on public.workspace_agent_tokens to authenticated;
grant select, insert on public.workspace_audit_logs to authenticated;

grant all on public.workspaces to service_role;
grant all on public.workspace_members to service_role;
grant all on public.workspace_invitations to service_role;
grant all on public.workspace_agent_tokens to service_role;
grant all on public.workspace_audit_logs to service_role;

-- Keep authenticated able to read token metadata columns only via select policy/table grant;
-- token_hash is stored but never returned by API. (No column-level revoke here to keep migration simple;
-- API must not select token_hash.)

-- 16. Update handle_new_user to also provision personal workspace for new signups
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_workspace_id uuid;
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    coalesce(new.email, ''),
    new.raw_user_meta_data ->> 'full_name'
  )
  on conflict (id) do nothing;

  insert into public.workspaces (name, slug, owner_user_id, is_personal)
  values (
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), split_part(coalesce(new.email, 'workspace'), '@', 1), 'Personal Workspace'),
    'personal-' || replace(new.id::text, '-', ''),
    new.id,
    true
  )
  on conflict do nothing
  returning id into v_workspace_id;

  if v_workspace_id is null then
    select id into v_workspace_id from public.workspaces where owner_user_id = new.id and is_personal = true limit 1;
  end if;

  if v_workspace_id is not null then
    insert into public.workspace_members (workspace_id, user_id, role, status)
    values (v_workspace_id, new.id, 'owner', 'active')
    on conflict (workspace_id, user_id) do nothing;

    update public.profiles set active_workspace_id = v_workspace_id where id = new.id and active_workspace_id is null;
  end if;

  return new;
end;
$$;

-- 17. Bulk imports unique key changes (workspace-scoped idempotency)
-- Keep old unique (user_id, idempotency_key) for safety; add workspace-scoped unique.
create unique index if not exists bulk_imports_workspace_idem_unique
  on public.bulk_imports (workspace_id, idempotency_key);
