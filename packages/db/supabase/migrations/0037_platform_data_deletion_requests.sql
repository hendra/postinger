create table if not exists public.platform_data_deletion_requests (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  provider_user_id text not null,
  request_type text not null check (request_type in ('deauthorization', 'data_deletion')),
  confirmation_code text not null unique,
  status text not null check (status in ('pending', 'processing', 'completed', 'failed')),
  request_hash text not null,
  affected_social_account_ids uuid[] not null default '{}',
  error_message text,
  requested_at timestamptz not null default now(),
  processed_at timestamptz,
  completed_at timestamptz,
  failed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists platform_data_deletion_requests_provider_user_idx
  on public.platform_data_deletion_requests (provider, provider_user_id, created_at desc);

create index if not exists platform_data_deletion_requests_status_idx
  on public.platform_data_deletion_requests (status, created_at desc);

alter table public.platform_data_deletion_requests enable row level security;
