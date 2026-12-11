-- F-02: quota period timezone policy (forward-only).
-- Adds a canonical quota timezone per billing account so reservation and usage
-- reporting use the same local-timezone period boundaries.
-- Default Asia/Jakarta. Existing records preserved.

alter table public.billing_accounts
  add column if not exists quota_timezone text not null default 'Asia/Jakarta';

-- Backfill from billing account owner profile timezone when valid, else keep default.
update public.billing_accounts ba
set quota_timezone = coalesce(
  (
    select p.timezone
    from public.profiles p
    where p.id = ba.owner_user_id
      and p.timezone in ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura')
    limit 1
  ),
  'Asia/Jakarta'
)
where ba.quota_timezone = 'Asia/Jakarta';

-- Also allow known IANA timezones already present in profiles (future-proof).
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'billing_accounts_quota_timezone_check'
  ) then
    alter table public.billing_accounts
      add constraint billing_accounts_quota_timezone_check
      check (char_length(trim(quota_timezone)) > 0);
  end if;
end $$;

-- Replace quota check RPC to accept an app-computed period key (local timezone).
-- Backward compatible: p_period_key default null preserves old behavior.
drop function if exists public.check_billing_publication_quota(uuid, text, integer, integer, timestamptz, timestamptz);
create or replace function public.check_billing_publication_quota(
  p_billing_account_id uuid,
  p_quota_kind text,
  p_limit integer,
  p_amount integer default 1,
  p_month_start timestamptz default null,
  p_month_end timestamptz default null,
  p_period_key text default null
)
returns table (
  allowed boolean,
  current_count integer,
  remaining integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_amount integer := greatest(1, coalesce(p_amount, 1));
  v_used integer := 0;
  v_period_key text;
  v_statuses text[];
begin
  if p_quota_kind not in ('monthly_publications', 'active_scheduled_publications') then
    raise exception 'invalid quota kind: %', p_quota_kind;
  end if;

  if p_quota_kind = 'active_scheduled_publications' then
    v_period_key := 'active';
    v_statuses := array['reserved'];
  else
    v_period_key := coalesce(
      p_period_key,
      to_char(p_month_start at time zone 'UTC', 'YYYY-MM'),
      to_char(now() at time zone 'UTC', 'YYYY-MM')
    );
    v_statuses := array['reserved','consumed'];
  end if;

  perform pg_advisory_xact_lock(hashtext(p_billing_account_id::text), hashtext(p_quota_kind || ':' || v_period_key));

  select coalesce(sum(r.amount), 0)::integer into v_used
  from public.billing_quota_reservations r
  where r.billing_account_id = p_billing_account_id
    and r.quota_kind = p_quota_kind
    and r.period_key = v_period_key
    and r.status = any(v_statuses);

  if v_used + v_amount > p_limit then
    return query select false, v_used, greatest(0, p_limit - v_used);
    return;
  end if;

  return query select true, v_used, greatest(0, p_limit - v_used);
end;
$$;

revoke all on function public.check_billing_publication_quota(uuid, text, integer, integer, timestamptz, timestamptz, text) from public, anon, authenticated;
grant execute on function public.check_billing_publication_quota(uuid, text, integer, integer, timestamptz, timestamptz, text) to service_role;
