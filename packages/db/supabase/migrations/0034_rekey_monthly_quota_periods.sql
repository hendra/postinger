-- F-02 follow-up: re-key existing monthly publication quota reservations from
-- UTC month boundaries to the billing account's canonical quota timezone.
-- Forward-only and idempotent. Preserves rows/amounts/statuses; only adjusts
-- period_key so historical consumption cannot create a boundary double-allowance.

update public.billing_quota_reservations r
set period_key = to_char(pt.created_at at time zone ba.quota_timezone, 'YYYY-MM'),
    updated_at = now()
from public.post_targets pt
join public.workspaces w on w.id = pt.workspace_id
join public.billing_accounts ba on ba.id = w.billing_account_id
where r.quota_kind = 'monthly_publications'
  and r.billing_account_id = ba.id
  and r.reservation_key = 'post_target:' || pt.id || ':monthly_publication'
  and r.period_key is distinct from to_char(pt.created_at at time zone ba.quota_timezone, 'YYYY-MM');
