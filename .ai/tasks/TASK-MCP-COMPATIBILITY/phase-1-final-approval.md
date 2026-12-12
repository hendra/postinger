# Phase 1 Final Approval Review

- **Task:** `TASK-MCP-COMPATIBILITY`
- **Reviewer:** Codex, Principal Engineer / independent MCP protocol and security review
- **Date:** 2026-12-06
- **Verdict:** **NOT APPROVED**
- **Can OpenCode begin Phase 1?** **No.**

## Executive decision

The remediation correctly removes legacy `2024-11-05` HTTP+SSE from Phase 1, limits the target to Streamable HTTP revisions `2025-03-26` and `2025-06-18`, adds a specific Origin policy, clarifies the scheduled-placeholder behavior, and keeps OAuth, migrations, deployment, public exposure, and mutating live tests out of scope.

Two implementation blockers remain. First, the proposed route-level Origin middleware cannot satisfy the stated `OPTIONS` behavior while the existing application-level CORS middleware remains earlier in the chain and may terminate preflight requests before `/v1/mcp` is reached. This creates a concrete Origin-validation bypass for the required preflight case. Second, renaming `create_draft` removes an existing MCP tool name. Retaining the `draft` scope and `pst_*` token format does not preserve existing clients or calls, and the handoff does not specify an alias, migration, or explicitly approved breaking change.

No application changes were made. No production, migration, deployment, or live-provider tests were run.

## Previous blocker-by-blocker reconciliation

| Previous finding | Assessment |
|---|---|
| `2024-11-05` incorrectly treated as Streamable HTTP | **Resolved in the documents.** The latest handoff explicitly supports only `2025-03-26` and `2025-06-18` Streamable HTTP and excludes the legacy `/sse` + `/messages` transport. The proposed `initialize` counter-offer and header rejection are now separately described. |
| Mandatory Origin validation absent | **Not resolved in an implementation-safe way.** The policy is now specified, but its required `OPTIONS` behavior conflicts with the actual global CORS-first middleware order. See the blocker below. |
| Normative protocol behavior mixed with implementation choices | **Mostly resolved.** The handoff classifies Accept leniency, method-error status, session omission, and batch handling. The claims that Origin validation is normative for both listed revisions should be checked against the exact revision during implementation; the security policy itself is still appropriate. |
| Foreign analytics/read behavior ambiguous | **Resolved at the contract level.** Foreign `accountId`/`postId` filters are defined as workspace-scoped empty aggregates; write ownership failures are defined as `isError` before mutation. The implementation must prove the query predicates and zero-write assertions. |
| `create_draft` misleadingly described as a draft | **Semantics resolved, compatibility unresolved.** The new name accurately describes a `scheduled` row approximately 365 days in the future, and the documents correctly note that `claim_due_targets` will eventually treat it as publishable when due. Existing callers using `create_draft` are not addressed. |
| Shared-helper regression contract insufficient | **Improved but implementation proof remains required.** Existing AI and post suites are named, and behavioral parity is required. The helper extraction must still preserve rollback, media ownership, target insertion, and route-specific response behavior. |
| CORS preflight test unrealistic | **Test shape resolved, execution order unresolved.** The proposed request includes Origin, method, and MCP headers, but the source order means the route-level validator may never see it. |
| SDK/client compatibility claims unverified | **Appropriately bounded.** The latest documents classify SDK metadata and client compatibility as unverified and provide a Hono fallback. No SDK dependency should be selected without the proposed spike. |

## MCP specification and transport assessment

The intended Phase 1 boundary is objectively stated:

- Streamable HTTP only at `/v1/mcp`.
- Supported revisions: `2025-03-26` and `2025-06-18`.
- Legacy `2024-11-05` HTTP+SSE is explicitly unsupported; no `/sse` or `/messages` compatibility is claimed.
- Unsupported `MCP-Protocol-Version` headers return a specified `400` JSON-RPC invalid-request response.
- Initialize body negotiation is described as a counter-offer, not acceptance of an unsupported client version.
- Combined `Accept: application/json, text/event-stream`, JSON-only leniency, SSE framing, notification `202`, batch rejection, and method-error framing are all given test cases and are mostly distinguished as specification requirements versus Jadwaloka policy.

The remaining transport issue is Origin/CORS ordering. The actual application registers global CORS in `apps/api/src/index.ts` before routing `/v1/mcp` (`index.ts:35-59`, `index.ts:73`). The handoff places `mcpOriginValidationMiddleware` inside `mcpRoutes` (`phase-1-handoff.md:89-100`) but requires both:

1. disallowed `OPTIONS /v1/mcp` to return `403` before auth, and
2. allowed `OPTIONS /v1/mcp` to return a successful CORS preflight without a bearer token.

Hono CORS middleware commonly handles `OPTIONS` before route dispatch. Therefore the proposed route middleware is not proven to run for either case. If it short-circuits, an untrusted preflight can receive a CORS response rather than the required `403`; if it calls through, the route auth middleware can reject an otherwise valid preflight with `401`. The plan must choose and specify one coherent ownership model: validate Origin before CORS at the application boundary, or make CORS delegate MCP preflights to a boundary validator while exempting only validated preflights from bearer auth. Add an integration test proving the actual middleware order and that the auth/database lookup is not reached for rejected preflights.

Other transport items are acceptable as explicit policy, subject to implementation tests. A stateless server may omit `Mcp-Session-Id`; `structuredContent` gating must match the selected SDK/adapter behavior; and `405`, `406`, `400`, and `200` mappings must remain documented as policy where they are not directly normative.

## Origin validation assessment

