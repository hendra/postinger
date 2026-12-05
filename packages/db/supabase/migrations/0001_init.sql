-- Postinger.id Initial Monorepo Schema (Phase 1)
-- 8 core tables + indexes + RLS + RPCs (claim_due_posts, get_admin_stats)

create extension if not exists pgcrypto;

-- 1. profiles
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text,
  role text not null default 'user' check (role in ('user', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    coalesce(new.email, ''),
    new.raw_user_meta_data ->> 'full_name'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 2. social_accounts
create table if not exists public.social_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  platform text not null check (platform in ('youtube', 'instagram', 'facebook', 'tiktok')),
  platform_account_id text not null,
  account_name text not null,
  avatar_url text,
  status text not null default 'connected' check (status in ('connected', 'expired', 'revoked', 'error')),
  encrypted_access_token text not null,
  encrypted_refresh_token text,
  token_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, platform, platform_account_id)
);

-- 3. media_assets
create table if not exists public.media_assets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  object_key text not null unique,
  content_type text not null,
  size_bytes bigint not null check (size_bytes > 0),
  status text not null default 'pending' check (status in ('pending', 'uploaded', 'deleted')),
  created_at timestamptz not null default now()
);

-- 4. posts
create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  caption text not null default '',
  media_asset_ids uuid[] not null default '{}',
  scheduled_at timestamptz not null,
  status text not null default 'scheduled' check (
    status in ('scheduled', 'processing', 'published', 'partial_failed', 'failed', 'cancelled')
  ),
  locked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 5. post_targets
create table if not exists public.post_targets (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  social_account_id uuid not null references public.social_accounts(id) on delete cascade,
  platform text not null check (platform in ('youtube', 'instagram', 'facebook', 'tiktok')),
  status text not null default 'pending' check (
    status in ('pending', 'processing', 'published', 'failed', 'cancelled')
  ),
  attempts int not null default 0,
  next_retry_at timestamptz,
  external_post_id text,
  last_error text,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 6. publish_logs
create table if not exists public.publish_logs (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  post_target_id uuid not null references public.post_targets(id) on delete cascade,
  platform text not null,
  status text not null check (status in ('success', 'failed')),
  attempt int not null,
  response_code int,
  error_message text,
  created_at timestamptz not null default now()
);

-- 7. email_logs
create table if not exists public.email_logs (
  id uuid primary key default gen_random_uuid(),
  recipient text not null,
  template_name text not null,
  subject text not null,
  status text not null check (status in ('sent', 'failed')),
  provider_message_id text,
  error_message text,
  created_at timestamptz not null default now()
);

-- 8. newsletter_subscribers
create table if not exists public.newsletter_subscribers (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  source text not null default 'website',
  status text not null default 'subscribed' check (status in ('subscribed', 'unsubscribed')),
  created_at timestamptz not null default now()
);

-- Indexes
create index if not exists idx_posts_due
  on public.posts (scheduled_at, id)
  where status = 'scheduled';

create index if not exists idx_posts_user_cursor
  on public.posts (user_id, scheduled_at desc, id desc);

create index if not exists idx_social_accounts_user_id
  on public.social_accounts (user_id);

create index if not exists idx_media_assets_user_id
  on public.media_assets (user_id);

create index if not exists idx_post_targets_post_id
  on public.post_targets (post_id);

create index if not exists idx_post_targets_user_id
  on public.post_targets (user_id);

create index if not exists idx_post_targets_social_account_id
  on public.post_targets (social_account_id);

create index if not exists idx_post_targets_retry
  on public.post_targets (next_retry_at)
  where status = 'pending' and next_retry_at is not null;

create index if not exists idx_publish_logs_post_id
  on public.publish_logs (post_id);

create index if not exists idx_publish_logs_post_target_id
  on public.publish_logs (post_target_id);

-- Row Level Security (RLS)
alter table public.profiles enable row level security;
alter table public.social_accounts enable row level security;
alter table public.media_assets enable row level security;
alter table public.posts enable row level security;
alter table public.post_targets enable row level security;
alter table public.publish_logs enable row level security;
alter table public.email_logs enable row level security;
alter table public.newsletter_subscribers enable row level security;

-- Policies are dropped first so this migration is safe to apply to a project
-- whose canonical schema exists but whose migration history predates it (the
-- legacy deploy flow pushed an older, non-canonical migration set).
drop policy if exists "profiles_select_own" on public.profiles;
drop policy if exists "profiles_update_own" on public.profiles;
drop policy if exists "social_accounts_select_own" on public.social_accounts;
drop policy if exists "social_accounts_delete_own" on public.social_accounts;
drop policy if exists "media_assets_own_all" on public.media_assets;
drop policy if exists "posts_own_all" on public.posts;
drop policy if exists "post_targets_own_all" on public.post_targets;
drop policy if exists "publish_logs_select_own" on public.publish_logs;

create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = id);

create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

revoke update on public.profiles from anon, authenticated;
grant update (full_name, updated_at) on public.profiles to authenticated;

create policy "social_accounts_select_own" on public.social_accounts
  for select using (auth.uid() = user_id);

create policy "social_accounts_delete_own" on public.social_accounts
  for delete using (auth.uid() = user_id);

revoke all on public.social_accounts from anon, authenticated;
grant select (
  id,
  user_id,
  platform,
  platform_account_id,
  account_name,
  avatar_url,
  status,
  token_expires_at,
  created_at,
  updated_at
) on public.social_accounts to authenticated;
grant delete on public.social_accounts to authenticated;

create policy "media_assets_own_all" on public.media_assets
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "posts_own_all" on public.posts
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "post_targets_own_all" on public.post_targets
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "publish_logs_select_own" on public.publish_logs
  for select using (
    exists (
      select 1 from public.posts
      where posts.id = publish_logs.post_id
        and posts.user_id = auth.uid()
    )
  );

-- RPC: Atomically claim due scheduled posts for publishing
create or replace function public.claim_due_posts(p_limit int default 10)
returns setof public.posts
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with due as (
    select id
    from public.posts
    where status = 'scheduled'
      and scheduled_at <= now()
    order by scheduled_at asc, id asc
    limit greatest(1, least(coalesce(p_limit, 10), 100))
    for update skip locked
  )
  update public.posts p
  set status = 'processing',
      locked_at = now(),
      updated_at = now()
  from due
  where p.id = due.id
  returning p.*;
end;
$$;

revoke all on function public.claim_due_posts(int) from public, anon, authenticated;
grant execute on function public.claim_due_posts(int) to service_role;

-- RPC: Aggregate platform stats for admin dashboard
create or replace function public.get_admin_stats()
returns jsonb
language sql
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'total_users', (select count(*) from public.profiles),
    'total_posts', (select count(*) from public.posts),
    'scheduled_posts', (select count(*) from public.posts where status = 'scheduled'),
    'published_posts', (select count(*) from public.posts where status = 'published'),
    'failed_posts', (select count(*) from public.posts where status in ('failed', 'partial_failed')),
    'total_social_accounts', (select count(*) from public.social_accounts),
    'total_subscribers', (select count(*) from public.newsletter_subscribers where status = 'subscribed'),
    'emails_sent_30d', (select count(*) from public.email_logs where status = 'sent' and created_at >= now() - interval '30 days')
  );
$$;

revoke all on function public.get_admin_stats() from public, anon, authenticated;
grant execute on function public.get_admin_stats() to service_role;
