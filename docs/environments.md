# Environments

Three environments: **development** (local), **staging** (Cloudflare `workers.dev`), **production** (`postinger.id`).

## URL matrix

| Surface | Development | Staging | Production |
|---|---|---|---|
| Website | `http://localhost:4321` | `https://postinger-website.nicholash3ndra.workers.dev` | `https://postinger.id` / `https://www.postinger.id` |
| App | `http://localhost:5173` | `https://postinger-app.nicholash3ndra.workers.dev` | `https://app.postinger.id` |
| Admin | `http://localhost:5174` | `https://postinger-admin.nicholash3ndra.workers.dev` | `https://admin.postinger.id` |
| API Docs | `http://localhost:4323` | `https://postinger-api-docs.nicholash3ndra.workers.dev` | `https://docs.postinger.id` |
| API | `http://localhost:8789` | `https://postinger-api.nicholash3ndra.workers.dev` | `https://api.postinger.id` |

Worker names: top-level config is `postinger-*-development`, `--env staging` targets the existing `postinger-*` workers, `--env production` targets `postinger-*-production` with the `postinger.id` custom domains.

## Where config lives

- **API** — `apps/api/wrangler.toml` (`[vars]` for development, `[env.staging.vars]`, `[env.production.vars]`). `API_PUBLIC_URL` sets the OAuth redirect base. Secrets: `.dev.vars` locally, `wrangler secret put <NAME> --env <env>` for staging/production.
- **Website / app / admin** — `PUBLIC_*` values are baked in at build time by Vite/Astro:
  - `.env.development` and `.env.production` hold local/production public defaults (URLs + Supabase anon key). Never put service-role keys there.
  - **Staging builds read `PUBLIC_*` from the GitHub staging environment (CI workflow passes them).** No `.env.staging` file; keep staging values in one place (GitHub environment vars/secrets).

## Commands

```bash
# development
bun run dev -w @postinger/api
bun run dev -w @postinger/app
bun run dev -w @postinger/admin
bun run dev -w @postinger/website

# build for an environment
bun run build:staging    -w @postinger/app
bun run build:production -w @postinger/app

# build + deploy
bun run deploy:staging    -w @postinger/api
bun run deploy:production -w @postinger/api
bun run deploy:staging    -w @postinger/app
bun run deploy:production -w @postinger/app
# same for @postinger/admin, @postinger/website, and @postinger/api-docs
```

`bun run build` / `bun run deploy` default to **production**.

## One-time setup per environment

1. **API secrets** for `staging` and `production`:
   `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `TOKEN_ENCRYPTION_KEY`,
   `TIGRIS_ACCESS_KEY_ID`, `TIGRIS_SECRET_ACCESS_KEY`, `TIGRIS_BUCKET`, `BREVO_API_KEY`,
   `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `META_APP_ID`, `META_APP_SECRET`,
   `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`,
   `THREADS_APP_ID`, `THREADS_APP_SECRET`, `PINTEREST_APP_ID`, `PINTEREST_APP_SECRET`,
   `SLACK_BOT_TOKEN`, `SLACK_CHANNEL_ID`, `SUPABASE_SIGNUP_WEBHOOK_SECRET`.
2. **OAuth redirect URIs** registered with each provider:
   - Google: `{API_PUBLIC_URL}/v1/social-accounts/callback/youtube`
   - Meta: `.../callback/instagram`, `.../callback/facebook`
   - TikTok: `.../callback/tiktok`
   - Threads: `{API_PUBLIC_URL}/v1/social-accounts/callback/threads`
   - Pinterest: `{API_PUBLIC_URL}/v1/social-accounts/callback/pinterest`
   for both the staging and production API URLs (development already registered for localhost).
   For Instagram (Unified Login) also create a Facebook Login for Business configuration in the Meta app and set `META_INSTAGRAM_LOGIN_CONFIG_ID` (the `config_id`) per environment; the redirect URI must match the one saved in that configuration. Facebook Page connect defaults to the legacy Page OAuth scope flow; if the Meta app uses Facebook Login for Business for Pages, set `META_FACEBOOK_LOGIN_CONFIG_ID` per environment.
3. **Supabase Auth**: add the app origins (`http://localhost:5173`, staging app URL, `https://app.postinger.id`) to Site URL / redirect allow list.
4. **DNS**: the `postinger.id` zone must be on the same Cloudflare account; `wrangler deploy --env production` creates the custom domains.

## Threads / Pinterest provider setup

### Threads (Meta Threads API)
- Create/use a Meta app with Threads use case enabled.
- Configure OAuth redirect URI: `{API_PUBLIC_URL}/v1/social-accounts/callback/threads` (register for dev/staging/production).
- Required scopes: `threads_basic`, `threads_content_publish`, `threads_manage_insights`.
- Secrets (per env, never commit): `THREADS_APP_ID`, `THREADS_APP_SECRET`.
- Token behavior: short-lived code -> long-lived token exchange; long-lived token refreshed via Threads refresh endpoint. Expired/revoked tokens surface as reconnect-required.
- Production: complete Meta app review/permissions required for non-tester users before public launch.

