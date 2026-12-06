# Implementation Plan: MCP Client Compatibility Improvements

This plan separates a bounded, objectively testable **Phase 1 (Streamable HTTP, Origin Validation, Static-Token, Tool Contracts & Tenant Isolation)** milestone from higher-risk **Cross-Isolate Rate Limiting**, **OAuth 2.1 Authorization Server**, and **Isolated Live Client Verification** milestones.

> **Release Gate Rule**:
> - **Phase 1** is scoped strictly to local/CI Vitest + `wrangler dev` verification with mocked providers and static `pst_*` tokens. It **excludes** legacy `2024-11-05` HTTP+SSE, OAuth, database migrations, CIMD/DCR, production deployment, and production-mutating tests.
> - **Public exposure / Production rollout** of `/v1/mcp` updates and **OAuth 2.1 (Phases 3–5)** are **blocked** until cross-isolate rate limiting (Phase 2) and a separate security review + human approval gate are passed.

---

## Phase 1: Stateless Streamable HTTP, Origin Validation, Static-Token Preservation, Tool Contracts & Tenant Isolation

Detailed OpenCode execution contract: [phase-1-handoff.md](file:///home/hendra/Documents/projects/personal/postinger/.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-handoff.md).

### 1.1 SDK Verification & Hono Adapter Decision
- **Evidence Ledger**:
  - *Verified from repo*: `apps/api/package.json` has **no** MCP SDK installed and currently pins `zod: ^3.23.8`.
  - *Unverified*: `@modelcontextprotocol/sdk@1.32.2` and `@modelcontextprotocol/server@2.4.0` registry metadata and compatibility with `apps/api`'s `zod@^3.23.8` under `wrangler dev` (`nodejs_compat`) and `vitest` are not verified in this environment.
- **Implementation Rule**:
  - OpenCode may run a bounded local spike in `apps/api` to test whether `@modelcontextprotocol/server@2.4.0` or `@modelcontextprotocol/sdk@1.32.2` bundles cleanly under `wrangler dev` and `vitest` without breaking `zod@^3.23.8` or altering HTTP error semantics.
  - **Deterministic Fallback (Default Safe Path)**: If the SDK introduces `zod` version conflicts, Worker bundling issues, or alters required HTTP status/error semantics, **retain the Hono route (`apps/api/src/routes/mcp.ts`)** and implement the exact Streamable HTTP conformance contract below directly.

### 1.2 Protocol Generations, Streamable HTTP & Origin Validation (`apps/api/src/routes/mcp.ts`, `apps/api/src/index.ts`)
- **Transport Generation Separation**:
  - **Supported in Phase 1**: **Streamable HTTP** (`2025-03-26`, `2025-06-18`; preferred: `'2025-06-18'`) at `/v1/mcp`.
  - **Unsupported / Excluded in Phase 1**: Legacy **`2024-11-05` HTTP+SSE** two-endpoint transport (`GET /sse` + `endpoint` event + `POST /messages`).
  - `2025-11-25` and unpublished `2026-07-28` are **out of scope** for Phase 1.
- **Mandatory `Origin` Validation & Middleware Ordering (Normative MCP Requirement — DNS Rebinding Protection)**:
  - Registered at the `app` boundary in `apps/api/src/index.ts` on `/v1/mcp` and `/v1/mcp/*` **before** CORS middleware (so Hono `cors()` cannot terminate `OPTIONS` preflight before Origin validation) and **before** `agentTokenAuthMiddleware`.
  - Covers `OPTIONS`, `GET`, `POST`, and `DELETE`.
  - Missing `Origin` (non-browser CLI/server clients) -> allowed.
  - Present `Origin` -> must parse as exact `url.origin`, allow only `https:` (or `http:` for explicit loopback `localhost`, `127.0.0.1`, `[::1]`), and match `ALLOWED_ORIGINS`, configured `FRONTEND_*_URL` / `API_PUBLIC_URL`, or loopback. Malformed or untrusted `Origin` -> HTTP `403 Forbidden` (no CORS headers, no auth/DB lookup, no MCP execution).
- **`initialize` Negotiation & Stateless Lifecycle**:
  - Echo `params.protocolVersion` if in `['2025-03-26', '2025-06-18']`; otherwise counter-offer `'2025-06-18'` (`200 OK`, client decides whether to continue).
  - Stateless Worker choice: server does not track per-client initialization state across requests; `tools/list` / `tools/call` without prior `initialize` are accepted (`200 OK`) when valid.
- **`MCP-Protocol-Version` Header (Post-Init)**:
  - Omitted -> treat as `'2025-03-26'` (normative `2025-06-18` fallback).
  - Present and not in `['2025-03-26', '2025-06-18']` (including `'2024-11-05'`) -> HTTP `400`, `-32600`.
- **HTTP Methods & `Accept` Negotiation**:
  - `GET /v1/mcp` and `DELETE /v1/mcp` (authenticated) -> `405 Method Not Allowed`, `Allow: POST, OPTIONS`.
  - `POST /v1/mcp` `Accept`: supports normative `application/json, text/event-stream`, and permissively accepts `application/json`-only, `*/*`, `application/*`, or missing `Accept`; returns SSE (`event: message\ndata: ...\n\n`) when `text/event-stream` is preferred; returns `406` for incompatible `Accept` (e.g. `text/plain`).
- **Notifications, Envelope Errors & Method Errors**:
  - Notifications (`id === undefined`) -> HTTP `202 Accepted`, empty body.
  - Malformed JSON -> HTTP `400`, `-32700`. Invalid JSON-RPC envelope or batch array (`[...]`) -> HTTP `400`, `-32600`.
  - Syntactically valid JSON-RPC with unknown method (`-32601`) or `tools/call` missing `params.name` (`-32602`) -> HTTP `200 OK` with JSON-RPC error object (implementation choice distinguishing transport framing errors from method-level errors).
- **CORS (`apps/api/src/index.ts`)**:
  - Path-scoped `mcpCorsMiddleware` on `/v1/mcp` (and `/v1/mcp/*`) executed **after** `mcpOriginValidationMiddleware`, with `allowHeaders: ['Content-Type', 'Authorization', 'Mcp-Session-Id', 'MCP-Protocol-Version', 'Last-Event-ID']`, `exposeHeaders: ['Mcp-Session-Id']`, `allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS']`. Non-MCP routes continue using `globalCorsMiddleware` unchanged.

### 1.3 Existing Static-Token Authentication (`pst_*`)
- Preserve `agentTokenAuthMiddleware` (`apps/api/src/middleware/agent-token-auth.ts`) unchanged, including `Cache-Control: private, no-store`.
- Do **not** introduce OAuth, RFC 9728 metadata, or `WWW-Authenticate` changes in Phase 1.

### 1.4 Shared Helpers, Tool Contracts & Backward-Compatible `create_draft` Alias
- **Shared Helpers**: Extract `apps/api/src/lib/ai-caption.ts` (from `ai.ts`) and `apps/api/src/lib/post-creation.ts` (from `posts.ts`) so `mcp.ts` is a thin protocol adapter. Existing `/v1/ai/caption` and `/v1/posts` tests must remain 100% green and behaviorally identical.
- **Output Decision**: Omit `outputSchema` in `tools/list` in Phase 1. Return `{ content: [{ type: 'text', text: JSON.stringify(result) }] }` for all versions, and include `structuredContent: result` **only** when effective version is `'2025-06-18'`.
- **Backward-Compatible Tool Naming**: Introduce **`create_scheduled_post_placeholder`** to reflect its actual `status: 'scheduled'` (`+365 days`) DB persistence without a migration, and **retain `create_draft` as a deprecated backward-compatible alias in Phase 1** (both exposed in `tools/list`, invoking the exact same underlying implementation, schemas, annotations, `draft` scope, and tenant isolation). True non-publishable `draft` status requires a future approved DB migration; any future removal of `create_draft` requires an explicitly approved breaking change and a documented migration path.
- **Schemas & Annotations**: Stable `tools/list` (all 8 listed entries always returned; scope enforced on `tools/call` with `isError: true`); `integer` `limit` on `list_posts` and `get_content_calendar`; explicit `platformOptions` sub-schemas with `additionalProperties: false`; `openWorldHint: true` on `generate_caption` (noting external LLM call/cost).

### 1.5 Tenant Isolation & Rate-Limiting Decision
- **Tenant Isolation**: Every query scopes by `workspace.id` from `agentTokenAuthMiddleware`; `x-workspace-id` is ignored. Read-filter queries (`get_post_analytics` with foreign `accountId`/`postId`) return a `200` empty aggregate (matching `/v1/analytics/overview`); write tools (`create_scheduled_post_placeholder`, `schedule_post`) reject foreign `targetAccountIds`/`mediaAssetIds`/`postId` with `isError: true` before any DB write.
- **Rate-Limiting Decision**: `userRateLimit` is in-memory per Worker isolate only and omits `Retry-After`. Public/OAuth exposure remains **blocked** until Phase 2 configures cross-isolate rate limiting.

### Phase 1 Acceptance Criteria
- [ ] `apps/api/src/routes/mcp.ts` boots under `wrangler dev` and passes all `vitest` tests (`bun run test -w @postinger/api`, `bun run typecheck`, `bun run build`), with existing `ai.test.ts`, `posts.test.ts`, `posts-immediate.test.ts` green.
- [ ] `Origin` validation & middleware-order tests pass (missing allowed, allowlisted allowed, disallowed/malformed/rebinding `403` across `OPTIONS`/`GET`/`POST`/`DELETE` before CORS and before `agentTokenAuthMiddleware` DB lookup, legitimate `OPTIONS` preflight `204` without auth, non-MCP CORS unchanged).
- [ ] Streamable HTTP (`2025-03-26`, `2025-06-18`) conformance tests pass (`initialize` echo & counter-offer for `2024-11-05`/`2099-01-01`, stateless `tools/list` without `initialize`, `MCP-Protocol-Version` omitted/valid/`400` on `2024-11-05`, `Accept` combined/SSE/`406`, `GET`/`DELETE` `405` + `Allow: POST, OPTIONS`, `202` notifications, `-32700`/`-32600` `400`, `-32601`/`-32602` `200`, realistic CORS preflight).
- [ ] Static `pst_*` regression tests pass + `Cache-Control: private, no-store`.
- [ ] All 8 listed tools (including `create_scheduled_post_placeholder` and deprecated `create_draft` alias with full parity) pass positive, invalid-input, scope-error (`isError: true`), and mocked-provider tests.
- [ ] Tenant-isolation negative tests pass: `get_post_analytics` foreign filters return empty aggregate; foreign write IDs rejected with zero DB writes; `x-workspace-id` ignored.
- [ ] Zero OAuth routes, zero DB migrations, zero production-mutating tests added.

---

## Phase 2: Cross-Isolate Rate Limiting & Cost Controls (Blocker for Public OAuth / Exposure)

1. **Select Authoritative Cross-Isolate Control**: Configure Cloudflare WAF Rate Limiting rules (and/or Cloudflare Workers Rate Limiting binding) — do **not** rely on in-memory `userRateLimit` alone.
2. **Endpoint Limits & Keys**:
   - Pre-auth discovery/registration (`/.well-known/*`, `/oauth/register`, `/oauth/authorize`, `/oauth/token`): IP-keyed limits, returning `429` with `Retry-After`.
   - CIMD outbound fetches: keyed by `client_id` host + IP + negative cache.
   - Authenticated MCP & LLM: keyed by `workspace_id:token_id`, with strict per-workspace cap on `generate_caption` (e.g., 15 req/min).
3. **Payload Bounds**: Enforce max request body size and URL length at the Hono/Worker boundary.

### Phase 2 Acceptance Criteria
- [ ] Authoritative cross-isolate mechanism (WAF rule / Workers Rate Limiting binding) is selected, documented with exact limits per endpoint, and verified to return `429` with `Retry-After`.

---

## Phase 3: OAuth 2.1 Data Model, RLS & Discovery Metadata *(Security-Gated)*

*(Requires separate security review and human approval after Phases 1–2.)*

1. **Database Migration (`packages/db/supabase/migrations/<NNNN>_mcp_oauth.sql`)**:
   - `oauth_clients`, `oauth_authorization_codes`, `oauth_tokens` with indexes, expiry cleanup, `service_role`-only access to secret hashes, user revocation view/RPC, `packages/db/src/types.ts` update, and `bun run validate:migrations`.
2. **Canonical RFC 9728 & RFC 8414 Metadata (`apps/api`)**:
   - `GET /.well-known/oauth-protected-resource` and `GET /.well-known/oauth-protected-resource/v1/mcp` deriving `resource` from `API_PUBLIC_URL`, `401` `WWW-Authenticate`, and `GET /.well-known/oauth-authorization-server`.

---

## Phase 4: OAuth 2.1 Authorization, Browser State Machine & CIMD/DCR *(Security-Gated)*

1. **Browser/Session State Machine & Cookie Policy (`apps/api` + `apps/app`)**: `GET /oauth/authorize` (`HttpOnly; Secure; SameSite=Lax` signed cookie), `POST /oauth/authorize/decision` (Supabase JWT + CSRF + atomic consume + verbatim `state`), `POST /oauth/token` (atomic code redemption, `S256` PKCE, refresh family rotation), `POST /oauth/revoke`.
2. **CIMD SSRF & DNS Rebinding Egress**: Dedicated Workers egress mechanism preventing TOCTOU DNS rebinding, `https:`-only, IP blocks, ≤2 manual redirects, `32 KB` cap, `3s` timeout, 15-min cache.
3. **DCR Fallback (`POST /oauth/register`, RFC 7591)** & **Unified MCP Auth Middleware** (`pst_*` + `pst_oa_*`).

---

## Phase 5: Isolated Staging Verification, Client Docs & Production Rollout *(Approval-Gated)*

> **Critical Safety Rule (C1)**: Staging shares the production Supabase project and Tigris bucket.
> - **All live staging tests MUST be read-only by default** in a dedicated disposable test workspace with **zero production-connected social accounts**.
> - Any mutating test is **blocked** until an isolated Tigris object prefix (`staging-test/<workspace_id>/`), automated cleanup proof, and **explicit human approval** are in place.
> - Client setup snippets (`docs/mcp-clients.md`) may be published **only** for clients with recorded `live-tested` entries.
> - Production rollout requires `bun run validate:migrations`, `bun run test`, `bun run typecheck`, `bun run build`, and explicit **human approval**.
