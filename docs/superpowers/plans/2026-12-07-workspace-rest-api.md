# Workspace REST API (`/v1/api/*`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:using-git-worktrees (to create an isolated branch/worktree first) and superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a workspace-scoped, API-key-authenticated REST API under `/v1/api/*` (posts, media, accounts, analytics) with RFC 9457 `application/problem+json` errors, shared 120 req/min per-key rate limiting (shared with `/v1/mcp`), 24h `Idempotency-Key` support on `POST`, cursor pagination, shared domain services, and `'publish'` scope support in `apps/app`.

**Architecture:** Extract workspace-scoped domain operations into `apps/api/src/services/*` so `/v1/api/*`, `/v1/mcp`, and existing dashboard `/v1/*` routes share one source of truth without changing dashboard contracts. Enforce per-key fixed-window rate limits (120/min across `/v1/api/*` and `/v1/mcp`) and 24-hour `POST` idempotency locks/replays in Supabase Postgres via atomic SQL RPCs (`0014_workspace_rest_api.sql`).

**Tech Stack:** Hono (Cloudflare Workers), TypeScript, Zod, Supabase Postgres (`@postinger/db`), Tigris (`aws4fetch`), Preact (`apps/app`), Bun test runner (`bun test`).

**Spec:** [docs/superpowers/specs/2026-12-07-workspace-rest-api-design.md](file:///home/hendra/Documents/projects/personal/postinger/docs/superpowers/specs/2026-12-07-workspace-rest-api-design.md)

## Global Constraints

- Dedicated namespace `/v1/api/*`; existing dashboard `/v1/*` routes MUST preserve their exact status codes, auth (`authMiddleware` + `workspaceMiddleware`), and `{ error }` JSON format.
- Authentication reuses `workspace_agent_tokens` (`pst_...`) via `agentTokenAuthMiddleware`; every query MUST be scoped by `workspace_id = c.get('workspace').id`.
- Every non-2xx response under `/v1/api/*` MUST return `Content-Type: application/problem+json` (RFC 9457) with `{ type, title, status, detail, instance, code }` (no secrets, SQL, or stack traces).
- Rate limit: `120` requests per fixed 1-minute UTC window per `workspace_agent_tokens.id`, shared across `/v1/api/*` and `/v1/mcp`; emit `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` on every response, and `Retry-After` on `429`.
- Idempotency (`POST /v1/api/*`): `Idempotency-Key` (1–255 chars), 24h TTL, successes (`2xx`) only, `Idempotent-Replayed: true` on replay, `409` while in flight, `422` on method/path/body mismatch, delete lock on `>= 400` or thrown error.
- CORS on `/v1/api/*` keeps the existing `ALLOWED_ORIGINS` / `FRONTEND_*_URL` / loopback `Origin` allowlist; `allowHeaders` includes `Idempotency-Key`; `exposeHeaders` includes `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, `Retry-After`, `Idempotent-Replayed`.
- Cursor pagination on all collection endpoints: `?limit=1..50` (default `20`) and `?cursor=...`, returning `{ data, pagination: { limit, nextCursor, hasMore } }`.
- Implementation MUST be worked on its own git branch / worktree.

## Review Focus

- `POST /v1/api/posts` with `Idempotency-Key` where two keys differ only in JSON key ordering or whitespace — canonical JSON hashing MUST produce the same `request_hash` (replay, not `422`).
- `POST /v1/api/*` with `Idempotency-Key` exceeding 255 characters or empty string — MUST return `400 application/problem+json` without locking or executing the handler.
- `GET /v1/api/*` or `/v1/mcp` hitting the 121st request in the same UTC minute — MUST return `429` with `Retry-After >= 1`, `X-RateLimit-Remaining: 0`, and NOT consume an idempotency key.
- Cross-workspace resource access (`GET/PATCH/DELETE /v1/api/posts/:id`, `GET/DELETE /v1/api/media/:id`) — MUST return `404 application/problem+json`, never leaking existence.
- `POST /v1/api/posts` with `publishNow: true` using a token that has `schedule` but NOT `publish` — MUST return `403 application/problem+json`.

---

### Task 1: Migration, Scopes, and Shared REST Schemas

**Files:**
- Create: `packages/db/supabase/migrations/0014_workspace_rest_api.sql`
- Modify: `packages/db/src/types.ts` (add `api_rate_limits` and `api_idempotency_keys` table types if `Database['public']['Tables']` is typed there)
- Modify: `packages/shared/src/schemas.ts` (add `RestCreatePostSchema` and `RestUpdatePostSchema`)
- Modify: `apps/api/src/types.ts:49` (`AgentTokenScope = 'read' | 'draft' | 'schedule' | 'publish'`)
- Modify: `apps/api/src/lib/agent-tokens.ts:3` (`AGENT_TOKEN_SCOPES = ['read', 'draft', 'schedule', 'publish'] as const`)
- Modify: `apps/api/src/routes/workspaces.ts:193` (`z.enum(['read', 'draft', 'schedule', 'publish'])`)
- Modify: `apps/app/src/pages/Settings.tsx:442` (add `'publish'` to scope checkboxes)
- Test: `apps/api/src/lib/agent-tokens.test.ts`

**Interfaces:**
- Produces:
  - SQL migration `0014_workspace_rest_api.sql` with `api_rate_limits`, `api_idempotency_keys`, `increment_api_rate_limit(text, integer, integer)`, `acquire_idempotency_key(uuid, text, text, integer)`.
  - `AGENT_TOKEN_SCOPES = ['read', 'draft', 'schedule', 'publish'] as const`
  - `RestCreatePostSchema`, `RestUpdatePostSchema` in `@postinger/shared`.

- [ ] **Step 1: Write the failing test in `apps/api/src/lib/agent-tokens.test.ts`**

Add assertions that `normalizeScopes(['read', 'publish'])` returns `['read', 'publish']` and `RestCreatePostSchema.safeParse({ caption: 'hi', targetAccountIds: [crypto.randomUUID()] })` succeeds without `scheduledAt`.

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test apps/api/src/lib/agent-tokens.test.ts`
Expected: FAIL (`normalizeScopes` rejects `'publish'` and `RestCreatePostSchema` is undefined).

- [ ] **Step 3: Create `packages/db/supabase/migrations/0014_workspace_rest_api.sql`**

Include:
1. `alter table public.workspace_agent_tokens drop constraint if exists workspace_agent_tokens_scopes_valid;` and re-add `check (cardinality(scopes) > 0 and scopes <@ array['read', 'draft', 'schedule', 'publish']::text[])`.
2. `create table if not exists public.api_rate_limits (rate_key text not null, window_start timestamptz not null, request_count integer not null default 1, primary key (rate_key, window_start));` + index on `(window_start)` + RLS enabled + `grant all on public.api_rate_limits to service_role;`.
3. `create or replace function public.increment_api_rate_limit(p_rate_key text, p_limit integer, p_window_seconds integer)` returning table `(allowed boolean, current_count integer, remaining integer, reset_at timestamptz)` (`security definer`, `set search_path = public`), using `date_trunc('minute', now())` (or `to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds)`), atomic `insert ... on conflict (rate_key, window_start) do update set request_count = api_rate_limits.request_count + 1 returning request_count`, and computing `allowed := v_count <= p_limit`, `remaining := greatest(0, p_limit - v_count)`, `reset_at := v_window_start + make_interval(secs => p_window_seconds)`. Grant execute to `service_role`.
4. `create table if not exists public.api_idempotency_keys` (`id`, `token_id`, `idempotency_key` 1..255, `request_hash`, `status` in `('in_progress', 'completed')`, `response_status`, `response_body`, `created_at`, `expires_at`, `unique (token_id, idempotency_key)`) + index on `(expires_at)` + RLS enabled + `grant all` to `service_role`.
5. `create or replace function public.acquire_idempotency_key(p_token_id uuid, p_key text, p_request_hash text, p_ttl_seconds integer)` returning table `(state text, response_status integer, response_body jsonb)` (`security definer`, `set search_path = public`): delete expired row for `(p_token_id, p_key)`, `insert ... on conflict do nothing`; if inserted return `'acquired'`; else select existing row and return `'mismatch'` if `request_hash <> p_request_hash`, `'in_progress'` if `status = 'in_progress'`, or `'completed'` with `response_status`, `response_body`. Grant execute to `service_role`.

- [ ] **Step 4: Update `packages/db/src/types.ts`, `packages/shared/src/schemas.ts`, `apps/api/src/types.ts`, `apps/api/src/lib/agent-tokens.ts`, `apps/api/src/routes/workspaces.ts`, and `apps/app/src/pages/Settings.tsx`**

- Add `RestCreatePostSchema` (same fields as `CreatePostSchema`, except `scheduledAt` is `.optional()`) and `RestUpdatePostSchema` (`caption` and `scheduledAt` optional, `.refine(d => d.caption !== undefined || d.scheduledAt !== undefined)`).
- Add `'publish'` to `AgentTokenScope`, `AGENT_TOKEN_SCOPES`, `workspaces.ts` `z.enum`, and `Settings.tsx` checkbox array `['read', 'draft', 'schedule', 'publish']`.

- [ ] **Step 5: Run migration validation and tests**

Run: `bun run validate:migrations && bun test apps/api/src/lib/agent-tokens.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/db packages/shared apps/api/src/types.ts apps/api/src/lib/agent-tokens.ts apps/api/src/lib/agent-tokens.test.ts apps/api/src/routes/workspaces.ts apps/app/src/pages/Settings.tsx
git commit -m "feat(db,shared,api,app): add publish scope, REST schemas, and rate-limit/idempotency tables"
```

---

### Task 2: RFC 9457 Problem Details & Cursor Pagination Helpers

**Files:**
- Create: `apps/api/src/lib/problem-details.ts`
- Create: `apps/api/src/lib/pagination.ts`
- Test: `apps/api/src/lib/problem-details.test.ts`
- Test: `apps/api/src/lib/pagination.test.ts`

**Interfaces:**
- Produces:
  - `ProblemCode`: `'VALIDATION_ERROR' | 'UNAUTHORIZED' | 'FORBIDDEN' | 'NOT_FOUND' | 'RATE_LIMIT_EXCEEDED' | 'IDEMPOTENCY_CONFLICT' | 'IDEMPOTENCY_MISMATCH' | 'QUOTA_EXCEEDED' | 'INVALID_STATE' | 'INTERNAL_ERROR'`
  - `problemResponse(c: Context, opts: { status: number; code: ProblemCode; title: string; detail: string; errors?: Array<{ field?: string; message: string; code?: string }> }): Response`
  - `parsePaginationParams(c: Context): { ok: true; limit: number; cursor: string | null } | { ok: false; response: Response }`
  - `encodeCursor(payload: Record<string, string>): string`
  - `decodeCursor<T extends Record<string, string>>(raw: string, schema: z.ZodType<T>): T | null`
  - `paginatedJson(c: Context, data: unknown[], limit: number, nextCursor: string | null): Response`

- [ ] **Step 1: Write failing tests in `problem-details.test.ts` and `pagination.test.ts`**

Test:
1. `problemResponse` sets `Content-Type: application/problem+json`, `status`, `type: "https://api.postinger.id/problems/..."`, `title`, `detail`, `instance: c.req.path`, `code`.
2. `parsePaginationParams` defaults `limit` to `20`, clamps or rejects `<1` / `>50` / non-integer with `400 application/problem+json`.
3. `encodeCursor` / `decodeCursor` round-trips base64url JSON and returns `null` for malformed/tampered strings.

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test apps/api/src/lib/problem-details.test.ts apps/api/src/lib/pagination.test.ts`
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement `apps/api/src/lib/problem-details.ts` and `apps/api/src/lib/pagination.ts`**

Implement both helpers cleanly with no dependencies on route handlers.

- [ ] **Step 4: Run tests to verify they pass**

Run: `bun test apps/api/src/lib/problem-details.test.ts apps/api/src/lib/pagination.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/lib/problem-details.ts apps/api/src/lib/problem-details.test.ts apps/api/src/lib/pagination.ts apps/api/src/lib/pagination.test.ts
git commit -m "feat(api): add RFC 9457 problem details and cursor pagination helpers"
```

---

### Task 3: Shared Per-Key Rate Limiter & Auth Error Adaptation

**Files:**
- Create: `apps/api/src/middleware/key-rate-limit.ts`
- Modify: `apps/api/src/middleware/agent-token-auth.ts` (support RFC 9457 `problem+json` responses when `c.req.path.startsWith('/v1/api')`)
- Modify: `apps/api/src/routes/mcp.ts:11` (attach `keyRateLimitMiddleware` after `agentTokenAuthMiddleware`)
- Test: `apps/api/src/middleware/key-rate-limit.test.ts`

**Interfaces:**
- Consumes: `problemResponse` (`apps/api/src/lib/problem-details.ts`), `increment_api_rate_limit` RPC.
- Produces: `keyRateLimitMiddleware(opts?: { limit?: number; windowSeconds?: number }): MiddlewareHandler<AppEnv>` (defaults: `limit = 120`, `windowSeconds = 60`).

- [ ] **Step 1: Write failing tests in `apps/api/src/middleware/key-rate-limit.test.ts`**

Test with mocked `supabaseAdmin.rpc`:
1. Request #1 (`allowed: true, remaining: 119, reset_at`) passes and sets `X-RateLimit-Limit: 120`, `X-RateLimit-Remaining: 119`, `X-RateLimit-Reset`.
2. Request #121 (`allowed: false, remaining: 0, reset_at`) returns `429` with `Retry-After >= 1`, `X-RateLimit-*` headers, and `application/problem+json` on `/v1/api/*` (or JSON on `/v1/mcp`).
3. Requests on `/v1/api/*` and `/v1/mcp` with the same `token.id` pass the identical `rate_key = "token:<id>"` to `increment_api_rate_limit`.
4. `agentTokenAuthMiddleware` returns `401`/`403` `application/problem+json` on `/v1/api/*` and keeps `{ error }` JSON on `/v1/mcp`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test apps/api/src/middleware/key-rate-limit.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `key-rate-limit.ts`, update `agent-token-auth.ts` and `mcp.ts`**

Call `supabaseAdmin.rpc('increment_api_rate_limit', { p_rate_key: `token:${token.id}`, p_limit: limit, p_window_seconds: windowSeconds })`, set `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` on `c.res`, and on `!allowed` set `Retry-After` and return `429` (`problemResponse` when `c.req.path.startsWith('/v1/api')`).

- [ ] **Step 4: Run tests (including existing `mcp.test.ts`)**

Run: `bun test apps/api/src/middleware/key-rate-limit.test.ts apps/api/src/routes/mcp.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/middleware/key-rate-limit.ts apps/api/src/middleware/key-rate-limit.test.ts apps/api/src/middleware/agent-token-auth.ts apps/api/src/routes/mcp.ts
git commit -m "feat(api): add shared Postgres-backed 120/min per-key rate limiter"
```

---

### Task 4: 24-Hour `Idempotency-Key` Middleware (`POST /v1/api/*`)

**Files:**
- Create: `apps/api/src/middleware/idempotency.ts`
- Test: `apps/api/src/middleware/idempotency.test.ts`

**Interfaces:**
- Consumes: `problemResponse` (`apps/api/src/lib/problem-details.ts`), `acquire_idempotency_key` RPC.
- Produces: `idempotencyMiddleware: MiddlewareHandler<AppEnv>`

- [ ] **Step 1: Write failing tests in `apps/api/src/middleware/idempotency.test.ts`**

Test:
1. Non-`POST` or missing `Idempotency-Key` header passes straight through.
2. Empty `Idempotency-Key` or length `> 255` returns `400 application/problem+json`.
3. Canonical JSON hashing: `{ "b": 2, "a": 1 }` and `{"a":1,"b":2}` produce identical `request_hash`.
4. First `POST` acquires lock, executes handler returning `201 { ok: true }`, updates row to `completed`, and returns `201` without `Idempotent-Replayed`.
5. Replay (`state: 'completed'`) returns cached `201` body with `Idempotent-Replayed: true` without invoking handler.
6. Mismatch (`state: 'mismatch'`) returns `422 application/problem+json` (`IDEMPOTENCY_MISMATCH`).
7. Concurrent in-flight (`state: 'in_progress'`) returns `409 application/problem+json` (`IDEMPOTENCY_CONFLICT`).
8. Failed handler (`400` or thrown error) deletes the `in_progress` row so a retry with the same key succeeds.

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test apps/api/src/middleware/idempotency.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `apps/api/src/middleware/idempotency.ts`**

Compute SHA-256 of `${method}:${path}:${canonicalBody}`, call `acquire_idempotency_key`, handle `acquired` / `completed` / `in_progress` / `mismatch`, and in `try/catch/finally` persist `2xx` JSON responses or delete the row on `>= 400` / error.

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test apps/api/src/middleware/idempotency.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/middleware/idempotency.ts apps/api/src/middleware/idempotency.test.ts
git commit -m "feat(api): add 24h Idempotency-Key middleware for POST /v1/api/*"
```

---

### Task 5: Shared Domain Services & Dashboard Route Delegation

**Files:**
- Create: `apps/api/src/services/posts.ts`
- Create: `apps/api/src/services/media.ts`
- Create: `apps/api/src/services/accounts.ts`
- Create: `apps/api/src/services/analytics.ts`
- Modify: `apps/api/src/routes/posts.ts` (delegate list/update/delete to `services/posts.ts`)
- Modify: `apps/api/src/routes/media.ts` (delegate list/delete to `services/media.ts`)
- Modify: `apps/api/src/routes/uploads.ts` (delegate presign to `services/media.ts`)
- Modify: `apps/api/src/routes/social-accounts.ts` (delegate list + daily usage enrichment to `services/accounts.ts`)
- Modify: `apps/api/src/routes/analytics.ts` (delegate overview + sync to `services/analytics.ts`)

**Interfaces:**
- Produces:
  - `services/posts.ts`: `listWorkspacePosts`, `getWorkspacePost`, `updateWorkspacePost`, `cancelWorkspacePost`, `publishWorkspacePostNow` (plus existing `createScheduledPost` in `lib/post-creation.ts`).
  - `services/media.ts`: `listWorkspaceMedia`, `getWorkspaceMedia`, `presignWorkspaceUpload`, `deleteWorkspaceMedia`.
  - `services/accounts.ts`: `listWorkspaceAccounts`.
  - `services/analytics.ts`: `getWorkspaceAnalyticsOverview`, `listWorkspacePostAnalytics`, `triggerWorkspaceAnalyticsSync`.
  - Each service returns a typed discriminated union `{ ok: true; ... } | { ok: false; status: number; code: ProblemCode; message: string }` so `/v1/api/*` emits Problem Details while dashboard routes emit their existing `{ error: message }` JSON unchanged.

- [ ] **Step 1: Write/run baseline dashboard route tests before refactoring**

Run: `bun test apps/api/src/routes/posts.test.ts apps/api/src/routes/posts-immediate.test.ts apps/api/src/routes/media.test.ts apps/api/src/routes/uploads.test.ts apps/api/src/routes/social-accounts.test.ts apps/api/src/routes/analytics.test.ts`
Expected: PASS (baseline).

- [ ] **Step 2: Implement `apps/api/src/services/{posts,media,accounts,analytics}.ts`**

Extract workspace-scoped queries, cursor pagination support, Tigris presign/delete, daily publish usage enrichment, and analytics aggregation/sync into the four service files.

- [ ] **Step 3: Delegate existing dashboard routes to the new services**

Update `posts.ts`, `media.ts`, `uploads.ts`, `social-accounts.ts`, and `analytics.ts` to call the shared services while keeping their exact response shapes and error formats.

- [ ] **Step 4: Re-run all dashboard route tests**

Run: `bun test apps/api/src/routes/posts.test.ts apps/api/src/routes/posts-immediate.test.ts apps/api/src/routes/media.test.ts apps/api/src/routes/uploads.test.ts apps/api/src/routes/social-accounts.test.ts apps/api/src/routes/analytics.test.ts`
Expected: PASS (zero regressions).

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/services apps/api/src/routes/posts.ts apps/api/src/routes/media.ts apps/api/src/routes/uploads.ts apps/api/src/routes/social-accounts.ts apps/api/src/routes/analytics.ts
git commit -m "refactor(api): extract shared workspace domain services for posts, media, accounts, analytics"
```

---

### Task 6: `/v1/api/*` Routes, CORS, Error Wiring, and Integration Tests

**Files:**
- Create: `apps/api/src/routes/api-v1.ts`
- Modify: `apps/api/src/index.ts` (mount `/v1/api`, update `globalCorsMiddleware` `allowHeaders`/`exposeHeaders` and `mcpCorsMiddleware` `exposeHeaders`, and return `application/problem+json` in `notFound`/`onError` when `c.req.path.startsWith('/v1/api')`)
- Test: `apps/api/src/routes/api-v1.test.ts`

**Interfaces:**
- Consumes: `agentTokenAuthMiddleware`, `requireAgentScope`, `keyRateLimitMiddleware`, `idempotencyMiddleware`, `problemResponse`, `parsePaginationParams`, `paginatedJson`, `services/{posts,media,accounts,analytics}`, `createScheduledPost`.
- Produces: `apiV1Routes: Hono<AppEnv>` mounted at `/v1/api`.

- [ ] **Step 1: Write failing integration tests in `apps/api/src/routes/api-v1.test.ts`**

Cover:
1. Auth/Scope: missing token `401 problem+json`, missing `'publish'` scope on `publishNow: true` / `POST /v1/api/posts/:id/publish` / `POST /v1/api/analytics/sync` returns `403 problem+json`.
2. Posts: `GET /v1/api/posts` (paginated), `GET /v1/api/posts/:id` (`404 problem+json` for other workspace), `POST /v1/api/posts` (placeholder with `draft`, scheduled with `schedule`, `publishNow: true` with `publish` ignoring `scheduledAt`), `PATCH /v1/api/posts/:id`, `POST /v1/api/posts/:id/publish` (`202`), `DELETE /v1/api/posts/:id`.
3. Media: `GET /v1/api/media` (paginated), `GET /v1/api/media/:id`, `POST /v1/api/media/uploads` (`201`), `DELETE /v1/api/media/:id`.
4. Accounts: `GET /v1/api/accounts` (paginated, safe fields only, no tokens).
5. Analytics: `GET /v1/api/analytics/overview`, `GET /v1/api/analytics/posts` (paginated on `fetched_at DESC, post_target_id DESC`), `POST /v1/api/analytics/sync` (`429 problem+json` on cooldown).
6. Cross-cutting: `Idempotency-Key` replay/409/422/failure-retry, `120/min` rate-limit headers & `429`, unknown `/v1/api/unknown` `404 problem+json`, and `Origin` allowlist check.

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test apps/api/src/routes/api-v1.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `apps/api/src/routes/api-v1.ts` and wire `apps/api/src/index.ts`**

Mount `agentTokenAuthMiddleware`, `keyRateLimitMiddleware()`, and `idempotencyMiddleware` on `apiV1Routes`, implement all endpoints delegating to the shared services, and wire `/v1/api` + CORS + Problem Details `notFound`/`onError` in `apps/api/src/index.ts`.

- [ ] **Step 4: Run full verification suite**

Run:
```bash
bun run validate:migrations
bun run test
bun run typecheck
bun run build
```
Expected: All commands exit 0 with all tests passing.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/routes/api-v1.ts apps/api/src/routes/api-v1.test.ts apps/api/src/index.ts
git commit -m "feat(api): add /v1/api/* workspace REST API with problem+json, rate limits, idempotency, and pagination"
```
