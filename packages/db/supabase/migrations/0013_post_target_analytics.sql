create table if not exists public.post_target_analytics (
  post_target_id uuid primary key references public.post_targets(id) on delete cascade,
  post_id uuid not null references public.posts(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  social_account_id uuid not null references public.social_accounts(id) on delete cascade,
  platform text not null check (platform in ('youtube', 'instagram', 'facebook', 'tiktok', 'threads', 'pinterest')),
  views bigint,
  impressions bigint,
  reach bigint,
  likes bigint,
  comments bigint,
  shares bigint,
  saves bigint,
  raw_metrics jsonb not null default '{}'::jsonb,
  sync_status text not null default 'pending' check (sync_status in ('ok', 'pending', 'permission_required', 'unavailable', 'error')),
  last_error text,
  fetched_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_post_target_analytics_workspace_fetched
  on public.post_target_analytics (workspace_id, fetched_at desc);
create index if not exists idx_post_target_analytics_post_id
  on public.post_target_analytics (post_id);

alter table public.post_target_analytics enable row level security;
drop policy if exists post_target_analytics_select_workspace on public.post_target_analytics;
create policy post_target_analytics_select_workspace on public.post_target_analytics
  for select using (public.is_workspace_member(workspace_id));

grant select on public.post_target_analytics to authenticated;
grant all on public.post_target_analytics to service_role;
