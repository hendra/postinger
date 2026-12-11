# Postinger Pre-Launch Audit Report

**Audit date:** 2026-12-11
**Scope:** Phase 1 static review/unit tests plus Phase 2 local disposable Supabase integration tests, focused CLI OAuth rerun, uncached production builds/typechecks, and safe external-configuration inspection. No application defect fixes, real social posts, financial transactions, production/shared staging database writes, or deployments were performed.

## Executive Summary

**Midtrans production integration: NOT READY.** The code explicitly refuses production checkout, webhook processing, reconciliation, and related paths when the payment environment is production. Local payment SQL fixtures pass, but Midtrans itself was not exercised; the inspected local server/client key prefix status needs reconciliation. Automatic recurring billing is not implemented and must not be represented as supported.

**Public launch: NOT READY.** No P0 defect was confirmed in the tests executed, but the launch gates are not met: browser customer journeys, full subscription enforcement/concurrency, real Midtrans sandbox lifecycle, social provider/storage integrations, and essential production bindings/monitoring remain unverified. Product-rule conflicts remain unresolved. Nine local SQL integration fixtures and the five formerly blocked CLI OAuth tests now pass in their isolated/test-only contexts; those results do not verify the missing end-to-end paths.

There is meaningful implementation and test coverage for API routes, social publishers, MCP, plan limits, OAuth helpers, and billing. That evidence is predominantly unit-level and mocked. It does not establish live provider, Supabase RLS, deployment, or browser readiness.

## Environment Details

- Bun `1.4.4`; Turbo `2.11.13`.
- Repository root working tree had pre-existing user changes before the audit. They were preserved.
- `docs/environments.md` says staging shares the production Supabase project and Tigris bucket. Staging was not used.
- Docker/Supabase CLI provided a disposable local Postgres/Supabase stack at `127.0.0.1:54322/postgres`; local database counts were confirmed empty before migrations. Canonical migrations were applied only to this local stack. Each SQL fixture was run with target guard and fixtures roll back.
- Browser Chrome 159 is installed, but no browser automation harness was found. The app/admin development env files point at remote Supabase, so those applications were not launched with their existing configuration. No remote database request was made.
- `apps/api/.dev.vars` was inspected in memory for Midtrans configuration status only; secret values were never printed or used. Server key had a sandbox prefix, client key lacked the sandbox prefix, and production mode was false. No provider request was made; the pair requires owner validation before sandbox testing.
- The five CLI OAuth loopback tests were rerun after explicit user approval using `127.0.0.1`; all focused tests passed.
- No live social provider, Groq, Midtrans, Tigris, Cloudflare, or Supabase request was made.

## Tests Executed

| Check | Result | Classification | Notes |
|---|---|---|---|
| Root `bun run test` | Exit 0 | Unit tests + static migration validation | Migration validation passed for 31 canonical migrations, 12 tables, and 4 functions. Turbo replayed cached logs for 5 workspace tasks; root seed tests ran 7 tests successfully. |
| API `bun test --isolate` | 559 passed, 0 failed | Unit/mocked integration | Executed uncached; 42 test files. External DB/provider behavior is mocked. |
| App `bun test` | 83 passed, 0 failed | Unit tests | 15 test files; no browser UI test. |
| Shared `bun test` | 100 passed, 0 failed | Unit tests | 3 test files; plan/schema/platform helpers. |
| Extension `bun test` | 32 passed, 0 failed | Unit tests | 5 test files. |
| CLI `bun test` | Phase 1: 98 passed, 5 loopback failures; Phase 2 focused auth/OAuth: 17 passed, 0 failed | Unit tests; loopback enabled for focused rerun | All five former OAuth listener failures passed under user-approved `127.0.0.1` loopback permission. Full CLI suite was not rerun. |
| `bun run typecheck`; `bunx turbo run typecheck --force` | Both exit 0; forced run 9/9 tasks, 0 cached | Static analysis | Forced run included an existing Astro hint and no errors. |
| `bun run build`; `bunx turbo run build --force` | Both exit 0; forced run 6/6 tasks, 0 cached | Production builds | API has no separate build script. Vite emitted a non-failing app bundle-size warning. |
| Database SQL integration | 9 fixture files passed, 0 failed | Real local DB integration | Disposable local Supabase/Postgres at `127.0.0.1:54322`; includes RLS, auth provisioning, quota/constraints, and payment/plan transition tests. No production/staging writes. |
| Browser E2E / manual UI | BLOCKED | E2E | Chrome exists, but no automation harness is configured and app dev env files point to remote production Supabase; no app was launched. |
| Live Midtrans sandbox | BLOCKED | Real sandbox integration | No request, transaction, or notification was created. Local config shows sandbox server key prefix but client key is not sandbox-prefixed; reconcile credentials and verify callback/app destination first. |
| Live social, AI, storage, deployment smoke | Not run | Real external integration | No external service requests were made. |

Phase 1 directly executed package suites total **884 test cases: 879 passed and 5 environment-blocked failures** (API 559, app 83, shared 100, extension 32, CLI 103, seed 7). Phase 2 reran 17 tests from the two CLI auth/OAuth files and all passed; this overlaps the baseline suite and is not added to its total. Phase 2 executed **9 SQL fixture files: 9 passed, 0 failed**. The root test command's cached workspace logs are not counted as fresh executions.

## Subscription Entitlement Matrix

