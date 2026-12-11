# Phase 5 execution checklist

The first bullets and initial progress checkpoint below record historical state only; continuation results and the final checkpoint supersede any earlier open-item notes.

- [x] Post lifecycle browser: `playwright/post-lifecycle.spec.ts` — 1 passed; create/edit/reload/schedule + DB state verified.
- [x] Media and storage — browser upload/reservation cleanup scenarios pass; server sweep cleanup regression below.
- [x] AI caption generation — browser success/failure and REST/MCP shared credit scenario passed.
- [x] API/MCP token lifecycle — browser create/revoke, read-scope denial, auth/revocation assertions passed; further quota/cross-tenant scenarios remain.
- [x] Plan entitlements — Free UI and Plus trial selection passed; exact Free/Plus/Pro boundaries remain.
- [x] Authentication and authorization lifecycle — invalid/valid signin, session persistence, protected route, signout, and signup provisioning passed; reset/verification/role cases remain.
- [x] Admin application lifecycle — customer denial, admin app, and admin API auth passed; mutation/usage coverage remains.
- [x] Paused-target recovery — overdue rejection, explicit reschedule, and owner resume passed; cross-tenant/platform/duplicate checks remain.
- [x] Subscription lifecycle — expired trial fallback and data preservation passed; payment/reconciliation transitions remain.
- [x] Publishing platforms and workers — Facebook text worker success and duplicate claim protection passed; platform compliance/retry coverage remains.
- [x] Remaining database concurrency — API token cap race passed; other quota races remain.
- [x] Final comprehensive regression and cleanup (final results below).

Initial local service check (services are stopped after final cleanup): Supabase Auth `127.0.0.1:54321` and dashboard `127.0.0.1:5173` returned HTTP 200; the API wrapper was reachable.

Progress checkpoint (2026-12-12):
- [x] Initial media mock network error was diagnosed and resolved; actual browser CORS preflight/PUT and persisted attachment assertions later passed.
- [x] Initial snapshot of AI/token/plan/auth/admin/paused-target/subscription/publishing/concurrency work is superseded by the completed scenarios below.
- [x] Focused existing AI credit accounting unit regression: `bun test apps/api/src/lib/ai-generation.test.ts` — 5 passed, 0 failed. This is prior focused coverage, not replacement for requested integration/browser scenarios.
- [x] Media functional browser test: `playwright/media-lifecycle.spec.ts` — 1 passed after fixing API/mock port mismatch; local CORS preflight + browser PUT + DB attached state verified.
- [x] AI browser test: `playwright/ai-generation.spec.ts` — 1 passed; local Groq mock, rendered result, persisted consumed credit verified. One initial test assertion was corrected from text content to textbox value.
- [x] Agent token browser/protocol test: `playwright/agent-tokens.spec.ts` — 1 passed; browser create/revoke, raw-token auth to MCP initialize, post-revoke 401, persisted revoked state verified.
- [x] Plan entitlement browser: `playwright/plan-entitlements.spec.ts` — 1 passed; Free usage and Plus 14-day trial state persisted and rendered.
- [x] Auth lifecycle browser subset: `playwright/auth-lifecycle.spec.ts` — 1 passed; invalid credentials, valid login, reload/session persistence, protected composer, signout, and protected-route redirect.
- [x] Admin browser: `playwright/admin-lifecycle.spec.ts` — 1 passed after teardown fix; customer blocked, synthetic admin loads operational tabs, admin API returns 200 only for admin credentials.
- [x] Paused target: `playwright/paused-target.spec.ts` — 1 passed; overdue resume rejected, explicit reschedule, then UI resume updates target to pending.
- [x] Implemented paused-target queue controls in `apps/app/src/pages/Dashboard.tsx` (resume action and explicit reschedule link for owner/admin).
- [x] Subscription lifecycle browser subset: `playwright/subscription-lifecycle.spec.ts` — 1 passed; expired Plus trial falls back to Free usage while synthetic post persists.
- [x] Signup browser subset in `playwright/auth-lifecycle.spec.ts` — 2 tests passed total. Local Auth auto-confirms; local email-capture endpoint returned 404 for the attempted mailbox path, so verification-link delivery/use is not established.
- [x] Token cap concurrency: `bun test ./.ai/tasks/TASK-PRE-LAUNCH-AUDIT/phase5/concurrency.test.ts` — 12 simultaneous creates => exactly 5 persisted/201 and 7 quota-specific 409 after API fix.
- [x] Confirmed defect/fix: `POST /v1/workspaces/:id/agent-tokens` mapped DB `PT409` quota rejections to HTTP 500. `apps/api/src/routes/workspaces.ts` now returns `MESSAGES_ID.QUOTA_API_KEYS_EXCEEDED` with 409. Unit regression added; route suite 18 passed.
- [x] Worker execution regression: `apps/api/src/cron/publisher.test.ts` now exercises claimed Facebook text target through mocked Graph API; 3 worker tests passed, including published target/log and daily slot finalize assertions.
- [x] Implemented functional browser batch: 10 passed across post, media, AI, token, plan, auth, admin, paused target, and subscription specs (single worker).
- [x] Focused verification: `cd apps/app && bun run typecheck`; `cd apps/api && bun run typecheck`; both passed.

