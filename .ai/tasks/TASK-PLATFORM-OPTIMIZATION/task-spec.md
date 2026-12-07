# Task Specification: TASK-PLATFORM-OPTIMIZATION — Full-Stack Performance, Architecture & Admin Operational Visibility

- **Author**: Antigravity (Architect / Planner)
- **Status**: READY_FOR_REVIEW
- **Affected Workspaces**: `@postinger/db`, `@postinger/shared`, `@postinger/api`, `@postinger/website`, `@postinger/admin`
- **Requires Plan Review**: Yes (includes canonical DB migration + RPCs + API routing changes)

## 1. Problem & Requirements

Optimize three core parts of Postinger—**Hono API (`apps/api`)**, **Astro Website (`apps/website`)**, and **Admin App (`apps/admin`)**—backed by targeted database RPCs/indexes (`packages/db`) to achieve:
1. **Faster runtime and load performance** across Cloudflare Workers, static site assets, and admin data fetching.
2. **Cleaner architecture and maintainability** by eliminating per-request router reconstruction, redundant client instantiation, and monolithic UI components.
3. **Better operational visibility in Admin** by surfacing publisher queue health, 24h success/failure rates, stale locks, complete platform coverage (`threads`, `pinterest`), and accurate server-side pagination/filtering.

### Verified Current State
- **`apps/api/src/index.ts`**: `fetch()` calls `createApp(env)` on every request, rebuilding the `Hono` router, 3 CORS middlewares, and ~20 route mounts per request. `logger()` runs unconditionally on all paths including `/v1/health`.
- **`apps/api/src/routes/admin.ts`**:
  - Every handler calls `createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY)` instead of reusing `c.get('supabaseAdmin')` set by `authMiddleware`.
  - `/v1/admin/posts` filters `platform` in JavaScript *after* `.range(offset, offset + limit - 1)` pagination, producing short/empty pages and inaccurate pagination.
  - `/v1/admin/publisher-status` exists on the API (`lastPublishLog`, `failedTargets`, `pendingDueTargets`, `checkedAt`) but is not consumed by `apps/admin`, and lacks 24h publish/fail metrics and stale-locked target counts.
- **`packages/db/supabase/migrations/`**: Latest migration is `0015_workspace_rest_api.sql`. `get_admin_stats()` (`0001_init.sql`) returns only 8 basic counts without 24h health or queue diagnostics.
- **`apps/website`**:
  - `src/layouts/Layout.astro` loads Google Fonts (`Plus Jakarta Sans`, `Sora`) via a render-blocking `<link rel="stylesheet">`.
  - `src/scripts/main.ts` (225 lines) is loaded globally on every page (including blog/legal pages), even though demo tabs, billing toggle, stat counters, and waitlist signup only exist on landing/pricing pages.
  - `astro.config.mjs` does not enable HTML compression (`compressHTML`) or static asset cache headers (`public/_headers`).
- **`apps/admin`**:
  - `src/pages/AdminDashboard.tsx` is a 470-line monolith containing formatting, redaction, free-tier limit tables (hardcoded to 4 platforms, missing `threads` and `pinterest`), posts, users, and logs.
  - No Publisher Health view, no platform filter on Posts, no pagination controls (hardcoded `limit=50`), and `vite.config.ts` has no vendor chunk splitting.

## 2. Scope

### In Scope
- **Database (`packages/db`)**: New forward-only migration `0016_admin_visibility_and_indexes.sql` with `get_admin_publisher_health()` RPC, `admin_list_posts(...)` RPC (or server-side platform filter), and supporting indexes; update `packages/db/src/types.ts`.
- **Shared (`packages/shared`)**: Export platform display metadata / labels helper if needed so `apps/admin` and `apps/api` stay aligned with `PHASE1_PLATFORMS`, `DAILY_PUBLISH_LIMITS`, and `FREE_TIER_QUOTAS`.
- **API (`apps/api`)**:
  - Hoist `Hono` app to a singleton built once at module load, reading `c.env` dynamically in CORS/route middleware.
  - Reuse `c.get('supabaseAdmin')` in `admin.ts` (and provide a `getSupabaseAdmin(c)` helper for public/non-auth routes).
  - Gate `logger()` or skip `/v1/health` noise; preserve `onError` Slack alerting and all CORS/MCP security checks.
  - Fix `/v1/admin/posts` platform filtering & pagination metadata (`posts`, `total`, `limit`, `offset`, `hasMore`).
  - Enhance `/v1/admin/publisher-status` using `get_admin_publisher_health()` RPC and expose `limits` metadata from `@postinger/shared` in `/v1/admin/stats` (or `/v1/admin/limits`).