Authoritative runtime values are in `packages/shared/src/plans.ts`; website display data is in `apps/website/src/data/site.ts`. The two configurations appear aligned for the listed prices and headline quantities by static comparison. Browser display and backend/database enforcement across all boundary/concurrency cases were not fully verified.

| Entitlement | Free | Plus | Pro | Evidence / verification |
|---|---:|---:|---:|---|
| Price, monthly | IDR 0 | IDR 149,000 | IDR 299,000 | Shared plan tests; static website comparison |
| Price, yearly | IDR 0 | IDR 1,490,000 | IDR 2,990,000 | Shared plan tests; website computes 10× monthly |
| Trial | None | 14 days | 14 days | Static + shared tests; no live transition |
| Users / seats | 1 | 3 | 10 | Plan definition; a Plus seat used to set up synthetic member RLS fixture, not full seat-boundary validation |
| Social accounts (plan total) | 5 | 10 | 25 | Plan definition; separate legacy/account-per-platform rules need reconciliation |
| Workspaces | 1 | 3 | 10 | Plan definition; full workspace boundary/API/UI validation not executed |
| Publications per day | 10 | 100 | 300 | Free sequential DB quota fixture passed; Plus/Pro, provider-level and concurrent boundaries not fully tested; older tests have stale values |
| Publications per month | 100 | 3,000 | 9,000 | Free sequential ledger boundary fixture passed; Plus/Pro concurrent enforcement not verified; conflicts with prior universal cap rule |
| Active scheduled publications | 30 | 300 | 1,000 | Plan definition; schedule boundary not executed against isolated DB/API/browser |
| AI credits/month | 30 | 300 | 1,000 | Plan definition; provider usage accounting not verified live |
| API keys | 5 | 5 | 10 | Plan definition; complete UI/API boundary matrix not run |
| REST API requests/month | 5,000 | 30,000 | 100,000 | Plan definition; mock middleware tests cover selected behavior |
| Media storage | 500 MiB | 5 GiB | 20 GiB | Plan definition; storage aggregation/quota not exercised against Tigris/DB |
| Analytics | Enabled; 30-day history; 24-hour sync | Enabled; 180-day history; 6-hour sync | Enabled; 365-day history; 3-hour sync | Static configuration; live provider permissions/sync not verified |
| Platform access | Website comparison advertises all 6 platforms for every plan | Same | Same | Static display; actual provider availability depends on external app approval |
| REST API / MCP | Website comparison advertises both | Same | Same | Static display; token/scope tests mocked |

Plan limits do not express every configured product limit. Shared constants also define generic upload restrictions (images up to 10 MiB; videos up to 50 MiB), pending upload count, and separate per-account provider daily publication caps. These are not necessarily plan-scoped. AI credit accounting, storage enforcement, seats, workspace limits, publication quotas, API keys, and API request pools need a database-backed cross-plan boundary/concurrency pass.

## Feature Readiness Matrix

| Area | Readiness | Evidence and remaining gap |
|---|---|---|
| Authentication and onboarding | PARTIAL | Auth guards, redirects and signup-related code/tests exist. No isolated Supabase Auth signup, verification, reset, expiry, deletion, or refresh lifecycle ran. |
| Tenant isolation / RLS | PARTIAL | Local SQL verified signup provisioning, owner/member reads, cross-owner denial and selected direct-write/escalation restrictions. API/browser route ownership and the full role matrix remain untested. |
| Subscription configuration | PARTIAL | Three plans and matching marketing quantities are configured and unit-tested. Full entitlement path and all limits have not been exercised against DB or browser. |
| Social accounts / OAuth | PARTIAL | Six platforms and OAuth helpers are present; mocked tests pass. Provider approval, real callbacks, connection caps, refresh, revocation and disconnection effects remain unverified. |
| Media | PARTIAL | MIME/size/metadata validation and route tests exist. Real Tigris upload/download, ACL, cleanup and cross-tenant checks remain unverified. |
| Composer and publishing rules | PARTIAL | Shared validation and publisher tests cover selected paths. Supplied product rules conflict with implementation; no live publishing or complete UI/REST/MCP parity matrix. |
| Publishing worker | PARTIAL | Claim/retry/slot/finalize code exists. Queue/cron, DB atomicity, provider errors, stale recovery and load behavior were not exercised in isolated infrastructure. |
| AI | PARTIAL | Input/config/provider error tests are mocked. No live provider/usage ledger check. |
| REST API | PARTIAL | API route and key middleware tests cover selected cases. No exhaustive endpoint/persona/plan matrix or deployed API test. |
| MCP | PARTIAL | Initialization, tool, scope and origin tests exist. No interoperability or live token/database test. Existing compatibility work was not reopened beyond current test evidence. |
| Admin | PARTIAL | API admin and UI helper tests exist. No browser or live role/authorization test. |
| Billing lifecycle | PARTIAL | Checkout/webhook routes remain mocked; nine local SQL fixture files passed, including payment/plan transition and billing ledger cases. No real provider lifecycle. |
| Midtrans sandbox | BLOCKED | Mocked provider tests and local SQL payment fixtures passed. No real sandbox checkout, webhook or reconciliation lifecycle. Local credential pair needs verification. |
| Production payment | MISSING | Production processing is intentionally disabled in checkout, webhook and reconciliation code. |
| Infrastructure | BLOCKED | Wrangler config and production build inspect statically; deployed secrets/bindings, separate staging resources, monitoring, health from target environment and storage URL not verified. |
| Website/app/admin UX | NOT TESTED | Unit/helper evidence only; no browser, mobile viewport, accessibility or complete interaction pass. |

