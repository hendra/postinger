# Jadwaloka Database & Migrations

## Canonical Migration Source
- **Canonical directory**: `packages/db/supabase/migrations/` (`0000` through `0012` on `main`).
- **Legacy directory**: `migrations/` at repo root is legacy history only (unused in CI; `0000_reconcile_legacy_schema.sql` renames conflicting legacy `posts`/`email_logs` tables to `*_legacy_demo` if detected).
- **Validation**: `scripts/validate-migrations.mjs` (invoked by `bun run validate:migrations` and CI `.github/workflows/deploy.yml` before `supabase db push`).
- **Typed client**: `packages/db/src/types.ts` defines `Database` (`Tables`, `Functions`) for `createSupabaseAdmin` (service role) and `createSupabaseUser` (user JWT).

## Core Tables
| Table | Purpose & Key Columns | Ownership / Scope |
|---|---|---|
| `profiles` | `id` (FK `auth.users`), `email`, `full_name`, `role` (`user \| admin`), `timezone` (`Asia/Jakarta \| Asia/Makassar \| Asia/Jayapura`), `active_workspace_id` | User (`auth.uid() = id`) |
| `workspaces` | `id`, `name` (1–80 chars), `slug` (unique), `owner_user_id`, `is_personal` (max 1 personal per owner) | Member (`is_workspace_member(id)`) |
| `workspace_members` | PK `(workspace_id, user_id)`, `role` (`owner \| admin \| member`), `status` (`active`) | Member (`is_workspace_member(workspace_id)`) |
| `workspace_invitations` | `workspace_id`, `email`, `role` (`admin \| member`), `token_hash` (unique), `invited_by`, `status` (`pending \| accepted \| revoked \| expired`), `expires_at` | Admin/Owner or matching invitee email |
| `workspace_agent_tokens` | `workspace_id`, `created_by`, `name`, `token_hash` (unique), `token_prefix`, `scopes` (`read \| draft \| schedule`), `last_used_at`, `expires_at`, `revoked_at` | Select: member; Write: owner/admin |
| `workspace_audit_logs` | `workspace_id`, `actor_user_id`, `token_id`, `action`, `target_type`, `target_id`, `status` (`success \| failure`), `error_category`, `metadata` | Member (`is_workspace_member(workspace_id)`) |
| `social_accounts` | `user_id`, `workspace_id`, `platform` (6 platforms), `platform_account_id`, `account_name`, `avatar_url`, `status` (`connected \| expired \| revoked \| error \| pending`), `encrypted_access_token`, `encrypted_refresh_token`, `token_expires_at`, `pending_group_id` | Workspace member; column-level `SELECT` grant excludes token columns from `authenticated` |
| `media_assets` | `user_id`, `workspace_id`, `object_key` (unique), `content_type`, `size_bytes`, `status` (`pending \| attached \| deleted`), `attached_post_id` (unique when non-null) | Workspace member |
| `posts` | `id` (UUID), `user_id`, `workspace_id`, `caption`, `media_asset_ids` (`uuid[]`), `scheduled_at`, `status` (`scheduled \| processing \| published \| partial_failed \| failed \| cancelled`), `locked_at`, `finalized_at`, `failure_notified_at` | Workspace member |
| `post_targets` | `post_id`, `user_id`, `workspace_id`, `social_account_id`, `platform`, `status` (`pending \| processing \| published \| failed \| cancelled`), `attempts`, `next_retry_at`, `external_post_id`, `last_error`, `published_at`, `platform_options` (`jsonb`), `locked_at` | Workspace member |
| `publish_logs` | `workspace_id`, `post_id`, `post_target_id`, `platform`, `status` (`success \| failed \| deferred`), `attempt`, `response_code`, `error_message` | Workspace member (`SELECT`) |
| `account_daily_publish_usage` | PK `(social_account_id, day_utc)`, `published_count`, `reserved_count` | RLS enabled; no `authenticated` grants (service role RPCs only) |
| `caption_templates` | `user_id`, `workspace_id`, `title`, `caption`, `hashtags` | Workspace member |
| `bulk_imports` | `user_id`, `workspace_id`, `idempotency_key`, `file_name`, `file_hash`, `status`, `total_rows`, `created_count`, `failed_count`, `duplicate_count`, `error_summary` | Workspace member |
| `bulk_import_rows` | `import_id`, `user_id`, `workspace_id`, `row_number`, `row_key`, `status` (`created \| rejected \| duplicate \| failed`), `post_id`, `error_message` | Workspace member |
| `email_logs` | `recipient`, `template_name`, `subject`, `status` (`sent \| failed`), `provider_message_id`, `error_message` | RLS enabled; service role only |
| `newsletter_subscribers` | `email` (unique), `source`, `status` (`subscribed \| unsubscribed`) | RLS enabled; service role only |

