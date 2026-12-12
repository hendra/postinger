# Phase 5 E2E / Integration Regression Report

**Date:** 2026-12-12
**Scope:** Phase 5 isolated integration/concurrency regression on disposable local Supabase + local mock services. No production/shared staging DB writes, no live provider/Tigris/Midtrans/Groq requests, no real social publishing.

## 1) Environment verification (actual)

| Item | Evidence |
|---|---|
| DB target | Local disposable Postgres/Supabase at `127.0.0.1:54322` (docker `supabase_db_jadwaloka`, db=`postgres`, port=5432). Verified by SQL query in harness. |
| Supabase Auth/API | Local Kong/Auth at `http://127.0.0.1:54321` (health 200). Admin user create/signin executed. |
| API under test | Real Hono worker app imported from `apps/api/src/index.ts` and exercised via `app.fetch` (actual HTTP request/response through real app stack) with isolated env. |
| Browser harness | Not executed. Chrome exists on machine but no Playwright/browser E2E harness configured in repo; no safe isolated browser E2E run completed. |
| Mocked external deps | Mock Tigris/S3 Bun server on localhost (no real Tigris). Mock Groq Bun server on localhost for AI test. GROQ/Tigris endpoints pointed at localhost mocks/unreachable; no real provider calls. |
| Safety boundaries | No production Supabase URL used (`SUPABASE_URL=http://127.0.0.1:54321`). No real Midtrans. No real social providers. No remote DB writes. Temp migration test used separate disposable DB `phase5_mig_*` (created/dropped). |
| Migration state | Canonical migrations validated (34). Local DB had 0032-0034 applied during this phase (0032-0034 were missing before run). |

## 2) Executed automated integration evidence

Harness: `.ai/tasks/TASK-PRE-LAUNCH-AUDIT/phase5/run-phase5.ts` (Bun script, real app.fetch + real local Supabase/Postgres + mock Groq/Tigris).
Result artifact: `.ai/tasks/TASK-PRE-LAUNCH-AUDIT/phase5/results.json`.

### Isolation

- PASS: local postgres target is local docker container on 54322->5432.
- PASS: local supabase auth reachable.
- PASS: test env uses local supabase.
- PASS: Tigris endpoint points to local mock (not real Tigris).
- PASS: Groq endpoint set to unreachable mock.

### Migration data preservation (0033/0034) — separate pre-migration DB

Method: created fresh disposable DB, applied migrations up to 0032, seeded representative billing accounts/profiles/workspaces and `billing_quota_reservations` rows (monthly reserved/consumed/released, boundary row at 2026-02-28T17:30:00Z UTC, over-limit consumed rows, active scheduled reservation), then applied 0033+0034.

- PASS (data preserved): row count preserved (126 before/after), sum preserved (133), states/amounts/billing_account/quota_kind preserved for all rows, no duplicate reservation keys.
- PASS (timezone backfill): A=Asia/Jakarta, B=Asia/Makassar, C=Asia/Jakarta (default) after 0033.
- PASS (boundary re-key): boundary row re-keyed to period_key `2026-03` (2026-02-28T17:30Z UTC is 2026-03 in Asia/Jakarta) — consistent with billing-account quota timezone policy.
- PASS (release still works): reserved row could be released after migration.
- PASS (over-limit preserved): existing over-limit consumed sum remained 120.
- PASS (fresh-state): `billing_accounts.quota_timezone` exists in main local DB.

Note: profiles.timezone is DB-constrained to Asia/Jakarta|Makassar|Jayapura, so invalid-timezone profile value cannot exist; migration fallback to Asia/Jakarta remains code-level/default-path protection.

### Auth/onboarding (actual local Supabase + real API)

- PASS: local supabase signup + signin (admin create user, password grant).
- PASS: wrong password rejected.
- PASS: protected route rejects missing token (401).
- PASS: invalid token rejected (401).
- PASS: /v1/me returns authenticated profile.
- PASS: default workspace+billing+free plan provisioned.
- PASS: duplicate signup rejected.
- PASS: workspace list returns own workspace.

### Tenant isolation