## Authentication Readiness

Not launch-verified. Local Auth database trigger provisioning was verified for three synthetic users, including separate Free billing accounts/workspaces and active owner memberships. Supabase Auth HTTP signup, email verification, invalid credentials, password reset, session expiry/refresh, duplicate onboarding and deletion were not run.

## Social Media Readiness

Six platforms are present: YouTube, Instagram, Facebook, TikTok, Threads and Pinterest. Provider publishers and OAuth flows have mock/unit coverage. Real app-review status, permissions, OAuth, token refresh/revocation, account selection, publishing and provider rate-limit behavior are unknown. `docs/environments.md` itself identifies Meta permissions and Pinterest API access as production prerequisites.

## Publishing Readiness

The API and scheduled publisher implement post targets, claiming, quotas, retries and finalization. Mocked tests support portions of the flow, but no background job, DB claim race, stale lease recovery, real media fetch, provider publication, idempotency, partial failure or recovery behavior was run end-to-end.

Current quota configuration includes provider-specific UTC/day caps: YouTube 2, TikTok 3, Facebook 5, Instagram 5, Threads 5, Pinterest 5. Plan-level caps add per-workspace/day and monthly quotas. Some existing tests refer to an older Free daily value, creating a source/test consistency item to resolve. Plan usage code also uses workspace timezone in selected quota paths, while the provider ledger is UTC. The required reset policy must be explicitly reconciled.

## Billing Readiness

Paid plans, checkout, payment history, pending payment reconciliation, webhook handling, payment activation RPC, scheduled plan changes and manual renewal controls are implemented. Tests use mocked Supabase and Midtrans calls. Product pricing is computed server-side from shared plan configuration, and `billingMode: automatic` is rejected. No automatic recurring billing is supported.

The critical production boundary is explicit in `apps/api/src/routes/billing.ts` and `apps/api/src/cron/billing-reconcile.ts`: production-mode checkout, webhook, manual reconcile and scheduled pending reconciliation do not process payments. Production billing is therefore not operational and must stay disabled until sandbox lifecycle evidence and a separately authorized production integration are complete.

## Midtrans Sandbox Readiness

**BLOCKED.** Unit tests cover configuration validation, signature generation/verification helpers, status normalization, checkout, invalid signatures, amount/order matching, dedupe and status application using mocks. Nine SQL fixture files passed locally, including selected payment state/entitlement transitions. No sandbox HTTP request, Snap transaction, notification retry/out-of-order event, provider reconciliation or real payment method was exercised. Secret-safe local config inspection found the server key sandbox-prefixed, client key present but not sandbox-prefixed, and production mode false; no secret values were printed. Confirm the pair and callback destination before use.

Required prerequisites: the disposable local Supabase/Postgres environment is available and migrations are applied; Midtrans sandbox server/client/signature credentials must be a matching sandbox-only set, bound to a local callback that uses this isolated DB; verify the sandbox environment flag and endpoint; use synthetic billing owners/workspaces and product-approved sandbox payment methods. No production credential may be used for these tests.

## API and MCP Readiness

API and MCP route tests pass under mocked service clients. MCP origin/path compatibility and selected token/scope behavior have existing test coverage. The focused CLI auth/OAuth suite passed 17 tests with loopback permission. No live API/MCP server or full endpoint × role × plan × ownership test grid was run.

## Security Readiness

Static review found controls for workspace membership, server-side role checks, OAuth state/token encryption, service-role separation, webhook signature checks, server-computed payment amounts, media ownership checks, and secret redaction. Local SQL verified selected RLS and billing transitions; route-level cross-tenant checks, storage ACL, payment provider integrity, CSRF/XSS behavior and deployed secret exposure remain unverified. No confirmed P0 issue is asserted from this evidence.

## Infrastructure Readiness

Forced `bunx turbo run build --force` and `bunx turbo run typecheck --force` exited successfully with zero cached tasks (6 build tasks, 9 typecheck tasks). Wrangler production cron/config was statically inspected. No deployed Worker configuration, secret binding, separate staging storage, media public URL, monitoring/alert delivery, target-environment health, queue operation or bounded performance test was verified. Staging cannot safely substitute because docs state it shares production data resources.

## Confirmed Defects and Gaps

No confirmed runtime application defect was established by a live environment. Confirmed launch gaps and policy conflicts are tracked in `remediation-backlog.md`:

- Production payment processing is deliberately disabled.
- Real Midtrans sandbox lifecycle remains unverified; local SQL payment transition fixtures passed.
- Required browser and real infrastructure workflows remain unverified.
- Older agent context is stale about paid billing and current plan configuration.
- Supplied publishing business rules conflict with current shared schemas, UI and provider rules.
- Full dashboard browser journeys and all-plan concurrent quota enforcement remain unverified.

## Missing Required Functionality

- Automatic recurring billing is not implemented; current product path is manual renewal only.
- No explicit Story publishing option/rule path was located for the supplied Instagram/Facebook Story requirements.
- Current YouTube shared rule configuration does not show Shorts orientation or 3-minute restrictions.
- Production payment processing is intentionally absent/disabled until separately integrated and authorized.
- Automated browser E2E evidence, full per-plan/quota concurrency evidence and production infrastructure verification are absent. Selected database/RLS and billing SQL integration now passed locally.

Absence from the inspected source is not automatically treated as a missing approved product requirement. Product decisions are required for the rule conflicts below.

