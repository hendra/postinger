-- Workspace REST API: 'publish' token scope, rate limits, and idempotency keys.
-- Forward-only.

-- 1. Allow 'publish' scope on workspace_agent_tokens
alter table public.workspace_agent_tokens
  drop constraint if exists workspace_agent_tokens_scopes_valid;

alter table public.workspace_agent_tokens
  add constraint workspace_agent_tokens_scopes_valid check (
    cardinality(scopes) > 0
    and scopes <@ array['read', 'draft', 'schedule', 'publish']::text[]
  );

-- 2. API rate limits (fixed UTC window counters)
create table if not exists public.api_rate_limits (
  rate_key text not null,
  window_start timestamptz not null,
  request_count integer not null default 1,
  primary key (rate_key, window_start)
);

create index if not exists api_rate_limits_window_start_idx
  on public.api_rate_limits (window_start);

alter table public.api_rate_limits enable row level security;
revoke all on public.api_rate_limits from public, anon, authenticated;
grant all on public.api_rate_limits to service_role;

create or replace function public.increment_api_rate_limit(
  p_rate_key text,
  p_limit integer,
  p_window_seconds integer
)
returns table (
  allowed boolean,
  current_count integer,
  remaining integer,
  reset_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_window_start timestamptz;
  v_reset_at timestamptz;
  v_count integer;
begin
  v_window_start := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_reset_at := v_window_start + make_interval(secs => p_window_seconds);

  insert into public.api_rate_limits (rate_key, window_start, request_count)
  values (p_rate_key, v_window_start, 1)
  on conflict (rate_key, window_start)
  do update set request_count = api_rate_limits.request_count + 1
  returning api_rate_limits.request_count into v_count;

  allowed := v_count <= p_limit;
  current_count := v_count;
  remaining := greatest(0, p_limit - v_count);
  reset_at := v_reset_at;
  return next;
end;
$$;

revoke all on function public.increment_api_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.increment_api_rate_limit(text, integer, integer) to service_role;

-- 3. API idempotency keys
create table if not exists public.api_idempotency_keys (
  id uuid primary key default gen_random_uuid(),
  token_id uuid not null references public.workspace_agent_tokens(id) on delete cascade,
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 255),
  request_hash text not null,
  status text not null check (status in ('in_progress', 'completed')),
  response_status integer,
  response_body jsonb,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  unique (token_id, idempotency_key)
);

create index if not exists api_idempotency_keys_expires_at_idx
  on public.api_idempotency_keys (expires_at);

alter table public.api_idempotency_keys enable row level security;
revoke all on public.api_idempotency_keys from public, anon, authenticated;
grant all on public.api_idempotency_keys to service_role;

create or replace function public.acquire_idempotency_key(
  p_token_id uuid,
  p_key text,
  p_request_hash text,
  p_ttl_seconds integer
)
returns table (
  state text,
  response_status integer,
  response_body jsonb
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inserted_id uuid;
  v_request_hash text;
  v_status text;
  v_response_status integer;
  v_response_body jsonb;
begin
  delete from public.api_idempotency_keys
  where token_id = p_token_id
    and idempotency_key = p_key
    and expires_at <= now();

  insert into public.api_idempotency_keys (
    token_id,
    idempotency_key,
    request_hash,
    status,
    expires_at
  )
  values (
    p_token_id,
    p_key,
    p_request_hash,
    'in_progress',
    now() + make_interval(secs => p_ttl_seconds)
  )
  on conflict (token_id, idempotency_key) do nothing
  returning id into v_inserted_id;

  if v_inserted_id is not null then
    state := 'acquired';
    response_status := null;
    response_body := null;
    return next;
    return;
  end if;

  select k.request_hash, k.status, k.response_status, k.response_body
  into v_request_hash, v_status, v_response_status, v_response_body
  from public.api_idempotency_keys k
  where k.token_id = p_token_id
    and k.idempotency_key = p_key;

  if not found then
    state := 'in_progress';
    response_status := null;
    response_body := null;
    return next;
    return;
  end if;

  if v_request_hash <> p_request_hash then
    state := 'mismatch';
    response_status := null;
    response_body := null;
  elsif v_status = 'in_progress' then
    state := 'in_progress';
    response_status := null;
    response_body := null;
  else
    state := 'completed';
    response_status := v_response_status;
    response_body := v_response_body;
  end if;

  return next;
end;
$$;

revoke all on function public.acquire_idempotency_key(uuid, text, text, integer) from public, anon, authenticated;
grant execute on function public.acquire_idempotency_key(uuid, text, text, integer) to service_role;
