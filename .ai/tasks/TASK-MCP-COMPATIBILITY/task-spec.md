# Task Specification: TASK-MCP-COMPATIBILITY — MCP Client Compatibility Audit & Improvements

- **Author**: Antigravity (Architect / Planner)
- **Status**: READY_FOR_REVIEW
- **Affected Workspaces**: `@jadwaloka/api`, `@jadwaloka/shared`, `@jadwaloka/db` *(Phase 3+ OAuth only)*, `@jadwaloka/app` *(Phase 4+ OAuth only)*, `docs/` *(Phase 5+ only)*
- **Requires Plan Review**: Yes

## 1. Problem & Requirements

Jadwaloka currently exposes a remote MCP server at `POST /v1/mcp` (`apps/api/src/routes/mcp.ts`) using a custom JSON-RPC 2.0 handler authenticated via static workspace-scoped Bearer tokens (`pst_*` via `agentTokenAuthMiddleware`).

The goal is to audit the existing MCP server against the Model Context Protocol (MCP) specification and 8 target AI assistant / agent platforms (9 official modes; third-party Grok bots out of scope), then execute a **phased, security-gated** improvement plan:
- **Phase 1 (OpenCode-Ready)**: Bounded, objectively testable Streamable HTTP (`2025-03-26`, `2025-06-18`) + mandatory `Origin` validation (ordered before CORS) + static-token + tool-contract (`create_scheduled_post_placeholder` with deprecated `create_draft` alias) + tenant-isolation milestone (`@jadwaloka/api` only; legacy `2024-11-05` HTTP+SSE excluded; no OAuth, no migrations, no production deployment, no production-mutating tests).
- **Phase 2–5 (Blocked / Approval-Gated)**: Cross-isolate rate limiting, OAuth 2.1 AS + DB migrations + CIMD/DCR, and isolated staging/production rollout.

### Verified Current Behavior

- **Endpoint**: `POST /v1/mcp` in `apps/api/src/routes/mcp.ts` (mounted in `apps/api/src/index.ts#L73`).
- **SDK**: None (`@modelcontextprotocol/sdk` and `@modelcontextprotocol/server` are not installed in `apps/api/package.json`); custom JSON-RPC 2.0 handler.
- **Protocol Version**: Hardcoded `2024-11-05` in `initialize` response; `MCP-Protocol-Version` header is not read or validated.
- **Origin Validation**: None on `/v1/mcp`; global `cors(...)` in `apps/api/src/index.ts#L39-L58` only controls CORS headers and returns `''` (does not reject disallowed `Origin` with `403`).
- **HTTP Methods**: Only `POST /v1/mcp` is registered (`GET` and `DELETE` fall through to Hono's 404 handler).
- **Content Negotiation**: Always returns `application/json` (or `204` for notifications); does not handle `Accept: text/event-stream` or Streamable HTTP SSE framing.
- **Authentication**: `agentTokenAuthMiddleware` requires `Authorization: Bearer pst_<32+ base64url>` on all requests. No OAuth 2.1, no RFC 9728 Protected Resource Metadata, and no `WWW-Authenticate` header on `401` responses.
- **Tools**: 7 tools (`list_social_accounts`, `list_posts`, `get_content_calendar`, `get_post_analytics`, `generate_caption`, `create_draft` which inserts a `scheduled` row +365 days, `schedule_post`) with scope checks (`read`, `draft`, `schedule`) enforced inside `handleToolCall`.
- **Rate Limiting**: Not applied to `/v1/mcp`. Existing `userRateLimit` (`apps/api/src/middleware/rate-limit.ts`) is in-memory per Worker isolate only.
- **Tests**: `apps/api/src/routes/mcp.test.ts` has 7 unit tests with mocked Supabase.

## 2. Scope

### In Scope (Phase 1 — OpenCode Handoff)
- Stateless Streamable HTTP transport (`2025-03-26`, `2025-06-18` only; legacy `2024-11-05` HTTP+SSE explicitly unsupported) using verified SDK or deterministic Hono adapter fallback.
- Mandatory server-side `Origin` validation (DNS-rebinding protection) on `/v1/mcp`.
- Preservation and full regression testing of static `pst_*` Bearer tokens.
- Shared helper extraction from `apps/api/src/routes/ai.ts` and `posts.ts` (with regression parity), introducing `create_scheduled_post_placeholder` while retaining `create_draft` as a deprecated backward-compatible alias, strict schemas/annotations for all listed tools, `outputSchema` omitted / `structuredContent` gated on `2025-06-18`, and consistent tenant-isolation negative tests.
- Local `wrangler dev` + `vitest` verification with mocked providers only.

### In Scope (Later Security-Gated Phases)
- Cross-isolate rate limiting (Phase 2).
- Dual authentication with OAuth 2.1 + PKCE `S256` + RFC 9728 / RFC 8414 + CIMD/DCR + DB migration (Phases 3–4).
- Isolated staging read-only smoke verification and client docs (Phase 5).

### Out of Scope
- Modifying application source code or migrations during this planning phase.
- Legacy `2024-11-05` HTTP+SSE two-endpoint transport (`GET /sse` + `endpoint` event + `POST /messages`) in Phase 1.
- OAuth, DB migrations, CIMD/DCR, production deployment, or production-mutating tests in Phase 1.
- Third-party unofficial Grok bots.
- Removing backward compatibility for existing static `pst_*` Bearer tokens.

## 3. Technical Design (Summary)

Details are specified in:
- [phase-1-handoff.md](file:///home/hendra/Documents/projects/personal/jadwaloka/.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-handoff.md)
- [implementation-plan.md](file:///home/hendra/Documents/projects/personal/jadwaloka/.ai/tasks/TASK-MCP-COMPATIBILITY/implementation-plan.md)
- [architecture-assessment.md](file:///home/hendra/Documents/projects/personal/jadwaloka/.ai/tasks/TASK-MCP-COMPATIBILITY/architecture-assessment.md)
- [gap-analysis.md](file:///home/hendra/Documents/projects/personal/jadwaloka/.ai/tasks/TASK-MCP-COMPATIBILITY/gap-analysis.md)
- [compatibility-matrix.md](file:///home/hendra/Documents/projects/personal/jadwaloka/.ai/tasks/TASK-MCP-COMPATIBILITY/compatibility-matrix.md)

## 4. Acceptance Criteria & Verification

1. [ ] **Phase 1 (OpenCode-Ready)**: All criteria in [phase-1-handoff.md](file:///home/hendra/Documents/projects/personal/jadwaloka/.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-handoff.md) and [implementation-plan.md](file:///home/hendra/Documents/projects/personal/jadwaloka/.ai/tasks/TASK-MCP-COMPATIBILITY/implementation-plan.md) Phase 1 pass (`bun run test -w @jadwaloka/api`, `bun run test`, `bun run typecheck`, `bun run build`, `wrangler dev` smoke check).
2. [ ] **Phases 2–5 (Security & Human Approval Gated)**: Cross-isolate rate limiting, OAuth 2.1 AS + migrations (`bun run validate:migrations`), isolated staging verification, and production rollout remain blocked pending separate security review and human approval.