## Conflicting Business Rules

1. **Subscription status:** `.ai/context/business-rules.md` says paid plans are not implemented and website Plus/Business are coming soon; current code, billing routes, migrations 0018/0024/0027–0029, app settings and website describe Free/Plus/Pro with prices. Current runtime source is more recent, but the stale context should be corrected by its owner.
2. **Plan names and limits:** Older planning/context documents mention Standard/Business or different trial/quota assumptions. Runtime source defines Free/Plus/Pro at IDR 0/149,000/299,000 monthly, yearly prices 10× monthly, and plan-level monthly publication limits 100/3,000/9,000.
3. **Monthly publication cap:** The supplied former rule says a monthly cap of 15 was removed. Runtime plans introduce tier-specific monthly caps; this may supersede the old universal cap, but that interpretation needs product confirmation.
4. **Social account count:** Supplied rule describes max 3 accounts per platform subject to plan. Runtime plans describe max total accounts 5/10/25 and legacy Free-tier per-platform constraints also exist. Exact combined counting policy needs confirmation and full enforcement testing.
5. **Daily quota timezone:** Supplied requirements reference Asia/Jakarta where needed. Provider daily publish slots use UTC dates, while plan quota code has workspace-local date handling. These are distinct counters; reset expectations need confirmation.
6. **Instagram:** Supplied rule says feed supports 1–10 images or one video and Story exactly one attachment; current source supports a 2–10 mixed carousel, requires JPEG for images, enforces 0.8–1.91 ratio and 8 MiB image cap, and has no located Story flow. Both sources mention a 2,200-character caption limit, but the current posting schema requires a caption for publish paths.
7. **Facebook:** Supplied rule includes Story/Reel variants. Current implementation has text/image/video and carousel paths but no explicit Story/Reel product options were located. 63,206 character limit matches shared rules.
8. **YouTube:** Supplied rule requires Shorts square/vertical media and 3-minute max. Current shared rule file does not enforce orientation or this duration; YouTube publisher is a general `videos.insert` path.
9. **Extra platforms:** Current product config supports Threads and Pinterest beyond the supplied four-platform requirements; each has additional validation/approval dependencies.

These items are recorded in the matrix as PARTIAL/NOT TESTED rather than silently resolved.

## Remaining Manual Verification

- Run signup/signin/verification/password recovery with synthetic identities in the dedicated Supabase Auth project.
- Expand isolated PostgreSQL coverage for role combinations, API/service authorization and concurrent quota races; nine current SQL fixtures already passed locally.
- Execute Midtrans sandbox Snap checkout, pending/settlement/deny/expire/cancel, invalid signature, unknown order, duplicate/out-of-order notification, retry and reconciliation with sandbox payment methods.
- Verify the destination for the sandbox credentials and ensure production mode is false; do not use local secrets until destination is independently confirmed.
- Use test accounts approved by Meta, TikTok, Google/YouTube, Threads and Pinterest to validate actual OAuth scopes, publishing and refresh/revoke handling.
- Verify Tigris bucket ownership, upload/HEAD/GET, access controls, cleanup and media public URL in non-production resources.
- Browser-test auth, onboarding, all dashboard/admin flows, mobile layout, empty/error/loading states, billing state and accessibility basics.
- Verify production Cloudflare environment bindings, cron/schedule configuration, secrets, health/monitoring, rate limiting, Supabase, storage and rollback/recovery before launch.
- Resolve all business-rule conflicts with the product owner and align runtime configuration, website, UI, API, worker and tests before accepting the rule set.

## Final Launch Readiness Verdict

### Midtrans production integration

**NOT READY.** Production paths deliberately reject payment processing. Local DB payment fixtures pass, but no provider sandbox lifecycle ran. Local secret-safe inspection found a sandbox-prefixed server key, a client key without a sandbox prefix, and production mode false; the pair and callback destination must be confirmed before any sandbox request. Automatic recurring billing is not supported.

### Public launch

**NOT READY.** No P0 defect was confirmed. Local SQL verified selected tenant/RLS and billing paths, but full role/API enforcement, all-plan quotas under concurrency, browser journeys, core publishing, live storage/provider connections, Midtrans sandbox lifecycle and essential production bindings/monitoring remain unverified. No accepted limitations were approved by the product owner during this audit.

## Phase 2 Integration Results

### Isolated database and RLS

The local Docker Supabase stack was identified by its project labels, local port, and Docker-managed volume. Before any database write, the target was asserted as `127.0.0.1:54322/postgres`; `auth.users`, public tables, storage buckets, and objects were empty. The canonical 31 migrations were applied to this disposable local database only. Nine SQL fixtures passed and rolled back their synthetic state. This includes billing ownership/ledger and payment plan-change fixtures, plus `0031_prelaunch_rls_integration.sql` exercising synthetic signup triggers, independent Free accounts/workspaces, owner/member membership, anonymous read denial, owner read, cross-owner read denial, denied authenticated direct writes, role escalation and secret token column restrictions. The test also confirms service-only quota RPC access is denied for authenticated users. A post-test read-only check confirmed zero auth users, profiles, workspaces, social accounts, posts, billing accounts, and storage objects. This is not a complete RLS policy or route-level authorization matrix.

The Free quota/account fixture passed its configured sequential ledger and total-account boundaries. It added five YouTube accounts to a Free billing account and rejected the sixth, confirming that database enforcement is based on the configured total account cap rather than the supplied three-per-platform rule. No concurrent database-session race test was executed. Plus/Pro SQL fixtures verify selected billing state transitions, not full per-plan feature and quota enforcement.

