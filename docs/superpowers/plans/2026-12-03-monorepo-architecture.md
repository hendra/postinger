# Jadwaloka.id Monorepo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Refactor Jadwaloka.id in-place into a bun + Turborepo monorepo with 4 Cloudflare Workers (`apps/website`, `apps/app`, `apps/admin`, `apps/api`) and 3 shared packages (`packages/shared`, `packages/db`, `packages/ui`) backed by Supabase, Brevo, and Tigris on $0/month free plans.

**Architecture:** `apps/website` (Astro static), `apps/app` (Preact SPA), and `apps/admin` (Preact SPA) deploy as Workers Static Assets (`0 ms` Worker CPU). `apps/api` (Hono + Cron Trigger) handles auth verification, Tigris presigned URLs (`aws4fetch`), Brevo emails, Supabase PostgREST/RPC queries, and background publishing for YouTube, Instagram, Facebook, and TikTok.

**Tech Stack:** bun workspaces, Turborepo, Astro 4 (`output: 'static'`), Preact + Vite, Hono, `@supabase/supabase-js`, `aws4fetch`, Zod, Vitest, Wrangler 3/4.

**Spec:** `docs/superpowers/specs/2026-12-03-monorepo-architecture-design.md`

## Global Constraints
- $0/month free plans only: no Hyperdrive, no Cloudflare Queues, no Workers Paid features; stay under 10 ms CPU/request.
- Phase 1 platforms: `youtube`, `instagram`, `facebook`, `tiktok` (single image ≤ 10 MB or single video ≤ 50 MB per post).
- Per-user free quotas: max 1 connected account per platform, max 15 scheduled posts per month.
- All UI copy, error messages, and Brevo email templates in Bahasa Indonesia.
- Never return `encrypted_access_token` or `encrypted_refresh_token` from any API endpoint or client-readable query.

## Review Focus
- `POST /v1/uploads/presign`: rejects files > 50 MB (video) or > 10 MB (image) and unsupported MIME types with `400` in Bahasa Indonesia.
- `POST /v1/posts`: enforces monthly quota (15 scheduled posts/month) and verifies `media_asset_ids` belong to the authenticated `user_id` before inserting.
- `GET /v1/social-accounts`: returns only safe metadata (`id`, `platform`, `account_name`, `avatar_url`, `status`, `token_expires_at`), never encrypted tokens.
- Cron `claim_due_posts`: handles empty batch cleanly (0 external API calls), retries failed targets with exponential backoff up to 3 attempts, and deletes Tigris media only after all targets reach terminal state.
- `apps/admin` API routes (`/v1/admin/*`): return `403` for authenticated non-admin users (`role !== 'admin'`).

---

### Task 1: Monorepo Root & Shared Packages (`packages/shared`, `packages/db`, `packages/ui`)

**Files:**
- Create: `workspaces in root package.json`, `turbo.json`, `tsconfig.base.json`
- Modify: `package.json` (root workspace scripts & devDependencies: `turbo`, `typescript`, `vitest`)
- Create: `packages/shared/package.json`, `packages/shared/src/index.ts`, `packages/shared/src/schemas.ts`, `packages/shared/src/constants.ts`, `packages/shared/src/schemas.test.ts`
- Create: `packages/db/package.json`, `packages/db/supabase/migrations/0001_init.sql`, `packages/db/src/client.ts`, `packages/db/src/types.ts`
- Create: `packages/ui/package.json`, `packages/ui/src/tokens.css`, `packages/ui/src/index.tsx`

**Interfaces:**
- Produces (`@jadwaloka/shared`): `PHASE1_PLATFORMS`, `FREE_TIER_QUOTAS`, `CreatePostSchema`, `PresignUploadSchema`, `SubscribeSchema`, `MESSAGES_ID`.
- Produces (`@jadwaloka/db`): `createSupabaseAdmin(url, serviceKey)`, `createSupabaseUser(url, anonKey, jwt)`, SQL migration `0001_init.sql` with `claim_due_posts(p_limit int)` and `get_admin_stats()`.
- Produces (`@jadwaloka/ui`): `Button`, `Card`, `Badge`, `Alert`, `tokens.css`.

- [ ] **Step 1: Write failing tests for `@jadwaloka/shared` schemas & quotas**

