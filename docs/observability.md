# Observability (PostHog Error Tracking)

## Overview

Postinger uses a lightweight, error-tracking-only observability layer:

| Component | Responsibility |
|---|---|
| PostHog | Exceptions, stack traces, error grouping, diagnostic context |
| Cloudflare Observability | Runtime logs, Worker execution diagnostics, request logs |
| Supabase | Persistent business operation history and publishing attempts |
| Slack | Actionable error notifications (existing webhook/bot flow) |

PostHog is used for **exception tracking only**. Product analytics, session replay, autocapture, pageview/click tracking, heatmaps, surveys, feature flags, and LLM observability are disabled.

## Architecture

- Shared package: `packages/observability/`
  - `@postinger/observability` - types/config/sanitize/logger/error normalization
  - `@postinger/observability/server` - PostHog Node/Edge server client (Cloudflare Workers compatible)
  - `@postinger/observability/browser` - PostHog JS browser client (Preact/Vite)
- API Worker (`apps/api`): request-scoped observability middleware + Hono `app.onError` capture for unexpected 5xx errors.
- Scheduled Worker (`apps/api`): per-run observability client; cron task failures captured with operation context.
- Publisher (`apps/api/src/cron/publisher.ts`): terminal publishing failures captured with sanitized provider diagnostics and correlation IDs.
- Frontend (`apps/app`, `apps/admin`): manual PostHog init, global `error`/`unhandledrejection` handlers, Preact error boundary.
- No new infrastructure, no new DB log table, no extra vendor.

## Environment Variables

### API / Worker (server-side)

Set via `.dev.vars` locally and Cloudflare Worker secrets/vars per environment:

```dotenv
POSTHOG_ENABLED=false
POSTHOG_PROJECT_TOKEN=
POSTHOG_HOST=
POSTHOG_ENVIRONMENT=
POSTHOG_RELEASE=
```

- `POSTHOG_ENABLED`: `true`/`false` (default `false`).
- `POSTHOG_PROJECT_TOKEN`: PostHog project ingestion token (project API key). Keep as Cloudflare secret.
- `POSTHOG_HOST`: PostHog ingestion host for the project region (e.g. `https://us.i.posthog.com` or `https://eu.i.posthog.com`). Must be a trusted PostHog HTTPS host.
- `POSTHOG_ENVIRONMENT`: `development`, `staging`, or `production` (falls back to API URL heuristic).
- `POSTHOG_RELEASE`: release identifier (recommended: Git commit SHA).

### Frontend (Vite)

```dotenv
VITE_POSTHOG_ENABLED=false
VITE_POSTHOG_PROJECT_TOKEN=
VITE_POSTHOG_HOST=
VITE_POSTHOG_ENVIRONMENT=
VITE_POSTHOG_RELEASE=
```

`VITE_POSTHOG_PROJECT_TOKEN` is a public ingestion token; do not use a personal API key.

## Cloudflare Configuration

- API secrets/vars are synced by `.github/workflows/deploy.yml` (optional PostHog values included; empty values are skipped).
- Add GitHub environment vars/secrets as needed:
  - Vars: `POSTHOG_ENABLED`, `POSTHOG_HOST`, `POSTHOG_ENVIRONMENT`, `POSTHOG_RELEASE`
  - Secret: `POSTHOG_PROJECT_TOKEN`
- Set the same for staging/production with different PostHog projects when available.

## Staging / Production Separation

- Prefer separate PostHog projects for staging and production.
- Always set `POSTHOG_ENVIRONMENT` explicitly.
- Always set `POSTHOG_RELEASE` to the deployed commit SHA.
- Use the ingestion host that matches the selected PostHog Cloud region.

## Source Maps / Readable Stack Traces

- Frontend builds generate hidden sourcemaps (`build.sourcemap = 'hidden'`).
- Set `POSTHOG_RELEASE` / `VITE_POSTHOG_RELEASE` to the same Git commit SHA used for the build.
- Upload sourcemaps with the official PostHog CLI in CI when credentials are available. Example (verify current CLI syntax):

