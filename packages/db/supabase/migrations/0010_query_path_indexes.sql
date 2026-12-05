-- Forward index hardening for real API/admin/cron query paths.
-- Additive only (safe on existing DBs).

-- Admin logs: newest-first bounded reads.
create index if not exists idx_publish_logs_created_at
  on public.publish_logs (created_at desc);
create index if not exists idx_email_logs_created_at
  on public.email_logs (created_at desc);

-- Publisher claim: pending due targets and stale processing leases.
create index if not exists idx_post_targets_pending_retry
  on public.post_targets (next_retry_at)
  where status = 'pending';
create index if not exists idx_post_targets_processing_locked
  on public.post_targets (locked_at)
  where status = 'processing';

-- Media library: user-owned newest-first list (status != deleted filtered in query).
create index if not exists idx_media_assets_user_created_at
  on public.media_assets (user_id, created_at desc);