In `packages/shared/src/schemas.test.ts`, test:
- `PresignUploadSchema` rejects `sizeBytes > 50 * 1024 * 1024` for video and `> 10 * 1024 * 1024` for image.
- `CreatePostSchema` rejects empty `targetAccountIds` and invalid ISO `scheduledAt`.
- `FREE_TIER_QUOTAS` equals `{ maxAccountsPerPlatform: 1, maxScheduledPostsPerMonth: 15, maxVideoBytes: 52428800, maxImageBytes: 10485760 }`.

- [ ] **Step 2: Run test to verify it fails**

Run: `bun run --filter @jadwaloka/shared test`
Expected: FAIL (module/files not found).

- [ ] **Step 3: Initialize root monorepo config & implement `packages/shared`, `packages/db`, `packages/ui`**

- `workspaces in root package.json`: `packages: ['apps/*', 'packages/*']`.
- `turbo.json`: pipeline for `build` (`dependsOn: ["^build"]`, `outputs: ["dist/**", ".astro/**"]`), `typecheck` (`dependsOn: ["^build"]`), `test`, `dev` (`cache: false`, `persistent: true`).
- `packages/shared`: implement Zod schemas, constants, and Bahasa Indonesia messages.
- `packages/db`: write `0001_init.sql` with all 8 tables (`profiles`, `social_accounts`, `media_assets`, `posts`, `post_targets`, `publish_logs`, `email_logs`, `newsletter_subscribers`), partial index `idx_posts_due`, composite index `idx_posts_user_cursor`, FK indexes, RLS policies, `claim_due_posts(p_limit int)` (`FOR UPDATE SKIP LOCKED`), and `get_admin_stats()`. Export typed client factories in `src/client.ts`.
- `packages/ui`: export `tokens.css` and minimal Preact components (`Button`, `Card`, `Badge`, `Alert`).

- [ ] **Step 4: Run tests & typecheck to verify pass**

Run: `bun run --filter @jadwaloka/shared test && bun run --filter @jadwaloka/db typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add workspaces in root package.json turbo.json tsconfig.base.json package.json packages/
git commit -m "chore: initialize bun + turborepo monorepo and shared packages"
```

---

### Task 2: `apps/api` Core (Hono Worker, Auth, Tigris Presign, Brevo, Posts & Caching)

**Files:**
- Create: `apps/api/package.json`, `apps/api/wrangler.toml`, `apps/api/tsconfig.json`, `apps/api/src/types.ts`, `apps/api/src/index.ts`
- Create: `apps/api/src/lib/crypto.ts`, `apps/api/src/lib/tigris.ts`, `apps/api/src/lib/brevo.ts`, `apps/api/src/lib/cache.ts`
- Create: `apps/api/src/middleware/auth.ts`
- Create: `apps/api/src/routes/health.ts`, `apps/api/src/routes/subscribe.ts`, `apps/api/src/routes/uploads.ts`, `apps/api/src/routes/posts.ts`
- Test: `apps/api/src/lib/crypto.test.ts`, `apps/api/src/routes/api.test.ts`

**Interfaces:**
- Consumes: `@jadwaloka/shared`, `@jadwaloka/db`.
- Produces: `encryptToken(plain, key)`, `decryptToken(cipher, key)`, `createPresignedPutUrl(...)`, `deleteTigrisObject(...)`, `sendBrevoEmail(...)`, `authMiddleware`, `adminMiddleware`.

- [ ] **Step 1: Write failing tests for crypto & core API routes**

