# Phase 1 Final Independent Review

- **Task**: `TASK-MCP-COMPATIBILITY`
- **Reviewer**: Codex, Principal Engineer / Independent Reviewer
- **Date**: 2026-12-06
- **Review scope**: Revised planning artifacts and current MCP implementation; no application source, migration, dependency, or runtime-configuration changes made.
- **Final verdict**: **NOT APPROVED**
- **Phase 1 readiness**: **Not ready for OpenCode implementation**

## Executive decision

The remediation successfully bounds Phase 1: OAuth, CIMD/DCR, migrations, deployment, public exposure, and live mutating tests are excluded. Static `pst_*` authentication, mocked-provider testing, tenant-scoped queries, and the seven-tool acceptance surface are clearly identified.

The handoff is nevertheless not implementation-safe yet. It claims one Streamable HTTP contract for `2024-11-05`, although that revision defines the legacy two-endpoint HTTP+SSE transport. It also omits the MCP-mandated `Origin` validation requirement and leaves several HTTP error/status rules presented as protocol requirements when they are implementation choices. These are direct transport and security issues, not later OAuth concerns.

OpenCode should not begin Phase 1 until the handoff is corrected as described below and independently re-reviewed.

## Findings

### P0 — 2024-11-05 is incorrectly included in the single Streamable HTTP contract

