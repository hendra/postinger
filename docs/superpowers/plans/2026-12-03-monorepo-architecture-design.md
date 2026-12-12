# Jadwaloka.id Monorepo Architecture Design

**Date:** 2026-12-03

## Intent & Why
Refactor Jadwaloka.id from a single Astro SSR prototype into a production-ready **pnpm + Turborepo monorepo** with clean team separation across 4 Cloudflare Workers (`website`, `app`, `admin`, `api`).

- **Market & Language:** Buffer-style social media scheduling & publishing SaaS for the Indonesian market (**Bahasa Indonesia** UI, copy, errors, and emails).
- **Phase 1 Scope:** Focus strictly on **scheduling and publishing** for **YouTube, Instagram, Facebook, and TikTok** (single image or single video per post, max 50 MB video / 10 MB image; data model extensible to LinkedIn, X, Threads, and Pinterest in later phases). Open public signup with per-user free quotas.
- **No Legacy Data Migration (Observed in Repo):** Existing D1/R2/KV bindings in `wrangler.toml` are commented-out stubs; no production D1/R2 data migration is required.
- **Budget Constraint:** **$0/month free plans** across all infrastructure (Cloudflare Workers Free, Supabase Free, Brevo Free, Tigris Free).

## Goals, Non-Goals, Anti-Goals
- **Goals:**
  - Separate deployments and code ownership for `apps/website` (Astro), `apps/app` (Preact), `apps/admin` (Preact), and `apps/api` (Hono).
  - Turborepo pipeline caching for `build`, `typecheck`, `lint`, and `test`, plus shared `packages/shared`, `packages/db`, and `packages/ui`.
  - Zero N+1 database queries, proper composite/partial indexes, edge/API/client caching, and direct-to-Tigris presigned media uploads.
  - Reliable background scheduling via Cloudflare Cron Trigger + atomic Postgres job claiming.
- **Non-Goals (Phase 1):**
  - Payment/billing/checkout flows (Xendit/Midtrans integration deferred to Phase 2).
  - Connectors for LinkedIn, X, Threads, and Pinterest (schema supports them; OAuth/publish adapters deferred).
  - Social analytics/engagement dashboards or AI caption generation.
- **Anti-Goals:**
  - Exceeding Cloudflare Workers Free Plan limits (10 ms CPU time/request, 100 MB request size) by proxying video uploads or running heavy SSR/TCP handshakes.
  - Using paid Cloudflare add-ons (Hyperdrive, Queues, Paid Workers).
  - Returning OAuth tokens to frontend clients or storing unencrypted platform tokens.

## Constraints
- **Cloudflare Workers Free Plan:** 10 ms CPU/request, max 5 Cron Triggers/account, unlimited Cache API (`caches.default`) on custom domains.
- **Supabase Free Plan:** Supabase Auth (up to 50k MAU), 500 MB Postgres, HTTPS PostgREST + RPC (no Hyperdrive TCP pooling).
- **Brevo Free Plan:** 300 transactional emails/day via REST API v3.
- **Tigris Free Plan:** 5 GB S3-compatible object storage; browser uploads directly via presigned PUT URLs.
- **In-Place Refactor:** Existing `src/` marketing pages migrate to `apps/website`; existing D1/R2/Resend prototype stubs are replaced by Supabase, Tigris, and Brevo in `apps/api`.

## Approaches Considered
1. **Static-Asset Frontends + Hono API (`@supabase/supabase-js` + `aws4fetch`) — Chosen:**
   - `website` (Astro `output: 'static'`), `app` (Preact SPA), and `admin` (Preact SPA) serve pure static assets via Workers Static Assets (`0 ms` Worker CPU).
   - `api` (Hono) runs on a Worker using HTTPS (`@supabase/supabase-js` + Postgres RPCs) and `aws4fetch` (~5 KB Web Crypto S3 signer for Tigris).
   - **Trade-offs:** Fits comfortably within 10 ms CPU and $0/mo limits; requires CORS + `Authorization: Bearer <supabase_jwt>` between `app`/`admin` and `api`.
2. **SSR Frontends + Hono API with Drizzle over TCP (`postgres.js`) — Rejected:**
   - **Trade-offs:** Gives Drizzle's SQL builder and SSR, but TCP/TLS handshakes to Supavisor and SSR per request risk hitting the 10 ms free-tier CPU limit without Hyperdrive.

## Architecture