- **Website (`apps/website`)**:
  - Non-blocking font loading in `Layout.astro` (preload / async swap with fallback).
  - Split `scripts/main.ts` into `scripts/shell.ts` (navbar mobile menu + cross-origin session bridge) and `scripts/landing.ts` (demo tabs, billing toggle, stat counters, waitlist form), loading `landing.ts` only where needed.
  - Enable `compressHTML: true` in `astro.config.mjs` and add `apps/website/public/_headers` for immutable `/_astro/*` caching.
- **Admin (`apps/admin`)**:
  - Decompose `AdminDashboard.tsx` into `src/lib/format.ts` and focused components (`PublisherHealthPanel.tsx`, `FreeLimitsPanel.tsx`, `PostsTab.tsx`, `UsersTab.tsx`, `LogsTab.tsx`).
  - Wire `PublisherHealthPanel` to `/v1/admin/publisher-status` (with 30s SWR polling + manual refresh).
  - Render all 6 platforms (`youtube`, `instagram`, `facebook`, `tiktok`, `threads`, `pinterest`) dynamically from `@postinger/shared`.
  - Add platform filter + pagination controls on Posts and pagination controls on Users.
  - Add vendor chunk splitting in `apps/admin/vite.config.ts`.

### Out of Scope
- Modifying `apps/app` (user dashboard) beyond shared type compatibility.
- Changing OAuth flows, publishing worker business logic, or tenant RLS policies.
- Adding paid plan billing or mutating free-tier quota numbers.

## 3. Technical Design

### Shared Contracts (`packages/shared`)
- Add `PLATFORM_LABELS: Record<Phase1Platform, string>` in `packages/shared/src/constants.ts` (covering `youtube`, `instagram`, `facebook`, `tiktok`, `threads`, `pinterest`) and export from `packages/shared/src/index.ts`.
- Keep `PHASE1_PLATFORMS`, `DAILY_PUBLISH_LIMITS`, and `FREE_TIER_QUOTAS` as the single source of truth.

### Database & RLS (`packages/db`)
Create `packages/db/supabase/migrations/0016_admin_visibility_and_indexes.sql`:
1. **Indexes** (using `create index if not exists`):
   - `idx_post_targets_status_locked_at` on `public.post_targets (status, locked_at)` for stale-lock & failed/pending-due queries.
   - `idx_post_targets_platform_post_id` on `public.post_targets (platform, post_id)` for admin platform filtering.
   - `idx_publish_logs_created_at_desc` on `public.publish_logs (created_at desc)` for 24h health & log queries.
2. **RPC `public.get_admin_publisher_health()`**:
   - `language sql security definer set search_path = public`
   - Revoked from `public, anon, authenticated`; granted only to `service_role`.
   - Returns `jsonb` containing:
     - `pending_due_targets`: count of `post_targets` where `status = 'pending'` and `next_retry_at <= now()`.
     - `stale_processing_targets`: count of `post_targets` where `status = 'processing'` and `locked_at < now() - interval '20 minutes'`.
     - `failed_targets`: count of `post_targets` where `status = 'failed'`.
     - `published_24h`: count of `publish_logs` where `status = 'success'` and `created_at >= now() - interval '24 hours'`.
     - `failed_24h`: count of `publish_logs` where `status = 'error'` and `created_at >= now() - interval '24 hours'`.
     - `failed_by_platform`: `jsonb` object aggregating failed `post_targets` count per `platform`.
