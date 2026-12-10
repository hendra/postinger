-- Repair databases where migration 0024 was already recorded before its
-- workspace_daily_post_usage.created_at prerequisite was added.
-- Existing rows receive the upgrade timestamp because their creation time is
-- not available in the historical schema. New rows use the actual insert time.
alter table public.workspace_daily_post_usage
  add column if not exists created_at timestamptz not null default now();