### 1. Monorepo Layout (`pnpm` + Turborepo)
```text
apps/
  website/   # Astro static site (jadwaloka.id)
  app/       # Preact + Vite SPA (app.jadwaloka.id)
  admin/     # Preact + Vite SPA (admin.jadwaloka.id)
  api/       # Hono Cloudflare Worker + Cron (api.jadwaloka.id)
packages/
  shared/    # Zod schemas, TS types, platform limits, Bahasa Indonesia messages
  db/        # Supabase SQL migrations, indexes, RPCs, typed Supabase client factory
  ui/        # Shared Preact components & CSS design tokens
```
- **Turborepo (`turbo.json`):** Tasks `build`, `dev`, `typecheck`, `lint`, `test` with dependency-aware caching (`^build`) and outputs (`dist/**`).
- **Domain Routing:** `jadwaloka.id` (`website`), `app.jadwaloka.id` (`app`), `admin.jadwaloka.id` (`admin`), `api.jadwaloka.id` (`api`).

### 2. Apps
- **`apps/website` (Astro `output: 'static'`):**
  - Migrates marketing landing page, `/harga`, `/blog/*`, `robots.txt`, `sitemap.xml`, `rss.xml`.
  - **SEO, GEO, AEO & CTR Optimization:** JSON-LD structured data (`SoftwareApplication`, `Organization`, `FAQPage`, `Article`, `BreadcrumbList`), CTR-optimized Bahasa Indonesia titles/meta descriptions, `public/llms.txt` for AI search/answer engines, canonical URLs, and Open Graph/Twitter cards.
  - **Compliance Legal Pages:** `/kebijakan-privasi` and `/syarat-ketentuan` updated to explicitly include **YouTube API Services Terms of Service**, **Google Privacy Policy** (including user revocation instructions), **Meta (Instagram/Facebook) Platform Terms**, and **TikTok Developer Terms** for OAuth app review.
  - Waitlist/newsletter CTA posts to `https://api.jadwaloka.id/v1/subscribe`; `/harga` CTAs route to `https://app.jadwaloka.id/signup`.
  - Static assets served with long-lived `Cache-Control` headers via Cloudflare CDN (`0 ms` Worker CPU).