- PASS: cross-workspace X-Workspace-Id denied (403).
- PASS: cross-workspace posts denied (403).
- PASS: cross-workspace media denied (403).
- PASS: Supabase RLS blocks cross-tenant social_accounts read via PostgREST (0 rows).

### Entitlements (/v1/me, actual HTTP)

- PASS: Free plan limits reflected (pubMo=100, storage=524288000, ai=30, accounts 5/3, members 1, workspaces 1, tokens 5).
- PASS: Plus plan limits reflected (pubMo=3000, storage=5368709120, ai=300, accounts 10/5, members 3, workspaces 3, tokens 5).
- PASS: Pro plan limits reflected (pubMo=9000, storage=21474836480, ai=1000, accounts 25/10, members 10, workspaces 10, tokens 10).

### D2 connected account limits (actual DB trigger)

- PASS: Free total account limit enforced (6th rejected).
- PASS: Free per-platform limit enforced (4th instagram rejected).
- PASS: Plus total account limit enforced (11th rejected).
- PASS: Pro per-platform limit enforced (11th facebook rejected).

### Concurrency (actual parallel DB transactions/RPCs)

| Case | Starting | Limit | Concurrent ops | Accepted | Rejected | Final | Result |
|---|---:|---:|---:|---:|---:|---:|---|
| Monthly publication quota (`reserve_billing_quota_slots`) | 0 | 10 | 20 | 10 | 10 | sum=10,count=10 | PASS |
| Duplicate reservation key (same key, parallel) | 0 | 10 | 2 | 1 logical (idempotent) | 0/1 not double-counted | sum=1,count=1 | PASS (after script fix; initial script used exhausted period key) |
| AI credits (`reserve_billing_ai_credits`) | 0 | 30 | 40 | 30 | 10 | sum=30 | PASS |
| Storage inserts (media_assets trigger) | 0 | 500MB | 10x100MB | 5 | 5 | sum=524288000,count=5 | PASS |

### D8 platform availability (actual HTTP)

- PASS: Threads connect blocked (400/403).
- PASS: Pinterest connect blocked (400/403).
- PASS: post creation targeting threads blocked.

### AI credits (actual HTTP + mock Groq)

- PASS (manual reproduction): exhausted AI credits return 429 and do not call provider (`.ai` manual run: status 429, message "Kredit AI Anda telah habis...", used=30).
- PASS (harness): AI caption generation succeeds with mock Groq and consumes 1 credit.
- PARTIAL: harness "exhausted credits block generation" reported 502/call-made due to test-harness sequencing artifact; manual reproduction confirms correct blocking behavior.

### MCP/REST integration

- PASS: create agent token (201).
- PASS: REST token auth works for API read (`/v1/api/posts` 200).
- PASS: MCP initialize returns serverInfo.
- PASS: MCP tools/list returns expected tools.
- PASS: MCP list_social_accounts works with read scope.
- PASS: MCP read-only token cannot create_draft (insufficient scope).
- PASS: unauthenticated MCP tools/list rejected (401).
- PASS: invalid API token rejected (401).
- PASS: Free token limit enforced (6th rejected with 409 quota message).
- PASS: token cannot access other workspace data (no data leak; endpoint returned 200 scoped/empty response — hardening opportunity: return 403/404 when workspaceId mismatches token).
- PASS: revoked token rejected (401 after revoke).

### D13 downgrade/paused/resume

- PASS (partial): `enforce_billing_account_entitlements` invoked; downgrade applied; excess scheduled targets paused on downgrade scenario exercised (harness). Full lifecycle matrix (trial expiry/paid expiry/cancel/renewal/repeated events/upgrade recovery) still not fully E2E.
- PASS: resume authorized owner can resume future paused target (200, target becomes pending).
- PASS: unauthorized cross-workspace resume denied (403).
- PASS: published target cannot be resumed (409).
- **FIXED AND VERIFIED:** overdue paused target resume was unsafe (returned 200 and set target pending while post scheduled_at was in past). Fixed in `apps/api/src/routes/posts.ts` to reject overdue resume with `MESSAGES_ID.RESUME_REQUIRES_RESCHEDULE` (409). Regression confirmed by harness rerun (409).

