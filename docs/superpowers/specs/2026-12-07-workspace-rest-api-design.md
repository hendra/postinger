# Workspace REST API Design (`/v1/api/*`)

**Date:** 2026-12-07
**Status:** Ready for user approval (builder check completed)
**Scope:** `apps/api`, `apps/app`, `packages/shared`, `packages/db`
**Workspace/Git:** Implement in an isolated git branch / worktree.

---

## 1. Intent & Why

Jadwaloka needs a Buffer-style, workspace-scoped REST API under `/v1/api/*` so external integrations, a future CLI, and the existing MCP server (`/v1/mcp`) share a single, predictable, machine-friendly HTTP contract without altering or breaking the existing web dashboard (`/v1/posts`, `/v1/media`, `/v1/uploads`, `/v1/social-accounts`, `/v1/analytics/*`).

Every API key (`workspace_agent_tokens`, prefix `pst_...`) belongs to exactly one workspace and authenticates both `/v1/api/*` and `/v1/mcp` under a unified per-key rate limit.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- **Dedicated REST namespace (`/v1/api/*`)** covering:
  - **Posts:** list (paginated), get, create (draft placeholder, scheduled, or immediate `publishNow`), update (caption / `scheduledAt`), publish-now trigger, cancel/delete.
  - **Media:** list (paginated), get, presign upload (`POST /v1/api/media/uploads`), delete pending media.
  - **Accounts:** list connected social accounts (paginated, safe fields + daily publish quota/usage, never OAuth tokens).
  - **Analytics:** workspace overview (`GET /v1/api/analytics/overview`), paginated per-post analytics (`GET /v1/api/analytics/posts`), and manual sync trigger (`POST /v1/api/analytics/sync`).
