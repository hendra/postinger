-- Keep administrative plan edits aligned with the canonical shared billing
-- account and every workspace that inherits its entitlement.
create or replace function public.admin_update_workspace_plan(
  p_workspace_id uuid,
  p_plan text,
  p_plan_status text,
  p_update_payload jsonb
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_billing_account_id uuid;
begin
  select w.billing_account_id
    into v_billing_account_id
  from public.workspaces w
  where w.id = p_workspace_id
  for update;

  if not found then
    return false;
  end if;

  if v_billing_account_id is not null then
    perform 1
    from public.billing_accounts ba
    where ba.id = v_billing_account_id
    for update;

    if not found then
      raise exception 'workspace billing account not found';
    end if;

    update public.billing_accounts ba
    set plan = p_plan,
        plan_status = p_plan_status,
        plan_expires_at = case when p_update_payload ? 'plan_expires_at' then nullif(p_update_payload ->> 'plan_expires_at', '')::timestamptz else ba.plan_expires_at end,
        trial_started_at = case when p_update_payload ? 'trial_started_at' then nullif(p_update_payload ->> 'trial_started_at', '')::timestamptz else ba.trial_started_at end,
        trial_ends_at = case when p_update_payload ? 'trial_ends_at' then nullif(p_update_payload ->> 'trial_ends_at', '')::timestamptz else ba.trial_ends_at end,
        updated_at = coalesce(nullif(p_update_payload ->> 'updated_at', '')::timestamptz, now())
    where ba.id = v_billing_account_id;

    update public.workspaces w
    set plan = p_plan,
        plan_status = p_plan_status,
        plan_expires_at = case when p_update_payload ? 'plan_expires_at' then nullif(p_update_payload ->> 'plan_expires_at', '')::timestamptz else w.plan_expires_at end,
        trial_started_at = case when p_update_payload ? 'trial_started_at' then nullif(p_update_payload ->> 'trial_started_at', '')::timestamptz else w.trial_started_at end,
        trial_ends_at = case when p_update_payload ? 'trial_ends_at' then nullif(p_update_payload ->> 'trial_ends_at', '')::timestamptz else w.trial_ends_at end,
        updated_at = coalesce(nullif(p_update_payload ->> 'updated_at', '')::timestamptz, now())
    where w.billing_account_id = v_billing_account_id;
  else
    update public.workspaces w
    set plan = p_plan,
        plan_status = p_plan_status,
        plan_expires_at = case when p_update_payload ? 'plan_expires_at' then nullif(p_update_payload ->> 'plan_expires_at', '')::timestamptz else w.plan_expires_at end,
        trial_started_at = case when p_update_payload ? 'trial_started_at' then nullif(p_update_payload ->> 'trial_started_at', '')::timestamptz else w.trial_started_at end,
        trial_ends_at = case when p_update_payload ? 'trial_ends_at' then nullif(p_update_payload ->> 'trial_ends_at', '')::timestamptz else w.trial_ends_at end,
        updated_at = coalesce(nullif(p_update_payload ->> 'updated_at', '')::timestamptz, now())
    where w.id = p_workspace_id;
  end if;

  return true;
end;
$$;

revoke all on function public.admin_update_workspace_plan(uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.admin_update_workspace_plan(uuid, text, text, jsonb) to service_role;