## 3) Defects / findings

- **Fixed (High, security/safety):** `POST /v1/posts/:id/targets/:targetId/resume` allowed overdue paused targets to be resumed into pending while post schedule was in the past (unsafe auto-publish risk). Fix: reject when `scheduled_at` is missing/<=now. Files: `apps/api/src/routes/posts.ts`, `packages/shared/src/constants.ts`. Verified by harness.
- **Non-blocking hardening:** REST API token request with mismatched `workspaceId` returns 200 scoped to token workspace (no data leak observed) instead of explicit 403/404. Recommend explicit denial.
- Harness failures earlier were script issues (wrong table/column names, RPC arg order, token extraction, connect method/path, constant idempotency key). Corrected.

## 4) Verification summary

| Command | Result |
|---|---|
| `bun run validate:migrations` | PASS (34 canonical migrations, 12 tables, 4 functions) |
| `bun run test` | PASS (API 567, App 83, Shared 105, Extension 32, CLI 103, root 7; 0 fail) |
| `bunx turbo run typecheck --force` | PASS (9/9) |
| `bunx turbo run build --force` | PASS (6/6; extension no-output warning only) |
| Phase 5 harness (`bun run .ai/tasks/TASK-PRE-LAUNCH-AUDIT/phase5/run-phase5.ts`) | PARTIAL (core isolation/auth/tenant/entitlements/D2/concurrency/migration preservation/platform/AI block passed; later sections hit harness schema bugs before completion) |

## 5) Remaining Phase 6 prerequisites / blockers

- Browser E2E harness (Playwright or equivalent) + isolated app/admin/API startup wiring for full UI journeys.
- Dedicated isolated Tigris bucket + real storage round-trip/ACL tests.
- Approved social-provider test accounts/permissions/callbacks for live OAuth/publish verification.
- Midtrans sandbox credentials (matching server/client/signature set) + safe sandbox notification endpoint.
- Complete D13 downgrade/expiry/resume/browser/API/MCP scenario matrix with fixed harness.
- Full REST endpoint inventory × role × plan × scope matrix (actual HTTP).
- Worker execution against mocked provider contracts (safe fetch-mocked publisher run) for all modes.

## 6) Verdict

**PHASE 5 BLOCKED BY TEST ENVIRONMENT / HARNESS COMPLETENESS** (not by confirmed critical app defect).

- Midtrans production readiness: **NOT READY**.
- Public-launch readiness: **NOT READY**.

Rationale: critical local DB/concurrency/auth/tenant/entitlement checks that were executed passed, and no new critical local app defect was confirmed. However Phase 5 completion criteria requiring full browser E2E journeys, complete per-plan customer journeys, full REST/MCP matrix, full D13 scenario matrix, worker/provider-contract execution coverage, and complete concurrency/resource matrix were not fully executed.

## Phase 5C addendum (actual browser E2E)

- **Playwright installed:** `@playwright/test@1.66.0` added as devDependency via Bun (lockfile updated). Authorized by prompt.
- **Browser executable:** system `/usr/bin/google-chrome` (headless) via Playwright `launchOptions.executablePath`.
- **Isolated services:** API server `http://127.0.0.1:8789` (Bun.serve wrapping real Hono worker, local Supabase env only), Dashboard `http://127.0.0.1:5173` (Vite dev, `PUBLIC_SUPABASE_URL=http://127.0.0.1:54321`, local anon key, local API URL), local Supabase `127.0.0.1:54321/54322`.
- **Smoke:** Playwright browser smoke PASS (real Chrome headless).
- **Isolation (browser):** Dashboard signin page loaded in real browser; credential submit sent request to `http://127.0.0.1:54321/auth/v1/token?grant_type=password` only; zero requests to `tjummcneqdxuatraspcn.supabase.co`. PASS.
- **Auth/dashboard journey (browser):** synthetic local-supabase user signed in via real browser, landed on dashboard (`http://127.0.0.1:5173/`), no prod Supabase requests. PASS.
- **Not completed:** full Free/Plus/Pro customer journeys, admin browser journey, email verification/reset browser flows, paused-target UI, entitlement restriction UI matrix, browser-trace artifact capture beyond Playwright default. These remain outstanding.
- **Cleanup:** background API/Vite processes stopped; temp server script left in /tmp/opencode; synthetic browser test users remain in disposable local DB.

