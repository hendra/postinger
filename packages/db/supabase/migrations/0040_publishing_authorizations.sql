alter table public.post_targets
  add column if not exists consent_fingerprint text,
  add column if not exists consent_accepted_at timestamptz,
  add column if not exists consent_notice_version text,
  add column if not exists consent_payload jsonb not null default '{}'::jsonb;

create index if not exists post_targets_consent_fingerprint_idx
  on public.post_targets (consent_fingerprint)
  where consent_fingerprint is not null;
