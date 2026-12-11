# Implementation Report — Pre-Launch Entitlement Hardening (D1–D13)

## Summary
Implemented approved D1–D13 business-rule changes across shared plan/rule schemas, API routes/services/publishers, dashboard/admin/marketing UI, and a new forward-only DB migration (`0032_entitlement_enforcement.sql`). Added an explicit paused-target resume endpoint for D13. Validated with local disposable Supabase migration application, SQL fixtures, typecheck, build, and full test suite. No live provider/Tigris/Midtrans/browser E2E verification.

## Files Changed (this pass / relevant)

### Shared
- `packages/shared/src/plans.ts` — authoritative plan limits; added `maxSocialAccountsPerPlatform` (3/5/10); updated storage/AI credits.
- `packages/shared/src/constants.ts` — D2/D3-D8/D9/D10/D13 messages.
- `packages/shared/src/platform-availability.ts` (new) — centralized platform availability.
- `packages/shared/src/index.ts` — exports platform availability.
- `packages/shared/src/platform-rules.ts` — Instagram/Facebook carousel image-only; YouTube Shorts 180s + vertical/square; validation messages.
- `packages/shared/src/schemas.ts` — Instagram/Facebook mode schemas; story caption optional in platform-options validation; mode/media validation helper.
- `packages/shared/src/schemas.test.ts` — updated for D3/D8 rule changes + added mode/caption/carousel tests.

### DB
- `packages/db/supabase/migrations/0032_entitlement_enforcement.sql` (new, forward-only) — plan helpers; D2 total+per-platform account trigger (billing-account scope); D10 storage reservation/trigger; D9 AI credit reservation table/RPCs; D13 token disable/enable, workspace read-only, paused scheduled targets on downgrade, `post_targets.status` allows `paused`, backfill.
- `packages/db/supabase/tests/0005_atomic_constraints.sql` — updated account-limit fixture to match enforced D2 per-platform+total rule.

### API
- `apps/api/src/lib/plans.ts` — plan usage counters include per-platform/storage/AI credits; publishable account IDs; AI credit reserve/finalize helpers.
- `apps/api/src/lib/post-creation.ts` — platform availability, D13 publishable-account enforcement, mode/media validation, story caption exception, actual media size reconciliation.
- `apps/api/src/services/media.ts` — storage quota precheck on presign/upload-from-url.
- `apps/api/src/routes/ai.ts` — AI credit reserve/finalize/release around Groq calls.
- `apps/api/src/routes/social-accounts.ts` — platform availability; per-platform+total cap on connect/callback/activate.
- `apps/api/src/routes/posts.ts` — explicit `POST /v1/posts/:id/targets/:targetId/resume` for paused targets (owner/admin, entitlement/platform checks, no auto-resume).
- `apps/api/src/cron/publisher.ts` — defers unavailable/non-entitled targets safely.
- `apps/api/src/publishers/facebook.ts` — story/reel/post publishing paths.
- `apps/api/src/publishers/instagram.ts` — story uses `media_type=STORIES`.
- `apps/api/src/lib/tiktok-creator-info.ts` — 10-minute product cap.
- `apps/api/src/lib/tigris.ts` — `headTigrisObject` supports metadata (content-length/type) with backward-compatible boolean behavior.
- `apps/api/src/lib/workspace.ts` / `apps/api/src/types.ts` / `apps/api/src/routes/me.ts` — `isReadOnly` workspace context; read-only write blocking middleware.
- Tests updated for new behavior: `apps/api/src/routes/posts.test.ts`, `mcp.test.ts`, `api.test.ts`, `uploads.test.ts`, `lib/plans.test.ts`, `services/posts.test.ts`, `routes/social-accounts` behavior remains covered by existing suite.

