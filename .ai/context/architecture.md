# Jadwaloka Architecture

## Monorepo & Runtime
- **Package manager / build**: Bun (`1.4.4`, `package.json`) + Turborepo (`turbo.json`).
- **Workspaces**:
  - `apps/website` (`@jadwaloka/website`): Astro 5 + Tailwind CSS v4 static site deployed to Cloudflare Workers static assets (`output: 'static'`, `site: 'https://jadwaloka.id'`, dev port `4321`).
  - `apps/app` (`@jadwaloka/app`): Preact + Vite SPA (`wouter-preact`, `swr`, `@supabase/supabase-js`) deployed to Cloudflare Workers static assets (`not_found_handling = "single-page-application"`, dev port `5173`).
  - `apps/admin` (`@jadwaloka/admin`): Preact + Vite admin SPA gated by `profiles.role === 'admin'` (dev port `5174`).
  - `apps/api` (`@jadwaloka/api`): Hono API on Cloudflare Workers (`compatibility_date = "2025-01-01"`, `compatibility_flags = ["nodejs_compat"]`, dev port `8789`).
  - `packages/shared` (`@jadwaloka/shared`): Shared Zod schemas, platform/quota constants, Indonesian error messages (`MESSAGES_ID`).
  - `packages/db` (`@jadwaloka/db`): Typed Supabase client factories (`createSupabaseAdmin`, `createSupabaseUser`), `Database` TypeScript interfaces, and canonical migrations in `packages/db/supabase/migrations/`.

## API (`apps/api`)
- **Entrypoint (`apps/api/src/index.ts`)**:
  - `fetch(request, env, ctx)`: Creates a Hono app per request with CORS allowlist (`jadwaloka.id`, `www.jadwaloka.id`, `app.jadwaloka.id`, `admin.jadwaloka.id`, configured `FRONTEND_*_URL`, and `localhost`/`127.0.0.1`), routes, 404 handler, and `onError` handler that sends sanitized 5xx alerts to Slack via `ctx.waitUntil` when `SLACK_BOT_TOKEN` and `SLACK_CHANNEL_ID` are configured.
  - `scheduled(_event, env, ctx)`: Runs `runScheduledPublisher(env)`. Cron (`*/5 * * * *`) is configured **only** in `[env.production.triggers]` in `apps/api/wrangler.toml`.
- **Mounted Route Groups**:
  - `/v1/health`: Edge-cached JSON healthcheck (`ETag` + `Cache-Control`).
  - `/v1/subscribe`: Newsletter waitlist upsert (`newsletter_subscribers`) + optional Brevo welcome email.
  - `/v1/me`: Authenticated user profile read/update (`full_name`, `timezone`).
  - `/v1/social-accounts`: OAuth connect URL generation, public callback handler, multi-candidate activation, Pinterest board listing, and soft-revoke.
  - `/v1/uploads`: Tigris S3 presigned `PUT` URL generation and pending upload cleanup.
  - `/v1/media`: Workspace media library listing (with short-lived presigned `GET` preview URLs) and pending-asset deletion.
  - `/v1/templates`: CRUD for `caption_templates`.
  - `/v1/ai`: Groq-compatible chat completions proxy (`/v1/ai/caption`) for draft captions + hashtags.
  - `/v1/bulk`: CSV template download, `/dry-run` validation, and idempotent `/import`.
  - `/v1/posts`: Cursor- or date-range-paginated post listing, post creation (scheduled or immediate background dispatch via `dispatchInBackground`), rescheduling/caption edits, and cancellation.
  - `/v1/workspaces`: Workspace listing/creation/activation, member management, token-based invitations, and MCP agent token creation/revocation.
  - `/v1/mcp`: JSON-RPC 2.0 MCP server (`initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`) authenticated with workspace agent tokens (`pst_*`).
  - `/v1/admin`: Admin-only stats (`get_admin_stats`), user search, post inspection/retry, email/publish logs, and publisher status.
  - `/v1/internal/notifications`: Supabase `auth.users` signup webhook (`/signup`) forwarding sanitized notices to Slack.

## Publishing Pipeline (`apps/api/src/cron/publisher.ts` & `apps/api/src/publishers/`)
- **Claim**: `claim_due_targets(p_limit := 20)` atomically claims `pending` targets whose parent post is `scheduled`/`processing` and due, plus stale `processing` leases (`locked_at < now() - 20 minutes`).
- **Execution**: Processes up to 4 targets concurrently (`mapWithConcurrency`):
  - Resolves first `media_asset_ids[0]` to a 1-hour Tigris presigned `GET` URL.
  - Decrypts OAuth access token; refreshes if `token_expires_at <= now + 5 minutes` and `encrypted_refresh_token` exists (marks account `expired` on refresh failure).
  - Reserves a daily publish slot via `reserve_daily_publish_slot` RPC; defers to `00:00 UTC` if exhausted.
  - Dispatches to platform publisher (`youtube`, `instagram`, `facebook`, `tiktok`, `threads`, `pinterest`).
  - On success: marks target `published`, calls `finalize_daily_publish_slot`, inserts `publish_logs` (`success`).
  - On failure: calls `release_daily_publish_slot`; defers YouTube `quotaExceeded` to `nextPacificMidnight()`; otherwise retries with `[1, 5, 15]` min backoff up to 3 attempts before marking `failed`.
- **Finalization & Sweep**: Calls `finalize_post(p_post_id)` per touched post, reconciles stuck `processing` posts, deletes Tigris objects for `published`/`cancelled` posts (and `failed`/`partial_failed` posts > 7 days after `finalized_at`), sends one failure email per failed post via Brevo, and prunes `pending` social accounts/media > 24 hours old.

## Cross-Origin Website ↔ App Auth Hand-off
- `apps/website` embeds `${PUBLIC_APP_URL}/session-bridge` (`apps/app/src/pages/SessionBridge.tsx`) in a hidden `<iframe>` (`Navbar.astro`), which posts `{ type: 'jadwaloka:session', authenticated: boolean }` only to allowlisted website origins.
- Sign-out from the website navigates to `${PUBLIC_APP_URL}/signout?next=...` (`SignOut.tsx`), which validates `next` against `websiteOrigins()` before redirecting.

## Environments & External Services
- Environments: `development` (local), `staging` (`workers.dev`), `production` (`jadwaloka.id`).
- Known limitation documented in `docs/environments.md`: **Staging currently shares the same Supabase project and Tigris bucket as production** (cron is disabled in staging).
- External services: Supabase (Auth + Postgres), Cloudflare Workers, Tigris (S3-compatible object storage), Brevo (transactional email), Groq-compatible LLM API (optional), Slack (optional notifications), and social OAuth/publish APIs (Google/YouTube, Meta/Facebook/Instagram, TikTok, Threads, Pinterest).
