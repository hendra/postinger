-- Enforce "one active social account per platform" atomically.
--
-- OAuth callbacks and candidate activation both checked for an active account
-- and then wrote in separate statements, so concurrent requests could connect
-- two accounts for the same platform. This trigger serializes the check per
-- (user, platform) and rejects a second active row.
--
-- Existing duplicates are left untouched so the migration never deletes or
-- silently revokes production rows; only new activation writes are constrained.

create or replace function public.enforce_one_active_social_account()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status not in ('connected', 'expired', 'error') then
    return new;
  end if;

  -- Moving between active states (or refreshing an active row) does not consume
  -- a new slot. Only inserts and transitions into an active state on a
  -- different user/platform need the uniqueness check.
  if tg_op = 'UPDATE'
     and old.status in ('connected', 'expired', 'error')
     and old.user_id = new.user_id
     and old.platform = new.platform then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtext(new.user_id::text), hashtext(new.platform));

  if exists (
    select 1
    from public.social_accounts a
    where a.user_id = new.user_id
      and a.platform = new.platform
      and a.status in ('connected', 'expired', 'error')
      and a.id <> new.id
  ) then
    raise exception 'active social account already exists for platform'
      using errcode = 'PT409';
  end if;

  return new;
end;
$$;

drop trigger if exists enforce_one_active_social_account on public.social_accounts;
create trigger enforce_one_active_social_account
  before insert or update of status, user_id, platform on public.social_accounts
  for each row execute function public.enforce_one_active_social_account();
