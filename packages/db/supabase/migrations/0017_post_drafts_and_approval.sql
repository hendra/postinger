-- Post Draft & Team Approval schema (forward-only).
-- Extends posts.status with 'draft' and 'pending_approval', makes scheduled_at nullable
-- outside active publishing states, adds draft platform_options and approval metadata,
-- adds cursor-sort index, and updates get_admin_stats().

-- 1. Extend posts.status check constraint
alter table public.posts
  drop constraint if exists posts_status_check;

alter table public.posts
  add constraint posts_status_check
  check (
    status in (
      'draft',
      'pending_approval',
      'scheduled',
      'processing',
      'published',
      'partial_failed',
      'failed',
      'cancelled'
    )
  );

-- 2. Allow nullable scheduled_at for draft/pending_approval/terminal posts,
--    while requiring scheduled_at for scheduled/processing posts.
alter table public.posts
  alter column scheduled_at drop not null;

alter table public.posts
  drop constraint if exists posts_scheduled_at_required_for_active;

alter table public.posts
  add constraint posts_scheduled_at_required_for_active
  check (status not in ('scheduled', 'processing') or scheduled_at is not null);

-- 3. Add draft platform options and approval/review metadata columns
alter table public.posts
  add column if not exists platform_options jsonb not null default '{}'::jsonb;

alter table public.posts
  add column if not exists submitted_by uuid references public.profiles(id) on delete set null;

alter table public.posts
  add column if not exists submitted_at timestamptz;

alter table public.posts
  add column if not exists reviewed_by uuid references public.profiles(id) on delete set null;

alter table public.posts
  add column if not exists reviewed_at timestamptz;

alter table public.posts
  add column if not exists rejection_reason text;

-- 4. Index for workspace status filtering and COALESCE(scheduled_at, updated_at) cursor sorting
create index if not exists posts_workspace_status_sort_idx
  on public.posts (workspace_id, status, coalesce(scheduled_at, updated_at) desc, id desc);

-- 5. Update get_admin_stats() to include draft_posts and pending_approval_posts
create or replace function public.get_admin_stats()
returns jsonb
language sql
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'total_users', (select count(*) from public.profiles),
    'total_posts', (select count(*) from public.posts),
    'draft_posts', (select count(*) from public.posts where status = 'draft'),
    'pending_approval_posts', (select count(*) from public.posts where status = 'pending_approval'),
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
