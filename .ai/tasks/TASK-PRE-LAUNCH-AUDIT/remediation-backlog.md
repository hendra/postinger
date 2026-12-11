# Pre-Launch Audit Remediation Backlog

These are audit prerequisites, product decisions, and confirmed launch gaps; they are not application code fixes performed during this audit. Product owner approval is still required for the publishing-rule conflicts. “Launch-blocking” describes the stated public-launch gate, not a claim that a defect was reproduced in production.

## AUD-01 — Provide an isolated database and storage test environment

- **Severity:** P1
- **Affected feature:** Supabase migrations, RLS, tenant isolation, billing transaction integrity, media storage
- **Affected subscription plans:** Free, Plus, Pro
- **Expected behavior:** Destructive and stateful integration tests run on dedicated non-production services.
- **Actual behavior:** Phase 2 established and verified an empty disposable local Supabase/Postgres database on `127.0.0.1:54322`; applied the 31 canonical migrations and passed nine rollback-wrapped SQL fixtures. Tigris credential variables are present locally, but a dedicated test bucket and isolation were not verified; credentials were not used. Shared staging was not used.
- **Reproduction steps:** Inspect `.ai/tasks/TASK-PRE-LAUNCH-AUDIT/audit-report.md` Phase 2 results; the DB runner rejects any target other than local `127.0.0.1:54322/postgres`.
- **Relevant files:** `docs/environments.md`; `packages/db/supabase/config.toml`; `packages/db/supabase/tests/`
- **Evidence:** Nine SQL fixtures passed locally, including billing ownership/payment timing/scheduled changes/quota ledger; storage isolation remains unavailable.
- **Suggested remediation:** Provision a dedicated disposable Supabase/Postgres project and storage bucket, apply canonical migrations, configure a dedicated test URL and document identity/destination verification before tests.
- **Acceptance criteria:** Existing database SQL suite and selected RLS/billing cases pass on the verified disposable DB (completed); dedicated isolated storage round-trip/ACL and cleanup tests remain outstanding. No production or shared staging rows/objects were touched.
- **Launch-blocking:** Yes — tenant isolation and payment integrity are minimum launch gates.

## AUD-02 — Verify a real Midtrans sandbox lifecycle

- **Severity:** P1
- **Affected feature:** Midtrans checkout, notification, reconciliation and entitlement activation
- **Affected subscription plans:** Plus, Pro
- **Expected behavior:** Each supported sandbox payment method is verified through checkout, pending, settlement/failure/expiry/cancellation, duplicate/out-of-order notifications, amount/order/signature checks and idempotent entitlement changes.
- **Actual behavior:** Local `.dev.vars` was inspected in memory without outputting values. The server key has a sandbox prefix; the client key is present but lacks the sandbox prefix; production mode is false. No sandbox request, payment, notification or callback destination was verified.
- **Reproduction steps:** Existing `billing.test.ts`, `midtrans.test.ts` and reconciliation tests use mocks; no test transaction was created.
- **Relevant files:** `apps/api/src/routes/billing.ts`; `apps/api/src/lib/midtrans.ts`; `apps/api/src/cron/billing-reconcile.ts`; `apps/api/src/routes/billing.test.ts`; `apps/api/src/lib/midtrans.test.ts`; `packages/db/supabase/tests/0027_billing_payment_plan_timing.sql`; `packages/db/supabase/tests/0028_billing_scheduled_plan_changes.sql`
- **Evidence:** API provider tests remain mocked; SQL payment/plan transition fixtures passed locally. No live provider call took place. Local config reports a sandbox-prefixed server key, a client key without the sandbox prefix, and production mode false; the client credential must be verified/replaced as a sandbox credential before testing. No key values were emitted.
- **Suggested remediation:** After AUD-01, configure sandbox-only credentials and verified non-production callbacks; execute and record the full lifecycle, using synthetic billing accounts and approved sandbox payment methods.
- **Acceptance criteria:** Evidence covers sandbox checkout creation, correct amount/order, valid and invalid webhook signature, authoritative status lookup, duplicates/out-of-order statuses, pending/failure/settlement/expiry/cancel, DB rollback/idempotency, and plan effective time; no production credentials or real charges used.
- **Launch-blocking:** Yes — public launch requires verified payment integrity and the requested sandbox lifecycle.