### Per-plan verification status

| Plan | Real local DB evidence | Not verified in Phase 2 | Status |
|---|---|---|---|
| Free | Signup default assignment; isolated workspace/billing account; RLS owner/member checks; sequential 10/day and 100/month quota ledger and five-total-account boundary fixture | Full API/UI feature matrix, all platform daily counters, simultaneous quota requests, upgrade/downgrade/expiry/cancel journey, MCP, storage and browser journey | PARTIAL |
| Plus | Selected billing activation/timing/scheduled-plan-change SQL cases; Plus state used for a workspace seat test | Independent browser journey and every Plus limit/feature, concurrency, external API/MCP and lifecycle transitions through the UI | PARTIAL |
| Pro | Selected billing activation/timing/plan-change SQL cases | Independent browser journey, every Pro feature/limit, concurrency and lifecycle/API/MCP enforcement | PARTIAL |

No plan can be marked fully verified. SQL fixture evidence must not be interpreted as full subscription enforcement verification.

### Browser, media, social and external services

Browser E2E remains BLOCKED. Chrome 159 is available, but no browser automation package or script is configured. More importantly, both app and admin development env files target the remote production Supabase project. They were not used. To execute synthetic signup journeys safely, local Supabase URL/anon configuration must be injected into the app and API, the API must use the local service-role key, and a browser harness must target those local instances. No customer journey was run.

Tigris uploads/previews/deletion/ACL and media attached to scheduled posts remain NOT TESTED. Tigris credential variables are present in local `.dev.vars`, but the configured endpoint/bucket points to the external `t3.storage.dev` service and staging shares production storage; the bucket ownership/environment was not verified, so those credentials were not used. Social OAuth app credential variables for Google/YouTube, Meta, TikTok, Threads and Pinterest are present in `.dev.vars`, but their account/environment approval and corresponding provider test accounts were not verified; values were not printed or used. No real account was contacted. AI provider calls remain mocked.

### Midtrans

The database payment fixtures for selected lifecycle/plan transitions passed locally, but real Midtrans verification is BLOCKED. No checkout, financial transaction, webhook, or reconciliation request was made. Secret values were never emitted. The local server key had a sandbox prefix, the client key was present but did not have the sandbox prefix, and `MIDTRANS_IS_PRODUCTION=false`; replace or verify the client key using a known sandbox pair and confirm the local callback points only to the isolated test stack before proceeding. A sandbox merchant/account and supported test payment methods are also prerequisites. Production keys and endpoints must not be used.

### Publishing-rule conflicts for product decision

The following remain unresolved; Phase 2 did not change code or choose policy:

