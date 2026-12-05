-- Bulk import records (idempotent, bounded). Forward migration.
create table if not exists public.bulk_imports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  idempotency_key text not null,
  file_name text not null,
  file_hash text not null,
  status text not null default 'processing' check (status in ('processing','completed','completed_with_errors','failed')),
  total_rows integer not null default 0,
  created_count integer not null default 0,
  failed_count integer not null default 0,
  duplicate_count integer not null default 0,
  error_summary text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bulk_imports_owner_idem_unique unique (user_id, idempotency_key)
);

create table if not exists public.bulk_import_rows (
  id uuid primary key default gen_random_uuid(),
  import_id uuid not null references public.bulk_imports(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  row_number integer not null,
  row_key text not null,
  status text not null check (status in ('created','rejected','duplicate','failed')),
  post_id uuid references public.posts(id) on delete set null,
  error_message text,
  created_at timestamptz not null default now(),
  constraint bulk_import_rows_unique unique (import_id, row_key)
);

create index if not exists bulk_imports_user_created_idx on public.bulk_imports (user_id, created_at desc);
create index if not exists bulk_import_rows_import_idx on public.bulk_import_rows (import_id, row_number);

alter table public.bulk_imports enable row level security;
alter table public.bulk_import_rows enable row level security;

drop policy if exists "bulk_imports_select_own" on public.bulk_imports;
create policy "bulk_imports_select_own" on public.bulk_imports for select using (auth.uid() = user_id);
drop policy if exists "bulk_imports_insert_own" on public.bulk_imports;
create policy "bulk_imports_insert_own" on public.bulk_imports for insert with check (auth.uid() = user_id);
drop policy if exists "bulk_imports_update_own" on public.bulk_imports;
create policy "bulk_imports_update_own" on public.bulk_imports for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "bulk_import_rows_select_own" on public.bulk_import_rows;
create policy "bulk_import_rows_select_own" on public.bulk_import_rows for select using (auth.uid() = user_id);
drop policy if exists "bulk_import_rows_insert_own" on public.bulk_import_rows;
create policy "bulk_import_rows_insert_own" on public.bulk_import_rows for insert with check (auth.uid() = user_id);
drop policy if exists "bulk_import_rows_update_own" on public.bulk_import_rows;
create policy "bulk_import_rows_update_own" on public.bulk_import_rows for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

grant select, insert, update on public.bulk_imports to authenticated;
grant select, insert, update on public.bulk_import_rows to authenticated;
grant select, insert, update, delete on public.bulk_imports to service_role;
grant select, insert, update, delete on public.bulk_import_rows to service_role;
