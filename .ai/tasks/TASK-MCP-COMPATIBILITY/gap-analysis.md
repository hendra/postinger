# Gap Analysis: Jadwaloka MCP Server

This document maps verified gaps in the current Jadwaloka MCP implementation (`apps/api/src/routes/mcp.ts`, `apps/api/src/middleware/agent-token-auth.ts`, `apps/api/src/index.ts`, `apps/api/src/routes/mcp.test.ts`) against the MCP `2025-03-26` / `2025-06-18` Streamable HTTP specifications and target clients.

## 1. Protocol, Origin & Transport Gaps (Addressed in Phase 1)

| Area | Current State | Required State (Phase 1) | Priority |
| :--- | :--- | :--- | :--- |
| **MCP SDK / Transport** | Custom JSON-RPC 2.0 `POST` handler; no MCP SDK in `apps/api/package.json` (`zod@^3.23.8`) | Local spike of `@modelcontextprotocol/server@2.4.0` / `@modelcontextprotocol/sdk@1.32.2` OR deterministic Hono Streamable HTTP adapter fallback | **P0 (Phase 1)** |
| **Transport Generation & Version Negotiation** | Hardcodes `'2024-11-05'` in `initialize`; ignores `params.protocolVersion` and `MCP-Protocol-Version` | Streamable HTTP only (`2025-03-26`, `2025-06-18`); legacy `2024-11-05` HTTP+SSE excluded; `MCP-Protocol-Version` omitted -> `2025-03-26`, unsupported (including `2024-11-05`) -> `400` `-32600` | **P0 (Phase 1)** |
| **Mandatory `Origin` Validation** | No server-side `Origin` rejection; `cors(...)` returns `''` instead of `403` | `mcpOriginValidationMiddleware` at `app` boundary on `/v1/mcp` **before** path-scoped `mcpCorsMiddleware` and `agentTokenAuthMiddleware`: missing `Origin` allowed; malformed/untrusted `Origin` -> `403 Forbidden` across `OPTIONS`, `GET`, `POST`, `DELETE` before CORS/auth | **P0 (Phase 1)** |
| **`GET` and `DELETE` on `/v1/mcp`** | Fall through to Hono `404` JSON | Authenticated `GET`/`DELETE` -> `405 Method Not Allowed` with `Allow: POST, OPTIONS` | **P0 (Phase 1)** |
| **`Accept` Header & SSE Framing** | Always returns `application/json`; `204` for notifications | Accept compliant `application/json, text/event-stream` and permissive JSON-only/missing; SSE framing on `text/event-stream`; `406` on incompatible; `202 Accepted` for notifications | **P0 (Phase 1)** |
| **JSON-RPC Batching & Error Status Mapping** | Array payloads and unknown methods return `400` | Malformed JSON (`400` `-32700`); invalid JSON-RPC/batch arrays (`400` `-32600`); valid JSON-RPC method errors (`-32601`, `-32602`) -> `200 OK` | **P1 (Phase 1)** |
| **CORS Headers** | `allowHeaders: ['Content-Type', 'Authorization']`; no `exposeHeaders` | Allow `Mcp-Session-Id`, `MCP-Protocol-Version`, `Last-Event-ID`; expose `Mcp-Session-Id` | **P1 (Phase 1)** |

## 2. Tool Schema, Shared Helpers & Tenant Isolation Gaps (Addressed in Phase 1)

| Area | Current State | Required State (Phase 1) | Priority |
| :--- | :--- | :--- | :--- |
| **Business Logic Duplication** | `mcp.ts` duplicates caption generation (`ai.ts`) and post creation (`posts.ts`) | Extract shared helpers (`ai-caption.ts`, `post-creation.ts`) with full regression parity on `/v1/ai/caption` and `/v1/posts` | **P1 (Phase 1)** |
| **`create_draft` Misleading Semantics** | Named `create_draft` with `required: ['caption']`, but inserts `status: 'scheduled'` (+365 days) and requires `targetAccountIds` | Introduce `create_scheduled_post_placeholder` and retain `create_draft` as a deprecated backward-compatible alias in Phase 1 (shared implementation, schemas, annotations, `draft` scope); align `required: ['caption', 'targetAccountIds']`, document scheduled-placeholder & cron behavior | **P0 (Phase 1)** |
| **`platformOptions` Schema** | `{ type: 'object' }` with no `properties` | Define explicit optional sub-schemas matching `PlatformOptionsSchema` with `additionalProperties: false` | **P1 (Phase 1)** |
| **`limit` Schema Type** | `type: 'number'` in `list_posts` and `get_content_calendar` | Use `type: 'integer'` | **P1 (Phase 1)** |
| **`structuredContent` vs `outputSchema`** | Returns `structuredContent` while claiming `2024-11-05` and omitting `outputSchema` | Omit `outputSchema` in Phase 1; return text content for all versions and `structuredContent` only for `2025-06-18` | **P1 (Phase 1)** |
| **Tool Annotations** | None | Accurate `annotations` (`openWorldHint: true` on `generate_caption`; `readOnlyHint: false` on `create_scheduled_post_placeholder`, `schedule_post`) | **P1 (Phase 1)** |
| **Tenant & Auth Test Matrix** | 7 mocked unit tests; no cross-workspace ID or `x-workspace-id` override tests | Full `pst_*` regression + `get_post_analytics` empty aggregate on foreign filters + write-tool rejection with zero DB writes + `x-workspace-id` ignore tests | **P0 (Phase 1)** |

## 3. Rate Limiting, OAuth 2.1 & Staging Isolation Gaps (Blocked / Later Phases)

| Area | Current State | Required State | Priority |
| :--- | :--- | :--- | :--- |
| **Cross-Isolate Rate Limiting** | `userRateLimit` is in-memory per isolate only; no `Retry-After` | Configure Cloudflare WAF / Workers Rate Limiting binding with `429` + `Retry-After` before public exposure or OAuth | **P0 (Phase 2 Blocker)** |
| **OAuth 2.1 AS, Discovery & CIMD/DCR** | Missing | RFC 9728/8414 metadata, signed-cookie CSRF/state machine, PKCE `S256`, atomic codes, refresh rotation, SSRF-hardened CIMD + bounded DCR | **P0 (Phases 3–4, Security-Gated)** |
| **OAuth Schema, RLS & Types** | No OAuth tables | Migration (`oauth_clients`, `oauth_authorization_codes`, `oauth_tokens`), indexes, cleanup, RLS, `packages/db/src/types.ts` | **P0 (Phase 3, Security-Gated)** |
| **Isolated Staging & Tigris Prefix** | Staging shares production Supabase & Tigris bucket | Read-only tests in disposable workspace; mutating tests blocked until isolated Tigris prefix + cleanup proof + human approval | **P0 (Phase 5 Blocker)** |
