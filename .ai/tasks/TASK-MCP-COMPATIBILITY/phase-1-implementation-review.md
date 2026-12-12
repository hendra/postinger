# Phase 1 Implementation Review

- **Task:** `TASK-MCP-COMPATIBILITY`
- **Reviewer:** Codex, Principal Engineer / MCP protocol and application security review
- **Date:** 2026-12-06
- **Review mode:** Read-only source/test inspection plus safe, local, non-mutating tests and classifier probes
- **Verdict:** **NOT APPROVED**

## Executive decision

The implementation satisfies most of the approved Phase 1 shape: Origin validation is now before MCP CORS and authentication, exact MCP requests are protected, non-MCP global CORS remains in place, the Streamable HTTP handler and eight-tool contract are implemented, and the shared helper extraction passed the focused regression suites.

Phase 1 is not accepted yet because the path classifier is not fail-closed for all explicitly required double-encoded/raw-path cases. The direct classifier result for `/v1/%256dcp` is `none`, although the handoff and implementation report require double-encoded MCP-targeting variants to be classified as ambiguous and rejected. This leaves a raw representation outside the MCP Origin boundary and makes the normalization invariant dependent on the current Hono behavior.

Public exposure must remain blocked. Phase 2 rate limiting and any later OAuth work require human approval after this finding is fixed and independently re-reviewed.

## Findings by severity

### High

#### H1 — Raw double-encoded MCP prefix is classified as non-MCP

**References:** `apps/api/src/lib/mcp-path.ts:3-20,38-50,53-91`; `apps/api/src/index.ts:71-87`.

The classifier performs one decode pass, but its raw fallback does not cover every double-encoded MCP-targeting form. For `/v1/%256dcp`, `safeDecodeOnce()` produces `/v1/%6dcp`; this is not a canonical MCP path, and `hasMcpLikeRawPrefix()` does not match it. The function therefore returns `none`.

This was reproduced directly with the installed source:

```text
/v1/mcp%252f                 ambiguous
/v1/%256dcp                  none       <-- failure
/v1/mcp%252e%252e%2ftools    ambiguous
/v1/mcp%E0%A4%A              ambiguous
/v1/%E0%A4%A                 none       <-- uncovered malformed form
/v1/mcp%00                   ambiguous
/v1/%00mcp                   none       <-- uncovered control-byte form
```

`none` sends the request through the global CORS branch at `index.ts:73-75` instead of the MCP Origin boundary. Current Hono routing does not dispatch this particular representation to `mcpRoutes`, so this is not evidence of current MCP handler execution; it is nevertheless a confirmed violation of the required fail-closed classification invariant and can become a boundary mismatch if an upstream/runtime normalization differs.

**Required fix:** make the raw/one-pass classifier deterministically classify all raw forms that could become `/v1/mcp` or an MCP subpath under one additional decode/normalization interpretation as `ambiguous`, while never recursively decoding for routing. Add composed-app tests asserting untrusted Origin gets `403`, no CORS header, and no token lookup; trusted or missing Origin gets `404` and no token lookup.

### Medium

#### M1 — Accept handling is looser than the Streamable HTTP protocol requirement

**References:** `apps/api/src/routes/mcp.ts:211-250,507-516`; `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-handoff.md` transport acceptance matrix.

The handler accepts a missing `Accept` header and accepts `text/event-stream` alone. The Streamable HTTP contract requires clients to advertise the supported response media types; the approved handoff explicitly chose to accept SSE-only, so this is not a regression against the handoff’s stated test expectation, but it is a protocol-conformance deviation that should be consciously documented or tightened before claiming full MCP compatibility.

The implementation correctly supports JSON, SSE, combined Accept values, q-value preference, and returns `406` for `text/plain`.

## Security and Origin assessment

Passed for the covered forms:

- `validateMcpOrigin()` runs before MCP CORS, auth, Supabase lookup, and route execution (`index.ts:71-87`).
- Present malformed, disallowed, path-bearing, rebinding, and non-loopback HTTP Origins return `403` without `next()` or CORS headers.
- Missing Origin is allowed, including server-to-server POSTs and valid preflight handling.
- Valid MCP preflight is terminated by MCP CORS with `204` before authentication.
- Exact, trailing-slash, subpath, encoded-separator, duplicate-slash, dot-segment, and encoded-unreserved cases covered by the tests do not bypass into MCP execution.
- Non-MCP global CORS behavior remains covered by the health preflight regression test.