**References:** [phase-1-handoff.md:64-87](./phase-1-handoff.md), [implementation-plan.md:25-43](./implementation-plan.md), [apps/api/src/routes/mcp.ts:528-590](../../../apps/api/src/routes/mcp.ts); authoritative MCP transport specifications: [2024-11-05 HTTP+SSE](https://modelcontextprotocol.io/specification/2024-11-05/basic/transports#http-with-sse), [2025-06-18 Streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#streamable-http).

The 2024-11-05 specification requires an SSE endpoint and a separate POST endpoint, including an `endpoint` event. The 2025-06-18 specification explicitly says Streamable HTTP replaces that transport and recommends hosting both legacy endpoints alongside the new endpoint for backward compatibility. The handoff instead defines one `/v1/mcp` endpoint, authenticated `GET` returning `405`, and SSE as a response negotiation mode on POST for all three revisions.

This cannot be called support for 2024-11-05. Choose one bounded design before implementation:

1. Support only `2025-03-26` and `2025-06-18` in the Streamable HTTP endpoint; or
2. Add and specify the legacy 2024-11-05 SSE/POST endpoints and their tests.

The test requirement “initialize with 2024-11-05 -> echoes version” is insufficient to establish transport compatibility.

### P0 — Mandatory `Origin` validation is absent from Phase 1

**References:** [phase-1-handoff.md:59-66](./phase-1-handoff.md), [implementation-plan.md:36-45](./implementation-plan.md), [apps/api/src/index.ts:37-58](../../../apps/api/src/index.ts), [apps/api/src/routes/mcp.ts:9-10](../../../apps/api/src/routes/mcp.ts).

The MCP 2025-06-18 Streamable HTTP specification says servers **MUST** validate `Origin` on incoming connections to prevent DNS rebinding. The handoff adds CORS allow/expose headers but does not define an origin allowlist, rejection status, behavior for absent origins, or tests. CORS is not a substitute for server-side origin validation, and static bearer authentication does not remove the DNS-rebinding requirement.

Add an explicit local/staging origin policy and negative tests for an untrusted `Origin`. The policy may be narrow and environment-specific, but it must be owned by the endpoint boundary and documented as a Phase 1 security invariant.

### High — Protocol requirements and implementation choices are not separated

**References:** [phase-1-handoff.md:71-87](./phase-1-handoff.md), [implementation-plan.md:29-43](./implementation-plan.md).

Several rules are reasonable compatibility choices but are not established as MCP requirements:

- The specification requires a client POST `Accept` header listing both `application/json` and `text/event-stream` ([2025-06-18 transport](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#sending-messages-to-the-server), lines 55-62). The handoff permits missing, wildcard, or JSON-only `Accept` and defines custom q-weight behavior. That can be a deliberate server leniency policy, but it must be labeled as such and tests must include the compliant combined header.
- `400` for an unknown method is not established by the cited transport section. A syntactically valid JSON-RPC request with a method-level error must be distinguished from malformed HTTP/JSON-RPC input. If the implementation chooses `400`, record it as a compatibility decision and test client behavior; do not present it as an MCP requirement.
- `400` for tool-call invalid params likewise needs a stated JSON-RPC/SDK mapping. A valid request-level response and a transport rejection are different cases.
- The handoff’s `initialize` fallback for an unsupported body protocol version is compatible with the lifecycle counter-offer model, but it should state that the client decides whether to continue. It is not equivalent to accepting the client’s requested version.

The handoff should include a small table distinguishing normative requirements, permissive compatibility behavior, and Postinger-specific policy for each status, media type, and version case.

### High — Tenant-negative acceptance is not fully aligned with current business behavior

**References:** [phase-1-handoff.md:145-147](./phase-1-handoff.md), [apps/api/src/routes/mcp.ts:218-253](../../../apps/api/src/routes/mcp.ts), [apps/api/src/routes/mcp.ts:314-337](../../../apps/api/src/routes/mcp.ts), [apps/api/src/routes/mcp.ts:395-410](../../../apps/api/src/routes/mcp.ts).

The handoff says foreign `accountId` and `postId` values must be “rejected.” Current analytics queries filter by `workspace_id` and return an empty aggregate for a foreign identifier; they do not perform an ownership check that produces a rejection. That is safe against data disclosure, but it does not satisfy the stated acceptance criterion. The `schedule_post` path does explicitly require a workspace-scoped post, while account/media paths use different behavior.

Define the intended invariant consistently: either “foreign IDs are indistinguishable from not found and return a successful empty result” for read filters, or “identifier-specific requests return an error without mutation.” Then make the tests and all seven tool implementations follow that rule. Do not leave the phrase “rejected” to be interpreted differently by each helper.

### High — `create_draft` is a scheduled post, not a draft, and remains a release-safety risk

**References:** [phase-1-handoff.md:105-114](./phase-1-handoff.md), [implementation-plan.md:61](./implementation-plan.md), [apps/api/src/routes/mcp.ts:285-386](../../../apps/api/src/routes/mcp.ts), [packages/shared/src/schemas.ts:201-224](../../../packages/shared/src/schemas.ts).

The source has no `draft` status. `create_draft` inserts a `scheduled` row dated roughly one year in the future and attaches media/targets. The handoff documents this as a placeholder, but the tool name and acceptance language still describe draft creation. This is a mutating scheduling operation with a future publishing consequence, not a neutral draft operation. A future cron or manual reschedule can make it publishable.

Before implementation, the handoff must either rename/re-scope the contract to the existing scheduled-placeholder behavior and prove the cron/publisher invariant, or explicitly make draft storage a separate approved product/database change. Phase 1 cannot claim complete “all seven tool contracts” while knowingly exposing a misleading mutation.

### Medium — Shared-helper extraction is not sufficient as an acceptance contract

**References:** [phase-1-handoff.md:92-100](./phase-1-handoff.md), [apps/api/src/routes/ai.ts](../../../apps/api/src/routes/ai.ts), [apps/api/src/routes/posts.ts](../../../apps/api/src/routes/posts.ts), [apps/api/src/routes/mcp.ts:256-283](../../../apps/api/src/routes/mcp.ts).

The handoff correctly requires shared caption and post helpers, but it does not define the invariant that the existing HTTP routes must remain behaviorally identical after extraction. In particular, the current MCP caption path duplicates the Groq request and current post paths duplicate validation, media ownership, rollback, and provider-option checks. Add focused regression criteria: existing `/v1/ai/caption` and `/v1/posts` tests must remain green, and MCP must call the same validation/persistence path rather than a semantically similar copy.

### Medium — CORS and preflight acceptance needs a realistic request shape

**References:** [phase-1-handoff.md:59-66,133-135](./phase-1-handoff.md), [apps/api/src/index.ts:37-58](../../../apps/api/src/index.ts).

The requested headers are appropriate for a browser client, but the CORS test must send an `Origin` and `Access-Control-Request-Headers` containing the MCP headers. An arbitrary `OPTIONS /v1/mcp` can be handled by middleware without proving the required allow/expose behavior. The test should also verify that the auth middleware does not incorrectly reject a valid CORS preflight and that `Cache-Control: private, no-store` remains on authenticated MCP responses.

## Protocol assessment

| Area | Assessment | Classification |
|---|---|---|
| Streamable HTTP POST/GET model for 2025-03-26 and 2025-06-18 | Directionally correct; GET may be 405 when the server does not offer an SSE stream | Official-specification-confirmed |
| 2024-11-05 behavior | Incorrectly conflated with Streamable HTTP; legacy HTTP+SSE requires two endpoints | Official-specification-confirmed discrepancy |
| Missing `MCP-Protocol-Version` fallback to 2025-03-26 | Supported by the 2025-06-18 transport specification when no other negotiated version is available | Official-specification-confirmed |
| Unsupported protocol header -> HTTP 400 | Correct requirement for Streamable HTTP | Official-specification-confirmed |
| POST request body is one JSON-RPC message; batch rejection in 2025-06-18 | Correct for the selected revision | Official-specification-confirmed |
| Notification -> 202 with empty body | Correct for accepted POST notifications/responses | Official-specification-confirmed |
| `Accept` q-weight algorithm and JSON-only permissiveness | Reasonable implementation policy, not the cited MCP requirement | Implementation choice |
| Unknown-method HTTP 400 | Not sufficiently supported as an MCP transport requirement | Unverified / must be decided |
| `Mcp-Session-Id` exposure | Optional for a stateless server; do not imply a session is created | Implementation choice |
| CORS headers | Browser integration policy; does not replace origin validation | Repository/design requirement |

The 2025-06-18 lifecycle also requires initialization as the first interaction and requires the client to send `MCP-Protocol-Version` on subsequent HTTP requests. The handoff should state whether the stateless implementation intentionally does not track lifecycle state, and how it handles a client sending `tools/list` before `initialize`. That behavior is currently not an acceptance case.

## Tool contracts and security assessment

- The seven tool names and scope categories match the current route: `list_social_accounts`, `list_posts`, `get_content_calendar`, `get_post_analytics`, `generate_caption`, `create_draft`, and `schedule_post` ([mcp.ts:21-123](../../../apps/api/src/routes/mcp.ts)).
- The handoff correctly identifies the current `number` limits, loose `platformOptions`, and `create_draft` required-field mismatch. It also correctly requires explicit platform option sub-schemas based on `PlatformOptionsSchema` ([schemas.ts:75-127](../../../packages/shared/src/schemas.ts)).
- The handoff’s “matching” requirement must specify whether each nested object is `additionalProperties: false`; the shared Zod schemas for `instagram` and `facebook` are currently empty non-strict objects, while `PlatformOptionsSchema` itself is strict. This is an actual JSON Schema contract decision, not just formatting.
- `generate_caption` is read-only with respect to Postinger records but causes an external LLM request and cost. The annotation can remain `readOnlyHint: true`, but the description and test contract should make the external side effect/cost explicit; `readOnlyHint` must not be interpreted as “free” or “offline.”
- `agentTokenAuthMiddleware` preserves `pst_*` format validation, hash lookup, expiry/revocation checks, active membership, workspace existence, explicit workspace context, and private no-store response caching ([agent-token-auth.ts:7-78](../../../apps/api/src/middleware/agent-token-auth.ts)). The handoff’s requirement to leave it unchanged is compatible with backward compatibility.
- The handoff correctly prevents representing the existing in-memory limiter as cross-isolate protection. Public exposure and OAuth must remain blocked until durable/upstream controls exist.
- The required negative tests cover the most important foreign identifiers and header override. Add assertions that the Supabase query predicates always contain the token workspace and that no write is attempted after any ownership failure.

## Evidence ledger

| Claim | Result | Evidence classification |
|---|---|---|
| Current MCP endpoint is custom POST-only JSON-RPC with hardcoded 2024-11-05 | Confirmed in source | Repository-confirmed: `apps/api/src/routes/mcp.ts:528-590` |
| Current tool count is seven and current schemas have the noted gaps | Confirmed in source | Repository-confirmed: `apps/api/src/routes/mcp.ts:21-123` |
| `pst_*` authentication checks hash, expiry, revocation, active membership, and workspace | Confirmed in source | Repository-confirmed: `apps/api/src/middleware/agent-token-auth.ts:7-78` |
| Shared platform option definitions and integer constraints needed | Confirmed in source; integer constraints are not currently present in MCP JSON Schema | Repository-confirmed: `packages/shared/src/schemas.ts:75-127`; `mcp.ts:38,52` |
| MCP 2024-11-05 is legacy HTTP+SSE and 2025-06-18 is Streamable HTTP | Confirmed against official specifications | Official-specification-confirmed |
| `@modelcontextprotocol/sdk@1.32.2` and `@modelcontextprotocol/server@2.4.0` registry metadata | Not independently confirmed in this review: `npm view` did not complete in the restricted network environment | Unverified; do not claim Workers compatibility |
| Workers compatibility of either SDK | Not demonstrated | Unverified; requires an implementation spike |
| Target client compatibility | No live client tests were run | Unverified / hypothesis only |

## Verification commands executed

All checks were read-only with respect to application behavior; no deployment, migration, live-provider, or production-mutating test was run.

| Command | Result |
|---|---|
| `git status --short` | Existing untracked `.ai/tasks/`, `packages/db/supabase/.temp/`, and `packages/db/supabase/packages/`; no tracked application diff observed before this review. |
| `git worktree list` | One worktree on `main`; no PR/worktree cleanup was applicable. |
| `bun run test -w @postinger/api` | Started with migration validation passed and repository/Turbo cache output showing passing suites, including the existing MCP tests, but no clean final exit was captured before the restricted session was interrupted. This is not evidence that the revised handoff tests exist or pass. |
| `bun --cwd apps/api vitest run src/routes/mcp.test.ts` | **Blocked/failed in this managed read-only environment**: Vitest attempted to create `/tmp/...` and write `apps/api/node_modules/.vite/vitest/results.json` (`EROFS`). No test count was produced. |
| `bun --cwd apps/api run typecheck` | Not executed: command form was rejected by Bun’s workspace CLI; no typecheck result claimed. |
| `git diff --check` | Passed; no whitespace errors in the tracked diff. |
| `npm view @modelcontextprotocol/sdk@1.32.2 ...` and `npm view @modelcontextprotocol/server@2.4.0 ...` | Did not complete in the restricted network environment; registry claims remain unverified here. |

## Required changes before approval

1. Remove 2024-11-05 from the Streamable HTTP support claim, or specify and test the legacy HTTP+SSE compatibility endpoints.
2. Add mandatory `Origin` validation policy and negative tests.
3. Reclassify custom status/media-type behavior and decide the valid-JSON-RPC-error status mapping explicitly.
4. Resolve the foreign read-identifier contract and implement the same rule across analytics, scheduling, account, and media paths.
5. Resolve the `create_draft` product invariant: scheduled placeholder with explicit risk and naming, or a separately approved real draft model.
6. Add lifecycle-order and compliant combined-`Accept` acceptance cases, plus realistic CORS preflight inputs.
7. Treat SDK registry metadata and all Workers/client compatibility claims as unverified until independently reproduced.

## Recommendation

**OpenCode must not begin Phase 1 yet.** After the handoff is amended for the P0/high findings above, a new independent review can approve implementation of the bounded static-token transport/tool milestone. OAuth, migrations, deployment, public exposure, and live mutating tests should remain excluded exactly as the revised handoff states.