| Rule / intended requirement | Frontend implementation | Backend API implementation | Background worker implementation | Existing tests / actual observed behavior | Relevant source files | Recommended resolution for product approval |
|---|---|---|---|---|---|---|
| Plans and post quotas: Free/Plus/Pro; prior universal monthly cap of 15 removed | Plan display uses runtime plan/price data; composer displays selected usage restrictions. No browser journey was run. | Runtime plans set 100/3,000/9,000 monthly and 10/100/300 daily. Plan quota paths use workspace-local dates; provider ledger uses UTC. | Static inspection shows worker applies provider daily slots: YouTube 2, TikTok 3, Facebook 5, Instagram 5, Threads 5, Pinterest 5 per account per UTC date; no worker integration was run. The four supplied platform numbers match these provider caps. | `posts-daily-quota.test.ts` is mocked; SQL fixture confirms Free 10/day and 100/month sequential boundaries. No concurrency or cross-surface proof. Actual interpretation of removing 15/month conflicts with configured tier caps; timezone expectations differ by counter. | `packages/shared/src/plans.ts`; `packages/shared/src/constants.ts`; `apps/app/src/pages/Composer.tsx`; `apps/api/src/routes/posts-daily-quota.test.ts`; migrations `0023`, `0025`; `apps/api/src/cron/publisher.ts`; `packages/db/supabase/tests/0005_atomic_constraints.sql` | Confirm tier monthly caps supersede the former universal cap and set expected reset timezone for each counter. |
| Connected accounts: maximum three per platform subject to plan | Account connection UI is statically inspected only; no OAuth/account-limit browser test. | Plans define total account caps 5/10/25; database enforcement fixture exercises the Free total cap. | Worker publishes through already connected account records; no worker-side account creation/limit check is evidenced. | `social-accounts.test.ts` covers selected mocked checks. SQL observed that Free accepted five YouTube accounts and rejected account six, so the three-per-platform rule is not enforced by this DB boundary. | `packages/shared/src/plans.ts`; `apps/api/src/routes/social-accounts.ts`; `apps/api/src/routes/social-accounts.test.ts`; `apps/api/src/cron/publisher.ts`; `packages/db/supabase/tests/0005_atomic_constraints.sql` | Decide whether three-per-platform is additive to total plan caps; specify counts for pending, revoked and disconnected accounts. |
| Instagram Feed: 1–10 images or one video; JPEG; ratio 4:5–1.91:1; caption ≤2,200 and feed caption rule | Composer validation is statically inspected; current path allows carousel selection and requires publish caption. No browser case ran. | Shared schema/rules and publisher implement 2–10 mixed carousel, JPEG, 0.8–1.91 ratio, 8 MiB image ceiling and a single-video path. | Worker passes stored target/media to the publisher; no separate Story/Reel/Shorts mode or worker rule parity test was run. | Shared/publisher tests are unit/mocked. No DB/browser behavior was observed. Source differs on one-image support, mixed media, 4:5 lower bound, image size and caption requirements. | `apps/app/src/pages/Composer.tsx`; `packages/shared/src/platform-rules.ts`; `packages/shared/src/schemas.ts`; `packages/shared/src/platform-rules.test.ts`; `apps/api/src/publishers/instagram.ts`; `apps/api/src/publishers/publishers.test.ts`; `apps/api/src/cron/publisher.ts` | Decide one-image support, mixed carousel, exact ratio floor, size, caption-required behavior and whether single video must be explicitly labeled Reel. |
| Instagram Story: exactly one attachment; caption optional | No explicit Story composer option located in static source inspection. | No explicit Story rule/publisher mode located. | No Story worker path evidenced. | No Story test or runtime observation; existing tests cover feed-style payloads only. | `apps/app/src/pages/Composer.tsx`; `packages/shared/src/platform-rules.ts`; `packages/shared/src/schemas.ts`; `apps/api/src/publishers/instagram.ts`; `apps/api/src/cron/publisher.ts` | Confirm Story launch scope; if required, approve its exact payload and caption behavior before implementation. |
| Facebook: text/link/attachment; text ≤63,206; Reel one video; Story one attachment and no link | Composer exposes general text/media inputs; no explicit Story/Reel mode located. | Shared text limit matches; general text/image/video/carousel publisher paths exist; explicit Story/Reel product mode was not located. | Worker sends generic stored targets to Facebook publisher; variant-specific worker handling was not evidenced or executed. | General publisher tests are mocked; no Story/Reel boundary test or actual post. | `apps/app/src/pages/Composer.tsx`; `packages/shared/src/platform-rules.ts`; `packages/shared/src/schemas.ts`; `apps/api/src/publishers/facebook.ts`; `apps/api/src/publishers/publishers.test.ts`; `apps/api/src/cron/publisher.ts` | Confirm Story/Reel support, link behavior, and exact variant attachment constraints. |
| TikTok: one video ≤10 minutes; caption ≤2,200; visibility required; branded content cannot be private | Composer and shared schemas contain platform options; no browser journey was executed. | Validation has single-video, 10-minute fallback, visibility requirement and branded/private check; creator info may refine duration. | Worker calls provider publisher with stored target options; no creator-info live check or worker integration was run. | Selected unit/mocked validation tests exist; no provider creator API observation. | `apps/app/src/pages/Composer.tsx`; `packages/shared/src/platform-rules.ts`; `packages/shared/src/schemas.ts`; `apps/api/src/publishers/tiktok.ts`; `apps/api/src/publishers/publishers.test.ts`; `apps/api/src/cron/publisher.ts` | Confirm fallback duration and provider-specific exceptions; decide if supplied static rules remain authoritative. |
| YouTube Shorts: one square/vertical video ≤3 minutes; title ≤100; description ≤5,000 | Composer/shared config does not enforce Shorts orientation/3-minute constraints. | Title/description limits exist; publisher uses general `videos.insert`, with no shared Shorts metadata validation located. | Worker delegates to YouTube publisher; no Shorts-specific worker mode or integration test was run. | Publisher/schema tests are mocked; no live provider or Shorts metadata observation. | `apps/app/src/pages/Composer.tsx`; `packages/shared/src/platform-rules.ts`; `packages/shared/src/schemas.ts`; `apps/api/src/publishers/youtube.ts`; `apps/api/src/publishers/publishers.test.ts`; `apps/api/src/cron/publisher.ts` | Confirm Shorts-specific restrictions and whether product must enforce them before upload. |
| Platform scope: user requirements list Instagram, Facebook, TikTok and YouTube | Plan/site display also includes Threads and Pinterest. | API shared platform types and publishers include Threads and Pinterest with their own requirements. | Worker supports stored platform targets for these additional publishers. | Existing mocked tests cover additional platform types; live provider access and approval were not checked. | `packages/shared/src/platform-rules.ts`; `packages/shared/src/constants.ts`; `apps/api/src/publishers/`; `apps/api/src/cron/publisher.ts`; `apps/website/src/data/site.ts` | Confirm launch scope and whether Threads/Pinterest can be offered publicly at launch. |

Frontend result for these constraints is static inspection only; direct REST/MCP and background worker parity was not exercised in Phase 2. Approval is needed before policy can be considered settled.

### CLI, typecheck and build reruns

The user-approved focused CLI command `bun test --isolate src/auth/oauth.test.ts src/commands/auth.test.ts` passed 17 tests (0 failed), including the five prior loopback failures. `bunx turbo run typecheck --force` passed all 9 configured tasks with remote caching disabled and no errors (one existing Astro hint). `bunx turbo run build --force` passed all 6 configured build tasks with zero cached tasks. Vite emitted a non-failing app bundle-size warning (>500 kB); no API build script exists. `bun run validate:migrations` passed for 31 canonical migrations. No unrelated unit suites were rerun.

### Remaining prerequisites

