-- Ensure public.handle_new_user() and on_auth_user_created trigger are in
-- their canonical state (guards against template/restored DBs with a legacy
-- handle_new_user() referencing public.users).
-- Forward-only.

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_workspace_id uuid;
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    coalesce(new.email, ''),
    new.raw_user_meta_data ->> 'full_name'
  )
  on conflict (id) do nothing;

  insert into public.workspaces (name, slug, owner_user_id, is_personal)
  values (
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), split_part(coalesce(new.email, 'workspace'), '@', 1), 'Personal Workspace'),
    'personal-' || replace(new.id::text, '-', ''),
    new.id,
    true
  )
  on conflict do nothing
  returning id into v_workspace_id;

  if v_workspace_id is null then
    select id into v_workspace_id from public.workspaces where owner_user_id = new.id and is_personal = true limit 1;
  end if;

  if v_workspace_id is not null then
    insert into public.workspace_members (workspace_id, user_id, role, status)
    values (v_workspace_id, new.id, 'owner', 'active')
    on conflict (workspace_id, user_id) do nothing;

    update public.profiles set active_workspace_id = v_workspace_id where id = new.id and active_workspace_id is null;
  end if;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