## AUD-03 — Complete and separately authorize production payment integration

- **Severity:** P1
- **Affected feature:** Paid-plan checkout and payment lifecycle
- **Affected subscription plans:** Plus, Pro
- **Expected behavior:** Production payments process only after sandbox acceptance, provider account readiness and explicit production authorization; trusted server verification grants entitlements exactly once.
- **Actual behavior:** Production-mode checkout, webhook and reconcile paths return 503 / skip processing. Production payment support is intentionally disabled.
- **Reproduction steps:** Set Midtrans configuration to production mode in a safe unit fixture and inspect route/cron guards. Do not call a production provider.
- **Relevant files:** `apps/api/src/routes/billing.ts`; `apps/api/src/cron/billing-reconcile.ts`; `apps/api/src/lib/midtrans.ts`; `apps/api/wrangler.toml`
- **Evidence:** Source checks reject processing when `config.isProduction` is true; production mode is not activated by this audit.
- **Suggested remediation:** After AUD-02 passes and the product owner separately authorizes production integration, implement/enable the production-safe path and verify production credentials/bindings through deployment controls without exposing them.
- **Acceptance criteria:** Authorized production checkout and webhook lifecycle is provider-verified; no client-provided payment state or amount can grant an entitlement; transitions are atomic/idempotent; rollback and reconciliation procedures are documented; deployment setting cannot accidentally enable production early.
- **Launch-blocking:** Yes while paid plans are offered for purchase. Product may choose a separately approved launch without paid checkout, but no such limitation was approved here.

## AUD-04 — Add browser end-to-end coverage for essential user flows

- **Severity:** P1
- **Affected feature:** Auth/onboarding, composer, social account UX, billing, dashboard/admin
- **Affected subscription plans:** Free, Plus, Pro
- **Expected behavior:** Essential workflows are exercised in desktop/mobile browser and UI state reflects server state.
- **Actual behavior:** Chrome 159 is present, but no browser automation harness/script is configured. App/admin development env files point to the remote production Supabase project and were not used. No browser session was run.
- **Reproduction steps:** Inspect workspace `package.json` scripts and test files; run root tests, which contain no browser session execution.
- **Relevant files:** `apps/app/package.json`; `apps/admin/package.json`; `apps/website/package.json`; `apps/app/src/`; `apps/admin/src/`
- **Evidence:** Root/app/admin scripts expose test/typecheck/build but no browser E2E script; direct app suite has 83 unit tests.
- **Suggested remediation:** Use an existing project-compatible browser framework if available in the deployment environment, or add minimal E2E infrastructure permitted by task scope; point it only at isolated services and synthetic accounts.
- **Acceptance criteria:** Inject local Supabase URL/anon/service-role configuration into local app/API instances and run a browser harness against those instances; never use the remote URL from the checked-in development env files. Signup/signin, workspace, composer, media, billing, admin, mobile and accessibility journeys produce recorded results.
- **Launch-blocking:** Yes for core workflow/UI readiness.

## AUD-05 — Resolve publishing and quota business-rule conflicts

- **Severity:** P1
- **Affected feature:** Publishing validation, composer, API, MCP, background worker, pricing and entitlements
- **Affected subscription plans:** Free, Plus, Pro
- **Expected behavior:** One product-approved rule set is consistently enforced across frontend, REST API, MCP and publisher.
- **Actual behavior:** Supplied rules and repository source differ: Instagram carousel/story rules; Facebook story/reel variants; YouTube Shorts orientation/duration; monthly quotas; account-cap scope; UTC provider limits versus workspace-local plan quotas; plus added Threads/Pinterest behavior.
- **Reproduction steps:** Compare the rules in the user-provided audit request with `packages/shared/src/platform-rules.ts`, `packages/shared/src/schemas.ts`, `packages/shared/src/plans.ts`, `packages/shared/src/constants.ts`, `apps/app/src/pages/Composer.tsx`, publisher modules and website plan display.
- **Relevant files:** `packages/shared/src/platform-rules.ts`; `packages/shared/src/schemas.ts`; `packages/shared/src/plans.ts`; `packages/shared/src/constants.ts`; `apps/app/src/pages/Composer.tsx`; `apps/api/src/publishers/`; `apps/website/src/data/site.ts`; `.ai/context/business-rules.md`
- **Evidence:** Source defines Instagram 2–10 carousel, 8 MiB JPEG/aspect constraints; current plans define 100/3,000/9,000 monthly publications; provider counter uses UTC; no explicit Story flow or YouTube Shorts orientation/3-minute shared validation found. Existing tests also contain older quota references.
- **Suggested remediation:** Obtain a product-owner decision for each listed conflict, update the authoritative business-rule docs, then align central schemas and all clients/workers/tests. Do not infer rules from provider behavior without product approval.
- **Acceptance criteria:** Approved rule table specifies attachment counts/types, captions, Story/Reel/Shorts support, media metadata, plan/account/monthly/daily limits and reset timezone; boundary tests demonstrate matching UI/API/MCP/worker behavior; docs and plan display match runtime configuration.
- **Launch-blocking:** Yes for rules affecting what customers may publish or what they are charged/entitled to.

