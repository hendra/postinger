-- Add Threads and Pinterest as supported platforms (forward-only).
-- Extends platform check constraints; keeps existing rows/behavior unchanged.

alter table public.social_accounts
  drop constraint if exists social_accounts_platform_check;
alter table public.social_accounts
  add constraint social_accounts_platform_check
  check (platform in ('youtube', 'instagram', 'facebook', 'tiktok', 'threads', 'pinterest'));

alter table public.post_targets
  drop constraint if exists post_targets_platform_check;
alter table public.post_targets
  add constraint post_targets_platform_check
  check (platform in ('youtube', 'instagram', 'facebook', 'tiktok', 'threads', 'pinterest'));