3. **RPC `public.admin_list_post_ids(p_status text default null, p_platform text default null, p_user_id uuid default null, p_limit int default 50, p_offset int default 0)`** (or equivalent server-side filtered query):
   - Filters `posts` joined with `exists (select 1 from public.post_targets pt where pt.post_id = p.id and pt.platform = p_platform)` when `p_platform` is provided, returning ordered `post_id`s + `total_count` so pagination is exact.
   - Revoked from `public, anon, authenticated`; granted only to `service_role`.
4. Update `packages/db/src/types.ts` with `get_admin_publisher_health` and `admin_list_post_ids` function signatures.

### API (`apps/api`)
1. **Singleton Hono App (`apps/api/src/index.ts`)**:
   - Refactor `createApp()` to take no `env` argument; inside CORS `origin` callbacks and MCP origin checks, read `c.env` dynamically (`validateMcpOrigin(origin, c.env)` and `c.env.FRONTEND_*_URL`).
   - Instantiate `export const app = createApp();` once at module scope.
   - In `export default { fetch(request, env, ctx) { return app.fetch(request, env, ctx); }, scheduled(...) }`, delegate directly to the singleton `app`.
   - Skip `logger()` for `/v1/health` (or wrap `logger()` to skip healthchecks) to reduce Worker CPU/log overhead.
2. **Request-Scoped Supabase Helper (`apps/api/src/lib/supabase.ts` or in `admin.ts`)**:
   - In `admin.ts`, use `c.get('supabaseAdmin')` (guaranteed by `authMiddleware`) instead of calling `createSupabaseAdmin(...)` in every route handler.
3. **Admin Route Upgrades (`apps/api/src/routes/admin.ts`)**:
   - `GET /v1/admin/posts`: Validate `limit` (1–100, default 50), `offset` (>= 0), `status`, `platform`, `userId`. Use `admin_list_post_ids` RPC when `platform` is set (or uniformly for exact `total` count), then hydrate `posts` + `post_targets` + `social_accounts` for those IDs in descending `created_at` order. Return `{ posts, total, limit, offset, hasMore }`.
   - `GET /v1/admin/users`: Return `{ users, total, limit, offset, hasMore }` using `{ count: 'exact' }`.
   - `GET /v1/admin/publisher-status`: Call `get_admin_publisher_health()` RPC in parallel with latest `publish_logs` row and return `{ lastPublishLog, health, failedTargets, pendingDueTargets, checkedAt }` (preserving existing top-level keys `lastPublishLog`, `failedTargets`, `pendingDueTargets`, `checkedAt` for backward compatibility).
   - `GET /v1/admin/stats`: Preserve `{ stats }` and optionally include `{ stats, limits: { platforms: PHASE1_PLATFORMS, maxAccountsPerPlatform: FREE_TIER_QUOTAS.maxAccountsPerPlatform, dailyPublishLimits: DAILY_PUBLISH_LIMITS, maxScheduledPostsPerMonth: FREE_TIER_QUOTAS.maxScheduledPostsPerMonth } }`.

### Frontend (`apps/website` & `apps/admin`)
1. **Astro Website (`apps/website`)**:
   - `astro.config.mjs`: Set `compressHTML: true`.
   - `src/layouts/Layout.astro`: Load Google Fonts non-blockingly (`media="print" onload="this.media='all'"` + `<noscript>` fallback) and accept an optional `includeLandingScript?: boolean` prop (or load `landing.ts` directly in `index.astro` and `harga.astro`).
   - Split `src/scripts/main.ts` into:
     - `src/scripts/shell.ts` (mobile menu + cross-origin session bridge) — loaded by `Layout.astro`.
     - `src/scripts/landing.ts` (demo tabs, billing toggle, stat counters, waitlist signup form) — loaded only by `index.astro` and `harga.astro` (billing toggle).
   - Add `apps/website/public/_headers` with `Cache-Control: public, max-age=31536000, immutable` for `/_astro/*`.