## AUD-06 — Execute the isolated tenant/RLS, billing and quota SQL suite

- **Severity:** P1
- **Affected feature:** Tenant isolation, billing ownership, transaction atomicity, quota concurrency
- **Affected subscription plans:** Free, Plus, Pro
- **Expected behavior:** Database policies/RPCs reject unauthorized access and concurrent attempts cannot overrun limits or grant wrong entitlements.
- **Actual behavior:** Nine SQL fixture files passed on the isolated local database, including selected RLS, billing, plan transitions and sequential quota/constraint cases. Concurrent quota races, complete role/route coverage and full per-plan limits were not tested.
- **Reproduction steps:** Run the local target-guarded SQL fixture runner; do not use shared staging or production.
- **Relevant files:** `packages/db/supabase/migrations/0012_workspaces_and_mcp_tokens.sql`; migrations `0018`, `0023`–`0029`; `packages/db/supabase/tests/`
- **Evidence:** Nine fixture files returned success on local PostgreSQL; `bun run validate:migrations` validated 31 canonical migrations. Existing quota fixture confirms five YouTube accounts fit under Free's total cap and the sixth is rejected.
- **Suggested remediation:** Run all canonical SQL tests against the dedicated test project, including cross-user/workspace RLS, billing-owner checks, payment idempotency/rollback and quota race tests; record database version and result.
- **Acceptance criteria:** Preserve nine passing local fixtures; add evidence for concurrent quota races, full role/route coverage, and all-plan boundaries. Existing fixtures use transactions/rollback; test DB only.
- **Launch-blocking:** Yes.

## AUD-08 — Reconcile stale agent context and website/runtime rule documentation

- **Severity:** P2
- **Affected feature:** Product documentation, support and test planning
- **Affected subscription plans:** Free, Plus, Pro
- **Expected behavior:** Agent and product docs describe current Free/Plus/Pro billing, quota and platform policy.
- **Actual behavior:** `.ai/context/business-rules.md` says billing is not implemented, while current website, shared plans, billing routes and migrations implement paid plans and sandbox checkout. Other docs refer to old plan names or limits.
- **Reproduction steps:** Compare `.ai/context/business-rules.md` and `.ai/context/architecture.md` with `packages/shared/src/plans.ts`, `apps/website/src/data/site.ts`, and migrations 0018–0029.
- **Relevant files:** `.ai/context/business-rules.md`; `.ai/context/architecture.md`; `packages/shared/src/plans.ts`; `apps/website/src/data/site.ts`; billing migrations.
- **Evidence:** Direct static contradiction; no functional defect inferred.
- **Suggested remediation:** Update stale context after product decisions in AUD-05, preserving the distinction between implemented sandbox code and disabled production processing.
- **Acceptance criteria:** Docs identify current plans/prices and quotas; state that payment mode is manual and production processing remains disabled until accepted; no outdated “billing not implemented” or obsolete cap remains.
- **Launch-blocking:** No by itself; the underlying unresolved product rules remain covered by AUD-05.

## AUD-09 — Verify real provider, storage and production infrastructure prerequisites