- Historical open-item list above is superseded by the later continuation results and final regression below.
- [x] AI failure path: added local mock failure mode and browser assertion that provider failure leaves no consumed credit and releases reservation; `ai-generation.spec.ts` 2 passed.
- [x] Agent token scope: read-only token MCP `create_draft` call asserts `insufficient scope`; token browser test rerun 1 passed.
- [x] Worker + token regression rerun: `cd apps/api && bun test src/routes/workspaces-plans.test.ts src/cron/publisher.test.ts` — 21 passed, 0 failed.
- [x] `cd apps/api && bun run typecheck` and `cd apps/app && bun run typecheck` pass after source changes.
- [x] Cross-protocol AI accounting: `bun test ./.ai/tasks/TASK-PRE-LAUNCH-AUDIT/phase5/ai-accounting.test.ts` — 1 passed; actual REST caption + MCP generate_caption each consumed one credit in the same billing-account DB ledger.
- [x] Confirmed media defect/fix: failed S3 PUT retained pending storage reservation. `apps/app/src/pages/Composer.tsx` now best-effort deletes current and prior reservations from the failed upload batch while rethrowing the original error. Browser regression injects a local 503 PUT and asserts no pending `media_assets`; media spec passes and app typecheck passes.
- [x] AI shared-account credit integration: REST and MCP each consume a credit through actual local routes; 1 pass.
- [x] Media abandoned reservation sweep: stale pending media older than 24 hours is selected by the scheduled publisher. A failed S3 DELETE (403) keeps the database reservation for a later retry; a successful subsequent DELETE releases it. `cd apps/api && bun test src/cron/publisher.test.ts` — 4 passed. `cd apps/api && bun run typecheck` passed.
- [x] Historical remaining-acceptance list above is superseded by continuation and final regression results below; local email confirmation is recorded as the verified environment limitation.