- **Shared domain services (`apps/api/src/services/*`)** reused by `/v1/api/*`, `/v1/mcp`, and existing dashboard routes so business rules, validation, quotas, and atomic claiming are never duplicated.
- **RFC 9457 Problem Details (`application/problem+json`)** for every error response on `/v1/api/*` (including `400`, `401`, `403`, `404`, `409`, `422`, `429`, `500`, and route-not-found).
- **Fixed-window per-key rate limiting (120 req/min)** shared across `/v1/api/*` and `/v1/mcp`, backed by Supabase Postgres for cross-isolate consistency, emitting `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, and `Retry-After` on `429`.
- **24-hour `Idempotency-Key` support on `POST` `/v1/api/*`** backed by Supabase Postgres:
  - Replays cached **2xx** responses with `Idempotent-Replayed: true`.
  - Returns `409` Problem Details when the same key is still in flight.
  - Returns `422` Problem Details when the same key is reused with a different request method, path, or body.
  - Does **not** cache failures (`4xx`/`5xx`), allowing callers to fix and retry with the same key.
- **Cursor pagination** on all collection endpoints (`?limit=...&cursor=...`) returning `{ data, pagination: { limit, nextCursor, hasMore } }`.

### Non-Goals
- Modifying existing dashboard `/v1/*` routes' response envelopes, auth (`authMiddleware` + `workspaceMiddleware`), or `{ error }` JSON format.
- Building the CLI itself (this API provides the contract the CLI will consume).
- Multi-workspace API keys or cross-workspace queries.
- Direct multipart/binary file proxying through Cloudflare Workers for media uploads (presigned Tigris PUT URLs avoid Worker body/CPU limits).

### Anti-Goals
- In-memory-only rate limits or idempotency (breaks across Cloudflare Worker isolates).
- Eventual-consistency KV stores for `409` in-flight locks or exact 120/min counters.
- Trusting client-supplied `workspace_id`, `user_id`, or unverified MIME types.
- Exposing `token_hash`, OAuth access/refresh tokens, or internal stack traces in `problem+json` responses.

---

## 3. Approaches Considered

### Approach 1: Supabase Postgres for Rate Limits & Idempotency + Shared Domain Services (Selected)
- **How:** Store fixed 1-minute rate-limit counters and 24-hour idempotency records in Supabase Postgres using atomic SQL RPCs / `INSERT ... ON CONFLICT`, and extract shared workspace-scoped business logic into `apps/api/src/services/*`.
- **Tradeoffs:** Adds 1–2 indexed Postgres round-trips per API/MCP request (~5–15ms), but requires zero new Cloudflare bindings (`wrangler.toml`), works identically across local dev, staging, production, and unit/integration tests, and guarantees strict atomicity for `409` locks and `120/min` counters.

### Approach 2: Cloudflare Durable Objects per Key + Shared Domain Services (Rejected)
- **How:** Route each `token_id` to a Durable Object holding rate-limit and idempotency state in DO SQLite.
- **Tradeoffs:** Lower latency after warm-up, but requires adding DO bindings and migrations across all `wrangler.toml` environments and complicates local testing without solving any current bottleneck.

*(Cloudflare KV was eliminated because its eventual consistency cannot enforce `409` concurrent locks or exact 120/min counts.)*

---

## 4. Architecture & Data Flow

```text
Client (CLI / Integration / MCP)
  │  Authorization: Bearer pst_...
  │  [Idempotency-Key: <1..255 chars>]  (optional on POST /v1/api/*)
  ▼
agentTokenAuthMiddleware (resolves tokenId, workspaceId, user, scopes)
  │
  ▼
keyRateLimitMiddleware (120 req / 60s fixed UTC window, keyed by tokenId)
  │  Shared by BOTH /v1/api/* and /v1/mcp
  │  Sets X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset
  │  On exceed -> 429 (+ Retry-After); on /v1/api/* returns problem+json
  ▼
idempotencyMiddleware (POST /v1/api/* only, when Idempotency-Key header present)
  │  Validates key length (1..255), computes SHA-256 of canonical request
  │  In-flight -> 409 problem+json
  │  Mismatch  -> 422 problem+json
  │  Replay    -> cached 2xx status/body + Idempotent-Replayed: true
  │  New       -> acquires lock, runs handler; caches 2xx for 24h; deletes lock on >=400/throw
  ▼
/v1/api/* Route Handlers ──► Shared Domain Services (apps/api/src/services/*)
                               ▲          ▲
               /v1/mcp ────────┘          └──────── Dashboard /v1/* routes
```

---

## 5. Authentication & Scopes

- **Token:** Reuses `workspace_agent_tokens` (`pst_...` bearer token) via `agentTokenAuthMiddleware` (`apps/api/src/middleware/agent-token-auth.ts`).
- **Workspace isolation:** Every DB query uses `workspace_id = c.get('workspace').id`. Client-provided workspace identifiers are ignored.
- **Scopes:** Extend `AGENT_TOKEN_SCOPES` from `['read', 'draft', 'schedule']` to `['read', 'draft', 'schedule', 'publish']` across `apps/api` (including `routes/workspaces.ts` `z.enum`), `packages/db` check constraint, and `apps/app/src/pages/Settings.tsx` token-creation UI:
  - `read`: `GET` endpoints across posts, media, accounts, analytics.
  - `draft`: `POST /v1/api/media/uploads`, `DELETE /v1/api/media/:id`, and `POST /v1/api/posts` when creating a placeholder (`scheduledAt` omitted and `publishNow` is false/omitted).
  - `schedule`: `POST /v1/api/posts` with `scheduledAt` (and `publishNow` false/omitted), `PATCH /v1/api/posts/:id` *(design call: requires `schedule` rather than `draft` so no `is_placeholder` column is needed)*, `DELETE /v1/api/posts/:id`.
  - `publish`: `POST /v1/api/posts` with `publishNow: true` (requires `publish`; if `scheduledAt` is also passed, it is ignored and `now()` is used, matching `apps/api/src/routes/posts.ts` — *design call*), `POST /v1/api/posts/:id/publish`, `POST /v1/api/analytics/sync` *(design call: requires `publish`)*.
  - **Backward compatibility:** Existing tokens with `['read', 'draft', 'schedule']` continue working on `/v1/mcp` and scheduling endpoints unchanged; only immediate publishing (`publishNow: true` / `/publish`) and `analytics/sync` require `publish` (or `read`+`publish` as applicable).
- **Middleware error format:** When `agentTokenAuthMiddleware` rejects a request under `/v1/api/*` (missing/invalid/revoked/expired token or missing scope), `/v1/api/*` returns RFC 9457 `application/problem+json` (`401` / `403`) rather than `{ error }` JSON.

---

## 6. Cross-Cutting Protocol Contracts

### 6.1 RFC 9457 Problem Details (`/v1/api/*`)
All non-2xx responses on `/v1/api/*` (including `notFound`, `onError`, validation errors, auth/scope errors, rate-limit `429`, idempotency `409`/`422`, and domain errors) MUST be sent with `Content-Type: application/problem+json` and body:

```json
{
  "type": "https://api.jadwaloka.id/problems/rate-limit-exceeded",
  "title": "Too Many Requests",
  "status": 429,
  "detail": "Rate limit of 120 requests per minute exceeded. Retry after 18 seconds.",
  "instance": "/v1/api/posts",
  "code": "RATE_LIMIT_EXCEEDED"
}
```

- `type`: Stable URI under `https://api.jadwaloka.id/problems/<slug>` (or `about:blank` for generic HTTP status).
- `title`: Short human-readable summary for the problem type.
- `status`: HTTP status code (integer).
- `detail`: Specific, safe explanation for this occurrence (no secrets, SQL, or stack traces).
- `instance`: Request path (`c.req.path`).
- `code`: Machine-readable enum string (e.g., `VALIDATION_ERROR`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `RATE_LIMIT_EXCEEDED`, `IDEMPOTENCY_CONFLICT`, `IDEMPOTENCY_MISMATCH`, `QUOTA_EXCEEDED`, `INVALID_STATE`).
- Optional `errors`: Array of `{ field, message, code }` on `400` / `422` validation failures.

### 6.2 Rate Limiting (120 req/min per key, shared with MCP)
- **Window:** Fixed 1-minute UTC window: `windowStart = floor(nowMs / 60_000) * 60_000`, `resetUnix = (windowStart + 60_000) / 1000`.
- **Limit:** `120` requests per `workspace_agent_tokens.id` per window, shared across `/v1/api/*` and `/v1/mcp`.
- **Headers on every response (success and 429):**
  - `X-RateLimit-Limit: 120`
  - `X-RateLimit-Remaining: <0..120>`
  - `X-RateLimit-Reset: <unix_seconds>`
- **On exceed (`count > 120`):**
  - HTTP `429`
  - `Retry-After: <max(1, resetUnix - floor(nowMs / 1000))>`
  - On `/v1/api/*`: `application/problem+json` body.
  - On `/v1/mcp`: keeps MCP HTTP `429` JSON-RPC/error compatibility with the same rate-limit headers.
- **CORS:** `/v1/api/*` keeps the existing `ALLOWED_ORIGINS` / `FRONTEND_*_URL` / loopback `Origin` allowlist (`globalCorsMiddleware` in `apps/api/src/index.ts`), and adds `Idempotency-Key` to `allowHeaders` and `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, `Retry-After`, `Idempotent-Replayed` to `exposeHeaders` (including on `/v1/mcp` for rate-limit headers).

### 6.3 Idempotency (`POST /v1/api/*`)
- **Header:** `Idempotency-Key` (optional; any non-empty string up to `255` characters). If provided and empty or `> 255` chars → `400` Problem Details.
- **Request fingerprint (`request_hash`):** SHA-256 hex of `${method}:${path}:${canonicalJsonOrRawBody}` (where JSON bodies are parsed and re-serialized with sorted object keys so whitespace/key-order differences don't false-trigger `422`, falling back to raw text if non-JSON).
- **Lifecycle (24h TTL):**
  1. Look up / insert `(token_id, idempotency_key)` with `status = 'in_progress'`, `expires_at = now() + interval '24 hours'`. (If an expired row exists for that key, delete it first inside the atomic check/RPC.)
  2. If row already exists and is not expired:
     - If `request_hash` differs → `422` Problem Details (`IDEMPOTENCY_MISMATCH`).
     - If `status === 'in_progress'` → `409` Problem Details (`IDEMPOTENCY_CONFLICT`).
     - If `status === 'completed'` → return stored `response_status`, `response_body`, and header `Idempotent-Replayed: true`.
  3. Execute route handler:
     - If response status is `2xx` → update row to `status = 'completed'`, storing `response_status` and `response_body` (JSON).
     - If response status is `>= 400` or handler throws → **delete** the `in_progress` row so the client can fix and retry with the same key.
- **Note:** Rate-limited (`429`) and auth-rejected (`401`/`403`) requests run *before* idempotency middleware, so they never lock or consume an idempotency key.

### 6.4 Pagination
All list endpoints accept:
- `limit`: integer `1..50` (default `20`). Invalid values return `400` Problem Details.
- `cursor`: opaque base64url-encoded keyset cursor. Invalid cursor returns `400` Problem Details.

All list endpoints return:
```json
{
  "data": [ ... ],
  "pagination": {
    "limit": 20,
    "nextCursor": "eyJzY2hlZHVsZWRfYXQiOi...",
    "hasMore": true
  }
}
```

---

## 7. Endpoints Specification (`/v1/api/*`)

### 7.1 Posts (`/v1/api/posts`)
- `GET /v1/api/posts` (`read`)
  - Query: `limit`, `cursor`, `status` (comma-separated: `scheduled,processing,published,partial_failed,failed,cancelled`), `from`, `to` (ISO-8601 with offset).
  - Keyset pagination on `(scheduled_at DESC, id DESC)` (or `ASC` when `from`/`to` range is supplied, still paginated).
- `GET /v1/api/posts/:id` (`read`)
  - Returns single post with `targets` (`post_targets` + safe `social_accounts` summary + `post_target_analytics`). `404` if not in workspace.
- `POST /v1/api/posts` (`draft` for placeholder, `schedule` for scheduled, `publish` for `publishNow: true`)
  - Body: validated by a dedicated `RestCreatePostSchema` *(design call: keeps existing `CreatePostSchema` unchanged for dashboard callers)*: `{ caption, targetAccountIds, mediaAssetIds?, platformOptions?, scheduledAt?, publishNow? }`.
  - If `publishNow: true`: ignores any provided `scheduledAt`, schedules for `now()`, and dispatches background immediate publisher (`dispatch: 'immediate' | 'fallback'`).
  - If `scheduledAt` omitted and `!publishNow`: creates scheduled placeholder (`+365 days`, requiring `draft` scope), matching existing MCP/app semantics.
  - Returns `201` `{ post, targets, dispatch }`.
- `PATCH /v1/api/posts/:id` (`schedule`)
  - Body: `{ caption?, scheduledAt? }` (at least one field required). Only `scheduled` posts may be updated (`409` otherwise).
  - Returns `200` `{ post }`.
- `POST /v1/api/posts/:id/publish` (`publish`)
  - Triggers immediate publish for an existing `scheduled` post (`409` if not `scheduled`): updates `scheduled_at = now()` and dispatches `runScheduledPublisher`.
  - Returns `202` `{ post, dispatch }`.
- `DELETE /v1/api/posts/:id` (`schedule`)
  - Cancels a non-published, non-in-flight post and its non-published targets (`409` if `published`, `cancelled`, or `processing` with active target).
  - Returns `200` `{ id, status: 'cancelled' }`.

### 7.2 Media (`/v1/api/media`)
- `GET /v1/api/media` (`read`)
  - Query: `limit`, `cursor`, `status` (`pending,attached` optional filter; excludes `deleted`).
  - Keyset pagination on `(created_at DESC, id DESC)`. Includes best-effort `previewUrl` (presigned GET, 300s).
- `GET /v1/api/media/:id` (`read`)
  - Single media asset metadata + best-effort `previewUrl`. `404` if not found or `deleted`.
- `POST /v1/api/media/uploads` (`draft`)
  - Body: `PresignUploadSchema` (`{ filename, contentType, sizeBytes }`).
  - Enforces `FREE_TIER_QUOTAS.maxUploadsPending`, inserts `media_assets` (`pending`), returns `201` `{ asset, uploadUrl, publicUrl, expiresIn }`.
- `DELETE /v1/api/media/:id` (`draft`)
  - Deletes a `pending` media asset (`409` if already attached/non-pending) and best-effort deletes the Tigris object. Returns `200` `{ id, deleted: true }`.

### 7.3 Accounts (`/v1/api/accounts`)
- `GET /v1/api/accounts` (`read`)
  - Query: `limit`, `cursor`, `platform`, `status` (`connected,expired,error`).
  - Keyset pagination on `(created_at DESC, id DESC)`.
  - Returns safe fields only (`id, platform, platform_account_id, account_name, avatar_url, status, token_expires_at, created_at, updated_at, daily_published_today, daily_publish_limit`). Never returns encrypted or plaintext OAuth tokens.

### 7.4 Analytics (`/v1/api/analytics`)
- `GET /v1/api/analytics/overview` (`read`)
  - Query: `range` (`7d | 30d | 90d`, default `30d`), `platform`, `accountId`.
  - Returns aggregated `totals`, `byPlatform`, `topPosts`, `syncHealth`.
- `GET /v1/api/analytics/posts` (`read`)
  - Query: `range` (`7d | 30d | 90d`, default `30d`), `platform`, `accountId`, `limit`, `cursor`.
  - Filters `range` and keyset-paginates on `(fetched_at DESC, post_target_id DESC)` *(design call: uses the existing `(workspace_id, fetched_at desc)` index and `post_target_id` PK on `post_target_analytics` without requiring a new view or denormalized column)*.
- `POST /v1/api/analytics/sync` (`publish`)
  - Enforces `ANALYTICS_SYNC_COOLDOWN_MS` (`429` Problem Details if on cooldown) and triggers `syncWorkspaceAnalytics` for the workspace. Returns `200` sync stats.

---

## 8. Database & Migration Changes (`packages/db`)

New forward-only migration `0014_workspace_rest_api.sql`:
1. **Update `workspace_agent_tokens_scopes_valid` constraint** to allow `'publish'`:
   `scopes <@ array['read', 'draft', 'schedule', 'publish']::text[]`.
2. **Table `public.api_rate_limits`:**
   - `rate_key text not null` (e.g. `token:<uuid>`)
   - `window_start timestamptz not null`
   - `request_count integer not null default 1`
   - `primary key (rate_key, window_start)`
   - Index on `window_start` for periodic cleanup.
   - RPC `public.increment_api_rate_limit(p_rate_key text, p_limit integer, p_window_seconds integer)` (`security definer`, granted to `service_role`): atomically computes current fixed UTC window, upserts `request_count`, and returns `(allowed boolean, current_count integer, remaining integer, reset_at timestamptz)`.
3. **Table `public.api_idempotency_keys`:**
   - `id uuid primary key default gen_random_uuid()`
   - `token_id uuid not null references public.workspace_agent_tokens(id) on delete cascade`
   - `idempotency_key text not null check (char_length(idempotency_key) between 1 and 255)`
   - `request_hash text not null`
   - `status text not null check (status in ('in_progress', 'completed'))`
   - `response_status integer`
   - `response_body jsonb`
   - `created_at timestamptz not null default now()`
   - `expires_at timestamptz not null`
   - `unique (token_id, idempotency_key)`
   - Index on `expires_at` for cleanup.
   - RLS enabled (no public policies; accessed via `service_role` in Worker middleware).
   - RPC `public.acquire_idempotency_key(p_token_id uuid, p_key text, p_request_hash text, p_ttl_seconds integer)` (`security definer`, granted to `service_role`): atomically deletes expired row if present, attempts `INSERT ... ON CONFLICT DO NOTHING`, and returns `{ state: 'acquired' | 'in_progress' | 'completed' | 'mismatch', response_status, response_body }`.

---

## 9. Shared Domain Services (`apps/api/src/services/`)

Extract reusable workspace-scoped service functions (taking `db`, `env`, `workspaceId`, etc.) so `/v1/api/*`, `/v1/mcp`, and dashboard routes share one source of truth:
- `services/posts.ts`: `listWorkspacePosts`, `getWorkspacePost`, `updateWorkspacePost`, `cancelWorkspacePost`, `publishWorkspacePostNow` (alongside existing `lib/post-creation.ts`).
- `services/media.ts`: `listWorkspaceMedia`, `getWorkspaceMedia`, `presignWorkspaceUpload`, `deleteWorkspaceMedia`.
- `services/accounts.ts`: `listWorkspaceAccounts` (with daily publish usage enrichment).
- `services/analytics.ts`: `getWorkspaceAnalyticsOverview`, `listWorkspacePostAnalytics`, `triggerWorkspaceAnalyticsSync`.

Existing dashboard routes (`/v1/posts`, `/v1/media`, `/v1/uploads`, `/v1/social-accounts`, `/v1/analytics`) are refactored minimally to call these services while preserving their exact HTTP status codes and `{ error }` JSON responses.

---

## 10. Verification & Testing Strategy

- **Migration validation:** `bun run validate:migrations` passes cleanly.
- **Unit & Route tests (`apps/api/src/routes/api-v1.test.ts` & middleware tests):**
  - RFC 9457 `application/problem+json` shape on `400`, `401`, `403`, `404`, `409`, `422`, `429`, `500`.
  - Fixed-window rate limiting: 120 allowed, 121st returns `429` with `Retry-After` and `X-RateLimit-*` headers; `/v1/mcp` and `/v1/api/*` share the same key bucket.
  - Idempotency: first `POST` succeeds; replay returns identical `201`/`200` + `Idempotent-Replayed: true`; same key + different body returns `422`; concurrent in-flight key returns `409`; failed `POST` (`400`/`409`) does not cache and allows retry with same key.
  - Pagination: `limit`, `cursor`, `hasMore`, `nextCursor`, invalid cursor `400`.
  - Scope enforcement (`read`, `draft`, `schedule`, `publish`) and strict workspace isolation (cross-workspace resource IDs return `404`).
- **Full suite:** `bun run test`, `bun run typecheck`, `bun run build`.

---

## 11. Open Decisions Left to the Builder

- Exact cleanup cadence/hook for expired rows in `api_rate_limits` and `api_idempotency_keys` (e.g., opportunistic delete in cron or RPC).
- Exact problem type slug names under `https://api.jadwaloka.id/problems/...` as long as they are consistent and documented.
