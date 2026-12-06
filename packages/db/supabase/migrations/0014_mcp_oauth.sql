-- MCP OAuth 2.1 tables (clients, authorization codes, grants, tokens) and audit log grant reference.
-- Forward-only.

-- 1. Registered OAuth 2.1 / DCR clients
create table if not exists public.mcp_oauth_clients (
  id uuid primary key default gen_random_uuid(),
  client_id text not null unique,
  client_secret_hash text,
  client_name text not null,
  redirect_uris text[] not null,
  token_endpoint_auth_method text not null check (token_endpoint_auth_method in ('none', 'client_secret_post')),
  grant_types text[] not null,
  response_types text[] not null,
  scope text,
  unused_expires_at timestamptz,
  created_at timestamptz not null default now(),
  constraint mcp_oauth_clients_name_length check (char_length(trim(client_name)) between 1 and 120),
  constraint mcp_oauth_clients_redirect_uris_nonempty check (cardinality(redirect_uris) > 0)
);

create index if not exists mcp_oauth_clients_unused_expires_idx
  on public.mcp_oauth_clients (unused_expires_at);

-- 2. Single-use authorization codes (PKCE S256)
create table if not exists public.mcp_oauth_codes (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique,
  client_id text not null references public.mcp_oauth_clients(client_id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  scopes text[] not null,
  redirect_uri text not null,
  code_challenge text not null,
  resource text,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  constraint mcp_oauth_codes_scopes_valid check (
    cardinality(scopes) > 0
    and scopes <@ array['read', 'draft', 'schedule']::text[]
  )
);

create index if not exists mcp_oauth_codes_expires_idx
  on public.mcp_oauth_codes (expires_at);

-- 3. Approved workspace OAuth grants
create table if not exists public.mcp_oauth_grants (
  id uuid primary key default gen_random_uuid(),
  client_id text not null references public.mcp_oauth_clients(client_id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  scopes text[] not null,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  constraint mcp_oauth_grants_scopes_valid check (
    cardinality(scopes) > 0
    and scopes <@ array['read', 'draft', 'schedule']::text[]
  )
);

create index if not exists mcp_oauth_grants_workspace_revoked_idx
  on public.mcp_oauth_grants (workspace_id, revoked_at);

-- 4. Issued access & rotating refresh tokens (SHA-256 hashes only)
create table if not exists public.mcp_oauth_tokens (
  id uuid primary key default gen_random_uuid(),
  grant_id uuid not null references public.mcp_oauth_grants(id) on delete cascade,
  access_token_hash text not null unique,
  refresh_token_hash text not null unique,
  access_expires_at timestamptz not null,
  refresh_expires_at timestamptz not null,
  rotated_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists mcp_oauth_tokens_grant_idx
  on public.mcp_oauth_tokens (grant_id);

-- 5. Audit log reference for OAuth-authenticated MCP calls & events
alter table public.workspace_audit_logs
  add column if not exists oauth_grant_id uuid references public.mcp_oauth_grants(id) on delete set null;

create index if not exists workspace_audit_logs_oauth_grant_idx
  on public.workspace_audit_logs (oauth_grant_id, created_at desc);

-- 6. RLS & Grants (service_role only; no permissive anon/authenticated policies)
alter table public.mcp_oauth_clients enable row level security;
alter table public.mcp_oauth_codes enable row level security;
alter table public.mcp_oauth_grants enable row level security;
alter table public.mcp_oauth_tokens enable row level security;

revoke all on public.mcp_oauth_clients from public, anon, authenticated;
revoke all on public.mcp_oauth_codes from public, anon, authenticated;
revoke all on public.mcp_oauth_grants from public, anon, authenticated;
revoke all on public.mcp_oauth_tokens from public, anon, authenticated;

grant all on public.mcp_oauth_clients to service_role;
grant all on public.mcp_oauth_codes to service_role;
grant all on public.mcp_oauth_grants to service_role;
grant all on public.mcp_oauth_tokens to service_role;
