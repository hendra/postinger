# Phase 1 Implementation Handoff (OpenCode): Stateless Streamable HTTP, Origin Validation, Static-Token Preservation, Tool Contracts & Tenant Isolation

- **Task ID**: `TASK-MCP-COMPATIBILITY` — Phase 1
- **Target Agent**: OpenCode (Implementer / Fixer)
- **Prerequisite Gate**: Requires independent Codex re-review of this amended Phase 1 plan before implementation begins.

---

## 1. Objective & Scope

Upgrade Jadwaloka's existing MCP endpoint (`/v1/mcp`) into a **stateless Streamable HTTP** server (MCP revisions `2025-03-26` and `2025-06-18` only; legacy `2024-11-05` HTTP+SSE excluded) with:
1. **Mandatory server-side `Origin` validation** (DNS-rebinding protection) on `/v1/mcp`.
2. **Preserved `pst_*` static Bearer token authentication** (`agentTokenAuthMiddleware`).
3. **Shared business helpers** extracted from `ai.ts` and `posts.ts` without altering existing HTTP route behavior.
4. **Accurate contracts for all MCP tools**: introduce **`create_scheduled_post_placeholder`** so its `scheduled` far-future persistence is explicit, while **retaining `create_draft` as a deprecated backward-compatible alias** in Phase 1 (both invoke the same underlying implementation, schemas, annotations, and `draft` scope).
5. **Consistent tenant-isolation invariants** and **automated Vitest + local `wrangler dev` verification**.

### Explicit Scope Exclusions (Prohibited in Phase 1)
- **NO legacy `2024-11-05` HTTP+SSE two-endpoint transport** (`GET /sse` + `endpoint` event + `POST /messages`).
- **NO OAuth 2.1 authorization server** (`/oauth/authorize`, `/oauth/token`, `/oauth/register`, `/oauth/revoke`, `/.well-known/*`, `WWW-Authenticate` changes).
- **NO database migrations** (`packages/db/supabase/migrations/` must remain untouched).
- **NO CIMD or DCR** implementation.
- **NO production deployment** (`wrangler deploy` is prohibited).
- **NO production-connected social account authorization** or real social publishing.
- **NO production-mutating integration tests** or live media upload/scheduling tests against staging/production. All Vitest tests must use mocked Supabase, mocked `fetch` (for Groq), and mocked `headTigrisObject`.

---

## 2. Relevant Existing Source Files