In `apps/api/src/lib/crypto.test.ts` and `apps/api/src/routes/api.test.ts`, test:
- `encryptToken` / `decryptToken` round-trips OAuth tokens and produces different ciphertexts for same plaintext.
- `GET /v1/health` returns `200` `{ ok: true }` with `Cache-Control` header.
- `POST /v1/uploads/presign` returns `401` without Bearer token and `400` for > 50 MB video.
- `POST /v1/posts` enforces the 15-post monthly quota (`429` or `403` with Bahasa Indonesia message).
- `GET /v1/posts` returns cursor-paginated posts with embedded `post_targets` & safe `social_accounts` fields.

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun run --filter @jadwaloka/api test`
Expected: FAIL.

- [ ] **Step 3: Implement `apps/api` core libraries, middleware, and routes**

- `wrangler.toml`: `name = "jadwaloka-api"`, `main = "src/index.ts"`, `compatibility_date = "2025-01-01"`, `[triggers] crons = ["* * * * *"]`.
- `tigris.ts`: use `aws4fetch` (`AwsClient`) to generate presigned `PUT` URLs (`expiresIn: 300`) and `DELETE` objects.
- `brevo.ts`: `fetch('https://api.brevo.com/v3/smtp/email', ...)` + log to `email_logs` in Supabase.
- `posts.ts`: single-query PostgREST embedded joins + keyset cursor (`scheduled_at`, `id`).

- [ ] **Step 4: Run tests & dry-run Wrangler**

Run: `bun run --filter @jadwaloka/api test && (cd apps/api && bunx wrangler deploy --dry-run)`
Expected: All tests PASS and Wrangler dry-run exits 0.

- [ ] **Step 5: Commit**

```bash
git add apps/api
git commit -m "feat(api): add Hono core, Supabase auth, Tigris presign, Brevo, and posts routes"
```

---

### Task 3: `apps/api` Social Publishers, OAuth, Admin Routes & Cron Worker

**Files:**
- Create: `apps/api/src/publishers/types.ts`, `apps/api/src/publishers/youtube.ts`, `apps/api/src/publishers/instagram.ts`, `apps/api/src/publishers/facebook.ts`, `apps/api/src/publishers/tiktok.ts`, `apps/api/src/publishers/index.ts`
- Create: `apps/api/src/routes/social-accounts.ts`, `apps/api/src/routes/admin.ts`
- Create: `apps/api/src/cron/publisher.ts`
- Modify: `apps/api/src/index.ts`
- Test: `apps/api/src/cron/publisher.test.ts`, `apps/api/src/routes/admin.test.ts`

**Interfaces:**
- Consumes: Task 2 helpers (`encryptToken`, `decryptToken`, `deleteTigrisObject`, `sendBrevoEmail`, `authMiddleware`, `adminMiddleware`).
- Produces: `SocialPublisher` adapters for `youtube`, `instagram`, `facebook`, `tiktok`; `scheduled(event, env, ctx)` Cron handler.

- [ ] **Step 1: Write failing tests for Cron publisher, Tigris cleanup, and Admin guard**

In `apps/api/src/cron/publisher.test.ts` and `apps/api/src/routes/admin.test.ts`, test:
- `runScheduledPublisher` exits immediately when `claim_due_posts` returns `[]`.
- When all targets succeed, marks post `published` and calls `deleteTigrisObject` for its `media_assets`.
- When a target fails with `attempts < 3`, marks post `retrying` with future `next_retry_at`; at `attempts === 3`, marks `failed`, triggers Brevo failure email, and deletes Tigris media.
- `GET /v1/social-accounts` strips `encrypted_access_token` and `encrypted_refresh_token`.
- `GET /v1/admin/stats` returns `403` for `role = 'user'` and `200` for `role = 'admin'`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun run --filter @jadwaloka/api test`
Expected: FAIL.

- [ ] **Step 3: Implement publishers, OAuth routes, admin routes, and Cron handler**

- `youtube.ts`: uses `ReadableStream` pass-through (`fetch(mediaUrl)` -> YouTube Data API v3 resumable/multipart upload) + OAuth token refresh.
- `instagram.ts` & `facebook.ts`: Meta Graph API URL-based publishing via `https://media.jadwaloka.id/<tigris_key>`.
- `tiktok.ts`: TikTok Content Posting API (`PULL_FROM_URL` on `media.jadwaloka.id`) + `privacy_level` / interaction toggles.
- `social-accounts.ts`: enforces 1-account-per-platform free quota, encrypts tokens with AES-GCM before storing.
- `cron/publisher.ts`: claims due posts, publishes concurrently per post, handles retries/cleanup, and prunes `pending` `media_assets` older than 24 hours.

- [ ] **Step 4: Run tests & dry-run Wrangler**

