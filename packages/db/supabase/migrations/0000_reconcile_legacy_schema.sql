-- Reconcile the legacy Supabase schema with the canonical monorepo schema.
--
-- An older, non-canonical migration set created `public.posts` and `public.email_logs`
-- with incompatible shapes (text ids, different columns). The canonical migrations
-- use `create table if not exists`, so on a database that already ran the legacy
-- migrations those tables are silently left in place, and the API then fails with
-- "Could not find a relationship between 'posts' and 'post_targets'".
--
-- This migration moves the conflicting legacy tables out of the way so 0001/0002
-- can create the canonical tables. It only acts when the legacy shape is detected
-- and it renames tables instead of dropping them, so no data is lost.

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'posts' and column_name = 'title'
  ) then
    alter table public.posts rename to posts_legacy_demo;
  end if;

  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'email_logs' and column_name = 'to_email'
  ) then
    alter table public.email_logs rename to email_logs_legacy_demo;
  end if;
end
$$;