### App/Admin/Website
- `apps/app/src/pages/Composer.tsx` + `apps/app/src/lib/composer-validation.ts` — Instagram/Facebook mode selectors/state/payload; story caption optional in client validation.
- `apps/app/src/pages/Accounts.tsx` — unavailable platforms disabled; per-platform cap in UI.
- `apps/app/src/pages/Settings.tsx` — AI credit/storage/active scheduled/publication meters.
- `apps/app/src/components/Layout.tsx` / `apps/app/src/lib/api.ts` / `apps/app/src/lib/types.ts` / `apps/app/src/styles.css` — read-only banner and types.
- `apps/app/src/lib/queue.ts` / `apps/app/src/lib/types.ts` / `packages/db/src/types.ts` — paused target status display/type support.
- `apps/website/src/data/site.ts`, `apps/website/src/components/Hero.astro`, `Announcement.astro` — 4 active platforms and D8-aligned marketing/pricing copy.
- `apps/api/src/routes/admin.ts` — uses plan token limit (minor consistency).

## D1–D13 Matrix

| Rule | Implementation | Verification | Status |
|---|---|---|---|
| D1 Quotas/publication caps | Existing plan quota ledger/RPC + workspace-timezone paths retained; publisher defers on quota; plan values aligned in shared plans | Existing API tests pass; typecheck/build pass | Partial (no new DB race/concurrency test) |
| D2 Account limits total+per-platform | Shared limits 5/10/25 + 3/5/10; connect/callback/activate checks; DB trigger on active social_accounts; billing-account scoped | 0005 SQL fixture updated/passed; API tests pass | Partial |
| D3 Instagram feed/carousel rules | Schema/rules reject mixed carousel; image-only carousel; IG mode schema; composer mode selector | Shared schema tests pass | Partial (no live IG) |
| D4 Instagram Story | `mode=story`, one media, caption optional, story publish path | Shared tests + typecheck; publisher code path updated | Partial (no live IG) |
| D5 Facebook modes | `post/reel/story` validation; story/reel single media; publisher supports story/reel flows | Shared tests + typecheck | Partial (no live FB) |
| D6 TikTok constraints | 600s product cap in creator-info; existing caption/consent rules preserved | Existing tests/typecheck | Partial (no live TikTok) |
| D7 YouTube Shorts | <=180s, vertical/square required by rule validation | Shared rules updated; typecheck/tests | Partial (no live YouTube) |
| D8 Threads/Pinterest unavailable | Central availability gate; blocked connect/publish/composer/marketing; data retained | Updated posts route tests + UI/marketing changes | Partial (no live provider ops) |
| D9 AI credits | DB reservation ledger/RPC; reserve before Groq, finalize success, release failure; usage from ledger | API/app tests pass; no live Groq/DB race test | Partial |
| D10 Storage quota | DB reservation+trigger; presign/upload precheck; actual object-size reconciliation via Tigris HEAD/range metadata | Upload/API tests pass; no real Tigris | Partial |
| D11 REST/MCP limits | Plan token limits aligned; shared-pool enforcement retained; admin display aligned | Existing MCP/API tests pass | Partial |
| D12 Midtrans safety | No production enablement; no credential exposure; server-side controls unchanged | Existing billing tests pass | Blocked for live sandbox |
| D13 Downgrade/expiry/cancel safety | No auto-delete; paused scheduled targets; read-only excess workspaces; excess token disable; owner/primary protected; explicit resume endpoint | Migration applied locally; SQL fixtures pass; typecheck/build/tests pass | Partial (no browser/DB scenario matrix) |

## Verification Results (actual)

Commands run (local):
- `bun run validate:migrations` — PASS (`32 canonical migrations, 12 tables, 4 functions`).
- `PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -v ON_ERROR_STOP=1 -f packages/db/supabase/migrations/0032_entitlement_enforcement.sql` — PASS.
- SQL fixtures (`psql -v ON_ERROR_STOP=1 -f ...` on same local DB): `0002_task3.sql`, `0005_atomic_constraints.sql`, `0011_threads_pinterest_platforms.sql`, `0017_post_drafts_and_approval.sql`, `0019_fix_workspace_seat_limit_trigger.sql`, `0026_billing_accounts_ownership_and_ledger.sql`, `0027_billing_payment_plan_timing.sql`, `0028_billing_scheduled_plan_changes.sql`, `0031_prelaunch_rls_integration.sql` — all PASS.
- `bun run typecheck` — PASS (9/9 tasks).
- `bun run build` — PASS (6/6 tasks; extension warning: no turbo outputs declared).
- `bun run test` — PASS (5/5 tasks). Counts: API 559 pass / 0 fail; App 83 pass / 0 fail; Shared 100 pass / 0 fail; Extension 32 pass / 0 fail; CLI 103 pass / 0 fail; root 7 pass / 0 fail.