2. **Admin App (`apps/admin`)**:
   - `vite.config.ts`: Add `build.rollupOptions.output.manualChunks` separating `@supabase/supabase-js` into a `supabase` chunk.
   - `src/lib/format.ts`: Extract `fmt`, `shortId`, `statusTone`, `statusLabel`, `redactSensitive`, `logSummary`, `PLATFORM_LABELS` (importing `PLATFORM_LABELS` from `@postinger/shared`).
   - `src/components/PublisherHealthPanel.tsx`: Displays `pending_due_targets`, `stale_processing_targets`, `failed_targets`, 24h `published_24h` / `failed_24h`, `failed_by_platform` badges, last publish timestamp, and manual refresh button (SWR `refreshInterval: 30_000`).
   - `src/components/FreeLimitsPanel.tsx`: Renders all 6 platforms dynamically from `@postinger/shared` (`PHASE1_PLATFORMS`, `DAILY_PUBLISH_LIMITS`, `FREE_TIER_QUOTAS`).
   - `src/components/PostsTab.tsx`: Adds platform `<select>` filter (`PHASE1_PLATFORMS`), pagination (`Sebelumnya` / `Berikutnya` with `offset`/`limit`), and retry button.
   - `src/components/UsersTab.tsx`: Adds pagination controls alongside debounced search.
   - `src/components/LogsTab.tsx`: Keeps publish/email log switcher and safe JSON payload viewer.
   - `src/pages/AdminDashboard.tsx`: Slim shell composing the panels and tabs cleanly.

## 4. Risks, Edge Cases & Security Invariants
- **Hono Singleton `c.env` Leakage**: When hoisting `createApp()` to module scope, **never** capture `env` in closures during app setup. All CORS callbacks, `validateMcpOrigin`, and route handlers must read `c.env`.
- **RPC Access Control**: `get_admin_publisher_health` and `admin_list_post_ids` are `security definer` with `set search_path = public` and **must** revoke execute from `public, anon, authenticated` and grant only to `service_role`.
- **Admin Route Authorization**: All `/v1/admin/*` routes must remain protected by `authMiddleware`, `adminMiddleware`, and `userRateLimit('admin', 120, 60_000)`.
- **Backward Compatibility**: `/v1/admin/publisher-status` must retain `lastPublishLog`, `failedTargets`, `pendingDueTargets`, `checkedAt` alongside the new `health` object.
- **Astro Auth Bridge**: Splitting `main.ts` must preserve `sessionBridge` on every page that renders `Navbar.astro`.

## 5. Acceptance Criteria
1. [ ] `packages/db/supabase/migrations/0016_admin_visibility_and_indexes.sql` passes `bun run validate:migrations`, and `packages/db/src/types.ts` includes the new RPC types.
2. [ ] `apps/api/src/index.ts` exports and uses a singleton Hono `app` without per-request router reconstruction; all existing API tests pass.
3. [ ] `/v1/admin/posts` filters by `platform` in SQL before pagination and returns accurate `total` and `hasMore` metadata.
4. [ ] `/v1/admin/publisher-status` returns 24h publish/fail counts, stale-locked targets, pending due targets, and per-platform failure counts.
5. [ ] `apps/website` builds cleanly with non-blocking fonts, `compressHTML: true`, split `shell.ts` / `landing.ts`, and `public/_headers`.
6. [ ] `apps/admin` renders `PublisherHealthPanel`, all 6 platforms in `FreeLimitsPanel`, platform filtering + pagination in `PostsTab`, and pagination in `UsersTab`.
7. [ ] Focused unit/integration tests cover the singleton app `c.env` handling and the upgraded `/v1/admin/*` endpoints (including unauthorized 401/403 paths).

## 6. Verification Plan
- `bun run validate:migrations`
- `bun run test`
- `bun run typecheck`
- `bun run build`
- Focused tests: `apps/api` admin route tests (`admin.test.ts` or `api.test.ts`) and `apps/api` singleton `fetch` env isolation tests.