- **`apps/app` (Preact + Vite SPA):**
  - Deployed to Workers Static Assets with `not_found_handling = "single-page-application"`.
  - Uses `@supabase/supabase-js` for email/password + Google OAuth login; sends `Authorization: Bearer <access_token>` to `apps/api`.
  - Features: connect/disconnect YouTube, Instagram (Professional/Business/Creator linked to FB Page), Facebook Pages, and TikTok accounts; post composer (single image ≤ 10 MB or single video ≤ 50 MB, plus platform-required fields like YouTube `title`/`privacyStatus` and TikTok `privacy_level` + interaction toggles) with direct-to-Tigris presigned upload; scheduled queue & calendar view; publish status tracking.
  - **Per-User Free Quotas (Architect's Call, configurable via `packages/shared`):** Open public signup, enforced in `apps/api` at max 1 connected account per platform and max 15 scheduled posts per month per user in Phase 1.
  - Client-side stale-while-revalidate cache for posts and connected accounts, invalidated on mutations.
- **`apps/admin` (Preact + Vite SPA):**
  - Deployed to Workers Static Assets with `not_found_handling = "single-page-application"`.
  - Gated by Supabase Auth + `role = 'admin'` (enforced server-side in `apps/api` and RLS).
  - Features: aggregated system stats, user list/search, scheduled/failed post inspection, manual retry trigger, and email/publish logs.
- **`apps/api` (Hono on Cloudflare Worker):**
  - Middleware: CORS (allowing `jadwaloka.id`, `app.jadwaloka.id`, `admin.jadwaloka.id`), Supabase JWT verification (`authMiddleware`), admin role guard (`adminMiddleware`), and `ETag` / `caches.default` helper for read endpoints.
  - Endpoints (`/v1/*`):
    - `GET /v1/health`
    - `POST /v1/subscribe` (newsletter signup + Brevo welcome/confirmation)
    - `GET /v1/social-accounts`, `GET /v1/social-accounts/connect/:platform`, `GET /v1/social-accounts/callback/:platform`, `DELETE /v1/social-accounts/:id`
    - `POST /v1/uploads/presign` (validates mime/size against platform limits, returns `aws4fetch` Tigris presigned PUT URL + records pending `media_assets` row)
    - `GET /v1/posts` (keyset pagination + embedded `post_targets` & `social_accounts` metadata, zero N+1), `POST /v1/posts`, `PATCH /v1/posts/:id`, `DELETE /v1/posts/:id`
    - `GET /v1/admin/stats`, `GET /v1/admin/users`, `GET /v1/admin/posts`, `POST /v1/admin/posts/:id/retry`
  - **Scheduled Publishing & Media Cleanup (Cron Trigger `* * * * *`):**
    - Calls Postgres RPC `claim_due_posts(p_limit int)` using `FOR UPDATE SKIP LOCKED` to atomically move due `posts` from `scheduled`/`retrying` to `publishing`.
    - Dispatches each target through a uniform `SocialPublisher` interface (`youtube`, `instagram`, `facebook`, `tiktok`), refreshing expired OAuth tokens if needed:
      - **Meta (IG/FB) & TikTok:** Uses public-read UUID-keyed URLs on `https://media.jadwaloka.id/<tigris_key>` (CNAMEd to Tigris for TikTok `PULL_FROM_URL` domain verification and Meta Graph API access).
      - **YouTube:** Uses zero-copy `ReadableStream` pass-through (`fetch(tigrisUrl)` piped to YouTube Data API v3 upload) to stay within Workers Free CPU/memory limits.
    - Updates `post_targets` and `posts` status (`published`, `partial`, `retrying` with exponential backoff up to 3 attempts, or `failed`).
    - **Media Cleanup:** Auto-deletes Tigris objects (`DELETE` via `aws4fetch`) once all `post_targets` for a post reach a terminal state (`published` or `failed`), and prunes abandoned `pending` `media_assets` older than 24 hours.
    - **Brevo Email Policy (Architect's Call for 300/day cap):** Sends transactional emails for signup/welcome, waitlist subscribe, and **post failure** alerts only (omits per-post success emails in Phase 1).

### 3. Database (`packages/db` — Supabase Postgres)
- **Tables:**
  - `profiles` (`id` PK references `auth.users`, `full_name`, `role` `'user'|'admin'`, `created_at`)
  - `social_accounts` (`id`, `user_id`, `platform` `'youtube'|'instagram'|'facebook'|'tiktok'|'linkedin'|'x'|'threads'|'pinterest'`, `platform_account_id`, `account_name`, `avatar_url`, `encrypted_access_token`, `encrypted_refresh_token`, `token_expires_at`, `status`, `created_at`)
  - `media_assets` (`id`, `user_id`, `tigris_key`, `mime_type`, `size_bytes`, `status` `'pending'|'ready'`, `created_at`)
  - `posts` (`id`, `user_id`, `caption`, `media_asset_ids`, `scheduled_at`, `status` `'draft'|'scheduled'|'publishing'|'published'|'partial'|'retrying'|'failed'`, `attempts`, `next_retry_at`, `created_at`, `updated_at`)
  - `post_targets` (`id`, `post_id`, `social_account_id`, `platform`, `platform_options` jsonb, `status`, `platform_post_id`, `error_message`, `published_at`)
  - `publish_logs` (`id`, `post_target_id`, `attempt`, `status`, `response_summary`, `created_at`)
  - `email_logs` (`id`, `user_id`, `to_email`, `template`, `brevo_message_id`, `status`, `error`, `created_at`)
  - `newsletter_subscribers` (`id`, `email` unique, `created_at`)
- **Indexes & N+1 Prevention:**
  - Partial composite index `idx_posts_due` on `posts (next_retry_at, scheduled_at)` WHERE `status IN ('scheduled', 'retrying')`.
  - Composite index `idx_posts_user_cursor` on `posts (user_id, scheduled_at DESC, id DESC)` for keyset pagination.
  - Foreign key indexes: `idx_post_targets_post_id` (`post_targets.post_id`), `idx_social_accounts_user_platform` (`social_accounts.user_id, platform`), `idx_media_assets_user_created` (`media_assets.user_id, created_at DESC`).
  - All read queries use PostgREST single-query embedded joins (omitting encrypted token columns) or Postgres RPCs (`claim_due_posts`, `get_admin_stats`), ensuring zero N+1 loops.
- **Security:**
  - RLS enabled on all tables; `apps/api` uses `SUPABASE_SERVICE_ROLE_KEY` for cron/admin/token operations and never exposes `encrypted_access_token` / `encrypted_refresh_token` in API responses or client-readable views.
  - Tokens encrypted at rest using Web Crypto AES-GCM (`TOKEN_ENCRYPTION_KEY` secret in `apps/api`).

### 4. Caching & Performance
- **Website:** Static HTML/CSS/JS with immutable hashed `/_astro/*` assets and CDN caching.
- **API:** Cloudflare `caches.default` + `ETag` on `GET /v1/health` and public/non-sensitive reads; `Cache-Control: private, no-store` on user-authenticated mutations/token routes.
- **Media:** Direct browser-to-Tigris presigned PUT upload; Tigris public/signed read URLs cached at edge.
- **Client (`app` / `admin`):** Preact small bundle (~4 KB runtime), route-level code splitting, SWR-style in-memory cache.

## What's Left to the Builder
- Exact Turborepo/pnpm configuration, Vite/Preact component structure, and Hono route file organization.
- Exact Supabase SQL migration files and TypeScript types generated from the schema.
- Platform-specific OAuth scopes and publish API payload mappers for YouTube Data API v3, Meta Graph API (Instagram & Facebook), and TikTok Content Posting API.
