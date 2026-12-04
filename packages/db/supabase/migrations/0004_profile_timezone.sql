-- Add user timezone preference (WIB/WITA/WIT). Default WIB (Asia/Jakarta).
alter table public.profiles
  add column if not exists timezone text not null default 'Asia/Jakarta';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_timezone_check'
  ) then
    alter table public.profiles
      add constraint profiles_timezone_check
      check (timezone in ('Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura'));
  end if;
end $$;

-- Allow authenticated users to update their own timezone (column-level grant).
grant update (full_name, updated_at, timezone) on public.profiles to authenticated;