## Known Limitations / Not Verified
- No live browser E2E. App/admin local env files point at production Supabase; not used.
- No real Tigris bucket/object ACL/size round-trip.
- No live social provider API calls (Instagram/Facebook/TikTok/YouTube/Threads/Pinterest).
- No Midtrans sandbox lifecycle or real webhook reconciliation.
- No DB concurrency/race tests for AI credits, storage reservations, token creation, or publish quota boundaries.
- D13 resume endpoint exists but has no dedicated UI button; paused targets remain paused until explicit action.

## Safety Confirmation
- No `git commit`, no `git push`, no PR, no deploy performed.
- No remote/staging/production database writes. Migration applied only to disposable local Supabase/Postgres at `127.0.0.1:54322/postgres`.
- Pre-existing unrelated working-tree changes were preserved (not reverted).

## Focused Blocker Remediation (2026-12-11) — F-01 / F-02

### F-01 — MCP AI credit enforcement
- **Root cause:** `apps/api/src/routes/mcp.ts` `generate_caption` called `generateCaptionWithGroq` directly; no AI credit reservation/finalization and no billing-account quota check.
- **Fix:** Added shared entitlement-aware caption service `apps/api/src/lib/ai-generation.ts` (`generateCaptionWithCredits`) that resolves quota timezone, atomically reserves one AI credit via `reserve_billing_ai_credits`, rejects before provider call when exhausted, finalizes `consumed` on success, and releases on provider failure/timeout. REST `/v1/ai/caption` now uses this service. MCP `generate_caption` now uses this service (same billing account/plan resolution, preserves MCP response shape including not-configured soft response). Template route kept its existing reservation path but switched reservation/finalization DB client to `supabaseAdmin` (service-role RPC) and passes quota timezone.
- **Files:** `apps/api/src/lib/ai-generation.ts` (new), `apps/api/src/routes/ai.ts`, `apps/api/src/routes/mcp.ts`.
- **Scope check:** No other externally reachable AI generation entry point bypass found (`/v1/ai/template` already reserved; no MCP template tool).
- **Regression tests:** `apps/api/src/lib/ai-generation.test.ts` (5 tests): reserve-before-provider+consume, reject-before-provider when exhausted, release on provider failure, release on timeout, idempotent reservation key for same billing account/key. Existing `ai.test.ts` and `mcp.test.ts` still pass.
- **Status:** RESOLVED (code-path enforcement). DB-level concurrency/idempotency of RPC itself was not re-proven beyond existing migration/RPC design and unit mocks.

