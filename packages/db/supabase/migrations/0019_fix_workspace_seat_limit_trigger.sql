-- Fix enforce_workspace_seat_limit() referencing new.id on workspace_members
-- (which has no id column, breaking signup via handle_new_user) and new.user_id
-- on workspace_invitations (which has no user_id column).
-- Forward-only.

create or replace function public.enforce_workspace_seat_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan text;
  v_limit int;
  v_member_count int;
  v_invite_count int;
  v_user_email text;
  v_excluded_user_id uuid;
  v_excluded_invite_id uuid;
begin
  if tg_table_name = 'workspace_members' then
    if new.status <> 'active' then
      return new;
    end if;

    if tg_op = 'UPDATE'
       and old.status = 'active'
       and old.workspace_id = new.workspace_id
       and old.user_id = new.user_id then
      return new;
    end if;

    v_excluded_user_id := new.user_id;
  elsif tg_table_name = 'workspace_invitations' then
    if new.status <> 'pending' or new.expires_at <= now() then
      return new;
    end if;

    if tg_op = 'UPDATE'
       and old.status = 'pending'
       and old.expires_at > now()
       and old.workspace_id = new.workspace_id then
      return new;
    end if;

    v_excluded_invite_id := new.id;
  else
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtext('workspace_seats'), hashtext(new.workspace_id::text));

  v_plan := public.effective_workspace_plan(new.workspace_id);
  v_limit := case v_plan
    when 'pro' then 5
    when 'standard' then 3
    else 1
  end;

  select count(*) into v_member_count
  from public.workspace_members m
  where m.workspace_id = new.workspace_id
    and m.status = 'active'
    and (v_excluded_user_id is null or m.user_id <> v_excluded_user_id);

  if v_excluded_user_id is not null then
    select p.email into v_user_email
    from public.profiles p
    where p.id = v_excluded_user_id;
  end if;

  select count(*) into v_invite_count
  from public.workspace_invitations i
  where i.workspace_id = new.workspace_id
    and i.status = 'pending'
    and i.expires_at > now()
    and (v_excluded_invite_id is null or i.id <> v_excluded_invite_id)
    and (v_excluded_user_id is null or v_user_email is null or lower(i.email) <> lower(v_user_email));

  if (v_member_count + v_invite_count) >= v_limit then
    raise exception 'workspace seat limit exceeded'
      using errcode = 'PT409';
  end if;

  return new;
end;
$$;