Analytics permissions:
- TikTok connections request `video.list` so published video metrics can be queried.
- Threads connections request `threads_manage_insights`.
- Instagram Unified Login must include `instagram_manage_insights` in the Meta Business Login configuration.
- Existing connections must be reconnected to grant newly added analytics permissions.

### Pinterest (Pinterest API v5)
- Create a Pinterest app in the Pinterest developer portal.
- Configure OAuth redirect URI: `{API_PUBLIC_URL}/v1/social-accounts/callback/pinterest` (register for dev/staging/production).
- Required scopes: `boards:read`, `pins:read`, `pins:write`, `user_accounts:read`.
- Secrets (per env, never commit): `PINTEREST_APP_ID`, `PINTEREST_APP_SECRET`.
- Publishing requires a valid board id and HTTPS destination link. Image pins use `image_url`; video pins use Pinterest media upload/register flow (source video fetched from public media URL).
- Production: request/complete required Pinterest API access/trial/production approval for intended scopes before public launch.

### Staging smoke test (after secrets/config)
```bash
# migrations (canonical)
bun run validate:migrations
# local focused checks
bun run --filter @postinger/shared test
bun run --filter @postinger/api test -- src/publishers/publishers.test.ts src/routes/posts.test.ts src/routes/social-accounts.test.ts
bun run typecheck
bun run build
```
Manual staging checks (requires real connected test accounts): connect one Threads and one Pinterest account, create/publish one valid post to each, confirm external id/status in post targets, submit one invalid Pinterest post (missing board/link) and confirm clear 4xx, verify no token appears in logs.

## Website ↔ app session hand-off

`postinger.id` and `app.postinger.id` are different origins, so the static website cannot read the app's Supabase session and must not trust a client-side flag.

- The app exposes `/session-bridge`, which the website navbar embeds as a hidden same-site iframe. It reads the real Supabase session on the app origin and reports only `{ authenticated: boolean }` to allowlisted website origins — never a token.
- The website's **Keluar** action is a full-page navigation to `app.postinger.id/signout?next=<website>`, so the app clears the real session and returns the visitor to an allowlisted page. `next` is validated to prevent open redirects.
- Each app `.env.<mode>` sets `PUBLIC_SITE_URL` to the matching website origin; it is the allowlist source for both the bridge and sign-out hand-off.
- If the bridge cannot run (blocked iframe, disabled JS, or partitioned storage when app and website are cross-site on a `workers.dev` hostname), the navbar stays anonymous. It never guesses a logged-in state.

## Database migrations (canonical)

- Canonical source: `packages/db/supabase/migrations/` only.
- CI deploy workflow runs `node scripts/validate-migrations.mjs`, then `supabase db push` before app deploys (automatic pending migrations; no `db reset` in CI).
- CI secrets/vars used for migration target: `SUPABASE_ACCESS_TOKEN` + `SUPABASE_PROJECT_ID` (preferred) or `SUPABASE_DB_URL` (session pooler URL). These are configured in the GitHub `production` environment used by deploy workflows.
- One-time pre-launch cleanup/reset is manual only, and must target an explicitly confirmed pre-launch Supabase project with no data to preserve (never production):

```bash
# STOP: verify project ref/environment and confirm no data to preserve.
supabase link --project-ref <PRELAUNCH_PROJECT_REF>
supabase db reset --linked
# then confirm migrations are clean
supabase migration list --linked
```

## Database migrations (canonical)

- Canonical source: `packages/db/supabase/migrations/` only.
- CI deploy workflow runs `node scripts/validate-migrations.mjs`, then `supabase db push` before app deploys (automatic pending migrations; no `db reset` in CI).
- CI secrets/vars used for migration target: `SUPABASE_ACCESS_TOKEN` + `SUPABASE_PROJECT_ID` (preferred) or `SUPABASE_DB_URL` (session pooler URL). These are configured in the GitHub `production` environment used by deploy workflows.
- One-time pre-launch cleanup/reset is manual only, and must target an explicitly confirmed pre-launch Supabase project with no data to preserve (never production):

```bash
# STOP: verify project ref/environment and confirm no data to preserve.
supabase link --project-ref <PRELAUNCH_PROJECT_REF>
supabase db reset --linked
# then confirm migrations are clean
supabase migration list --linked
```

## Slack notifications (server-only)

Slack notifications are optional. Missing `SLACK_BOT_TOKEN` or `SLACK_CHANNEL_ID` disables notifications safely (no-op) without affecting signup/API behavior.