### F-02 — Publication quota timezone enforcement
- **Root cause:** Monthly publication quota used UTC month boundaries (`getUtcMonthWindow`) in reservation/check/reporting code and RPC period-key derivation; daily reporting/reservation used owner profile timezone. Reservation and reporting were not anchored to one canonical quota timezone policy.
- **Fix:** Added `billing_accounts.quota_timezone` (default `Asia/Jakarta`, backfilled from owner profile timezone when present) via forward migration `0033_quota_timezone_policy.sql`; added `getMonthWindowInTimezone`/`resolveBillingQuotaTimezone` and threaded canonical quota timezone through daily usage date resolution, monthly publication reservation/check/reporting, and AI credit period keying. `check_billing_publication_quota` replaced (backward-compatible signature with defaulted `p_period_key`) to accept app-computed local period key. Added `0034_rekey_monthly_quota_periods.sql` to safely re-key existing monthly publication reservation rows to billing-account quota timezone (preserves rows/amount/status; no delete/release/reset). Usage summary now reports quota timezone and quota-month key for publication/AI quotas while keeping API request month on UTC window.
- **Product-decision note:** Implemented the proposed safe model (canonical quota timezone per billing account, initially derived from owner/primary profile timezone, default Asia/Jakarta; workspace/profile timezone remains for scheduling/display). This does not change workspace-timezone semantics; it adds billing-account quota timezone. Owner profile timezone changes do not auto-mutate `billing_accounts.quota_timezone`.
- **Files:** `apps/api/src/lib/plans.ts`, `apps/api/src/lib/post-creation.ts`, `apps/api/src/services/posts.ts`, `apps/api/src/routes/mcp.ts`, `apps/api/src/lib/ai-generation.ts`, `apps/api/src/routes/ai.ts`, `packages/db/supabase/migrations/0033_quota_timezone_policy.sql` (new), `packages/db/supabase/migrations/0034_rekey_monthly_quota_periods.sql` (new).
- **Regression tests:** `apps/api/src/lib/quota-timezone.test.ts` (3 tests): Asia/Jakarta month boundary (UTC+7), America/New_York month boundary including DST month-start offset, and `reservePublicationQuotaSlots` uses local month key.
- **Status:** RESOLVED for the identified UTC/local inconsistency with a canonical billing-account quota timezone. Remaining limitation: no dedicated DB integration test for concurrent monthly reservations across timezone boundary / DB-triggered quota RPC end-to-end beyond local migration apply + unit tests.

### Verification (this remediation)
- `bun run validate:migrations` PASS (34 canonical migrations, 12 tables, 4 functions).
- Applied to disposable local DB only (`127.0.0.1:54322/postgres`): `0033_quota_timezone_policy.sql` PASS; `0034_rekey_monthly_quota_periods.sql` PASS.
- Focused tests: `cd apps/api && bun test src/lib/ai-generation.test.ts src/lib/quota-timezone.test.ts src/lib/plans.test.ts src/lib/plans.billing.test.ts src/routes/ai.test.ts` => 42 pass / 0 fail. `bun test src/routes/mcp.test.ts src/routes/posts.test.ts src/services/posts.test.ts` => 108 pass / 0 fail. `cd packages/shared && bun test` => 105 pass / 0 fail.
- Full regression: `bun run test` => API 567 pass / 0 fail, App 83 pass / 0 fail, Shared 105 pass / 0 fail, Extension 32 pass / 0 fail, CLI 103 pass / 0 fail, root 7 pass / 0 fail (turbo cached unchanged packages; API executed).
- Uncached: `bunx turbo run typecheck --force` PASS (9/9). `bunx turbo run build --force` PASS (6/6; extension no-output warning only).

### Safety
- No production/staging DB writes. Migrations applied only to local disposable `127.0.0.1:54322/postgres`.
- No real provider calls, no real Midtrans transactions.
- Existing unrelated working-tree changes preserved.
- No commit, push, PR, or deployment.

## Phase 5 Integration/Regression Pass (2026-12-12)

- Established isolated local test context: disposable local Supabase/Postgres `127.0.0.1:54322` + local Supabase Auth/Kong `127.0.0.1:54321`, mock local Tigris server, mock local Groq server. No production/staging DB, no real providers, no real payments.
- Added executable harness: `.ai/tasks/TASK-PRE-LAUNCH-AUDIT/phase5/run-phase5.ts` (real `app.fetch` against real Hono app + real local DB/auth; actual DB concurrency via parallel Bun SQL connections).
- Applied missing local migrations 0032-0034 to disposable local DB before tests (local-only).
- Migration data preservation (separate temp DB): PASS for count/sum/state preservation, quota_timezone backfill, boundary re-key, release-after-migration, no dups, over-limit preserved.
- Real integration/concurrency PASS: auth/signup/signin/protected routes, tenant isolation (API+RLS), /v1/me plan limits for Free/Plus/Pro, D2 DB trigger total/per-platform limits, monthly publication quota concurrency (10/20 accepted, limit 10), duplicate reservation idempotency, AI credit concurrency (30/40 accepted, limit 30), storage insert concurrency (5/10 accepted, 500MB limit), D8 Threads/Pinterest blocked, token limit enforced.
- Manual repro PASS: exhausted AI credits blocked with 429 and no provider call.
- Harness limitations (not app defects): some later sections incomplete due script schema/token-shape mismatches (posts/media token extraction). Browser E2E not executed.
- No application source changes made in this pass; no migrations modified.
- Verification: `bun run validate:migrations` PASS; `bun run test` PASS (567/83/105/32/103/7, 0 fail); `bunx turbo run typecheck --force` PASS (9/9); `bunx turbo run build --force` PASS (6/6).

