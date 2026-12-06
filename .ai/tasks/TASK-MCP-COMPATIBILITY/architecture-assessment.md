# Architecture Assessment: Postinger MCP Server

## 1. Existing Implementation Audit (Verified from Source)

### 1.1 Server Initialization & Transport
- **File**: [apps/api/src/routes/mcp.ts](file:///home/hendra/Documents/projects/personal/postinger/apps/api/src/routes/mcp.ts) (mounted at `/v1/mcp` in [apps/api/src/index.ts#L73](file:///home/hendra/Documents/projects/personal/postinger/apps/api/src/index.ts#L73)).
- **SDK**: No MCP SDK is installed in [apps/api/package.json](file:///home/hendra/Documents/projects/personal/postinger/apps/api/package.json), which currently pins `zod: ^3.23.8`.
  - *Unverified*: `@modelcontextprotocol/sdk@1.32.2` and `@modelcontextprotocol/server@2.4.0` npm metadata and compatibility with `apps/api`'s `zod@^3.23.8` in `wrangler dev` + `vitest` are not verified.
- **Protocol Version**: Hardcoded `protocolVersion: '2024-11-05'` in `initialize` ([mcp.ts#L541](file:///home/hendra/Documents/projects/personal/postinger/apps/api/src/routes/mcp.ts#L541)). Does not inspect `params.protocolVersion` or `MCP-Protocol-Version`.
- **Origin Validation**: None on `/v1/mcp`. Global `cors(...)` in [apps/api/src/index.ts#L39-L58](file:///home/hendra/Documents/projects/personal/postinger/apps/api/src/index.ts#L39-L58) returns `''` for disallowed origins (omitting CORS response headers) rather than rejecting requests with `403`.
- **HTTP Methods**: Only `mcpRoutes.post('/')` is registered. `GET /v1/mcp` and `DELETE /v1/mcp` fall through to Hono's `app.notFound` (`404`).
- **Content Negotiation**: Always returns `application/json` (or `204` for notifications). Does not negotiate `Accept: text/event-stream`.
- **Runtime & Deployment**: Cloudflare Workers ([apps/api/wrangler.toml](file:///home/hendra/Documents/projects/personal/postinger/apps/api/wrangler.toml)) with `compatibility_date = "2025-01-01"` and `compatibility_flags = ["nodejs_compat"]`. **Staging shares the production Supabase project and Tigris bucket** (`.ai/context/architecture.md`).

### 1.2 Authentication & Authorization
- **Middleware**: `mcpRoutes.use('*', agentTokenAuthMiddleware)` ([mcp.ts#L10](file:///home/hendra/Documents/projects/personal/postinger/apps/api/src/routes/mcp.ts#L10), [agent-token-auth.ts](file:///home/hendra/Documents/projects/personal/postinger/apps/api/src/middleware/agent-token-auth.ts)).
- **Token Format**: Static workspace-scoped Bearer tokens (`pst_<32+ base64url chars>`), SHA-256 hashed via `hashAgentToken` ([agent-tokens.ts](file:///home/hendra/Documents/projects/personal/postinger/apps/api/src/lib/agent-tokens.ts)).
- **Checks**: Verifies `workspace_agent_tokens`, `revoked_at`, `expires_at`, `workspace_members.status = 'active'`, and `workspaces` row. Sets `Cache-Control: private, no-store`. Never uses `resolveWorkspaceForUser` personal-workspace fallback ([workspace.ts](file:///home/hendra/Documents/projects/personal/postinger/apps/api/src/lib/workspace.ts)).
- **OAuth 2.1**: Not implemented.

### 1.3 Tools, Rate Limiting & Tests
- **Tools**: 7 tools (`list_social_accounts`, `list_posts`, `get_content_calendar`, `get_post_analytics`, `generate_caption`, `create_draft` which inserts a `scheduled` row +365 days, `schedule_post`).
- **Duplication**: `generate_caption` and `create_draft`/`schedule_post` replicate logic from `apps/api/src/routes/ai.ts` and `posts.ts`.
- **Rate Limiting**: Not applied to `/v1/mcp`. Existing `userRateLimit` ([rate-limit.ts](file:///home/hendra/Documents/projects/personal/postinger/apps/api/src/middleware/rate-limit.ts)) is **in-memory per Worker isolate only** (`.ai/context/security.md`) and does not emit `Retry-After`.
- **CORS**: Global CORS in [apps/api/src/index.ts](file:///home/hendra/Documents/projects/personal/postinger/apps/api/src/index.ts#L55) allows `['Content-Type', 'Authorization']`; missing `Mcp-Session-Id`, `MCP-Protocol-Version`, `Last-Event-ID`, and `exposeHeaders`.
- **Tests**: [apps/api/src/routes/mcp.test.ts](file:///home/hendra/Documents/projects/personal/postinger/apps/api/src/routes/mcp.test.ts) has 7 mocked unit tests.

---

## 2. Target Architecture & Security Contracts

### 2.1 Phase 1: Stateless Streamable HTTP, Origin Validation & Tool Contracts
- **Transport Generation**: Stateless Streamable HTTP (`sessionIdGenerator: undefined`) at `/v1/mcp`.
  - **Adapter Decision**: Run a local spike of `@modelcontextprotocol/server@2.4.0` / `@modelcontextprotocol/sdk@1.32.2` only if it does not require cross-workspace `zod` upgrades or break `wrangler dev`/error semantics; otherwise retain `apps/api/src/routes/mcp.ts` as a thin Hono Streamable HTTP adapter.
  - **Supported Revisions**: **`2025-03-26`** and **`2025-06-18`** (preferred).
  - **Unsupported**: Legacy **`2024-11-05` HTTP+SSE** (`GET /sse` + `endpoint` event + `POST /messages`), `2025-11-25`, and unpublished `2026-07-28`.
  - **Mandatory `Origin` Validation & Middleware Ordering**: `mcpOriginValidationMiddleware` is registered at the `app` boundary in `apps/api/src/index.ts` on `/v1/mcp` and `/v1/mcp/*` **before** path-scoped `mcpCorsMiddleware` (and before `mcpRoutes` / `agentTokenAuthMiddleware`), while non-MCP routes retain `globalCorsMiddleware` unchanged. Missing `Origin` is allowed (non-browser clients); malformed or untrusted `Origin` returns `403 Forbidden` across `OPTIONS`, `GET`, `POST`, and `DELETE` before CORS or auth/DB lookup; valid `OPTIONS` preflights are handled by `mcpCorsMiddleware` (`204`) without hitting `agentTokenAuthMiddleware`.
  - **`MCP-Protocol-Version`**: Omitted -> assume `2025-03-26`; unsupported (including `2024-11-05`) -> `400 Bad Request` (`-32600`).
  - **Methods & `Accept`**: `GET`/`DELETE` -> `405` + `Allow: POST, OPTIONS`; `POST` negotiates `application/json` vs `text/event-stream` (single SSE frame) vs `406`; notifications -> `202 Accepted`; malformed JSON -> `400` `-32700`; invalid JSON-RPC/batch arrays -> `400` `-32600`; valid JSON-RPC method errors (`-32601`, `-32602`) -> `200 OK`.
- **Tool Contracts, Shared Helpers & Tenant Isolation**:
  - Extract shared caption-generation (`ai-caption.ts`) and post-creation (`post-creation.ts`) helpers from `ai.ts` and `posts.ts` with full regression parity.
  - Keep `tools/list` stable (all 8 listed entries always returned; scope enforced on `tools/call` with `isError: true`).
  - Introduce **`create_scheduled_post_placeholder`** so its `status: 'scheduled'` (`+365 days`) behavior is explicit, while **retaining `create_draft` as a deprecated backward-compatible alias in Phase 1** (invoking the exact same implementation, schemas, annotations, `draft` scope, and tenant isolation; future removal requires an explicitly approved breaking change and migration path).
  - Omit `outputSchema` in Phase 1; return text content for all versions and `structuredContent` only for `2025-06-18`.
  - Read-filter queries (`get_post_analytics` with foreign `accountId`/`postId`) return a `200` empty aggregate; write tools reject foreign IDs (`isError: true`) before any DB write.

### 2.2 Phase 2: Cross-Isolate Rate Limiting *(Blocker for Public Exposure / OAuth)*
- Replace reliance on per-isolate `userRateLimit` with **Cloudflare WAF Rate Limiting rules** (or Workers Rate Limiting binding) keyed by IP (pre-auth), `client_id` (CIMD/DCR), and `workspace_id:token_id` (post-auth, including `generate_caption` cap), returning `429` + `Retry-After`.

### 2.3 Phases 3–4: OAuth 2.1, Browser State Machine & CIMD/DCR *(Design-Only / Security-Gated)*
- **Canonical Discovery (RFC 9728 & RFC 8414)**: `API_PUBLIC_URL`-derived `resource` (`https://api.postinger.id/v1/mcp` in prod), `/.well-known/oauth-protected-resource` + `/.well-known/oauth-protected-resource/v1/mcp`, `/.well-known/oauth-authorization-server`, and `WWW-Authenticate: Bearer resource_metadata="..."`.
- **Browser/Session State Machine**:
  - `GET /oauth/authorize` sets a short-lived `HttpOnly; Secure; SameSite=Lax` signed authorization-session cookie binding `state`, `client_id`, `redirect_uri`, `code_challenge` (`S256` only), `resource`, `scope`, and CSRF nonce.
  - `POST /oauth/authorize/decision` requires Supabase JWT + signed auth-session cookie + CSRF nonce + active `workspace_members` for the single chosen workspace, atomically consumes the auth session, and mints a 120s single-use code.
  - `POST /oauth/token` atomically redeems code, verifies PKCE `S256` + `client_id` + `redirect_uri` + `resource`, rotates refresh tokens within `token_family_id`, and revokes the entire family on reuse.
  - `POST /oauth/revoke` (RFC 7009) + per-request `workspace_members.status = 'active'` check.
- **CIMD SSRF & DNS Rebinding Egress**:
  - Requires a Workers egress mechanism that prevents TOCTOU DNS rebinding between DNS validation and TCP connect, alongside `https:`-only, IP blocks, ≤2 manual redirects, 32 KB cap, 3s timeout, and 15-min cache.
- **Database & RLS**:
  - `oauth_clients`, `oauth_authorization_codes`, `oauth_tokens` with indexes, expiry cleanup, `service_role`-only secret hashes, user revocation view/RPC, `packages/db/src/types.ts` update, and `bun run validate:migrations`.

### 2.4 Phase 5: Isolated Staging & Tigris Prefix *(Approval-Gated)*
- Live staging tests are **read-only by default** in a disposable workspace with zero production-connected social accounts. Mutating tests remain **blocked** until isolated Tigris object prefixes (`staging-test/<workspace_id>/`), cleanup proof, and human approval are provided.