- Browser automation harness and local-only app/API env wiring (local Supabase URL/anon/service-role keys; no production endpoints).
- Dedicated non-production Tigris bucket and credentials; local credentials exist but current bucket destination is not verified as isolated, so do not use them for stateful testing.
- Confirmed Midtrans sandbox server/client/signature key pair and local callback endpoint; no production credentials.
- Provider-approved synthetic test accounts for each advertised social network; local OAuth credential variables exist, but their approval/environment and the test accounts remain unverified. No real customer accounts.
- Concurrent quota/RLS tests, full per-plan endpoint/MCP/browser matrix, and deployment secret/health/monitoring verification.
- Product-owner decision on the publishing conflicts above.

### Phase 2 files created or modified

- Updated the existing deliverables: `test-matrix.md`, `audit-report.md`, and `remediation-backlog.md`.
- Updated only test fixtures to match the current migrated schema and test current configured quotas: `packages/db/supabase/tests/0002_task3.sql`, `0005_atomic_constraints.sql`, `0011_threads_pinterest_platforms.sql`, `0017_post_drafts_and_approval.sql`, and `0019_fix_workspace_seat_limit_trigger.sql`.
- Added rollback-wrapped local RLS integration fixture: `packages/db/supabase/tests/0031_prelaunch_rls_integration.sql`.
- No application source, business logic, migrations, or RLS policy files were modified in Phase 2. Pre-existing working-tree changes outside this list were preserved.

## Implementation pass (2026-12-12, D1-D13)

**Scope:** Code + migration + docs pass for D1–D13 entitlement hardening. No commit/push/deploy. No production/staging DB writes.

### What changed
- D1: retained existing plan quota ledgers/RPC usage; kept workspace-timezone daily/monthly plan periods and provider UTC windows; publisher defers quota/unavailable/non-entitled targets.
- D2: added `maxSocialAccountsPerPlatform` (Free/Plus/Pro = 3/5/10) in shared plans; enforced total+per-platform at connect/callback/activate using billing-account scope; DB trigger enforces active account inserts/updates; downgrade pause uses deterministic keep set.
- D3/D4: Instagram mode schema (`feed|reel|story`) + story caption optional path; composer mode selector; post-creation mode/media validation; Instagram publisher supports `media_type=STORIES`.
- D5: Facebook mode schema (`post|reel|story`) + validation; Facebook publisher rewritten for story photo/video, reel, and standard post flows.
- D6: TikTok product cap clamped to 600s (`min(provider max, 600)`).
- D7: YouTube Shorts validation tightened to <=180s and vertical/square.
- D8: centralized platform availability (`threads/pinterest` unavailable for new public actions); blocked in routes/composer/accounts/cron; marketing updated to 4 active platforms.
- D9: AI credit reservation ledger/RPCs (`ai_credit_reservations`, reserve/finalize/release); `/v1/ai/caption` and `/v1/ai/caption-from-template` reserve before Groq, finalize on success, release on failure; no hard-coded zero in usage path.
- D10: storage reservation table/trigger and plan storage limit function; media presign/upload-from-url precheck; post-creation reconciles actual Tigris object size and records reservation; delete/release path remains in existing media flows/DB trigger.
- D11: admin stats now use plan `maxMcpTokens` for active-token limit display; existing shared-pool/request enforcement retained.
- D12: no production payment enablement; Midtrans guards unchanged.
- D13: added `workspaces.is_read_only`, `post_targets.status='paused'`, token disable/enable-by-billing-account, workspace read-only enforcement, scheduled-target pause on downgrade (no auto-resume), explicit resume endpoint `POST /v1/posts/:id/targets/:targetId/resume` (owner/admin, entitlement/platform checks).

### Verification (actual)
- `bun run validate:migrations` PASS (32 canonical migrations).
- Migration 0032 applied to disposable local DB only: `PGPASSWORD=postgres psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -v ON_ERROR_STOP=1 -f packages/db/supabase/migrations/0032_entitlement_enforcement.sql` (exit 0).
- SQL fixtures on same disposable local DB (`ON_ERROR_STOP=1`, transactional fixtures): `0002_task3.sql`, `0005_atomic_constraints.sql` (updated for D2), `0011_threads_pinterest_platforms.sql`, `0017_post_drafts_and_approval.sql`, `0019_fix_workspace_seat_limit_trigger.sql`, `0026_billing_accounts_ownership_and_ledger.sql`, `0027_billing_payment_plan_timing.sql`, `0028_billing_scheduled_plan_changes.sql`, `0031_prelaunch_rls_integration.sql` all PASS.
- `bun run typecheck` PASS (9/9).
- `bun run build` PASS (6/6; extension has no turbo outputs declared warning only).
- `bun run test` PASS (5/5 turbo tasks). Counts: API 559 pass, App 83 pass, Shared 100 pass, Extension 32 pass, CLI 103 pass, root scripts 7 pass.

### Not verified / blocked (unchanged)
- Real browser E2E (no harness; app env points to production Supabase).
- Real Tigris upload/object-size ACL round-trip.
- Live Instagram/Facebook/TikTok/YouTube/Threads/Pinterest provider behavior.
- Midtrans sandbox lifecycle/real notifications (local client-key prefix mismatch previously observed; no live calls).

### Safety
- No commit, no push, no PR, no deploy.
- No remote/staging/production DB writes. Migration applied only to local disposable `127.0.0.1:54322/postgres`.
- Pre-existing unrelated working-tree changes were preserved.

## Focused Blocker Remediation Update (2026-12-11)

