# Final Remediation Report: TASK-MCP-COMPATIBILITY (Phase 1)

- **Source Review**: [phase-1-final-review.md](file:///home/hendra/Documents/projects/personal/postinger/.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-final-review.md) (Codex Principal Engineer Review — `NOT APPROVED`, preserved untouched)
- **Date**: `2026-12-06`
- **Scope**: Planning and specification remediation only. Zero application source, migration, dependency, runtime-configuration, or deployment changes were made.

---

## 1. Final Codex Blockers & Resolutions

| Severity | Blocker | Resolution | Updated Deliverables |
| :--- | :--- | :--- | :--- |
| **P0** | `2024-11-05` conflated into single Streamable HTTP contract | Separated transport generations: Phase 1 supports **Streamable HTTP (`2025-03-26`, `2025-06-18`) only** at `/v1/mcp`. Legacy **`2024-11-05` HTTP+SSE** (`GET /sse` + `endpoint` event + `POST /messages`) is explicitly marked **unsupported / excluded** (`initialize` counter-offers `2025-06-18`; `MCP-Protocol-Version: 2024-11-05` returns `400`). | `phase-1-handoff.md` (§1, §4.1, §5), `implementation-plan.md` (§1.2), `compatibility-matrix.md` (§1) |
| **P0** | Mandatory `Origin` validation absent | Added `mcpOriginValidationMiddleware` on `/v1/mcp` **before** `agentTokenAuthMiddleware` across `OPTIONS`, `GET`, `POST`, `DELETE`. Missing `Origin` is allowed (non-browser CLI/server clients); malformed or untrusted `Origin` (including non-loopback `http://` and `*.localhost`) is rejected with `403 Forbidden` before auth/MCP execution. Exact automated tests specified. | `phase-1-handoff.md` (§4.2, §5.1), `implementation-plan.md` (§1.2), `architecture-assessment.md` (§2.1) |
| **High** | Protocol requirements and implementation choices not separated | Added explicit classification table in `phase-1-handoff.md` (§4.1) separating **Normative**, **Implementation Choice**, and **Unsupported** behaviors. Decided `200 OK` for syntactically valid JSON-RPC method errors (`-32601`, `-32602`) vs `400` for malformed HTTP/envelope errors (`-32700`, `-32600`); documented stateless `tools/list`-before-`initialize` acceptance and `initialize` counter-offer semantics; added compliant combined `Accept: application/json, text/event-stream` test. | `phase-1-handoff.md` (§4.1, §5.2), `implementation-plan.md` (§1.2), `gap-analysis.md` (§1) |
| **High** | Tenant-negative acceptance misaligned with `analytics.ts` | Inspected `apps/api/src/routes/analytics.ts`, `mcp.ts`, `posts.ts`, and `workspace.ts`. Defined consistent invariants: (a) read-filter queries (`get_post_analytics` foreign `accountId`/`postId`) predicate on `workspace_id` and return `200` empty aggregate (matching `/v1/analytics/overview`); (b) write tools reject foreign `targetAccountIds`/`mediaAssetIds`/`postId` with `isError: true` and zero DB writes; (c) `x-workspace-id` is ignored. | `phase-1-handoff.md` (§4.5, §5.5), `implementation-plan.md` (§1.5), `architecture-assessment.md` (§2.1) |
| **High** | `create_draft` is a scheduled post, not a draft | Renamed `create_draft` to **`create_scheduled_post_placeholder`** (preserving `requiredScope: 'draft'` for existing `pst_*` tokens). Documented `status: 'scheduled'` (`+365 days`) DB persistence and `claim_due_targets` cron behavior; deferred true `draft` status to a future approved DB migration. Added `additionalProperties: false` on nested `platformOptions` sub-schemas. | `phase-1-handoff.md` (§4.4, §5.4), `implementation-plan.md` (§1.4), `gap-analysis.md` (§2) |
| **Medium** | Shared-helper extraction lacked regression parity contract | Added explicit parity requirement: existing `/v1/ai/caption` (`ai.test.ts`) and `/v1/posts` (`posts.test.ts`, `posts-immediate.test.ts`) suites must remain green and behaviorally identical after extracting `ai-caption.ts` and `post-creation.ts`. | `phase-1-handoff.md` (§4.4, §5.4), `implementation-plan.md` (§1.4) |
| **Medium** | CORS preflight test lacked realistic request shape | Added `OPTIONS /v1/mcp` test with `Origin`, `Access-Control-Request-Method: POST`, and all 5 `Access-Control-Request-Headers`, plus `Cache-Control: private, no-store` assertion on authenticated MCP responses. | `phase-1-handoff.md` (§5.2, §5.3), `implementation-plan.md` (Acceptance Criteria) |
| **Evidence** | SDK registry metadata & Workers compatibility unverified | Marked `@modelcontextprotocol/sdk@1.32.2` and `@modelcontextprotocol/server@2.4.0` npm metadata and Workers compatibility as **Unverified** until an implementation spike runs. | `phase-1-handoff.md` (§3), `implementation-plan.md` (§1.1), `architecture-assessment.md` (§1.1) |

---

## 2. Exact Source Files Inspected

- [apps/api/src/index.ts](file:///home/hendra/Documents/projects/personal/postinger/apps/api/src/index.ts) (lines 1–120: global `cors` config, `ALLOWED_ORIGINS`, route mounting)
- [apps/api/src/middleware/agent-token-auth.ts](file:///home/hendra/Documents/projects/personal/postinger/apps/api/src/middleware/agent-token-auth.ts) (lines 1–88: `pst_*` validation, membership/workspace checks, `Cache-Control: private, no-store`)
- [apps/api/src/routes/mcp.ts](file:///home/hendra/Documents/projects/personal/postinger/apps/api/src/routes/mcp.ts) (lines 1–590: `TOOLS`, `handleToolCall`, `create_draft`, `schedule_post`, `POST /v1/mcp`)
- [apps/api/src/routes/mcp.test.ts](file:///home/hendra/Documents/projects/personal/postinger/apps/api/src/routes/mcp.test.ts) (lines 1–138: existing 7 mocked tests)
- [apps/api/src/routes/analytics.ts](file:///home/hendra/Documents/projects/personal/postinger/apps/api/src/routes/analytics.ts) (lines 1–62: `/v1/analytics/overview` workspace-scoped empty-aggregate behavior)
- [apps/api/src/routes/posts.ts](file:///home/hendra/Documents/projects/personal/postinger/apps/api/src/routes/posts.ts) (lines 1–373: post creation, media attachment, rollback, immediate publish dispatch)
- [apps/api/src/routes/ai.ts](file:///home/hendra/Documents/projects/personal/postinger/apps/api/src/routes/ai.ts) (lines 1–143: `/v1/ai/caption` Groq request/response handling)
- [apps/api/src/cron/publisher.ts](file:///home/hendra/Documents/projects/personal/postinger/apps/api/src/cron/publisher.ts) (lines 1–100: `runScheduledPublisher` and `claim_due_targets` RPC)
- [apps/api/src/lib/workspace.ts](file:///home/hendra/Documents/projects/personal/postinger/apps/api/src/lib/workspace.ts) (lines 1–94: `resolveWorkspaceForUser` personal-workspace fallback, not used by `agentTokenAuthMiddleware`)
- [apps/api/src/types.ts](file:///home/hendra/Documents/projects/personal/postinger/apps/api/src/types.ts) (lines 1–75: `Env` bindings including `FRONTEND_*_URL`, `API_PUBLIC_URL`, `AgentTokenScope`)
- [packages/shared/src/schemas.ts](file:///home/hendra/Documents/projects/personal/postinger/packages/shared/src/schemas.ts) (lines 70–230: `PlatformOptionsSchema`, `CreatePostSchema`, `mediaRequirementError`)

---

## 3. Protocol Specification References

- **MCP `2024-11-05` HTTP+SSE Transport**: `https://modelcontextprotocol.io/specification/2024-11-05/basic/transports#http-with-sse`
- **MCP `2025-03-26` Streamable HTTP Transport**: `https://modelcontextprotocol.io/specification/2025-03-26/basic/transports#streamable-http`
- **MCP `2025-06-18` Streamable HTTP Transport**: `https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#streamable-http`
- **MCP `2025-06-18` Lifecycle**: `https://modelcontextprotocol.io/specification/2025-06-18/basic/lifecycle`
- **MCP `2025-06-18` Tools**: `https://modelcontextprotocol.io/specification/2025-06-18/server/tools`

---

## 4. Updated Transport Support Matrix

| Transport / Revision | Phase 1 Status | Behavior |
| :--- | :--- | :--- |
| **Streamable HTTP (`2025-06-18`)** | **Supported (Preferred)** | Single `/v1/mcp` endpoint; mandatory `Origin` validation (`403`); `POST` (`application/json` / `text/event-stream` SSE / `406`); `202` notifications; `405` on `GET`/`DELETE`; batching rejected (`400`); `structuredContent` included. |
| **Streamable HTTP (`2025-03-26`)** | **Supported (Fallback)** | Single `/v1/mcp` endpoint; assumed when `MCP-Protocol-Version` is omitted; `structuredContent` omitted; batching rejected (`400` implementation choice). |
| **Legacy HTTP+SSE (`2024-11-05`)** | **Unsupported (Excluded)** | No `GET /sse` + `endpoint` event + `POST /messages`. `initialize` counter-offers `2025-06-18`; `MCP-Protocol-Version: 2024-11-05` returns `400`. |
| **Future (`2025-11-25`, `2026-07-28`)** | **Out of Scope** | `initialize` counter-offers `2025-06-18`; `MCP-Protocol-Version` returns `400`. |

---

## 5. Corrected Tool Semantics

All 7 tools are returned in `tools/list` with `outputSchema` omitted in Phase 1 (`structuredContent` returned only for `2025-06-18`):
1. `list_social_accounts` (`read`, `readOnlyHint: true`, `idempotentHint: true`)
2. `list_posts` (`read`, `integer` `limit` 1..50, `readOnlyHint: true`, `idempotentHint: true`)
3. `get_content_calendar` (`read`, `from`/`to` required, `integer` `limit` 1..100, `readOnlyHint: true`, `idempotentHint: true`)
4. `get_post_analytics` (`read`, workspace-scoped empty aggregate on foreign `accountId`/`postId`, `readOnlyHint: true`, `idempotentHint: true`)
5. `generate_caption` (`draft`, `readOnlyHint: true`, `idempotentHint: false`, `openWorldHint: true` — external Groq LLM call/cost explicitly documented)
6. `create_scheduled_post_placeholder` (`draft`, renamed from `create_draft`, `required: ['caption', 'targetAccountIds']`, explicit `platformOptions` with `additionalProperties: false`, inserts `status: 'scheduled'` `+365 days`, `readOnlyHint: false`)
7. `schedule_post` (`schedule`, `required: ['scheduledAt']`, explicit `platformOptions` with `additionalProperties: false`, schedules existing placeholder by `postId` or creates new scheduled post, `readOnlyHint: false`)

---

## 6. Remaining Risks

- **Legacy-only clients**: Clients that *only* speak `2024-11-05` HTTP+SSE (`GET /sse`) and refuse Streamable HTTP `2025-06-18` will not connect in Phase 1 (explicitly excluded).
- **Scheduled placeholder accumulation**: `create_scheduled_post_placeholder` creates `status: 'scheduled'` rows dated ~1 year in the future; if never rescheduled or cancelled, they would become due after 365 days unless a future migration adds a true `draft` status.
- **SDK compatibility**: `@modelcontextprotocol/sdk` / `@modelcontextprotocol/server` bundling with `zod@^3.23.8` in `wrangler dev` remains unverified; the Hono adapter fallback mitigates this deterministically.
- **Rate limiting & public exposure**: `userRateLimit` is per-isolate only; public exposure and OAuth remain blocked until Phase 2.

---

## 7. Readiness for Independent Codex Review

**YES — Phase 1 is ready for another independent Codex review.** All P0, High, and Medium blockers from [phase-1-final-review.md](file:///home/hendra/Documents/projects/personal/postinger/.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-final-review.md) have been resolved in the planning and handoff specifications without modifying application source, migrations, dependencies, or runtime configuration.