- **Severity:** P1
- **Affected feature:** Social OAuth/publishing, media storage, cron/recovery, deployment security
- **Affected subscription plans:** Free, Plus, Pro
- **Expected behavior:** Provider approvals, dedicated staging resources, production bindings/secrets, media URLs, monitoring and recovery are validated for intended workload.
- **Actual behavior:** Only repository config was inspected. Docs disclose staging resource sharing and outstanding Meta/Pinterest approval prerequisites; deployment state was not queried.
- **Reproduction steps:** Review `docs/environments.md` and `apps/api/wrangler.toml`; no live environment check was performed.
- **Relevant files:** `docs/environments.md`; `apps/api/wrangler.toml`; `apps/app/wrangler.toml`; `apps/admin/wrangler.toml`; publisher modules.
- **Evidence:** Static docs explicitly call out shared staging and provider access approval. No live status evidence exists.
- **Suggested remediation:** Provision separate staging Supabase/Tigris, complete provider review/scopes, then perform bounded synthetic smoke tests and production configuration review with secret-safe tooling.
- **Acceptance criteria:** Each approved platform can connect and publish using dedicated test accounts; storage round-trip/ACL and URL are verified; production bindings, cron, alerts, timeouts and recovery are confirmed without exposing secret values; no shared production state is used for staging tests.
- **Launch-blocking:** Yes for every platform/service advertised as launch-ready; unsupported platforms must be explicitly excluded by approved product scope.

## Implementation pass (2026-12-12, D1-D13)

### Addressed in code/migration (local verification only)
- AUD-05 partial: D1-D13 code-path alignment implemented for shared rules/plans, API validation/publishers, MCP/REST-facing limits, composer/dashboard/marketing, and DB migration 0032. Live provider behavior still unverified.
- D2 account-cap mismatch: per-platform cap now enforced in code + DB trigger; SQL fixture 0005 updated to new rule.
- D8 public availability: Threads/Pinterest blocked for new connect/publish; marketing updated.
- D13 downgrade safety: paused targets/read-only workspaces/token disable/resume endpoint added; no auto-delete.

### Remaining / blocked
- AUD-01 storage isolation: no dedicated isolated Tigris bucket/ACL round-trip.
- AUD-02/AUD-03: Midtrans sandbox lifecycle and production enablement remain blocked/not authorized.
- AUD-04: browser E2E harness and isolated browser runs missing.
- AUD-06: DB concurrency/race coverage still missing (quota/storage/AI credits/token creation); only transactional SQL fixtures ran.
- AUD-09: real provider/staging/production infrastructure verification still required.
- New: add focused automated tests for AI credit reserve/finalize/release boundaries, storage reserve/reconcile, D13 paused-target resume flow, and per-platform account limit route cases against real local DB or richer mocks.

## Focused Blocker Remediation (2026-12-11)

### F-01 — MCP AI credit enforcement bypass
- **Status:** RESOLVED
- **Root cause:** MCP `generate_caption` called `generateCaptionWithGroq` directly (no reservation/finalize/release).
- **Fix:** Shared `generateCaptionWithCredits` service used by REST caption and MCP `generate_caption`; reserve before provider, consume on success, release on failure/timeout, 429 before provider when exhausted.
- **Files:** `apps/api/src/lib/ai-generation.ts`, `apps/api/src/routes/ai.ts`, `apps/api/src/routes/mcp.ts`.
- **Tests:** `apps/api/src/lib/ai-generation.test.ts` (5 pass); existing `ai.test.ts`, `mcp.test.ts` pass.
- **Remaining:** no live Groq/DB-RPC concurrency test.

### F-02 — Publication quota timezone mismatch
- **Status:** RESOLVED (with model note)
- **Root cause:** monthly publication quota period used UTC (`getUtcMonthWindow`) while daily usage used owner profile timezone; no single canonical quota timezone.
- **Fix:** canonical `billing_accounts.quota_timezone` (default Asia/Jakarta, backfilled from owner profile timezone); local month window for quota reservation/reporting/AI credit periods; `check_billing_publication_quota` accepts app period key; historical monthly reservation rows re-keyed by migration 0034.
- **Files:** `apps/api/src/lib/plans.ts`, `apps/api/src/lib/post-creation.ts`, `apps/api/src/services/posts.ts`, `apps/api/src/routes/mcp.ts`, `apps/api/src/lib/ai-generation.ts`, `apps/api/src/routes/ai.ts`, migrations `0033_quota_timezone_policy.sql`, `0034_rekey_monthly_quota_periods.sql`.
- **Tests:** `apps/api/src/lib/quota-timezone.test.ts` (3 pass); plans/posts/mcp regressions pass.
- **Model note / remaining:** quota timezone is canonical per billing account (not mutable per profile change). Product owner should confirm backfill source (owner profile timezone) is acceptable for all existing billing accounts; no DB concurrency boundary test beyond unit/local migration apply.

