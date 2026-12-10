-- Atomic N-slot daily publication reservation (per target/publication).
-- Forward-only. Keeps legacy +1 RPCs for backward compatibility.

create or replace function public.reserve_workspace_daily_publications(
  p_workspace_id uuid,
  p_usage_date date,
  p_limit int,
  p_amount int default 1
)
returns table (allowed boolean, current_count int)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
  v_amount int := greatest(1, coalesce(p_amount, 1));
begin
  perform pg_advisory_xact_lock(hashtext(p_workspace_id::text), hashtext(p_usage_date::text));

  insert into public.workspace_daily_post_usage (workspace_id, usage_date, post_count)
  values (p_workspace_id, p_usage_date, 0)
  on conflict (workspace_id, usage_date) do nothing;

  select post_count into v_count
  from public.workspace_daily_post_usage
  where workspace_id = p_workspace_id and usage_date = p_usage_date
  for update;

  if v_count + v_amount > p_limit then
    return query select false, v_count;
    return;
  end if;

  update public.workspace_daily_post_usage
  set post_count = v_count + v_amount,
      updated_at = now()
  where workspace_id = p_workspace_id and usage_date = p_usage_date;

  return query select true, (v_count + v_amount);
end;
$$;

revoke all on function public.reserve_workspace_daily_publications(uuid, date, int, int) from public, anon, authenticated;
grant execute on function public.reserve_workspace_daily_publications(uuid, date, int, int) to service_role;

create or replace function public.release_workspace_daily_publications(
  p_workspace_id uuid,
  p_usage_date date,
  p_amount int default 1
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
  v_amount int := greatest(1, coalesce(p_amount, 1));
begin
  perform pg_advisory_xact_lock(hashtext(p_workspace_id::text), hashtext(p_usage_date::text));

  select post_count into v_count
  from public.workspace_daily_post_usage
  where workspace_id = p_workspace_id and usage_date = p_usage_date
  for update;

  if not found then
    return 0;
  end if;

  update public.workspace_daily_post_usage
  set post_count = greatest(0, v_count - v_amount),
      updated_at = now()
  where workspace_id = p_workspace_id and usage_date = p_usage_date;

  return greatest(0, v_count - v_amount);
end;
$$;

revoke all on function public.release_workspace_daily_publications(uuid, date, int) from public, anon, authenticated;
grant execute on function public.release_workspace_daily_publications(uuid, date, int) to service_role;
