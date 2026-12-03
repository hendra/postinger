-- Postinger.id Task 3: Social publishing
-- Columns, status checks, indexes, and RPCs (claim_due_targets, finalize_post)

-- 1. social_accounts: pending candidates, nullable tokens, status 'pending'
alter table public.social_accounts
  drop constraint if exists social_accounts_status_check;
alter table public.social_accounts
  add constraint social_accounts_status_check
  check (status in ('connected', 'expired', 'revoked', 'error', 'pending'));

alter table public.social_accounts
  add column if not exists pending_group_id uuid;

grant select (pending_group_id) on public.social_accounts to authenticated;

alter table public.social_accounts
  alter column encrypted_access_token drop not null;

create index if not exists idx_social_accounts_pending_group
  on public.social_accounts (pending_group_id)
  where status = 'pending';

create index if not exists idx_social_accounts_user_status
  on public.social_accounts (user_id, status, platform);

-- 2. media_assets: 'uploaded' is replaced by 'attached'
update public.media_assets set status = 'pending' where status = 'uploaded';

alter table public.media_assets
  drop constraint if exists media_assets_status_check;
alter table public.media_assets
  add constraint media_assets_status_check
  check (status in ('pending', 'attached', 'deleted'));

alter table public.media_assets
  add column if not exists attached_post_id uuid
  references public.posts(id) on delete set null;

create index if not exists idx_media_assets_status_created
  on public.media_assets (status, created_at);

create unique index if not exists idx_media_assets_attached_post
  on public.media_assets (attached_post_id)
  where attached_post_id is not null;

-- 3. post_targets: per-target options and lease timestamp
alter table public.post_targets
  add column if not exists platform_options jsonb not null default '{}';

alter table public.post_targets
  add column if not exists locked_at timestamptz;

create index if not exists idx_post_targets_claim
  on public.post_targets (status, next_retry_at, locked_at);

-- 4. posts: terminal-state and failure-email markers
alter table public.posts
  add column if not exists finalized_at timestamptz;

alter table public.posts
  add column if not exists failure_notified_at timestamptz;

-- 5. publish_logs: quota deferrals are logged separately from failures
alter table public.publish_logs
  drop constraint if exists publish_logs_status_check;
alter table public.publish_logs
  add constraint publish_logs_status_check
  check (status in ('success', 'failed', 'deferred'));

-- RPC: Atomically claim due pending targets and stale processing leases
create or replace function public.claim_due_targets(p_limit int default 20)
returns setof public.post_targets
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with due as (
    select t.id
    from public.post_targets t
    join public.posts p on p.id = t.post_id
    where (
      (
        t.status = 'pending'
        and p.status in ('scheduled', 'processing')
        and p.scheduled_at <= now()
        and (t.next_retry_at is null or t.next_retry_at <= now())
      )
      or (
        t.status = 'processing'
        and t.locked_at < now() - interval '20 minutes'
      )
    )
    order by coalesce(t.next_retry_at, p.scheduled_at), t.id
    limit greatest(1, least(coalesce(p_limit, 20), 20))
    for update of t skip locked
  ),
  claimed as (
    update public.post_targets t
    set status = 'processing',
        locked_at = now(),
        updated_at = now()
    from due
    where t.id = due.id
    returning t.*
  ),
  touched as (
    select distinct post_id from claimed
  ),
  bumped as (
    update public.posts p
    set status = 'processing',
        locked_at = now(),
        updated_at = now()
    from touched
    where p.id = touched.post_id
      and p.status = 'scheduled'
    returning p.id
  )
  select * from claimed;
end;
$$;

revoke all on function public.claim_due_targets(int) from public, anon, authenticated;
grant execute on function public.claim_due_targets(int) to service_role;

-- RPC: Recompute a post's terminal status from its targets
create or replace function public.finalize_post(p_post_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_post public.posts%rowtype;
  v_status text;
  v_total int;
  v_published int;
  v_open int;
  v_terminal boolean;
  v_transitioned boolean;
begin
  select * into v_post
  from public.posts
  where id = p_post_id
  for update;

  if not found then
    raise exception 'post not found: %', p_post_id using errcode = 'P0002';
  end if;

  if v_post.status = 'cancelled' then
    v_status := 'cancelled';
  else
    select
      count(*),
      count(*) filter (where status = 'published'),
      count(*) filter (where status in ('pending', 'processing'))
    into v_total, v_published, v_open
    from public.post_targets
    where post_id = p_post_id;

    if v_open > 0 then
      v_status := 'processing';
    elsif v_total > 0 and v_published = v_total then
      v_status := 'published';
    elsif v_published > 0 then
      v_status := 'partial_failed';
    else
      v_status := 'failed';
    end if;
  end if;

  v_terminal := v_status in ('published', 'partial_failed', 'failed', 'cancelled');
  v_transitioned := v_terminal and v_post.status <> v_status;

  if v_transitioned then
    update public.posts
    set status = v_status,
        finalized_at = now(),
        updated_at = now()
    where id = p_post_id;
  elsif v_post.status <> v_status then
    update public.posts
    set status = v_status,
        updated_at = now()
    where id = p_post_id;
  end if;

  return jsonb_build_object(
    'status', v_status,
    'terminal', v_terminal,
    'transitioned', v_transitioned,
    'media_asset_ids', to_jsonb(v_post.media_asset_ids)
  );
end;
$$;

revoke all on function public.finalize_post(uuid) from public, anon, authenticated;
grant execute on function public.finalize_post(uuid) to service_role;
