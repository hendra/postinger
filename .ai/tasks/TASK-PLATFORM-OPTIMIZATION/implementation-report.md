# Implementation Report: TASK-PLATFORM-OPTIMIZATION — Full-Stack Performance, Architecture & Admin Operational Visibility

- **Implementer**: OpenCode
- **Spec Reference**: `.ai/tasks/TASK-PLATFORM-OPTIMIZATION/task-spec.md`

## Summary
Implemented full-stack performance, architecture, and admin operational visibility optimizations across `@postinger/shared`, `@postinger/db`, `@postinger/api`, `@postinger/website`, and `@postinger/admin`:
1. Added `PLATFORM_LABELS` to `@postinger/shared` covering all 6 Phase 1 platforms (`youtube`, `instagram`, `facebook`, `tiktok`, `threads`, `pinterest`).
2. Added forward-only migration `0016_admin_visibility_and_indexes.sql` with supporting indexes, `get_admin_publisher_health()` RPC, and `admin_list_post_ids(...)` RPC (both `security definer` with `set search_path = public` and `service_role`-only execution grants), plus corresponding TypeScript types in `packages/db/src/types.ts`.
3. Refactored `apps/api/src/index.ts` to use a module-level singleton Hono `app` reading `c.env` dynamically per request and skipping `logger()` on `/v1/health`. Updated `apps/api/src/routes/admin.ts` to reuse `c.get('supabaseAdmin')`, filter `/v1/admin/posts` by `platform` in SQL before pagination, return exact pagination metadata on `/v1/admin/posts` and `/v1/admin/users`, enrich `/v1/admin/publisher-status` with `health`, and include shared `limits` in `/v1/admin/stats`.
4. Enabled `compressHTML: true` in `apps/website/astro.config.mjs`, non-blocking Google Fonts loading in `Layout.astro`, split `scripts/main.ts` into `shell.ts` (global) and `landing.ts` (`index.astro` and `harga.astro` only), and added `apps/website/public/_headers` for immutable `/_astro/*` caching.
5. Decomposed `apps/admin/src/pages/AdminDashboard.tsx` into `src/lib/format.ts`, `PublisherHealthPanel.tsx` (30s SWR polling + manual refresh), `FreeLimitsPanel.tsx` (all 6 platforms from `@postinger/shared`), `PostsTab.tsx` (platform filter + pagination), `UsersTab.tsx` (pagination), and `LogsTab.tsx`, and configured `supabase` vendor chunking in `apps/admin/vite.config.ts`.

## Files Changed
- **Created**:
  - `packages/db/supabase/migrations/0016_admin_visibility_and_indexes.sql`
  - `apps/api/src/routes/admin.test.ts`
  - `apps/website/public/_headers`
  - `apps/website/src/scripts/shell.ts`
  - `apps/website/src/scripts/landing.ts`
  - `apps/admin/src/lib/format.ts`
  - `apps/admin/src/components/PublisherHealthPanel.tsx`
  - `apps/admin/src/components/FreeLimitsPanel.tsx`
  - `apps/admin/src/components/PostsTab.tsx`
  - `apps/admin/src/components/UsersTab.tsx`
  - `apps/admin/src/components/LogsTab.tsx`
- **Modified**:
  - `packages/shared/src/constants.ts`
  - `packages/db/src/types.ts`
  - `apps/api/src/index.ts`
  - `apps/api/src/routes/admin.ts`
  - `apps/website/astro.config.mjs`
  - `apps/website/src/layouts/Layout.astro`
  - `apps/website/src/pages/index.astro`
  - `apps/website/src/pages/harga.astro`
  - `apps/admin/package.json`
  - `apps/admin/vite.config.ts`
  - `apps/admin/src/pages/AdminDashboard.tsx`
- **Deleted**:
  - `apps/website/src/scripts/main.ts`

## Technical Decisions
- **`publish_logs` failure status**: Checked `0002_task3_social_publishing.sql` and `packages/db/src/types.ts`; `publish_logs.status` uses `'failed'` (not `'error'`), so `get_admin_publisher_health()` counts `failed_24h` using `status = 'failed'`.
- **Admin shared dependency**: Added `"@postinger/shared": "workspace:*"` to `apps/admin/package.json` and ran `bun install` so `apps/admin` can import `PHASE1_PLATFORMS`, `PLATFORM_LABELS`, `DAILY_PUBLISH_LIMITS`, and `FREE_TIER_QUOTAS` directly.
- **Backward compatibility**: `/v1/admin/publisher-status` retains `lastPublishLog`, `failedTargets`, `pendingDueTargets`, and `checkedAt` alongside the new `health` object, and `/v1/admin/stats` retains `stats` alongside `limits`.

## Database Changes
- Added `packages/db/supabase/migrations/0016_admin_visibility_and_indexes.sql`:
  - Indexes: `idx_post_targets_status_locked_at`, `idx_post_targets_platform_post_id`, `idx_publish_logs_created_at_desc`.
  - RPCs: `public.get_admin_publisher_health()` and `public.admin_list_post_ids(text, text, uuid, int, int)` (`security definer`, `set search_path = public`, `revoke all` from `public, anon, authenticated`, `grant execute` to `service_role`).
- Updated `packages/db/src/types.ts` with `AdminPublisherHealth`, `AdminPostIdRow`, and RPC function signatures.

## Tests Added
- `apps/api/src/routes/admin.test.ts`: 9 tests covering 401 unauthenticated, 403 non-admin, `/v1/admin/stats` (including single `createSupabaseAdmin` call & shared limits), `/v1/admin/posts` SQL platform filtering & pagination & out-of-range offset exact `total` preservation & 400 invalid platform, `/v1/admin/users` exact `total` & `hasMore`, `/v1/admin/publisher-status` `health` payload, and singleton `worker.fetch` `c.env` CORS isolation across requests.

## Verification Results
- `bun run validate:migrations`: `PASS` — `Migration validation passed (17 canonical migrations, 12 tables, 4 functions).`
- `bun test apps/api/src/routes/admin.test.ts`: `PASS` — `9 pass, 0 fail, 38 expect() calls.`
- `bun run typecheck`: `PASS` — `turbo run typecheck` (6/6 packages: `@postinger/website`, `@postinger/db`, `@postinger/admin`, `@postinger/shared`, `@postinger/api`, `@postinger/app`, 0 errors).
- `bun run build`: `PASS` — `turbo run build` (3/3 build tasks: `@postinger/admin`, `@postinger/website` 33 pages built, `@postinger/app`).

## Known Limitations
- Migration `0016_admin_visibility_and_indexes.sql` has not been applied to a live Supabase database; SQL RPC behavior is verified via migration validation and mocked unit/integration tests.

## Deviations
- `get_admin_publisher_health()` filters `publish_logs.status = 'failed'` instead of `'error'` to match the canonical `publish_logs_status_check` constraint (`'success'`, `'failed'`, `'deferred'`).
- Added `"@postinger/shared": "workspace:*"` to `apps/admin/package.json` so `@postinger/admin` resolves `@postinger/shared` during typecheck and build.

## Status
IMPLEMENTED
