alter table public.social_accounts
  add column if not exists provider_app text,
  add column if not exists provider_authorizing_user_id text;

create index if not exists social_accounts_provider_authorizing_user_idx
  on public.social_accounts (platform, provider_authorizing_user_id)
  where provider_authorizing_user_id is not null;

comment on column public.social_accounts.provider_app is 'Provider app namespace (meta, threads, etc.) for callback secret/identity scoping.';
comment on column public.social_accounts.provider_authorizing_user_id is 'Provider app-scoped authorizing user ID used by deauthorization/data-deletion callbacks.';
