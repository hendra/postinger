alter table public.social_accounts
  add column if not exists last_auth_verified_at timestamptz,
  add column if not exists auth_verification_next_at timestamptz,
  add column if not exists auth_verification_fail_count integer not null default 0,
  add column if not exists revoked_at timestamptz,
  add column if not exists revocation_source text,
  add column if not exists deletion_deadline_at timestamptz,
  add column if not exists deletion_completed_at timestamptz;

create index if not exists social_accounts_youtube_auth_verification_idx
  on public.social_accounts (platform, status, auth_verification_next_at)
  where platform = 'youtube';

alter table public.platform_data_deletion_requests
  add column if not exists social_account_id uuid references public.social_accounts(id) on delete set null,
  add column if not exists revocation_source text,
  add column if not exists deadline_at timestamptz,
  add column if not exists last_verified_at timestamptz,
  add column if not exists retry_count integer not null default 0,
  add column if not exists next_retry_at timestamptz,
  add column if not exists details jsonb not null default '{}'::jsonb;

create index if not exists platform_data_deletion_requests_deadline_idx
  on public.platform_data_deletion_requests (status, deadline_at)
  where status in ('pending', 'processing', 'failed');