### Environment variables (API secrets, per environment)
- `SLACK_BOT_TOKEN` — Slack bot token (`xoxb-...`) with `chat:postMessage` scope. Server-only; never expose to frontend.
- `SLACK_CHANNEL_ID` — target channel ID (e.g. `C01234567`).
- `SUPABASE_SIGNUP_WEBHOOK_SECRET` — shared secret used to authenticate Supabase signup webhook calls.

### Slack app setup
1. Create a Slack app in the target workspace.
2. Add bot scope `chat:postMessage`.
3. Install the app to workspace and copy the Bot User OAuth Token (`SLACK_BOT_TOKEN`).
4. Invite the bot to the target channel and copy the channel ID (`SLACK_CHANNEL_ID`).
5. Set secrets per environment:
   ```bash
   wrangler secret put SLACK_BOT_TOKEN --config apps/api/wrangler.toml --env staging
   wrangler secret put SLACK_CHANNEL_ID --config apps/api/wrangler.toml --env staging
   wrangler secret put SUPABASE_SIGNUP_WEBHOOK_SECRET --config apps/api/wrangler.toml --env staging
   # repeat with --env production
   ```
   For local dev, put values in `apps/api/.dev.vars`.

### Supabase signup webhook (Database Webhook on `auth.users` INSERT)
Create a Supabase Database Webhook for each environment/project:
- Table: `auth.users`
- Events: `INSERT`
- Type: `HTTP Request` (POST)
- URL:
  - development: `http://localhost:8789/v1/internal/notifications/signup` (local only; use a reachable tunnel if Supabase cloud cannot reach localhost)
  - staging: `https://postinger-api.nicholash3ndra.workers.dev/v1/internal/notifications/signup`
  - production: `https://api.postinger.id/v1/internal/notifications/signup`
- HTTP Header: `x-signup-webhook-secret: <SUPABASE_SIGNUP_WEBHOOK_SECRET>`
- Payload: default record payload (must include `record.id`, `record.email`, `record.created_at`).

Notes:
- Webhook delivery is at-least-once; endpoint is safe to retry.
- Slack delivery failure is logged safely and does not fail the webhook.
- No passwords, OAuth tokens, request bodies, or stack traces are sent to Slack.

## PostHog error tracking (server + frontend, optional)

PostHog is used for exception tracking only (no analytics/session replay). Missing config disables telemetry safely.

### API / Worker (per environment)
- `POSTHOG_ENABLED` — `true`/`false` (default `false`)
- `POSTHOG_PROJECT_TOKEN` — PostHog project ingestion token (secret)
- `POSTHOG_HOST` — trusted PostHog ingestion host (e.g. `https://us.i.posthog.com`)
- `POSTHOG_ENVIRONMENT` — `development` / `staging` / `production`
- `POSTHOG_RELEASE` — release/commit SHA

### Frontend (Vite build env)
- `VITE_POSTHOG_ENABLED`
- `VITE_POSTHOG_PROJECT_TOKEN`
- `VITE_POSTHOG_HOST`
- `VITE_POSTHOG_ENVIRONMENT`
- `VITE_POSTHOG_RELEASE`

Set separate PostHog projects for staging and production when available. See `docs/observability.md`.

## Shared resources (current limitation)

Staging currently uses the **same Supabase project and Tigris bucket** as production. Before running staging against real users, provision separate staging resources and set them via `wrangler secret put ... --env staging`. The production publishing cron and publishing queue consumer are production-only. While staging shares the production database, the staging API rejects scheduled and immediate publishing mutations; draft workflows remain available.

### Production publishing queue

The production Worker uses the `postinger-publishing` Cloudflare Queue for durable Publish Now dispatch. Create the queue once in the Cloudflare account before deploying the production API:

```bash
bunx wrangler queues create postinger-publishing --config apps/api/wrangler.toml
```

The queue message contains the post ID and correlation timestamps only. A failed queue send leaves the scheduled post and pending targets in Supabase for the production cron to recover.

## Media (Tigris) verification

Before launch, verify staging/production media config:

- `TIGRIS_ENDPOINT`, `TIGRIS_REGION`, `TIGRIS_BUCKET` point to the intended bucket.
- `MEDIA_PUBLIC_BASE_URL` resolves and serves uploaded objects (or use the correct Tigris public/custom-domain URL). Do not leave a non-resolving custom domain.
- Smoke test: presign upload -> PUT object -> `HEAD`/GET object URL -> create post with media -> publisher can fetch media.

The API presign endpoint returns `publicUrl` based on `MEDIA_PUBLIC_BASE_URL`; broken values will produce broken media references.

## Abuse protection

The API includes baseline in-isolate rate limits for upload presign, post creation, OAuth connect initiation, and admin endpoints. Configure Cloudflare WAF/rate limiting rules for stronger cross-isolate enforcement before public launch.