```bash
# Requires PostHog personal API key and project details in CI secrets.
# Skip safely when credentials are unavailable.
posthog-cli sourcemap upload --directory ./apps/app/dist --project <project> --version "$POSTHOG_RELEASE"
```

- Do not expose sourcemaps publicly. Do not upload `.env`, `.dev.vars`, or unrelated files.
- Source-map symbolication is only verified after confirming a readable stack trace in PostHog.

## Slack Alerts

Use PostHog's native alerting/destination integration (no custom Slack service).

Recommended setup:
- Channel: `#postinger-errors`
- Alert on new issues/regressions for production.
- Prioritize: unexpected publishing failures, payment processing exceptions, critical OAuth failures, background job failures.
- Avoid alerting on every repeated exception or routine validation error.

External Slack/PostHog account authorization is an owner action.

## Privacy and Redaction

Before outbound telemetry, payloads are sanitized by an allowlist-oriented sanitizer:

- Sensitive keys redacted (tokens, secrets, auth headers, cookies, credentials, signatures, DB URLs, etc.).
- String patterns redacted (Bearer tokens, JWT-like values, API keys, DB URLs, sensitive query params).
- Bounded depth/size/string lengths; cycle-safe object handling.
- URLs should be logged as route templates; raw query strings/fragments are not intentionally emitted.
- No passwords, OAuth codes/states/verifiers, access/refresh tokens, webhook secrets, raw request/response bodies, media contents, signed URLs, or personal customer content are sent.

Frontend PostHog is configured with:
- `autocapture: false`
- `capture_pageview: false`
- `capture_pageleave: false`
- `disable_session_recording: true`
- `person_profiles: 'never'`
- `persistence: 'memory'`
- outbound event filter allowing only approved `$exception` events

## Free-Tier / Resource Protection

- Telemetry disabled by default.
- No-op behavior when config is missing/invalid.
- Only unexpected/terminal actionable errors are captured (routine 4xx validation/auth/rate-limit responses are not captured as exceptions).
- Retry storms are not amplified: retryable publish attempts are logged to Cloudflare/Supabase; terminal failures are captured.
- Request-local deduplication is limited to in-process behavior; it does **not** guarantee a global monthly cap across Workers.
- PostHog delivery uses bounded flush timeout and does not block HTTP responses.
- Telemetry failures never change app behavior.

Owner action: configure PostHog billing limits/usage alerts in the PostHog dashboard.

## Investigating Publishing Failures

1. Find the post/target in Supabase (`posts`, `post_targets`, `publish_logs`).
2. Check `publish_logs.error_message` and `response_code` for sanitized provider diagnostics.
3. In PostHog, filter by:
   - `service = postinger-publisher`
   - `platform`, `operation = publisher.publish_post`
   - `postId`, `postTargetId`, `workspaceId`, `correlationId`/`requestId` (run ID)
4. Correlate with Cloudflare Worker logs using the same request/correlation/run ID and timestamp.
5. For provider-specific failures, inspect `providerErrorCode`, `providerErrorSubcode`, `providerTraceId`, `errorCategory`, `httpStatus`.

## Correlation IDs

- API requests: `requestId` = `cf-ray`/`x-request-id`/generated UUID; `correlationId` = `x-correlation-id` or request ID.
- Cron publisher: run ID is used as request/correlation ID for the run.
- IDs are included in structured logs and PostHog exception properties.

## Disable Telemetry

- Set `POSTHOG_ENABLED=false` (API) and/or `VITE_POSTHOG_ENABLED=false` (frontend).
- Remove/empty tokens/hosts to force config invalidation (safe no-op).
- Redeploy/restart affected workers/apps.

## Known Limitations

- PostHog SDK cannot capture every Cloudflare infrastructure-level failure (CPU/memory hard limits, abrupt runtime termination). Use Cloudflare Observability for those.
- Request-local controls do not provide a global monthly cap across isolates.
- End-to-end PostHog delivery/source-map symbolication requires owner-configured PostHog projects, tokens, and CI secrets; this code change does not verify external dashboard delivery.
- Frontend catches unhandled exceptions/rejections and render crashes; routine handled API validation errors are intentionally not reported.
- Some provider errors include only partial diagnostics depending on provider response.
