-- Caption templates: user-owned reusable caption/hashtag snippets.
create table if not exists public.caption_templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  caption text not null,
  hashtags text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint caption_templates_title_length check (char_length(trim(title)) between 1 and 120),
  constraint caption_templates_caption_length check (char_length(trim(caption)) between 1 and 2200),
  constraint caption_templates_hashtags_length check (hashtags is null or char_length(hashtags) <= 500)
);

create index if not exists caption_templates_user_created_idx
  on public.caption_templates (user_id, created_at desc);

alter table public.caption_templates enable row level security;

drop policy if exists "caption_templates_select_own" on public.caption_templates;
create policy "caption_templates_select_own"
  on public.caption_templates for select
  using (auth.uid() = user_id);

drop policy if exists "caption_templates_insert_own" on public.caption_templates;
create policy "caption_templates_insert_own"
  on public.caption_templates for insert
  with check (auth.uid() = user_id);

drop policy if exists "caption_templates_update_own" on public.caption_templates;
create policy "caption_templates_update_own"
  on public.caption_templates for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "caption_templates_delete_own" on public.caption_templates;
create policy "caption_templates_delete_own"
  on public.caption_templates for delete
  using (auth.uid() = user_id);

grant select, insert, update, delete on public.caption_templates to authenticated;
grant select, insert, update, delete on public.caption_templates to service_role;