## RPCs, Triggers, and Concurrency Invariants
- **`handle_new_user()`** (`on_auth_user_created` trigger on `auth.users`): Creates `profiles` row, creates personal `workspaces` row, inserts `owner` into `workspace_members`, and sets `profiles.active_workspace_id`.
- **`enforce_one_active_social_account()`** (trigger on `social_accounts`): Uses `pg_advisory_xact_lock(hashtext(user_id::text), hashtext(platform))` to enforce max `3` active (`connected | expired | error`) accounts per `(user_id, platform)`, raising SQLSTATE `PT409`.
  - **Note**: The DB trigger currently keys on `(user_id, platform)` while `0012` added `workspace_id` and `apps/api/src/routes/social-accounts.ts` checks quota by `workspace_id`. `social_accounts` also still has `unique (user_id, platform, platform_account_id)` from `0001_init.sql`.
- **`claim_due_posts(p_limit)`** (`0001_init.sql`, legacy/superseded by `claim_due_targets` in runtime): Still required by `scripts/validate-migrations.mjs`.
- **`claim_due_targets(p_limit := 20)`** (`0002_task3_social_publishing.sql`, `service_role` only): Uses `FOR UPDATE SKIP LOCKED` to claim `pending` due targets and stale `processing` leases (`locked_at < now() - interval '20 minutes'`), bumping parent `scheduled` posts to `processing`.
- **`finalize_post(p_post_id)`** (`service_role` only): Locks the post row `FOR UPDATE`, recomputes status (`processing` if any target `pending | processing`, `published` if all `published`, `partial_failed` if some `published`, else `failed`; preserves `cancelled`), and sets `finalized_at` on terminal transitions.
- **`reserve_daily_publish_slot` / `release_daily_publish_slot` / `finalize_daily_publish_slot`** (`0007_free_plan_limits.sql`, `service_role` only): Uses `pg_advisory_xact_lock(hashtext(social_account_id::text), hashtext(day_utc::text))` + `FOR UPDATE` row lock to atomically track `published_count + reserved_count < p_limit`.
- **`get_admin_stats()`** (`service_role` only): Returns aggregated counts across `profiles`, `posts`, `social_accounts`, `newsletter_subscribers`, and `email_logs`.
- **`is_workspace_member(p_workspace_id)` & `workspace_role(p_workspace_id)`** (`STABLE SECURITY DEFINER`): Used by RLS policies for `authenticated` queries.

## Known Gaps
- `packages/db/src/types.ts` does not yet include `account_daily_publish_usage` in `Database['public']['Tables']` or `reserve_daily_publish_slot` / `release_daily_publish_slot` / `finalize_daily_publish_slot` in `Functions` (so `apps/api/src/cron/publisher.ts` casts `(db as any).rpc(...)`).
- `packages/db/supabase/tests/0005_atomic_constraints.sql` still tests the old `0005` 15-post monthly quota and 1-account limit, which were updated by `0007_free_plan_limits.sql` (unlimited posts, 3 accounts/platform). **Not verified** against a live Postgres instance in this repo's CI.
