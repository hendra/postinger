-- Record the date only for posts that actually reserved a Free-plan daily slot.
-- Existing scheduled rows predate this marker and must not release an unproven slot.
alter table public.posts
  add column if not exists daily_quota_usage_date date;

-- A unique owner/plan claim serializes trial activation across workspaces.
create table if not exists public.owner_trial_claims (
  owner_user_id uuid not null references public.profiles(id) on delete cascade,
  plan text not null check (plan in ('standard', 'pro')),
  workspace_id uuid references public.workspaces(id) on delete set null,
  primary key (owner_user_id, plan)
);

alter table public.owner_trial_claims enable row level security;
revoke all on public.owner_trial_claims from public, anon, authenticated;
grant all on public.owner_trial_claims to service_role;

insert into public.owner_trial_claims (owner_user_id, plan)
select distinct p.id, used.plan
from public.profiles p
cross join lateral unnest(p.trial_used_plans) as used(plan)
where used.plan in ('standard', 'pro')
on conflict do nothing;

insert into public.owner_trial_claims (owner_user_id, plan, workspace_id)
select distinct on (w.owner_user_id, used.plan) w.owner_user_id, used.plan, w.id
from public.workspaces w
cross join lateral unnest(w.trial_used_plans) as used(plan)
where used.plan in ('standard', 'pro')
order by w.owner_user_id, used.plan, w.created_at
on conflict do nothing;

create or replace function public.enforce_owner_trial_claim()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.plan_status = 'trialing'
     and not (new.plan = any(old.trial_used_plans))
     and (old.plan_status is distinct from 'trialing'
       or old.plan is distinct from new.plan
       or old.trial_ends_at is distinct from new.trial_ends_at) then
    insert into public.owner_trial_claims (owner_user_id, plan, workspace_id)
    values (new.owner_user_id, new.plan, new.id)
    on conflict do nothing;
    if not found then
      raise exception 'owner has already used this plan trial' using errcode = 'PT409';
    end if;
  elsif old.plan_status = 'trialing'
     and new.plan_status is distinct from 'trialing'
     and not (old.plan = any(new.trial_used_plans))
     and not exists (
       select 1 from public.profiles p
       where p.id = old.owner_user_id and old.plan = any(p.trial_used_plans)
     ) then
    -- The API restored its pre-trial workspace state after a failed profile update.
    delete from public.owner_trial_claims c
    where c.owner_user_id = old.owner_user_id
      and c.plan = old.plan
      and c.workspace_id = old.id;
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_owner_trial_claim on public.workspaces;
create trigger enforce_owner_trial_claim
  before update of plan, plan_status, trial_used_plans on public.workspaces
  for each row execute function public.enforce_owner_trial_claim();