The unresolved H1 means the overall path-boundary security invariant is not yet proven for the required raw malformed/double-encoded set.

## MCP protocol assessment

Implemented and focused-tested:

- Streamable HTTP behavior for `2025-03-26` and `2025-06-18`; no legacy HTTP+SSE transport.
- Initialize negotiation and counter-offer to `2025-06-18`.
- Omitted `MCP-Protocol-Version` defaulting to `2025-03-26`; unsupported header versions return JSON-RPC `-32600` with HTTP `400`.
- JSON and SSE response serialization, combined Accept handling, and incompatible Accept `406`.
- `202` empty responses for notifications.
- JSON parse `-32700`, invalid request/batch `-32600`, unknown method `-32601`, and invalid tool parameters `-32602`.
- Authenticated `GET`/`DELETE` `405`; unsupported batch requests remain rejected.

The test suite does not directly cover DELETE, q-value Accept preference, or all notification/invalid-envelope permutations. Those are verification gaps, not confirmed Critical/High defects.

## Tools and compatibility assessment

The source registers eight tools. `create_draft` remains discoverable and callable, is marked deprecated in its description, and shares the same schema, annotations, required `draft` scope, validation path, workspace context, and `createScheduledPost()` implementation as `create_scheduled_post_placeholder` (`mcp.ts:159-171,410-443`). Descriptions correctly state that the operation creates a `scheduled` row about 365 days ahead and is not a non-publishable draft.

Workspace predicates and ownership checks are preserved in the tool queries and shared post-creation helper. No authorization expansion or immediate social publishing was found in the reviewed implementation.

## Shared helper assessment

`ai-caption.ts` preserves the prior provider request, timeout, response normalization, caption limit, and route response contract; the focused AI tests pass.

`post-creation.ts` centralizes the existing schema validation, workspace-scoped account/media lookup, media existence check, insert/attachment flow, target creation, and rollback behavior. `posts.ts` continues to use the authenticated workspace client for user-owned writes and the admin client only for the existing media attachment/rollback operations. Focused post and immediate-publish tests pass.

## Scope and security boundaries

No OAuth routes, migrations, schema changes, deployment, or production-mutating tests were introduced in the reviewed changes. Static `pst_*` authentication remains in `agentTokenAuthMiddleware`; tenant ownership is enforced through the token workspace and server-side workspace predicates. Tests use mocks and do not perform real social publishing.

Public exposure is not approved: the handoff explicitly defers cross-isolate rate limiting to Phase 2.

## Verification performed

Exact commands run:

- `cd apps/api && bunx vitest run src/routes/mcp.test.ts src/routes/mcp.more.test.ts` — **30 passed**.
- `cd apps/api && bunx vitest run src/routes/ai.test.ts src/routes/posts.test.ts src/routes/posts-immediate.test.ts` — **24 passed**.
- `bunx turbo run typecheck --filter=@jadwaloka/api` — **passed** (Turbo replayed a cached successful typecheck).
- Direct local classifier probe using Bun against `apps/api/src/lib/mcp-path.ts` — reproduced H1 above.

Not run, as required by the review scope and implementation report limitations:

- Full monorepo test suite.
- Full monorepo typecheck.
- Full production build.
- Wrangler dev smoke test.
- Deployment or live-provider tests.

## Additional tests required

Before Phase 1 can be accepted, add composed-app tests for at least:

- `/v1/%256dcp`, `/v1/mcp%252f`, `/v1/mcp%252e%252e%2ftools`;
- malformed `%`, `%2`, invalid UTF-8, `%00`, `%3f`, and `%23` variants adjacent to and before the MCP endpoint;
- mixed encoded separators and duplicate separators;
- direct no-double-decoding assertions through boundary classification/downstream non-invocation, not only final status;
- authenticated DELETE and SSE/JSON q-value negotiation;
- the full API workspace test command if required by the handoff before final acceptance.

## Final verdict

**NOT APPROVED.** No Critical issue was found, but H1 is an unresolved High-severity implementation defect at the MCP security boundary. Phase 1 implementation is not accepted, public exposure cannot proceed, and Phase 2 should wait for the classifier fix plus independent re-review and human approval. No application code was modified by this review.
