alter table public.post_targets
  add column if not exists consent_user_id uuid references auth.users(id) on delete set null;
