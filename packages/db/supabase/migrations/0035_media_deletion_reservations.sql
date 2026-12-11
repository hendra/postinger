-- Keep media quota reserved while an object deletion is in progress. If the
-- storage provider is unavailable, the reservation remains retryable.
alter table public.media_assets
  drop constraint if exists media_assets_status_check;

alter table public.media_assets
  add constraint media_assets_status_check
  check (status in ('pending', 'attached', 'deleting', 'deleted'));