- **F-01 MCP AI credit bypass:** RESOLVED in code. MCP `generate_caption` now routes through shared entitlement-aware `generateCaptionWithCredits` (reserve before Groq, consume on success, release on failure/timeout, quota exceeded blocks provider). REST caption uses same service; template keeps reservation but uses service-role DB client for RPC.
- **F-02 publication quota timezone:** RESOLVED for identified inconsistency. Monthly publication quota period keying/reporting moved from UTC to canonical billing-account quota timezone (`billing_accounts.quota_timezone`, default Asia/Jakarta, backfilled). Reservation and usage reporting now share the same quota timezone source. Forward migrations 0033/0034 applied to local disposable DB only.
- **Not changed:** no production/staging DB, no real providers/Midtrans, no unrelated features, no commit/push/deploy.
- **Remaining launch blockers outside this remediation:** Phase 5/6 items (browser E2E, full per-plan customer journeys, live provider/storage/Midtrans sandbox, broader concurrency, production-readiness gates) remain.

## Phase 5 Addendum (2026-12-12)

Phase 5 executed isolated real integration/concurrency checks (not browser E2E, not live providers). Evidence: `.ai/tasks/TASK-PRE-LAUNCH-AUDIT/e2e-regression-report.md` and `.ai/tasks/TASK-PRE-LAUNCH-AUDIT/phase5/results.json`.

- Isolation verified: local Supabase/Postgres 127.0.0.1:54322/54321 only; mock Tigris + mock Groq; no production Supabase/Tigris/Midtrans/provider calls.
- PASS: migration 0033/0034 data preservation on separate pre-migration temp DB (count/sum/state preserved; tz backfill; boundary re-keyed; release works; no dups; over-limit preserved).
- PASS: auth signup/signin/wrong-password/protected-route/invalid-token/duplicate/onboarding provisioning.
- PASS: tenant isolation via API (403/403/403) and PostgREST RLS (0 rows).
- PASS: /v1/me plan limits for Free/Plus/Pro.
- PASS: D2 DB trigger enforces total/per-platform limits (Free/Plus/Pro).
- PASS: concurrency - monthly publication quota 10/20 accepted (limit 10), duplicate reservation key not double-counted, AI credits 30/40 accepted (limit 30), storage inserts 5/10 accepted (500MB).
- PASS: D8 Threads/Pinterest blocked (connect + post creation).
- PASS: API token limit enforced (Free max 5). PASS: exhausted AI credits blocked (manual repro 429, no provider call).
- PARTIAL/BLOCKED: browser E2E, full per-plan customer journeys, full REST/MCP matrix, full D13 scenario matrix, worker/provider-contract full matrix, storage real-object round trip, live sandbox/providers.

Verdict: **PHASE 5 BLOCKED BY TEST ENVIRONMENT / HARNESS COMPLETENESS**. No new confirmed critical app defect from executed real integration/concurrency checks. Midtrans production readiness: NOT READY. Public-launch readiness: NOT READY.

## Phase 5 final functional regression addendum (2026-12-11)

This addendum supersedes historical statements that Phase 5 browser integration remained unexecuted. Local isolation was checked before writes; the final PostgreSQL fixture target was `postgres` at `172.22.0.3:5432`, accessed only via local Supabase port `127.0.0.1:54322`. All external APIs used local deterministic mocks.

- Playwright: 23 passed, 0 failed across the complete Phase 5 browser harness.
- Uncached full test command `TURBO_FORCE=1 bun run test`: 908 passed, 0 failed across API (578), App (83), Shared (105), Extension (32), CLI (103), and root (7).
- SQL integration: 10/10 fixtures passed. Migration validation: 36 canonical migrations passed.
- Uncached typecheck: 9/9 packages passed. Uncached build: 6/6 tasks passed, with only the existing extension Turbo output notice and a non-blocking Astro hint.
- Final database checks found zero synthetic p5 users/workspaces/posts/media, zero orphan posts/targets/media, zero processing targets, zero pending/deleting media reservations, and zero workspace/billing-account plan mismatches.

Confirmed and fixed local defects are listed in the remediation and E2E addenda. The only blocker to claiming every requested functional workflow was exercised is local email confirmation: Supabase `mailer_autoconfirm=true` immediately confirms signup and does not emit a verification email. No application defect was established for this scenario. Real provider, production payment, deployed infrastructure, and live publication readiness remain unverified by design.

**Verdict: PHASE 5 BLOCKED — VERIFIED ENVIRONMENT LIMITATION.** All executed local scenarios passed. This does not imply readiness for live providers, production payment, or deployment.

## Phase 5 email verification closure (2026-12-11)

The previously recorded local email-confirmation limitation is resolved and superseded. The running local Auth container had auto-confirm enabled; local SMTP already targeted Inbucket. We temporarily disabled auto-confirm, allowlisted only the exact local app callback in addition to the original local redirect, and recreated only Auth. PostgreSQL/Inbucket stayed up without reset. After tests, the Auth container was recreated with its captured original environment and its prior auto-confirm/site/allowlist/SMTP settings were verified restored. No persistent or production Supabase configuration was changed.

`email-verification.spec.ts` passed 1/1, `auth-lifecycle.spec.ts` passed 4/4, and focused auth-gate unit tests passed 11/11. Browser assertions proved the unconfirmed account could not sign in, the email arrived in local capture, the verification link redirected between local services only, the account confirmed, and normal signin plus default Free workspace/billing provisioning succeeded. The synthetic account/workspace and test-created emails were removed; earlier captured messages were preserved.

**Superseding final verdict: PHASE 5 PASSED.** No other required local functional coverage blocker remains. This verdict does not claim live-provider, production-payment, or deployment readiness.
