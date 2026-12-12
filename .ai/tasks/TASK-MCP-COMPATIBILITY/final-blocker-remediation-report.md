# Final Blocker Remediation Report: TASK-MCP-COMPATIBILITY (Phase 1)

- **Source Review**: [phase-1-final-approval.md](file:///home/hendra/Documents/projects/personal/jadwaloka/.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-final-approval.md) (Codex Principal Engineer Review — `NOT APPROVED`, preserved untouched)
- **Date**: `2026-12-06`
- **Scope**: Planning and specification remediation only. No application source code, database migrations, dependencies, runtime configuration, or production data were modified.

---

## 1. Original Findings & Resolutions

| Severity | Finding from `phase-1-final-approval.md` | Resolution | Updated Documents |
| :--- | :--- | :--- | :--- |
| **High** | **Origin validation can be bypassed or made inconsistent for preflight**: Global `cors(...)` in `apps/api/src/index.ts` runs before `app.route('/v1/mcp', mcpRoutes)` and terminates `OPTIONS` before route-level `mcpOriginValidationMiddleware` can execute. | Moved `mcpOriginValidationMiddleware` to the `app` boundary in `apps/api/src/index.ts` on `/v1/mcp` and `/v1/mcp/*` **before** CORS, and replaced unconditional global `cors` on `/v1/mcp` with path-scoped `mcpCorsMiddleware` (leaving `globalCorsMiddleware` unchanged for all non-MCP routes). | `phase-1-handoff.md` (§4.1, §4.2, §5.1), `implementation-plan.md` (§1.2, Acceptance Criteria), `architecture-assessment.md` (§2.1), `gap-analysis.md` (§1), `task-spec.md` (§1) |
| **High** | **Existing `create_draft` calls have no compatibility path**: Renaming `create_draft` to `create_scheduled_post_placeholder` and removing `create_draft` from `tools/list` breaks existing MCP clients. | Retained `create_draft` as a **deprecated backward-compatible alias** in Phase 1 alongside `create_scheduled_post_placeholder`. Both are exposed in `tools/list`, invoke the exact same underlying implementation, and enforce identical `inputSchema`, `annotations`, `draft` scope, validation, and tenant isolation. Future removal requires an explicitly approved breaking change and documented migration path. | `phase-1-handoff.md` (§1, §4.4, §5.4), `implementation-plan.md` (§1.4, Acceptance Criteria), `architecture-assessment.md` (§2.1), `gap-analysis.md` (§2), `task-spec.md` (§1, §2) |
| **Medium** | **Revision-specific normative claims need final citation during implementation**: Verify exact Origin/lifecycle requirements separately for `2025-03-26` and `2025-06-18` and label stricter server policy as Jadwaloka policy. | Already classified in `phase-1-handoff.md` (§4.1) and remains an implementation-time verification item (non-blocking once transport contract and tests are updated). | `phase-1-handoff.md` (§4.1) |

---

## 2. Exact Proposed Middleware Ordering & Hono Structure Evidence

### Evidence from Current Source
Inspected [apps/api/src/index.ts](file:///home/hendra/Documents/projects/personal/jadwaloka/apps/api/src/index.ts), [apps/api/src/routes/mcp.ts](file:///home/hendra/Documents/projects/personal/jadwaloka/apps/api/src/routes/mcp.ts), [apps/api/src/middleware/agent-token-auth.ts](file:///home/hendra/Documents/projects/personal/jadwaloka/apps/api/src/middleware/agent-token-auth.ts), and [apps/api/src/routes/mcp.test.ts](file:///home/hendra/Documents/projects/personal/jadwaloka/apps/api/src/routes/mcp.test.ts):
1. `apps/api/src/index.ts` registers `app.use('*', logger())` (line 35), then `app.use('*', cors(...))` (lines 37–59), and mounts `app.route('/v1/mcp', mcpRoutes)` later at line 73.
2. Hono's `cors()` middleware (`hono ^4.6.0`) intercepts `OPTIONS` requests and immediately returns `204` without calling `next()`. Therefore, any middleware on `mcpRoutes` (`mcp.ts`) cannot run on `OPTIONS /v1/mcp` if global `cors` runs earlier.
3. `apps/api/src/routes/mcp.ts` registers `mcpRoutes.use('*', agentTokenAuthMiddleware)` (line 10), which queries `workspace_agent_tokens` in Supabase and returns `401` if `Authorization: Bearer pst_*` is absent.
4. `apps/api/src/routes/mcp.test.ts` (line 13) imports `app` directly from `../index` and invokes `app.request('http://localhost/v1/mcp', ..., TEST_ENV)`, which exercises the full `index.ts` middleware chain. Note that `createApp(env)` in `index.ts` currently closes over `env` (lines 44–46), whereas `export const app` (lines 131–157) passes empty/undefined URL strings; reading `c.env` in `mcpOriginValidationMiddleware` and `mcpCorsMiddleware` ensures both `TEST_ENV` in Vitest and `env` in Workers work identically.

### Exact Proposed Middleware Chain in `apps/api/src/index.ts`
1. `app.use('*', logger());` (unchanged)
2. `app.use('/v1/mcp', mcpOriginValidationMiddleware);` and `app.use('/v1/mcp/*', mcpOriginValidationMiddleware);`
   - Executes **before** any CORS middleware on `OPTIONS`, `GET`, `POST`, and `DELETE` for `/v1/mcp`.
   - Missing `Origin`: calls `await next()` (preserves non-browser CLI/server clients).
   - Malformed or untrusted `Origin`: immediately returns `403 Forbidden` (`{ error: 'Forbidden: untrusted Origin' }`) with `Content-Type: application/json`, **no** `Access-Control-Allow-Origin` header, and **no** `next()` call (never reaches CORS, `agentTokenAuthMiddleware`, Supabase token lookup, or `mcpRoutes`).
   - Trusted `Origin`: calls `await next()`.
3. Path-scoped CORS dispatch (`app.use('*', ...)`):
   - If `c.req.path === '/v1/mcp' || c.req.path.startsWith('/v1/mcp/')`: runs `mcpCorsMiddleware` (`allowHeaders: ['Content-Type', 'Authorization', 'Mcp-Session-Id', 'MCP-Protocol-Version', 'Last-Event-ID']`, `exposeHeaders: ['Mcp-Session-Id']`, `allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS']`, `maxAge: 86400`, `origin: (origin, c) => resolveAllowedMcpOrigin(origin, c.env)`).
     - On valid `OPTIONS /v1/mcp` (or missing-`Origin` `OPTIONS /v1/mcp`), `mcpCorsMiddleware` returns `204` with CORS headers and does **not** call `next()`, so `agentTokenAuthMiddleware` is not reached on legitimate preflights.
     - On `GET` / `POST` / `DELETE /v1/mcp`, `mcpCorsMiddleware` attaches CORS headers and calls `next()`.
   - Otherwise: runs existing `globalCorsMiddleware` **unchanged**, preserving identical CORS behavior for all other API routes.
4. `app.route('/v1/mcp', mcpRoutes);` (line 73): `mcpRoutes` runs `agentTokenAuthMiddleware` followed by `POST /`, `GET /`, and `DELETE /` handlers.

---

## 3. Backward-Compatibility Behavior for `create_draft` & `create_scheduled_post_placeholder`

- **Discovery (`tools/list`)**: Both `create_scheduled_post_placeholder` and `create_draft` are exposed in `tools/list` (8 listed entries total). `create_draft` is explicitly marked `[DEPRECATED: use create_scheduled_post_placeholder]` in its description and documents the `+365 days` `status: 'scheduled'` persistence.
- **Shared Implementation**: Both tool names dispatch to the exact same underlying handler backed by `apps/api/src/lib/post-creation.ts`.
- **Consistent Contracts & Security**:
  - Identical `inputSchema`: `required: ['caption', 'targetAccountIds']`, `additionalProperties: false`, explicit `platformOptions` sub-objects matching `PlatformOptionsSchema` with `additionalProperties: false`.
  - Identical `annotations`: `{ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }`.
  - Identical authorization scope: `requiredScope: 'draft'` (`read`-only tokens fail with `isError: true`).
  - Identical tenant isolation: foreign `targetAccountIds` / `mediaAssetIds` rejected with `isError: true` and zero DB writes; `x-workspace-id` ignored.
  - Identical output framing: `outputSchema` omitted; `content: [{ type: 'text', text: JSON.stringify(result) }]` always returned; `structuredContent: result` included only for `2025-06-18`.
- **Deprecation Policy**: `create_draft` is deprecated, **not removed**, in Phase 1. Any future removal requires an explicitly approved breaking change and a documented migration path.

---

## 4. Required Implementation & Regression Tests

Planned in [phase-1-handoff.md](file:///home/hendra/Documents/projects/personal/jadwaloka/.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-handoff.md) (§5) for `apps/api/src/routes/mcp.test.ts` (all mocked, zero live DB/network calls):
1. **Middleware-Order & Origin Tests**:
   - `OPTIONS /v1/mcp` with trusted `Origin` (no `Authorization`) -> `204` with all requested `Access-Control-Allow-*` / `Access-Control-Expose-Headers` and `expect(mockFrom).not.toHaveBeenCalled()`.
   - `OPTIONS /v1/mcp` with missing `Origin` -> `204` and `expect(mockFrom).not.toHaveBeenCalled()`.
   - `OPTIONS`, `GET`, `POST`, `DELETE /v1/mcp` with untrusted `Origin` (`https://evil.example`, `http://169.254.169.254`, `http://app.localhost:3000`, `http://app.jadwaloka.id`) -> `403`, no `Access-Control-Allow-Origin` header, and `expect(mockFrom).not.toHaveBeenCalled()` (proving rejection before CORS and before `agentTokenAuthMiddleware`).
   - `OPTIONS`, `GET`, `POST`, `DELETE /v1/mcp` with malformed `Origin` (`null`, `not-a-url`, `https://app.jadwaloka.id/path`) -> `403`, no `Access-Control-Allow-Origin` header, and `expect(mockFrom).not.toHaveBeenCalled()`.
   - `POST /v1/mcp` with missing `Origin` + valid `pst_*` token -> `200` (non-browser CLI/server compatibility).
   - Non-MCP CORS regression (`OPTIONS /v1/health` with allowed and disallowed `Origin`) -> unchanged `globalCorsMiddleware` behavior.
2. **Tool Compatibility & Parity Tests**:
   - `tools/list` asserts all 8 listed entries, including both `create_scheduled_post_placeholder` and deprecated `create_draft`, with identical `inputSchema` and `annotations` and deprecation text on `create_draft`.
   - Parity tests calling both `create_scheduled_post_placeholder` and `create_draft` verifying equivalent `status: 'scheduled'` (`+365 days`) DB inserts, identical `draft` scope enforcement (`read` token -> `isError: true`), identical input validation, and identical tenant-isolation rejection (`isError: true`, zero DB writes, `x-workspace-id` ignored).
3. **Existing & Full-Suite Regression**:
   - Existing `ai.test.ts`, `posts.test.ts`, `posts-immediate.test.ts`, `bun run test -w @jadwaloka/api`, `bun run test`, `bun run typecheck`, `bun run build`, and local `wrangler dev` smoke check (to be executed by OpenCode during Phase 1 implementation; none of these were run in this planning-only step).

---

## 5. Remaining Risks & Assumptions

- **Implementation & Test Execution Pending**: No source code or test changes have been implemented yet; all runtime behaviors and tests listed above remain to be implemented and verified by OpenCode.
- **Deprecated `create_draft` Lifecycle**: Keeping `create_draft` in `tools/list` preserves compatibility for existing/cached clients, at the cost of listing 8 entries (two aliases for the same operation) until a future approved breaking-change window removes `create_draft`.
- **Scheduled Placeholder Accumulation**: Both `create_scheduled_post_placeholder` and `create_draft` insert `status: 'scheduled'` rows `+365 days` in the future, which will become due for `claim_due_targets` after 365 days unless rescheduled, cancelled, or migrated to a true `draft` status in a future approved DB migration.
- **SDK Compatibility & Rate Limiting**: `@modelcontextprotocol/sdk` / `@modelcontextprotocol/server` bundling with `zod@^3.23.8` remains unverified (mitigated by the deterministic Hono adapter fallback), and public exposure / OAuth remain blocked until Phase 2 cross-isolate rate limiting.

---

## 6. Scope Compliance Confirmation

- **Confirmed**: Zero application source files, database migrations or schemas, package dependencies, runtime configurations, or production data were modified. Existing review reports (`review-report.md`, `reconciliation-review.md`, `phase-1-final-review.md`, `phase-1-final-approval.md`) were not altered.

---

## 7. Recommendation

**YES — Ready for another independent Codex review.** Both remaining High-severity blockers from [phase-1-final-approval.md](file:///home/hendra/Documents/projects/personal/jadwaloka/.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-final-approval.md) (global CORS vs. MCP Origin validation ordering, and backward-compatible `create_draft` aliasing alongside `create_scheduled_post_placeholder`) are resolved in the planning and handoff documents and verified against the actual Hono application structure.