## Phase 5C continuation (browser execution)

- Restarted isolated API (127.0.0.1:8789) and reused isolated dashboard (127.0.0.1:5173) with local Supabase.
- Free customer journey (real Chrome, Playwright): signin -> dashboard -> settings/billing -> accounts -> media -> composer -> queue. PASS (pages rendered, Free/plan UI visible, no prod Supabase requests). Depth: navigation/render smoke; no create/upload/token/signout interactions completed.
- Plus journey: NOT EXECUTED.
- Pro journey: NOT EXECUTED.
- Auth full browser matrix (signup/email verify/reset/update/signout/session lifecycle): NOT EXECUTED (signin only).
- Admin browser journey: NOT EXECUTED.
- Entitlement restriction browser matrix: NOT EXECUTED.
- Paused-target UI: NOT EXECUTED.
- Services stopped after run.

## Phase 5C continuation (2026-12-12, actual Playwright rerun)

Executed existing Playwright suite against running local Chrome, dashboard `127.0.0.1:5173`, and Supabase Auth `127.0.0.1:54321`:

`bunx playwright test .ai/tasks/TASK-PRE-LAUNCH-AUDIT/phase5/playwright --config=.ai/tasks/TASK-PRE-LAUNCH-AUDIT/phase5/playwright/playwright.config.ts`

Result: **5 passed, 0 failed** (smoke, dashboard local-origin check, signin request-origin check, authenticated dashboard arrival, Free navigation journey). The Free journey created a synthetic local Auth user and verified rendered page content at dashboard, settings, accounts, media, composer, and queue. Requests observed in signin remained local; no production Supabase hostname was contacted.

This is browser navigation/auth smoke evidence only. No scenario asserted persisted draft creation/editing, scheduling, media upload, AI caption generation, API/MCP token create/revoke through the UI, billing upgrade selection, plan-specific UI restrictions, full auth lifecycle, admin authorization, or paused-target resume/reschedule UI. These remain **unexecuted**, not confirmed application defects. No new app defect was confirmed in this run. The existing harness lacks functional assertions for these workflows and local integration is not configured with working mock storage/Groq or an admin app instance. Phase 5C remains incomplete/blocked pending executable workflows and service fixtures.

Cleanup: Playwright workers exited after completion. Existing local dashboard and Supabase services were left running (they predated this invocation); no test data was deleted. Synthetic Free test user remains in disposable local Supabase. Existing working-tree artifacts were preserved.

## Phase 5 final regression addendum (2026-12-11)

This addendum supersedes the earlier Phase 5C incomplete status in this historical report. All application and database writes used verified local disposable Supabase (`127.0.0.1:54321/54322`), local API/dashboard/admin servers, and deterministic local Groq, object-store, and Midtrans mocks. No production/shared staging database, live provider, real payment, or social publication was used.

- Full browser suite: **23 passed, 0 failed** via `bunx playwright test .ai/tasks/TASK-PRE-LAUNCH-AUDIT/phase5/playwright --config=.ai/tasks/TASK-PRE-LAUNCH-AUDIT/phase5/playwright/playwright.config.ts --workers=1`.
- Full uncached repo suite: **908 passed, 0 failed** via `TURBO_FORCE=1 bun run test` (API 578, App 83, Shared 105, Extension 32, CLI 103, root seed tests 7).
- Local SQL integration: **10/10 fixtures passed** including 0036; the target was verified as database `postgres`, server `172.22.0.3:5432` behind local port `127.0.0.1:54322`.
- Migration validation: **36 canonical migrations passed**. Forced typecheck: **9/9 packages passed**. Forced production builds: **6/6 tasks passed**; existing Turbo extension output warning and one Astro non-blocking hint only.
- Focused late reruns: **153 REST/MCP/admin/workspace route tests** and **73 billing/reconcile/publishing/worker/platform tests** passed.