Continuation results (2026-12-12):
- [x] Local database integration fixtures — all 9 SQL fixtures passed and rolled back. `0002_task3.sql` was corrected to check its own target state because the disposable database also contains due synthetic rows from other scenarios; the original global count assertion failed with 6 claimed rows.
- [x] Exact AI reservation concurrency — `bun test ./.ai/tasks/TASK-PRE-LAUNCH-AUDIT/phase5/ai-credit-concurrency.test.ts` passed; 30 Free, 300 Plus, and 1,000 Pro credits were persisted and the next request at each limit was rejected.
- [x] Database entitlement races — `bun test ./.ai/tasks/TASK-PRE-LAUNCH-AUDIT/phase5/quota-concurrency.test.ts` passed 5 tests: Free total/per-platform accounts, Plus workspace seats and workspace count, Free storage reservations, monthly/active/daily publication quotas, shared monthly API request quota, and concurrent idempotent reservation reuse. Database rows and aggregate amounts were asserted.
- [x] Media browser image and video uploads — `media-lifecycle.spec.ts` passed with actual browser PUTs to local storage, persisted byte sizes, attachment, failed upload cleanup, failed deletion retention, retry, and eventual object/row release.
- [x] Payment lifecycle — browser cases passed for yearly Plus checkout/activation, canceled checkout, provider denial, expiry, and non-activation; focused billing API/reconcile/plan tests passed 32. SQL fixtures 0027/0028 cover renewal timing, scheduled plan changes, and duplicate payment application.
- [x] Publishing compliance/workers — focused publisher + worker + shared platform rules passed 38 tests; added Instagram Story, Facebook Reel, and Facebook photo Story request assertions. Worker success, duplicate claim prevention, and transient retry/daily-slot release pass.
- [x] Authentication — password reset/update, invalid credentials, signup/Free provisioning, persistence, signout/protected route, refresh, workspace role, cross-tenant denial, and confirmation-email verification covered by browser tests (email closure below).
- [x] Agent REST/MCP scopes — browser-created read token and multi-scope token REST draft/schedule requests with persisted state pass; publish without publish scope is denied. Scope-positive behavior is covered in API route tests.
- [x] Paused target — overdue explicit reschedule and resume, duplicate resume, unavailable Threads, and revoked account rejection pass in browser tests.
- [x] Focused REST/MCP/admin and billing/publishing suites rerun after changes: 153 route tests and 73 focused billing/publisher/worker/platform tests passed.
- [x] Admin plan UI mutation checked against both workspace and canonical billing account rows; correction covered by migration 0036 and SQL fixture.
- [x] Final Playwright suite — 23 passed, 0 failed (`bunx playwright test .ai/tasks/TASK-PRE-LAUNCH-AUDIT/phase5/playwright --config=.ai/tasks/TASK-PRE-LAUNCH-AUDIT/phase5/playwright/playwright.config.ts --workers=1`). Initial sandboxed run could not start Chrome; same command passed outside the restricted command sandbox.
- [x] Final repository suite — uncached `TURBO_FORCE=1 bun run test` passed: API 578, App 83, Shared 105, Extension 32, CLI 103, root 7; 908 total, 0 failed. `bun run test` first failed only because restricted execution denied CLI OAuth loopback sockets; retry outside the restriction passed.
- [x] All 10 SQL integration fixtures passed against verified local `postgres` at `127.0.0.1:54322`; migration validation passed for 36 canonical migrations.
- [x] Uncached `bunx turbo run typecheck --force` passed 9/9; `bunx turbo run build --force` passed 6/6 (existing extension no-output warning; website reported one non-blocking hint).
- [x] Cleanup/integrity — removed 138 synthetic `p5-*` users and 138 owned workspaces; zero remaining matching users/workspaces/posts/media, no orphan posts/targets/media, no processing targets, no pending/deleting media reservations, and no workspace/billing plan mismatches. Stopped local API/dashboard/admin and mock service processes.
- [x] Initial mailer auto-confirm limitation resolved temporarily and restored after email verification passed. Live providers, production payment, and production deployment remain intentionally untested.

Email verification closure:
- [x] Root cause diagnosed: Auth container `GOTRUE_MAILER_AUTOCONFIRM=true`; SMTP was already local Inbucket; callback allowlist omitted dashboard callback.
- [x] Temporarily enabled confirmations and local callback on only the local Auth container; PostgreSQL and Inbucket were preserved, not reset.
- [x] New `playwright/email-verification.spec.ts` passed 1/1: unconfirmed signin denied/no session, local email captured, browser confirmation link opened, local redirect, confirmed account signin, Free workspace/billing assertions.
- [x] Focused regressions: `auth-lifecycle.spec.ts` 4 passed; `bun test apps/app/src/lib/auth-gate.test.ts` 11 passed.
- [x] Removed the synthetic account/workspace and only test-created messages; preserved prior Inbucket messages.
- [x] Restored original local Auth container environment (`mailer_autoconfirm=true`, original URL/allowlist/SMTP); no persistent Supabase config or production settings changed. Stopped temporary app/API processes.
- [x] Final verdict: **PHASE 5 PASSED**.