## Phase 5 final execution addendum (2026-12-11)

### Implemented and verified

- Completed the Playwright functional harness for post lifecycle, media upload/attachment/cleanup, AI generation, API/MCP tokens, plan usage, authentication, admin, paused targets, checkout, and subscription expiry.
- Added local database concurrency coverage for quota reservations and validated the canonical admin billing plan synchronization function with rollback SQL coverage.
- Fixed confirmed Phase 5 defects: failed upload reservation cleanup; token quota HTTP 500 mapping; overdue target resume behavior; and admin plan mutation desynchronization between `workspaces` and canonical `billing_accounts`.
- Added forward migrations `0035_media_deletion_reservations.sql` and `0036_admin_billing_plan_sync.sql` (among prior Phase 5 migration work). Local database only.

### Changed files and tests

The existing working tree contains earlier approved audit implementation edits. Phase 5 deliverables include the `phase5/playwright/*-lifecycle.spec.ts` functional specs, `phase5/*-concurrency.test.ts` DB-backed concurrency tests, API publisher/worker/media/token/admin regressions, migrations `0035`/`0036`, and SQL fixtures `0031`/`0036`. See `git status` for the full preserved working-tree file list; no existing changes were discarded.

### Verification results

- Full Playwright functional suite: 23 passed / 0 failed.
- Full uncached repository suite: 908 passed / 0 failed (API 578, App 83, Shared 105, Extension 32, CLI 103, root 7).
- Local SQL fixtures: 10/10 passed; migration validator reports 36 canonical migrations.
- Forced uncached typecheck: 9/9 passed. Forced uncached build: 6/6 passed.
- Focused API route and billing/publisher/worker suites: 153 and 73 tests passed, respectively.
- Local DB cleanup/integrity completed; synthetic p5 user/workspace/media/post counts and key orphan/reservation/processing checks are zero.

### Known limitation and status

Local Supabase `mailer_autoconfirm=true` suppresses confirmation-email delivery, preventing the browser email-verification link workflow from running. This is verified environment configuration, not a confirmed application defect. Live social providers, real Tigris ACLs, production payments, and deployed cron configuration remain intentionally untested.

**Status: PHASE 5 BLOCKED — VERIFIED ENVIRONMENT LIMITATION** for email-confirmation verification only; all executed local Phase 5 functional and regression tests passed. No commit, push, PR, or deployment.

## Email verification closure (2026-12-11)

Added `.ai/tasks/TASK-PRE-LAUNCH-AUDIT/phase5/playwright/email-verification.spec.ts` with browser signup, unconfirmed signin denial/no session, local Inbucket email extraction, verification navigation, confirmed signin, local redirect assertions, and persisted Free profile/workspace/billing checks.

Local root cause: `packages/db/supabase/config.toml` is intentionally minimal; the running local Auth container had auto-confirm enabled and an allowlist without the app callback. Temporarily recreated only the Auth container with `GOTRUE_MAILER_AUTOCONFIRM=false` and the exact localhost callback allowlisted. Kept PostgreSQL/Inbucket running; no database reset or production configuration changes. Restored the Auth container from its captured original environment after verification and confirmed `mailer_autoconfirm=true` again.

Verification: new Playwright test 1/1 passed; focused auth lifecycle browser regressions 4/4 passed; `bun test apps/app/src/lib/auth-gate.test.ts` 11/11 passed. Synthetic user/workspace and test-created emails were removed while preserving pre-existing Inbucket messages. Temporary dashboard/API processes were stopped. No application code or persistent Supabase config changed.

**Status: PHASE 5 PASSED.** Live external provider and production payment readiness remain untested by design.