Run: `bun run --filter @jadwaloka/api test && (cd apps/api && bunx wrangler deploy --dry-run)`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api
git commit -m "feat(api): add social OAuth, platform publishers, admin routes, and cron worker"
```

---

### Task 4: `apps/website` (Astro Static Site, SEO/GEO/AEO/CTR, Legal Compliance)

**Files:**
- Create: `apps/website/package.json`, `apps/website/astro.config.mjs`, `apps/website/wrangler.toml`, `apps/website/tsconfig.json`, `apps/website/public/llms.txt`
- Move: `src/*` (marketing pages, `components/*`, `layouts/*`, `styles/*`) and `public/*` -> `apps/website/` (excluding old app/admin/api SSR stubs)
- Modify: `apps/website/src/layouts/Layout.astro`, `apps/website/src/components/CTA.astro`, `apps/website/src/components/Pricing.astro`, `apps/website/src/pages/kebijakan-privasi.astro`, `apps/website/src/pages/syarat-ketentuan.astro`
- Delete: root `src/`, `public/`, `astro.config.mjs`, `wrangler.toml`, `tsconfig.json`

- [ ] **Step 1: Scaffold `apps/website` and move marketing assets**

Configure `astro.config.mjs` with `output: 'static'` (no `@astrojs/cloudflare` needed for pure static Workers Assets) and `wrangler.toml` with `[assets] directory = "./dist"`. Remove old root `src/`, `public/`, `astro.config.mjs`, `wrangler.toml`.

- [ ] **Step 2: Optimize SEO, GEO, AEO, CTR & update compliance legal pages**

- Add `apps/website/public/llms.txt` summarizing Jadwaloka.id in structured markdown for AI engines.
- Add JSON-LD (`SoftwareApplication`, `Organization`, `FAQPage`, `Article`, `BreadcrumbList`) in `Layout.astro` and blog/landing pages.
- Point `CTA.astro` form to `PUBLIC_API_URL + '/v1/subscribe'` and `Pricing.astro` CTAs to `PUBLIC_APP_URL + '/signup'`.
- Update `kebijakan-privasi.astro` and `syarat-ketentuan.astro` with explicit YouTube API Services ToS, Google Privacy Policy + security revocation link, Meta Platform Terms, and TikTok Developer Terms.

- [ ] **Step 3: Build `apps/website` and verify Wrangler dry-run**

Run: `bun run --filter @jadwaloka/website build && (cd apps/website && bunx wrangler deploy --dry-run)`
Expected: Static build + dry-run succeed with `0` errors.

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "feat(website): migrate marketing site to apps/website with SEO/GEO/AEO and platform legal terms"
```

---

### Task 5: `apps/app` & `apps/admin` (Preact + Vite SPAs) & Full Monorepo Verification

**Files:**
- Create: `apps/app/package.json`, `apps/app/wrangler.toml`, `apps/app/vite.config.ts`, `apps/app/index.html`, `apps/app/src/main.tsx`, `apps/app/src/lib/supabase.ts`, `apps/app/src/lib/api.ts`, `apps/app/src/pages/Auth.tsx`, `apps/app/src/pages/Dashboard.tsx`, `apps/app/src/pages/Composer.tsx`, `apps/app/src/pages/Accounts.tsx`
- Create: `apps/admin/package.json`, `apps/admin/wrangler.toml`, `apps/admin/vite.config.ts`, `apps/admin/index.html`, `apps/admin/src/main.tsx`, `apps/admin/src/lib/api.ts`, `apps/admin/src/pages/AdminDashboard.tsx`

- [ ] **Step 1: Build `apps/app` Preact SPA**

- Configure `wrangler.toml` with `[assets] directory = "./dist"` and `not_found_handling = "single-page-application"`.
- Implement Supabase Auth (email/password + Google OAuth), connected accounts view (YouTube, IG, FB, TikTok), post composer (direct Tigris presigned upload with progress, platform-specific metadata), and SWR-cached scheduled queue in Bahasa Indonesia.

- [ ] **Step 2: Build `apps/admin` Preact SPA**

- Configure `wrangler.toml` with `[assets] directory = "./dist"` and `not_found_handling = "single-page-application"`.
- Implement admin-gated dashboard (redirects non-admins), system stats cards, users table, posts/failed jobs table with manual retry button.

- [ ] **Step 3: Run full Turborepo build, typecheck, test, and Wrangler dry-runs**

Run: `bunx turbo build typecheck test` and `wrangler deploy --dry-run` in all 4 `apps/*` directories.
Expected: All builds, typechecks, tests, and 4 Wrangler dry-runs PASS.

- [ ] **Step 4: Commit**

```bash
git add apps/app apps/admin
git commit -m "feat(app,admin): add Preact SPAs for user dashboard and admin panel"
```