| File | Purpose & Verified Facts |
| :--- | :--- |
| [apps/api/package.json](file:///home/hendra/Documents/projects/personal/jadwaloka/apps/api/package.json) | Currently has `hono: ^4.6.0`, `zod: ^3.23.8`, `vitest: ^2.1.0`, `wrangler: ^3.60.0`. No MCP SDK installed. |
| [apps/api/wrangler.toml](file:///home/hendra/Documents/projects/personal/jadwaloka/apps/api/wrangler.toml) | `compatibility_date = "2025-01-01"`, `compatibility_flags = ["nodejs_compat"]`, `[dev] port = 8789`. |
| [apps/api/src/index.ts](file:///home/hendra/Documents/projects/personal/jadwaloka/apps/api/src/index.ts#L25-L75) | Global `cors(...)` allows `['Content-Type', 'Authorization']` with no `exposeHeaders` and returns `''` (no `403`) for disallowed origins; mounts `mcpRoutes` at `/v1/mcp` (line 73). |
| [apps/api/src/routes/mcp.ts](file:///home/hendra/Documents/projects/personal/jadwaloka/apps/api/src/routes/mcp.ts) | 590-line custom JSON-RPC 2.0 `POST`-only handler; hardcodes `protocolVersion: '2024-11-05'`; returns `204` for notifications; duplicates AI/post logic; `create_draft` inserts a `scheduled` row +365 days; loose `platformOptions` and `limit: number`. |
| [apps/api/src/routes/mcp.test.ts](file:///home/hendra/Documents/projects/personal/jadwaloka/apps/api/src/routes/mcp.test.ts) | 7 mocked unit tests covering basic auth, `initialize`, `tools/list`, `list_social_accounts`, `get_post_analytics`, scope rejection, and revoked token. |
| [apps/api/src/middleware/agent-token-auth.ts](file:///home/hendra/Documents/projects/personal/jadwaloka/apps/api/src/middleware/agent-token-auth.ts) | Validates `pst_<32+ base64url>` tokens, SHA-256 hash lookup in `workspace_agent_tokens`, checks `revoked_at`, `expires_at`, `workspace_members.status = 'active'`, `workspaces` existence, and sets `Cache-Control: private, no-store`. |
| [apps/api/src/middleware/rate-limit.ts](file:///home/hendra/Documents/projects/personal/jadwaloka/apps/api/src/middleware/rate-limit.ts) | `userRateLimit` uses in-memory `Map` per isolate (`apps/api/src/lib/rate-limit.ts`); does not emit `Retry-After`. |
| [apps/api/src/routes/ai.ts](file:///home/hendra/Documents/projects/personal/jadwaloka/apps/api/src/routes/ai.ts) | Existing Groq caption-generation route (`/v1/ai/caption`). |
| [apps/api/src/routes/posts.ts](file:///home/hendra/Documents/projects/personal/jadwaloka/apps/api/src/routes/posts.ts) | Existing post creation/scheduling route (`/v1/posts`). |
| [apps/api/src/routes/analytics.ts](file:///home/hendra/Documents/projects/personal/jadwaloka/apps/api/src/routes/analytics.ts) | Existing `/v1/analytics/overview` route: filters `post_target_analytics` by `workspace_id` + optional `accountId`, returning an empty aggregate for unknown/foreign `accountId`. |
| [apps/api/src/cron/publisher.ts](file:///home/hendra/Documents/projects/personal/jadwaloka/apps/api/src/cron/publisher.ts) | `runScheduledPublisher` calls `claim_due_targets` RPC on `scheduled` posts whose `scheduled_at` is due. |
| [packages/shared/src/schemas.ts](file:///home/hendra/Documents/projects/personal/jadwaloka/packages/shared/src/schemas.ts#L75-L226) | Defines `YouTubeOptionsSchema`, `TikTokOptionsSchema`, `ThreadsOptionsSchema`, `PinterestOptionsSchema`, `PlatformOptionsSchema` (`.strict()`), `CreatePostSchema`, `mediaRequirementError`. |

---

## 3. Protocol & SDK Evidence Ledger

| Claim | Classification | Evidence / Status |
| :--- | :--- | :--- |
| MCP `2024-11-05` uses legacy two-endpoint HTTP+SSE (`GET /sse` + `endpoint` event + `POST /messages`) | **Official-specification-confirmed** | `https://modelcontextprotocol.io/specification/2024-11-05/basic/transports#http-with-sse` |
| MCP `2025-03-26` introduced single-endpoint Streamable HTTP (`POST`, optional `GET`/`DELETE`, `202` for notifications) | **Official-specification-confirmed** | `https://modelcontextprotocol.io/specification/2025-03-26/basic/transports#streamable-http` |
| MCP `2025-06-18` Streamable HTTP: mandatory `Origin` validation, `MCP-Protocol-Version` header (fallback `2025-03-26` if omitted; `400` if unsupported), `202 Accepted` for notifications, batching removed | **Official-specification-confirmed** | `https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#streamable-http` |
| MCP `2025-06-18` Lifecycle: `initialize` first, server returns supported `protocolVersion` (client disconnects if incompatible), `notifications/initialized` | **Official-specification-confirmed** | `https://modelcontextprotocol.io/specification/2025-06-18/basic/lifecycle` |
| MCP `2025-06-18` Tools: `outputSchema`, `structuredContent`, `annotations` (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) | **Official-specification-confirmed** | `https://modelcontextprotocol.io/specification/2025-06-18/server/tools` |
| `@modelcontextprotocol/sdk@1.32.2` and `@modelcontextprotocol/server@2.4.0` npm metadata and Workers compatibility | **Unverified** | Not installed in `apps/api/package.json`; `zod@^3.23.8` mismatch exists; Workers compatibility not demonstrated. |
| `userRateLimit` is in-memory per isolate only | **Repository-confirmed** | `apps/api/src/lib/rate-limit.ts` (`const buckets = new Map<string, Bucket>()`) + `.ai/context/security.md` |

### SDK vs Hono Adapter Decision Rule
1. OpenCode may optionally test `@modelcontextprotocol/server@2.4.0` or `@modelcontextprotocol/sdk@1.32.2` in a local spike.
2. **If** installing/bundling the SDK requires upgrading `zod` across workspaces, breaks `wrangler dev` (`nodejs_compat`), or alters any required HTTP status/error code below, **do not force the SDK**: retain `apps/api/src/routes/mcp.ts` as a thin Hono Streamable HTTP adapter implementing the exact contract in §4.

---

## 4. Required Implementation Behavior

### 4.1 Transport Generations & Classification Table
Phase 1 implements **Streamable HTTP only** at `/v1/mcp` for revisions **`2025-03-26`** and **`2025-06-18`** (preferred: `'2025-06-18'`). Legacy **`2024-11-05` HTTP+SSE is unsupported** in Phase 1.

| Behavior | Classification | Phase 1 Exact Rule |
| :--- | :--- | :--- |
| Legacy `2024-11-05` HTTP+SSE (`GET /sse` + `endpoint` event) | **Unsupported behavior** | Excluded from Phase 1. `GET /v1/mcp` returns `405`. |
| `Origin` header validation on `/v1/mcp` | **Normative specification requirement** (`2025-03-26` & `2025-06-18` Transports) | Validate `Origin` before auth/MCP handling; reject malformed or untrusted `Origin` with `403`. |
| `initialize` version negotiation | **Normative specification requirement** (`2025-06-18` Lifecycle) | Echo `params.protocolVersion` if in `['2025-03-26', '2025-06-18']`; otherwise counter-offer `'2025-06-18'` (`200`). Client decides whether to continue or disconnect. |
| Stateless lifecycle ordering (`tools/list` before `initialize`) | **Implementation choice** (stateless Worker design) | Server does not track per-client initialization state across isolates; `tools/list` / `tools/call` without prior `initialize` are accepted (`200`) when authenticated and headers are valid. |
| `MCP-Protocol-Version` omitted on `POST` | **Normative specification requirement** (`2025-06-18` Transports) | Treat as `'2025-03-26'` (`structuredContent` omitted). |
| `MCP-Protocol-Version` unsupported (including `'2024-11-05'` or `'2099-01-01'`) | **Normative specification requirement** (`2025-06-18` Transports) | Return HTTP `400`, `Content-Type: application/json`, `{ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request: unsupported MCP-Protocol-Version' } }`. |
| `GET /v1/mcp` and `DELETE /v1/mcp` (authenticated) | **Normative specification requirement** (`2025-06-18` Transports) | Return HTTP `405 Method Not Allowed`, `Allow: POST, OPTIONS`. (Unauthenticated `GET`/`DELETE` with valid/absent `Origin` returns `401` via `agentTokenAuthMiddleware`.) |
| `POST` `Accept` header | **Normative** (`2025-06-18` Transports requires both `application/json` and `text/event-stream` from client) + **Implementation choice** (permissive server policy) | Accept compliant `application/json, text/event-stream` (returns JSON unless `text/event-stream` has strictly higher `q`), and permissively accept `application/json`-only, `*/*`, `application/*`, or missing `Accept`. Return single SSE frame (`event: message\ndata: ...\n\n`) when `text/event-stream` is preferred. Reject incompatible `Accept` (e.g. `text/plain`) with `406 Not Acceptable`. |
| JSON-RPC notifications (`id === undefined`, e.g. `notifications/initialized`) | **Normative specification requirement** (`2025-06-18` Transports) | Return HTTP `202 Accepted` with empty body (`c.body(null, 202)`). |
| JSON-RPC batch array (`[...]`) | **Normative** for `2025-06-18` (batching removed); **Implementation choice** for `2025-03-26` | Reject batch arrays with HTTP `400`, `-32600` (`Invalid Request`). |
| Malformed JSON / invalid JSON-RPC envelope | **Normative / Standard JSON-RPC HTTP mapping** | Malformed JSON -> HTTP `400`, `-32700` (`Parse error`). Invalid envelope -> HTTP `400`, `-32600` (`Invalid Request`). |
| Valid JSON-RPC request with unknown method or missing `tools/call` `params.name` | **Implementation choice** (distinguishes valid JSON-RPC framing from malformed HTTP/envelope) | Return HTTP `200 OK` (using negotiated `Accept` framing) with JSON-RPC error `-32601` (`Method not found`) or `-32602` (`Invalid params`). |
| Tool execution / scope / validation errors | **Normative specification requirement** (`2025-06-18` Tools) | Return HTTP `200 OK` with `result: { content: [{ type: 'text', text }], isError: true }`. |
| `Mcp-Session-Id` | **Unsupported / Omitted** (stateless server) | Server does not issue `Mcp-Session-Id`. CORS `allowHeaders`/`exposeHeaders` include it for client/future compatibility without implying a session is created. |
| `CORS` headers (`apps/api/src/index.ts`) | **Repository / browser integration policy** (does not replace `Origin` validation) | Path-scoped `mcpCorsMiddleware` on `/v1/mcp` (and `/v1/mcp/*`), executed **after** `mcpOriginValidationMiddleware`, with `allowHeaders`: `['Content-Type', 'Authorization', 'Mcp-Session-Id', 'MCP-Protocol-Version', 'Last-Event-ID']`, `exposeHeaders`: `['Mcp-Session-Id']`, `allowMethods`: `['GET', 'POST', 'DELETE', 'OPTIONS']`. Non-MCP routes retain the existing `globalCorsMiddleware` unchanged. |

### 4.2 Mandatory `Origin` Validation & Middleware Ordering (`apps/api/src/index.ts` & `apps/api/src/routes/mcp.ts`)

#### Why Route-Level Origin Validation Alone Fails
In `apps/api/src/index.ts` (lines 37–59), the existing `app.use('*', cors(...))` runs **before** `app.route('/v1/mcp', mcpRoutes)` (line 73). Hono's `cors()` middleware handles `OPTIONS` preflight requests by setting response headers and returning `204` immediately without calling `next()`. Consequently, any Origin validator registered only inside `mcpRoutes` would be bypassed on `OPTIONS /v1/mcp` (returning `204` instead of `403` for untrusted origins), and if `cors()` did not terminate `OPTIONS`, `mcpRoutes.use('*', agentTokenAuthMiddleware)` would reject unauthenticated preflights with `401`.

#### Concrete Middleware Ordering (`apps/api/src/index.ts`)
Execute middlewares in `createApp(env)` in this exact order:
1. `app.use('*', logger());` (unchanged)
2. **Unified MCP Security Boundary & Path-Scoped CORS Dispatcher (replaces unconditional `app.use('*', cors(...))` in `apps/api/src/index.ts`)**:
   Use **one canonical boundary middleware** registered on `app.use('*', ...)` **before** any route registration (`app.route(...)`), driven by a single `classifyMcpPath(c)` predicate:

   ```ts
   type McpPathClass = 'exact' | 'subpath' | 'ambiguous' | 'none';
   ```

   **How `classifyMcpPath(c)` works (avoiding `URL.pathname` bypasses and double-decoding):**
   1. Read `routerPath = c.req.path` — the exact string Hono's `getPath(request)` computed and passes to `this.router.match(method, path)` (with `strict: true` default).
      - If `routerPath === '/v1/mcp'` -> return `'exact'`.
      - If `routerPath.startsWith('/v1/mcp/')` -> return `'subpath'`.
   2. Otherwise, check for **ambiguous or encoded-separator representations** targeting `/v1/mcp` by computing a **single-pass** canonicalized path from `new URL(c.req.url).pathname`:
      - Perform **at most one** safe percent-decoding pass (`%XX` -> character, leaving invalid `%` sequences untouched so `%256d` becomes `%6d`, never `m` — **no double-decoding**).
      - Normalize `\` to `/`, collapse duplicate slashes (`//+` -> `/`), and resolve `.` / `..` segments.
      - If this single-pass canonical path is `'/v1/mcp'` or starts with `'/v1/mcp/'` (e.g., `/v1%2fmcp`, `/v1/mcp%2f`, `/v1/mcp%2ftools`, `/v1/mcp%5ctools`, `/v1//mcp`, `//v1/mcp`) -> return `'ambiguous'`.
   3. Otherwise -> return `'none'` (unrelated routes such as `/v1/health`, `/v1/posts`, `/v1/mcp-other`, `/v1/MCP`).

   **Execution flow inside `app.use('*', ...)`:**
   - When `classifyMcpPath(c) !== 'none'` (`'exact'`, `'subpath'`, or `'ambiguous'`):
     1. **MCP Origin Validation (runs first for ALL HTTP methods: `OPTIONS`, `GET`, `POST`, `DELETE`, `PUT`, `PATCH`, `HEAD`, etc.)**:
        - **Missing `Origin` header**: Allowed to proceed (preserves non-browser CLI/server-to-server MCP clients).
        - **Present `Origin` header**:
          - Parse with `new URL(origin)`. Must satisfy `url.origin === origin` (rejects `'null'`, paths, queries, fragments, userinfo, trailing slashes) and protocol `https:` or `http:`.
          - If `http:`, **only** allow explicit loopback hosts (`localhost`, `127.0.0.1`, `[::1]`) — blocks non-loopback `http://` and arbitrary `*.localhost` DNS-rebinding origins.
          - Allow if `url.origin` matches:
            - `https://jadwaloka.id`, `https://www.jadwaloka.id`, `https://app.jadwaloka.id`, `https://admin.jadwaloka.id`
            - Normalized origins of `c.env.FRONTEND_SITE_URL`, `c.env.FRONTEND_APP_URL`, `c.env.FRONTEND_ADMIN_URL`, `c.env.API_PUBLIC_URL` (when set)
            - Loopback `http://localhost(:port)`, `http://127.0.0.1(:port)`, `http://[::1](:port)`
          - **Otherwise (malformed or untrusted `Origin`)**: Return HTTP `403 Forbidden`, `Content-Type: application/json`, `{ error: 'Forbidden: untrusted Origin' }` immediately (**no `next()`, no CORS headers, no `Access-Control-Allow-Origin`, no `agentTokenAuthMiddleware`, no DB/token lookup, no MCP execution**).
     2. **Ambiguous Path Rejection (`mcpClass === 'ambiguous'`)**:
        - After Origin validation passes (trusted or missing Origin), reject ambiguous/encoded-separator/duplicate-slash forms targeting `/v1/mcp` immediately with HTTP `404 Not Found` (`{ error: 'Endpoint tidak ditemukan.' }`) without calling `next()`, without emitting CORS headers, and without reaching `agentTokenAuthMiddleware` or `mcpRoutes`.
     3. **Path-Scoped MCP CORS (`mcpCorsMiddleware`)**:
        - Uses `origin: (origin, c) => resolveAllowedMcpOrigin(origin, c.env)` (returning `origin` for allowed origins or `'*'` when `origin` is absent), `allowHeaders: ['Content-Type', 'Authorization', 'Mcp-Session-Id', 'MCP-Protocol-Version', 'Last-Event-ID']`, `exposeHeaders: ['Mcp-Session-Id']`, `allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS']`, `maxAge: 86400`.
        - For **valid/allowed `OPTIONS`** (or missing-`Origin` `OPTIONS`), `mcpCorsMiddleware` returns `204` with the required CORS headers **without** calling `next()`, so `agentTokenAuthMiddleware` is never reached on legitimate preflights.
        - For **`GET` / `POST` / `DELETE` / other methods** with allowed or missing `Origin`, `mcpCorsMiddleware` attaches CORS headers and calls `next()`, routing `'exact'` (`/v1/mcp`) to `mcpRoutes` (or `405` for authenticated `GET`/`DELETE`, `404` for unsupported methods/subpaths).
   - When `classifyMcpPath(c) === 'none'`:
     - Runs `globalCorsMiddleware(c, next)` **unchanged** (identical to the existing `cors(...)` configuration in `apps/api/src/index.ts` lines 39–58) so non-MCP routes (`/v1/posts`, `/v1/ai`, `/v1/health`, etc.) are **completely unaffected**.
3. `app.route('/v1/mcp', mcpRoutes);` (line 73): `mcpRoutes` retains `mcpRoutes.use('*', agentTokenAuthMiddleware)` and handles `POST /`, `GET /`, `DELETE /`.

### 4.3 Existing Authentication (`pst_*`)
- Keep `agentTokenAuthMiddleware` unchanged.
- Ensure `Cache-Control: private, no-store` is set on authenticated `/v1/mcp` responses.
- Never log raw `pst_*` tokens.

### 4.4 Shared Helpers, Tool Contracts & Backward-Compatible `create_draft` Alias
1. **Shared Helpers & Regression Contract**:
   - Extract Groq caption generation from `apps/api/src/routes/ai.ts` into `apps/api/src/lib/ai-caption.ts` and reuse it in both `ai.ts` and `mcp.ts`. Existing `/v1/ai/caption` tests (`apps/api/src/routes/ai.test.ts`) must remain 100% green and behaviorally identical.
   - Extract post validation, media ownership/`headTigrisObject` check, post insert, atomic `media_assets` attach, and `post_targets` insert + rollback from `apps/api/src/routes/posts.ts` into `apps/api/src/lib/post-creation.ts` and reuse it in both `posts.ts` and `mcp.ts`. Existing `/v1/posts` tests (`posts.test.ts`, `posts-immediate.test.ts`) must remain 100% green and behaviorally identical.
2. **`outputSchema` vs Text-Only Decision**:
   - **Omit `outputSchema`** from `tools/list` in Phase 1.
   - `tools/call` always returns `content: [{ type: 'text', text: JSON.stringify(result) }]`.
   - Include `structuredContent: result` **only** when the effective protocol version (from `MCP-Protocol-Version`, or `'2025-03-26'` default) is `'2025-06-18'`; omit `structuredContent` for `'2025-03-26'`.
3. **Backward-Compatible Tool Naming (`create_scheduled_post_placeholder` + Deprecated `create_draft` Alias)**:
   - Because `posts.status` has no `'draft'` value without a DB migration (prohibited in Phase 1), introduce **`create_scheduled_post_placeholder`** as the accurately named primary tool, and **retain `create_draft` as a deprecated backward-compatible alias in Phase 1** (do **not** remove `create_draft` in Phase 1).
   - Both tools are exposed in `tools/list` (8 listed entries total) with identical `inputSchema`, `annotations` (`readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: false`, `openWorldHint: false`), and `requiredScope: 'draft'`. `create_draft`'s description must clearly state it is deprecated in favor of `create_scheduled_post_placeholder` and creates a `+365 days` `scheduled` placeholder.
   - Both `create_scheduled_post_placeholder` and `create_draft` must invoke the **exact same underlying implementation** (inserting a `status: 'scheduled'` post with `scheduled_at` ~365 days in the future, reschedulable via `schedule_post` or `PATCH /v1/posts/:id`) and enforce identical authorization (`draft` scope), input validation (`CreatePostSchema`, `platformOptions`, `mediaRequirementError`), tenant isolation, and audit logging.
   - True non-publishable `draft` storage is deferred to a separate approved DB migration outside Phase 1. Any future removal of `create_draft` requires an explicitly approved breaking change and a documented migration path for existing MCP clients.
4. **All Listed Tool Definitions (Stable `tools/list`, scope enforced in `tools/call` with `isError: true`)**:
   1. `list_social_accounts` (`read`): `properties: {}`, `additionalProperties: false`, `annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }`.
   2. `list_posts` (`read`): `status` (string), `platform` (string), `from` (string), `to` (string), `limit` (`{ type: 'integer', minimum: 1, maximum: 50 }`), `additionalProperties: false`, `annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }`.
   3. `get_content_calendar` (`read`): `from` (string), `to` (string), `limit` (`{ type: 'integer', minimum: 1, maximum: 100 }`), `required: ['from', 'to']`, `additionalProperties: false`, `annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }`.
   4. `get_post_analytics` (`read`): `range` (`enum: ['7d', '30d', '90d']`), `platform` (`enum: ['youtube', 'instagram', 'facebook', 'tiktok', 'threads', 'pinterest']`), `accountId` (string), `postId` (string), `additionalProperties: false`, `annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }`.
   5. `generate_caption` (`draft`): `prompt` (string), `platform` (string), `tone` (`enum: ['netral', 'promosi', 'edukatif', 'santai']`), `required: ['prompt']`, `additionalProperties: false`, `annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true }`. Description must explicitly note that it invokes an external Groq-compatible LLM API (external side effect / cost).
   6. `create_scheduled_post_placeholder` (`draft`): `caption` (string), `targetAccountIds` (`array` of `string`, `minItems: 1`), `mediaAssetIds` (`array` of `string`, `maxItems: 1`), `platformOptions` (explicit optional sub-objects for `youtube`, `tiktok`, `instagram`, `facebook`, `threads`, `pinterest` matching `PlatformOptionsSchema`, each with `additionalProperties: false`), `required: ['caption', 'targetAccountIds']`, `additionalProperties: false`, `annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }`.
   7. `create_draft` (`draft`, **deprecated alias**): Identical `inputSchema`, `annotations`, and `requiredScope` to `create_scheduled_post_placeholder`; description marks it `[DEPRECATED: use create_scheduled_post_placeholder]` and documents the `+365 days` `scheduled` placeholder behavior.
   8. `schedule_post` (`schedule`): `postId` (string), `caption` (string), `scheduledAt` (string), `targetAccountIds` (`array` of `string`), `mediaAssetIds` (`array` of `string`, `maxItems: 1`), `platformOptions` (same explicit sub-objects as `create_scheduled_post_placeholder`), `required: ['scheduledAt']`, `additionalProperties: false`, `annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }`.

### 4.5 Tenant Isolation & Analytics Invariant
- **Workspace Context**: Always taken from `agentTokenAuthMiddleware` (`workspace.id`). `x-workspace-id` header is ignored; never falls back to `resolveWorkspaceForUser`.
- **Read-Filter Invariant (`list_social_accounts`, `list_posts`, `get_content_calendar`, `get_post_analytics`)**: Every query predicates on `.eq('workspace_id', workspace.id)`. Consistent with `/v1/analytics/overview`, foreign filter IDs (`accountId`, `postId` in `get_post_analytics`) are indistinguishable from not found and return a **successful `200` empty aggregate** (`publishedTargets: 0`, zero totals, `topPosts: []`) with zero cross-workspace data.
- **Write-Ownership Invariant (`create_scheduled_post_placeholder`, `schedule_post`)**: Foreign or missing `targetAccountIds`, `mediaAssetIds`, or `postId` are **rejected with `isError: true` before any DB write** (`insert`/`update`/`delete`).

### 4.6 Rate Limiting (Phase 1 Scope)
- Do **not** present `userRateLimit` as cross-isolate protection. Public exposure / OAuth remains blocked until Phase 2 configures Cloudflare WAF / Workers Rate Limiting binding.

---

## 5. Required Test Cases & Fixtures (`apps/api/src/routes/mcp.test.ts`)

All tests use mocked Supabase (`vi.mock('@jadwaloka/db', ...)`), mocked `fetch` for Groq, and mocked `headTigrisObject` (zero live network or DB calls):

1. **Origin Validation, Middleware Ordering & DNS Rebinding**:
   - Missing `Origin` header -> allowed (`200` with valid token on `POST`; `204` on `OPTIONS` preflight without hitting `agentTokenAuthMiddleware`).
   - Allowed `Origin` (`https://app.jadwaloka.id`, `http://localhost:5173`, `http://127.0.0.1:8789`) -> allowed (`200` on `POST`; `204` on `OPTIONS` preflight without `Authorization` header).
   - Disallowed `Origin` (`https://evil.example`, `http://169.254.169.254`, `http://app.localhost:3000`, `http://app.jadwaloka.id`) on `OPTIONS`, `GET`, `POST`, `DELETE`, `PUT`, `PATCH`, `HEAD` -> `403` with **zero** `Access-Control-Allow-Origin` header, **and assert `mockFrom` (Supabase `workspace_agent_tokens` lookup) is NOT called (`expect(mockFrom).not.toHaveBeenCalled()`)**, proving Origin validation runs before CORS and before `agentTokenAuthMiddleware`.
   - Malformed `Origin` (`null`, `not-a-url`, `https://app.jadwaloka.id/path`) on `OPTIONS`, `GET`, `POST`, and `DELETE` -> `403` with `expect(mockFrom).not.toHaveBeenCalled()`.
   - Non-MCP CORS regression check (`OPTIONS /v1/health`, `OPTIONS /v1/posts`, `OPTIONS /v1/mcp-other` with `Origin: https://app.jadwaloka.id` and `Origin: https://evil.example`) -> preserves existing `globalCorsMiddleware` behavior unchanged.
   - **Middleware-Order Assertions (against actual composed `app` from `../index`)**:
     - MCP Origin validation executes before MCP CORS on `OPTIONS`, `GET`, `POST`, `DELETE`, and unsupported methods.
     - Rejected requests do not call `next()`, emit zero `Access-Control-Allow-Origin` headers, and never invoke `agentTokenAuthMiddleware` or `mockFrom`.
     - Valid/missing-Origin `OPTIONS` preflights return `204` from `mcpCorsMiddleware` without invoking `agentTokenAuthMiddleware` (`expect(mockFrom).not.toHaveBeenCalled()`).
     - No alternate/normalized/encoded path can reach `mcpRoutes` without first passing `validateMcpOrigin`.

### 5.1 Adversarial Path Normalization & Bypass Test Matrix (`apps/api/src/routes/mcp.test.ts`)

All cases below must be executed against the composed `app` (`app.request(...)`) for **both** trusted `Origin: https://app.jadwaloka.id` (or missing `Origin`) and untrusted `Origin: https://evil.example`, asserting `expect(mockFrom).not.toHaveBeenCalled()` on every rejected/unauthenticated-preflight/404 case:

| Raw Request URL | Parsed Pathname (`URL.pathname` / `c.req.path`) | Hono Route Behavior (`strict: true`) | MCP Classification | Origin Validation | CORS Behavior | Auth / Supabase Lookup? | Expected HTTP Status (Trusted/Missing vs Untrusted Origin) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `/v1/mcp` (`POST`, valid token) | `/v1/mcp` / `/v1/mcp` | Matches `mcpRoutes` (`POST /`) | `exact` | Runs first (`403` if untrusted) | `mcpCorsMiddleware` | Yes (only if Origin valid/missing) | `200` / `403` |
| `/v1/mcp/` (`POST`, valid token) | `/v1/mcp/` / `/v1/mcp/` | `notFound` (`strict: true`) | `subpath` | Runs first (`403` if untrusted) | `mcpCorsMiddleware` (if Origin valid) | **No** | `404` / `403` |
| `/v1/mcp/tools` (`POST`) | `/v1/mcp/tools` / `/v1/mcp/tools` | `notFound` | `subpath` | Runs first (`403` if untrusted) | `mcpCorsMiddleware` (if Origin valid) | **No** | `404` / `403` |
| `/v1/mcp//tools` (`POST`) | `/v1/mcp//tools` / `/v1/mcp//tools` | `notFound` | `subpath` | Runs first (`403` if untrusted) | `mcpCorsMiddleware` (if Origin valid) | **No** | `404` / `403` |
| `/v1/./mcp` (`POST`, valid token) | `/v1/mcp` / `/v1/mcp` | Matches `mcpRoutes` (WHATWG URL resolves `.`) | `exact` | Runs first (`403` if untrusted) | `mcpCorsMiddleware` | Yes (only if Origin valid/missing) | `200` / `403` |
| `/v1/foo/../mcp` (`POST`, valid token) | `/v1/mcp` / `/v1/mcp` | Matches `mcpRoutes` (WHATWG URL resolves `..`) | `exact` | Runs first (`403` if untrusted) | `mcpCorsMiddleware` | Yes (only if Origin valid/missing) | `200` / `403` |
| `/v1/%2e/mcp` (`POST`, valid token) | `/v1/mcp` / `/v1/mcp` | Matches `mcpRoutes` (WHATWG URL resolves `%2e`) | `exact` | Runs first (`403` if untrusted) | `mcpCorsMiddleware` | Yes (only if Origin valid/missing) | `200` / `403` |
| `/v1/foo/%2e%2e/mcp` (`POST`, valid token) | `/v1/mcp` / `/v1/mcp` | Matches `mcpRoutes` (WHATWG URL resolves `%2e%2e`) | `exact` | Runs first (`403` if untrusted) | `mcpCorsMiddleware` | Yes (only if Origin valid/missing) | `200` / `403` |
| `/v1/%6dcp` (`POST`, valid token) | `/v1/%6dcp` / `/v1/mcp` | Matches `mcpRoutes` (Hono `decodeURI` decodes `%6d`) | `exact` | Runs first (`403` if untrusted) | `mcpCorsMiddleware` | Yes (only if Origin valid/missing) | `200` / `403` |
| `/v1/%6Dcp` (`POST`, valid token) | `/v1/%6Dcp` / `/v1/mcp` | Matches `mcpRoutes` (Hono `decodeURI` decodes `%6D`) | `exact` | Runs first (`403` if untrusted) | `mcpCorsMiddleware` | Yes (only if Origin valid/missing) | `200` / `403` |
| `/v1/mcp%2f` (`POST`) | `/v1/mcp%2f` / `/v1/mcp%2f` | `notFound` (guarded before routing) | `ambiguous` | Runs first (`403` if untrusted) | None (rejected at boundary) | **No** | `404` / `403` |
| `/v1/mcp%2ftools` (`POST`) | `/v1/mcp%2ftools` / `/v1/mcp%2ftools` | `notFound` (guarded before routing) | `ambiguous` | Runs first (`403` if untrusted) | None (rejected at boundary) | **No** | `404` / `403` |
| `/v1%2fmcp` (`POST`) | `/v1%2fmcp` / `/v1%2fmcp` | `notFound` (guarded before routing) | `ambiguous` | Runs first (`403` if untrusted) | None (rejected at boundary) | **No** | `404` / `403` |
| `/v1\mcp` (`POST`, valid token) | `/v1/mcp` / `/v1/mcp` | Matches `mcpRoutes` (WHATWG URL converts `\` to `/`) | `exact` | Runs first (`403` if untrusted) | `mcpCorsMiddleware` | Yes (only if Origin valid/missing) | `200` / `403` |
| `/v1/mcp\tools` (`POST`) | `/v1/mcp/tools` / `/v1/mcp/tools` | `notFound` (WHATWG URL converts `\` to `/`) | `subpath` | Runs first (`403` if untrusted) | `mcpCorsMiddleware` (if Origin valid) | **No** | `404` / `403` |
| `/v1/mcp%5ctools` (`POST`) | `/v1/mcp%5ctools` / `/v1/mcp\tools` | `notFound` (guarded before routing) | `ambiguous` | Runs first (`403` if untrusted) | None (rejected at boundary) | **No** | `404` / `403` |
| `/v1//mcp` (`POST`) | `/v1//mcp` / `/v1//mcp` | `notFound` (guarded before routing) | `ambiguous` | Runs first (`403` if untrusted) | None (rejected at boundary) | **No** | `404` / `403` |
| `/v1/MCP` (`POST`) | `/v1/MCP` / `/v1/MCP` | `notFound` (Hono router is case-sensitive) | `none` | `globalCorsMiddleware` | `globalCorsMiddleware` | **No** | `404` / `404` |
| `/v1/Mcp` (`POST`) | `/v1/Mcp` / `/v1/Mcp` | `notFound` (Hono router is case-sensitive) | `none` | `globalCorsMiddleware` | `globalCorsMiddleware` | **No** | `404` / `404` |
| `/v1/mcp?foo=bar` (`POST`, valid token) | `/v1/mcp` / `/v1/mcp` | Matches `mcpRoutes` (`POST /`) | `exact` | Runs first (`403` if untrusted) | `mcpCorsMiddleware` | Yes (only if Origin valid/missing) | `200` / `403` |
| `/v1/mcp/?foo=bar` (`POST`) | `/v1/mcp/` / `/v1/mcp/` | `notFound` | `subpath` | Runs first (`403` if untrusted) | `mcpCorsMiddleware` (if Origin valid) | **No** | `404` / `403` |
| `OPTIONS /v1/mcp` (and `/v1/mcp/`, `/v1/%6dcp`, `/v1/./mcp`) | `/v1/mcp` or `/v1/mcp/` | Terminated by `mcpCorsMiddleware` (`204`) | `exact` / `subpath` | Runs first (`403` if untrusted) | `mcpCorsMiddleware` (`204`, MCP headers) | **No** | `204` / `403` |
| `OPTIONS /v1/mcp%2f` (and `/v1%2fmcp`, `/v1//mcp`) | same as above | Guarded before CORS/routing | `ambiguous` | Runs first (`403` if untrusted) | None (rejected at boundary) | **No** | `404` / `403` |
| `PUT /v1/mcp`, `PATCH /v1/mcp` (unsupported methods) | `/v1/mcp` / `/v1/mcp` | `agentTokenAuthMiddleware` -> `notFound` (`404`) | `exact` | Runs first (`403` if untrusted) | `mcpCorsMiddleware` | Only if Origin valid/missing (`401` unauth, `404` auth) | `401`/`404` / `403` |
| `HEAD /v1/mcp` | `/v1/mcp` / `/v1/mcp` | Hono dispatches `HEAD` as `GET` | `exact` | Runs first (`403` if untrusted) | `mcpCorsMiddleware` | Only if Origin valid/missing (`401` unauth, `405` auth) | `401`/`405` / `403` |
2. **Transport Conformance (Streamable HTTP `2025-03-26` & `2025-06-18`)**:
   - `initialize` with `2025-03-26`, `2025-06-18` -> `200`, echoes version; `initialize` with `2024-11-05` or `2099-01-01` -> `200`, counter-offers `'2025-06-18'`.
   - Stateless ordering: `tools/list` without prior `initialize` -> `200`.
   - `MCP-Protocol-Version`: omitted -> `200` (defaults to `2025-03-26`, `structuredContent` omitted); `2025-06-18` -> `200` (`structuredContent` included); `2024-11-05` or `2099-01-01` -> `400` `-32600`.
   - `POST` `Accept`: `application/json, text/event-stream` (compliant combined) -> `200` `application/json`; `text/event-stream` -> `200` `text/event-stream` with `event: message\ndata: {...}\n\n`; `text/plain` -> `406`.
   - `notifications/initialized` and unknown notification (`id === undefined`) -> `202`, empty body.
   - Malformed JSON -> `400` `-32700`; invalid JSON-RPC / batch array `[...]` -> `400` `-32600`.
   - Unknown method (`foo/bar` with `id`) -> `200` JSON-RPC `-32601`; `tools/call` missing `params.name` -> `200` JSON-RPC `-32602`.
   - `GET /v1/mcp` and `DELETE /v1/mcp`: unauthenticated -> `401`; authenticated -> `405`, `Allow: POST, OPTIONS`.
   - Realistic CORS preflight: `OPTIONS /v1/mcp` with `Origin: https://app.jadwaloka.id`, `Access-Control-Request-Method: POST`, `Access-Control-Request-Headers: Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID` -> `204` with all requested allow/expose headers.
3. **Static `pst_*` Auth Regression**:
   - Valid token -> `200` + `Cache-Control: private, no-store`.
   - Missing `Authorization`, malformed (`bad`), unknown hash, `expires_at` in past, `revoked_at` set, inactive `workspace_members`, missing `workspaces` row -> `401`.
4. **All 8 Listed Tools, Shared Helpers, `create_scheduled_post_placeholder` & `create_draft` Alias**:
   - `tools/list` verifies all 8 tool names (including both `create_scheduled_post_placeholder` and deprecated `create_draft`), identical `inputSchema` (`required: ['caption', 'targetAccountIds']`, `additionalProperties: false`, explicit `platformOptions`), identical `annotations`, `integer` `limit`, no `outputSchema`, and deprecation notice in `create_draft` description.
   - Positive & invalid-input tests for all tools, plus **parity tests** proving `create_scheduled_post_placeholder` and `create_draft` produce equivalent `status: 'scheduled'` (`+365 days`) behavior, enforce identical `draft` scope (`isError: true` for `read`-only tokens), and enforce identical tenant isolation (`isError: true` with zero DB writes on foreign `targetAccountIds` / `mediaAssetIds`, `x-workspace-id` ignored). `schedule_post` reschedules placeholders by `postId` and creates new scheduled posts.
   - Scope errors (`read` calling `generate_caption`/`create_scheduled_post_placeholder`/`create_draft`/`schedule_post`; `draft` calling `schedule_post`) -> `200` with `result.isError: true`.
   - Existing `ai.test.ts`, `posts.test.ts`, `posts-immediate.test.ts` remain green.
5. **Tenant Isolation Matrix**:
   - `get_post_analytics` with foreign `accountId` / `postId` -> `200` empty aggregate (`publishedTargets: 0`, `topPosts: []`) and query includes `.eq('workspace_id', WS_ID)`.
   - Foreign `targetAccountIds`, `mediaAssetIds`, or `postId` in `create_scheduled_post_placeholder` / `schedule_post` -> `200` `result.isError: true` with zero DB writes.
   - `x-workspace-id: ws-other` header -> ignored; queries filter by `WS_ID`.

---

## 6. Commands to Execute & Expected Verification Results

Run from repository root:
1. `bun run test -w @jadwaloka/api` — all existing and new API tests pass (0 failures, 0 skipped).
2. `bun run test` — full monorepo test suite passes.
3. `bun run typecheck` — 0 TypeScript errors across all workspaces.
4. `bun run build` — production build succeeds across all workspaces.
5. `bun run dev -w @jadwaloka/api` (or `npx wrangler dev` in `apps/api`) — starts cleanly on port `8789` and responds to `POST /v1/mcp` (`initialize`, `tools/list`) and `GET /v1/mcp` (`405`).

---

## 7. Prohibited Actions & Human Approval Gates

- **Prohibited**: Modifying `packages/db/supabase/migrations/*`, adding OAuth routes/tables, running `wrangler deploy`, running tests against live Supabase/Tigris/Groq/social providers, or committing/pushing without authorization.
- **Human Approval Gate**: After Phase 1 implementation and independent Codex review pass, **stop and obtain human approval** before starting Phase 2 (cross-isolate rate limiting) or Phase 3+ (OAuth 2.1).
