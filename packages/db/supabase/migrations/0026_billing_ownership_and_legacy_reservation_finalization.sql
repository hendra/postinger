-- Enforce the owner boundary for workspace billing accounts and finalize
-- reservations created by the per-target backfill in migration 0025.

create or replace function public.enforce_workspace_billing_account_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_billing_account_id uuid;
  v_billing_owner_id uuid;
begin
  if new.owner_user_id is null then
    return new;
  end if;

  if new.billing_account_id is null then
    insert into public.billing_accounts (owner_user_id)
    values (new.owner_user_id)
    on conflict (owner_user_id) do nothing;

    select ba.id into v_billing_account_id
    from public.billing_accounts ba
    where ba.owner_user_id = new.owner_user_id;
    new.billing_account_id := v_billing_account_id;
  end if;

  select ba.owner_user_id into v_billing_owner_id
  from public.billing_accounts ba
  where ba.id = new.billing_account_id;

  if not found or v_billing_owner_id is distinct from new.owner_user_id then
    raise exception 'workspace billing account must belong to workspace owner'
      using errcode = 'PT403';
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_workspace_billing_account_owner() from public, anon, authenticated;
grant execute on function public.enforce_workspace_billing_account_owner() to service_role;

drop trigger if exists validate_workspace_billing_account_owner_trigger on public.workspaces;
create trigger validate_workspace_billing_account_owner_trigger
  before insert or update of billing_account_id, owner_user_id on public.workspaces
  for each row execute function public.enforce_workspace_billing_account_owner();

-- Migration 0025 backfilled active reservations with post_target keys and
-- post_id metadata; new reservations use post-prefixed keys. Handle both.
create or replace function public.finalize_billing_quota_slots_for_post(
  p_post_id uuid,
  p_outcome text default 'released'
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
  v_tmp integer := 0;
begin
  update public.billing_quota_reservations
  set status = 'released', updated_at = now()
  where (reservation_key like ('post:' || p_post_id::text || ':%')
         or meta ->> 'post_id' = p_post_id::text)
    and quota_kind = 'active_scheduled_publications'
    and status = 'reserved';
  get diagnostics v_tmp = row_count;
  v_count := v_count + coalesce(v_tmp, 0);

  if p_outcome = 'consumed' then
    update public.billing_quota_reservations
    set status = 'consumed', updated_at = now()
    where (reservation_key like ('post:' || p_post_id::text || ':%')
           or meta ->> 'post_id' = p_post_id::text)
      and quota_kind = 'monthly_publications'
      and status = 'reserved';
  else
    update public.billing_quota_reservations
    set status = 'released', updated_at = now()
    where (reservation_key like ('post:' || p_post_id::text || ':%')
           or meta ->> 'post_id' = p_post_id::text)
      and quota_kind = 'monthly_publications'
      and status = 'reserved';
  end if;
  get diagnostics v_tmp = row_count;
  v_count := v_count + coalesce(v_tmp, 0);
  return v_count;
end;
$$;

revoke all on function public.finalize_billing_quota_slots_for_post(uuid, text) from public, anon, authenticated;
grant execute on function public.finalize_billing_quota_slots_for_post(uuid, text) to service_role;
