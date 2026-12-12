# Postinger.id

MVP scheduler untuk creator dan UMKM Indonesia: hubungkan akun sosial, buat posting, jadwalkan/terbitkan sekarang, lalu pantau statusnya.

## Monorepo

- `apps/website` — Astro landing site (Cloudflare Workers static assets)
- `apps/app` — Preact dashboard (Vite, Cloudflare Workers static assets)
- `apps/admin` — Preact admin dashboard
- `apps/api` — Hono API on Cloudflare Workers (OAuth, uploads, posts, cron publisher)
- `packages/shared` — shared constants/schemas (Zod)
- `packages/db` — Supabase types/client helpers
- `packages/db/supabase/migrations/` — canonical Supabase/Postgres migrations (only source of truth)
- `migrations/` — legacy history only; do not use for deploys

## Stack

- Frontend: Astro, Preact, Vite
- API: Cloudflare Workers, Hono
- Auth/DB: Supabase (Auth + Postgres + RLS)
- Media: Tigris (S3-compatible presigned upload/read)
- Email: Brevo
- Publishing: platform APIs (YouTube, Instagram/Facebook Graph, TikTok) via cron/background dispatch

## Local development

```bash
bun install
cp apps/api/.dev.vars.example apps/api/.dev.vars  # then fill secrets

# run services
bun run dev -w @postinger/api      # http://localhost:8789
bun run dev -w @postinger/app      # http://localhost:5173
bun run dev -w @postinger/admin    # http://localhost:5174
bun run dev -w @postinger/website  # http://localhost:4321
```

Public frontend env values live in `.env.development` / `.env.production` inside each web app (staging is sourced from GitHub environment vars in CI). Only public `PUBLIC_*` values belong there (no service-role secrets).

## Database migrations

- Canonical migration source: `packages/db/supabase/migrations/`
- Deploy CI validates and applies pending migrations automatically before app deploys (`supabase db push`, no DB reset in CI).
- Manual pre-launch reset (only for a confirmed empty/pre-launch Supabase project, never production):

```bash
# STOP: verify project ref/environment and confirm no data to preserve.
supabase link --project-ref <PRELAUNCH_PROJECT_REF>
supabase db reset --linked
```

## Verification

```bash
bun run validate:migrations
bun run test
bun run typecheck
bun run build
```

## Deploy

Build/deploy per environment (staging or production). See `docs/environments.md` for URL matrix, secrets, OAuth redirect URIs, and one-time setup.

```bash
bun run deploy:staging -w @postinger/api
bun run deploy:production -w @postinger/api
bun run deploy:production -w @postinger/app
bun run deploy:production -w @postinger/website
```

## Demo workspace seed (development/staging only)

Creates a reusable demo user with realistic dashboard/calendar/accounts/templates data. **Never run against production.** The command refuses `DEMO_SEED_ENV=production` and unknown values before making any DB changes.

Required env vars:
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `DEMO_EMAIL`
- `DEMO_PASSWORD`
- `DEMO_SEED_ENV` (`development` or `staging` only)

```bash
SUPABASE_URL=... \
SUPABASE_SERVICE_ROLE_KEY=... \
DEMO_EMAIL=demo@postinger.id \
DEMO_PASSWORD='use-a-strong-temp-password' \
DEMO_SEED_ENV=development \
bun run seed:demo
```

Expected seeded data (idempotent, stable IDs; safe to re-run):
- 1 demo profile (`Demo Creator`, `Asia/Jakarta`, role `user`)
- 6 expired fake social accounts (YouTube/Instagram/Facebook/TikTok/Threads/Pinterest, no OAuth tokens, not publishable)
- 8 text-only posts with terminal states (`published`, `failed`, `partial_failed`, `cancelled`; includes future-dated cancelled posts for Calendar)
- terminal post targets only (no `pending`/`processing`, no external API calls)
- 3 Indonesian caption templates
- no fake media assets / no Tigris keys

## Operations notes

- Publishing cron runs in **production only** (`*/5 * * * *`). Staging can test auth/upload/queue flows without posting to real accounts.
- Media flow check before launch: presign upload -> object exists (`HEAD`) -> create post -> publish path. Confirm `MEDIA_PUBLIC_BASE_URL` serves objects for the configured bucket.
- Publisher logs are JSON-structured with `runId`/context. Admin endpoints: `/v1/admin/logs?type=publish` and `/v1/admin/publisher-status`.
- Rate limiting is a baseline in-isolate guard; configure Cloudflare WAF/rate limiting rules for production.

## Security invariants

- Supabase RLS + server-side ownership checks
- OAuth state signed/validated; tokens encrypted at rest
- Presigned upload validation (type/size) server-side; media object existence checked before post creation
- Atomic publish claiming (`claim_due_targets`) + retry/finalization logic
- No secrets in frontend env files
