-- Admin visibility RPCs and supporting indexes for publisher health & server-side post filtering.
-- Additive and forward-only.

create index if not exists idx_post_targets_status_locked_at
  on public.post_targets (status, locked_at);

create index if not exists idx_post_targets_platform_post_id
  on public.post_targets (platform, post_id);

create index if not exists idx_publish_logs_created_at_desc
  on public.publish_logs (created_at desc);

create or replace function public.get_admin_publisher_health()
returns jsonb
language sql
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'pending_due_targets', (
      select count(*)::int
      from public.post_targets
      where status = 'pending'
        and next_retry_at <= now()
    ),
    'stale_processing_targets', (
      select count(*)::int
      from public.post_targets
      where status = 'processing'
        and locked_at < now() - interval '20 minutes'
    ),
    'failed_targets', (
      select count(*)::int
      from public.post_targets
      where status = 'failed'
    ),
    'published_24h', (
      select count(*)::int
      from public.publish_logs
      where status = 'success'
        and created_at >= now() - interval '24 hours'
    ),
    'failed_24h', (
      select count(*)::int
      from public.publish_logs
      where status = 'failed'
        and created_at >= now() - interval '24 hours'
    ),
    'failed_by_platform', coalesce(
      (
        select jsonb_object_agg(platform, cnt)
        from (
          select platform, count(*)::int as cnt
          from public.post_targets
          where status = 'failed'
          group by platform
        ) t
      ),
      '{}'::jsonb
    )
  );
$$;

revoke all on function public.get_admin_publisher_health() from public, anon, authenticated;
grant execute on function public.get_admin_publisher_health() to service_role;

create or replace function public.admin_list_post_ids(
  p_status text default null,
  p_platform text default null,
  p_user_id uuid default null,
  p_limit int default 50,
  p_offset int default 0
)
returns table (
  post_id uuid,
  total_count bigint
)
language sql
security definer
set search_path = public
as $$
  with filtered as (
    select p.id, p.created_at
    from public.posts p
    where (p_status is null or p.status = p_status)
      and (p_user_id is null or p.user_id = p_user_id)
      and (
        p_platform is null
        or exists (
          select 1
          from public.post_targets pt
          where pt.post_id = p.id
            and pt.platform = p_platform
        )
      )
  ),
  counted as (
    select count(*)::bigint as total_count
    from filtered
  ),
  paged as (
    select f.id as post_id
    from filtered f
    order by f.created_at desc
    limit greatest(1, least(coalesce(p_limit, 50), 100))
    offset greatest(0, coalesce(p_offset, 0))
  )
  select
    p.post_id,
    c.total_count
  from counted c
  left join paged p on true;
$$;

revoke all on function public.admin_list_post_ids(text, text, uuid, int, int) from public, anon, authenticated;
grant execute on function public.admin_list_post_ids(text, text, uuid, int, int) to service_role;