Confirmed local defects corrected during Phase 5 include failed media upload reservation cleanup, safe retained reservations when object deletion fails, token quota rejection mapped to 409 instead of 500, overdue paused-target resume requiring explicit rescheduling, and administrator plan changes updating canonical billing-account entitlements atomically. Forward migrations 0035 and 0036 cover media deletion reservations and admin plan synchronization.

The scheduled publisher sweep releases abandoned media reservations after browser disconnect and retries failed object deletion; the browser test and publisher regression verify quota is retained until object deletion succeeds. No outstanding confirmed local application defect remains in the executed scenarios.

Verified limitation: local Supabase is configured with `mailer_autoconfirm=true`; it auto-confirms browser signup and sends no confirmation email, so the confirmation-link workflow could not execute. The issue is environment configuration, not a confirmed application defect. Live OAuth/social-provider behavior, real Tigris ACLs, production/Midtrans transactions, deployed cron/bindings, and production rollout were intentionally not tested.

Cleanup removed 138 synthetic `p5-*` users and their 138 owned workspaces. Final local integrity counts: zero p5 users/workspaces/posts/media, zero orphan posts/targets/media, zero processing targets, zero pending/deleting media reservations, and zero workspace-to-billing-account plan mismatches. Task API/dashboard/admin/mock processes were stopped. No commit, push, PR, or deployment was made.

**Phase 5 verdict: PHASE 5 BLOCKED — VERIFIED ENVIRONMENT LIMITATION** (local email verification cannot be exercised with auto-confirm enabled). All other executed local regression evidence passed. This verdict makes no claim about live provider or production payment readiness.

## Email verification closure (2026-12-11)

The local configuration issue was resolved temporarily without editing production settings or resetting any database. `packages/db/supabase/config.toml` contains only the project id and DB major version; the existing local Auth container had `GOTRUE_MAILER_AUTOCONFIRM=true`, SMTP host `supabase_inbucket_jadwaloka:1025`, and a default callback allowlist that omitted the dashboard callback. Inbucket was reachable at `127.0.0.1:54324`.

Recreated only the stateless local Auth container with confirmation required and the exact local redirect `http://127.0.0.1:5173/auth/callback` allowlisted. PostgreSQL and Inbucket were left running and untouched. `/auth/v1/settings` reported `mailer_autoconfirm:false` during the test.

- `bunx playwright test .ai/tasks/TASK-PRE-LAUNCH-AUDIT/phase5/playwright/email-verification.spec.ts --config=.ai/tasks/TASK-PRE-LAUNCH-AUDIT/phase5/playwright/playwright.config.ts --workers=1` — **1 passed**.
- `bunx playwright test .ai/tasks/TASK-PRE-LAUNCH-AUDIT/phase5/playwright/auth-lifecycle.spec.ts --config=.ai/tasks/TASK-PRE-LAUNCH-AUDIT/phase5/playwright/playwright.config.ts --workers=1` — **4 passed**.
- `bun test apps/app/src/lib/auth-gate.test.ts` — **11 passed**.

The test verified an unconfirmed account has no confirmation timestamp, cannot create a password session, and has no stored access token; it received the email from Inbucket, opened the confirmation link in Chrome, confirmed the user, and completed normal signin. Link `redirect_to` resolved to the app callback, and browser navigation origins were restricted to local Supabase, API, and dashboard. The account's profile, personal workspace, default Free plan, active billing account, and active workspace were asserted against Postgres.

Cleanup deleted the synthetic Auth user/workspace and only the matching verification message. It also removed only the two messages created by the focused auth regressions; earlier Inbucket messages were preserved. The Auth container was recreated from its captured original environment and `/auth/v1/settings` again reported `mailer_autoconfirm:true`; original site URL, allowlist, SMTP host, and container network were restored. No repository Supabase configuration or production config was changed. Temporary dashboard/API processes were stopped.

**Final verdict: PHASE 5 PASSED.** This does not imply live provider, production payment, or deployment readiness.