## Phase 5 update (2026-12-12)

- **AUD-01 (partially improved):** Local disposable Supabase/Postgres+Auth integration executed with isolated env and mock Tigris/Groq. Still missing dedicated isolated Tigris bucket/ACL round-trip and browser E2E harness.
- **AUD-04 (still blocked):** No browser end-to-end run executed. Chrome present but no Playwright harness wired; app/admin dev env files still point to remote Supabase and were not used.
- **AUD-06 (improved):** Real DB integration + concurrency evidence added (quota reservation RPC parallelism, AI credit parallelism, storage trigger parallelism, duplicate reservation key idempotency, migration 0033/0034 data preservation on separate temp DB). Full per-plan scenario matrix, full D13 downgrade/expiry/resume, and full route-level role matrix remain incomplete.
- **New harness artifact:** `.ai/tasks/TASK-PRE-LAUNCH-AUDIT/phase5/run-phase5.ts` and `results.json` (evidence; some later sections incomplete due harness schema mismatch, not confirmed app defect).
- **No new confirmed critical app defect** from executed real integration/concurrency checks. AI credit exhaustion blocking confirmed by manual repro (429, no provider call).

## Phase 5C — remaining functional browser coverage

- **Status:** OPEN / NOT EXECUTED (coverage gap, not a confirmed product defect).
- Existing Playwright execution completed 5 passing navigation/auth smoke checks, but does not assert persisted workflow state.
- Still required: draft create/edit, scheduled post, synthetic media upload, AI caption, API/MCP token create/revoke, billing upgrade selection, Free/Plus/Pro UI entitlement comparison, auth lifecycle, admin authorization, and paused-target resume/reschedule UI.
- Blocker: current harness contains no functional workflow assertions and environment fixtures do not provide verified mock storage/Groq/admin service wiring. Existing report documents the run and scope accurately.

## Phase 5 disposition (2026-12-11)

The following local findings were reproduced and corrected, with focused regression coverage:

- Failed browser PUT left an unattached storage reservation pending. Composer now cleans the failed batch. Failed object DELETE retains its reservation and is retried by the scheduled server sweep; migration 0035 supports deletion state. Browser and worker tests pass.
- Agent-token quota RPC rejection was surfaced as HTTP 500. It now maps to the quota-specific 409; route and concurrent-cap tests pass.
- Admin workspace plan mutation changed only the workspace display row and left canonical billing entitlements Free. Migration 0036 adds an atomic service-only billing-account plan update and shared workspace synchronization; API, browser, and rollback SQL tests pass.
- Overdue paused targets now require explicit rescheduling before resume; browser regression covers overdue, duplicate, unavailable platform, and revoked account rejection.

Phase 5 local regression passed as recorded in `e2e-regression-report.md` and `checklist.md`. The sole verified environment limitation is local Supabase `mailer_autoconfirm=true`, which suppresses verification emails; do not treat this as a product defect. Live provider, production payment, and deployment readiness remain outside this Phase 5 local test result.

## Email verification closed (2026-12-11)

The final local-only blocker is resolved. Root cause was the local Auth container's `GOTRUE_MAILER_AUTOCONFIRM=true`; local SMTP already targeted Inbucket, while the callback allowlist lacked the dashboard's `127.0.0.1:5173/auth/callback`. Confirmation was enabled temporarily by recreating only the Auth container with local values. The database and Inbucket were not restarted or reset. The container's captured original environment was restored after the test.

New executable coverage: `phase5/playwright/email-verification.spec.ts`. The test passes signup, pre-confirm signin rejection, Inbucket delivery, browser link verification, local redirect, confirmed signin, and Free workspace/billing assertions. Focused auth browser and auth-gate tests also pass. Synthetic user/workspace and only messages created during this run were removed. No unresolved Phase 5 local coverage blocker remains; final verdict is **PHASE 5 PASSED**.
