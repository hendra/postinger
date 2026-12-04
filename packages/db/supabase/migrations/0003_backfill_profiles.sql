-- Backfill profiles for auth users created before `on_auth_user_created` existed.
--
-- The legacy schema had no auth trigger, so users who signed up while it was in
-- place have no `public.profiles` row. Posts reference profiles, so those users
-- would fail to create posts (foreign key violation) until this backfill runs.

insert into public.profiles (id, email, full_name)
select
  u.id,
  coalesce(u.email, ''),
  u.raw_user_meta_data ->> 'full_name'
from auth.users u
on conflict (id) do nothing;