The proposed checks are directionally sound: missing Origin is allowed for non-browser clients; URL syntax, exact origin serialization, schemes, explicit loopback handling, configured origins, malformed values, non-loopback HTTP, arbitrary `*.localhost`, ports, and paths are considered. CORS is correctly described as separate from DNS-rebinding protection.

The middleware placement is not safe as written. The required fix is to make validation occur at a layer that is guaranteed to execute before global CORS can terminate an `OPTIONS` request, while preserving the stated behavior for authenticated `GET`/`POST`/`DELETE` and unauthenticated preflight. The test must assert that a disallowed Origin cannot reach token lookup or MCP execution, including on `OPTIONS`.

## Tool semantics and tenant isolation

The latest contract accurately identifies the existing behavior:

- `create_scheduled_post_placeholder` creates a real `scheduled` post roughly 365 days out; it is not a database draft. The `claim_due_targets` path and future rescheduling risk are documented.
- `draft` remains the required scope for compatibility with existing token scope values, while the tool annotation is mutating and non-read-only.
- Analytics queries use `workspace_id`; a foreign account/post filter produces an empty aggregate rather than cross-workspace data.
- Write tools query target accounts and media with the authenticated workspace and query an existing post with both post ID and workspace ID before updating. The requested tests correctly require zero inserts, updates, or deletes on ownership failure.
- `x-workspace-id` is explicitly ignored.

The unresolved issue is API compatibility. The source currently exposes `create_draft` (`apps/api/src/routes/mcp.ts:90-103, 285-387`). The handoff removes it from `tools/list` and accepts only the new name. This preserves neither old tool calls nor clients that cache the old list. The documents must explicitly choose one of these before implementation: retain a deprecated call alias (and specify whether it is listed), version the breaking change, or obtain approval that Phase 1 intentionally breaks MCP tool-name compatibility. Calling the renamed tool “backward compatible” because its required scope remains `draft` is insufficient.

## Shared helpers and regression tests

The planned `ai-caption.ts` and `post-creation.ts` extraction is architecturally appropriate and the named regression suites are the right minimum gate. The implementation must preserve:

- AI input normalization, provider errors, timeout behavior, response normalization, truncation, and secret-safe errors.
- Post target ownership, media status and object checks, platform-option validation, atomic media attachment, target insertion, rollback, audit behavior, and existing route status/response shapes.

The handoff’s “behaviorally identical” requirement and existing suite names are sufficient as a review target, but no implementation proof exists yet.

## Phase 1 safety boundaries

These boundaries are correctly preserved in the latest documents:

- no OAuth, CIMD, DCR, RFC 9728 metadata, or migrations;
- no production deployment or real social publishing;
- no production-mutating or live-provider integration tests;
- mocked Supabase, Groq fetch, and Tigris checks only;
- existing `pst_*` authentication format and workspace membership checks remain;
- public exposure remains blocked until cross-isolate rate limiting exists;
- scheduled placeholders are disclosed as scheduled rows rather than falsely represented as drafts.

## Remaining blockers by severity

### High — Origin validation can be bypassed or made inconsistent for preflight

Resolve global CORS versus route middleware ordering. Prove that every `/v1/mcp` request, including `OPTIONS`, passes the Origin decision before CORS termination and before authentication/database work. Then test allowed and rejected preflights end to end.

### High — Existing `create_draft` calls have no compatibility path

Specify a deprecated alias, a deliberate versioned break, or an approved compatibility decision. Update the tool-list/call acceptance matrix accordingly. Keep the semantic rename if desired, but do not claim full compatibility without handling the old name.

### Medium — Revision-specific normative claims need final citation during implementation

Keep the security behavior, but verify the exact Origin and lifecycle requirements separately for `2025-03-26` and `2025-06-18`; label any stronger server policy as Jadwaloka policy. This is not independently blocking once the transport contract and tests are corrected.

## Commands and source files inspected

Commands executed:

- `git status --short`
- `rg --files .ai/tasks/TASK-MCP-COMPATIBILITY apps/api/src packages`
- `sed`/`rg`/`nl` reads of the listed task documents and source files
- attempted `agent-lsp blast_radius` on MCP, analytics, posts, and AI routes; the tool did not complete within the session timeout

Source files inspected:

- `apps/api/src/routes/mcp.ts`
- `apps/api/src/routes/mcp.test.ts` (located; existing test inventory reviewed)
- `apps/api/src/routes/analytics.ts`
- `apps/api/src/routes/posts.ts`
- `apps/api/src/routes/ai.ts`
- `apps/api/src/index.ts`
- `apps/api/src/middleware/agent-token-auth.ts`
- `apps/api/src/cron/publisher.ts`
- `packages/shared/src/schemas.ts`

Task documents inspected:

- `review-report.md`
- `reconciliation-review.md`
- `phase-1-final-review.md`
- `final-remediation-report.md`
- `phase-1-handoff.md`
- `implementation-plan.md`
- `task-spec.md`
- `architecture-assessment.md`
- `gap-analysis.md`
- `compatibility-matrix.md`

Verification limitations:

- No application source or configuration was modified.
- No migrations, deployment, live-provider calls, or production-mutating tests were executed.
- The proposed Phase 1 tests do not yet exist in the inspected source, so their results cannot be claimed.
- No final approval can be given from planning claims alone while the CORS/Origin ordering and tool-name compatibility decisions remain unresolved.

## Final decision

**NOT APPROVED. OpenCode must not begin Phase 1 implementation yet.** Re-review after the two High findings are resolved in the handoff and acceptance tests. The rest of the remediation is a materially improved and appropriately bounded basis for implementation.
