# Phase 1 Final Approval Review

- **Task:** `TASK-MCP-COMPATIBILITY`
- **Reviewer:** Codex, Principal Engineer / security reviewer
- **Date:** 2026-12-06
- **Review mode:** Read-only inspection of the required planning documents and current source. No source, migration, dependency, runtime, or production changes were made.
- **Verdict:** **NOT APPROVED**
- **Can OpenCode begin Phase 1?** **No.**

## Executive decision

The two previously identified blockers are addressed in the planning documents at the design level:

1. The proposed middleware ownership moves MCP Origin validation to the application boundary before CORS and keeps MCP CORS path-scoped.
2. The proposed tool contract retains `create_draft` as a deprecated alias beside `create_scheduled_post_placeholder`.

Neither change is implemented in the inspected source, and one required security condition remains insufficiently specified: the path matcher must be proven to cover every normalized form of the MCP endpoint. The current handoff only gives exact/`startsWith` checks and does not require tests for trailing slashes, encoded separators, dot-segments, or alternate methods/path forms. Because a bypass would allow an untrusted Origin to reach global CORS, authentication, or MCP handling, this remains a High implementation blocker.

## Evidence baseline

### Verified current source facts

- Global CORS is registered before the MCP route in `apps/api/src/index.ts:35-59`, and the MCP route is mounted at `apps/api/src/index.ts:73`.
- The current MCP router applies authentication inside the router at `apps/api/src/routes/mcp.ts:9-10`, so a route-level Origin check cannot protect an `OPTIONS` request that is terminated by earlier global CORS.
- The current MCP implementation is POST-only and hardcodes `2024-11-05` at `apps/api/src/routes/mcp.ts:528-590`.
- The current tool list contains seven tools and only `create_draft` at `apps/api/src/routes/mcp.ts:21-123`; it has no `create_scheduled_post_placeholder` entry and no tool annotations in the returned definitions at `apps/api/src/routes/mcp.ts:555-559`.
- The current `create_draft` behavior is inline at `apps/api/src/routes/mcp.ts:285-387` and inserts a `scheduled` row approximately one year in the future at `apps/api/src/routes/mcp.ts:339-351`. It is not a database draft status.
- The current cron publisher claims due `scheduled` posts, as documented in the handoff’s verified source inventory (`phase-1-handoff.md:42-44`).
- Existing tests cover the current seven-tool list and `create_draft` name at `apps/api/src/routes/mcp.test.ts:82-94`; they do not cover the proposed eight-tool parity contract or Origin ordering.

### Documented plan facts

- Phase 1 is limited to Streamable HTTP `2025-03-26` and `2025-06-18`; legacy `2024-11-05` HTTP+SSE, OAuth, migrations, deployment, and production-mutating tests are excluded (`implementation-plan.md:1-6`, `phase-1-handoff.md:9-25`).
- The planned Origin boundary is application-level before CORS, with missing Origin allowed and untrusted Origin rejected with `403` without `next()` (`phase-1-handoff.md:89-122`; `final-blocker-remediation-report.md:28-40`).
- The planned CORS dispatcher uses `c.req.path === '/v1/mcp' || c.req.path.startsWith('/v1/mcp/')` (`phase-1-handoff.md:109-121`).
- The planned alias keeps both names in `tools/list`, uses one implementation, identical schemas/annotations/scope/tenant checks, and requires explicit approval plus a migration path for any future removal (`phase-1-handoff.md:137-150`; `final-blocker-remediation-report.md:44-54`).
- Planned verification has not been executed; the handoff explicitly assigns tests, typecheck, build, and local Worker smoke testing to the future implementation phase (`phase-1-handoff.md:162-204`).

## Findings by severity

### High

#### H1 — Origin protection is not yet proven for all MCP path forms

**Evidence:** `apps/api/src/index.ts:37-59,73`; proposed behavior in `phase-1-handoff.md:97-122` and `implementation-plan.md:1.2`.

The proposed boundary placement is achievable in Hono: registering application middleware before the CORS dispatcher can make Origin validation precede CORS and route authentication. However, the handoff does not establish that its two matcher registrations and later `c.req.path` dispatch cover all forms required by this review. In particular, it does not specify or test:

- `/v1/mcp/` and deeper trailing-slash variants;
- percent-encoded separators or dot-segment forms that may be decoded or normalized differently by Hono and the runtime;
- path forms that are routed to `notFound` but still pass through global CORS;
- unsupported methods beyond the listed `OPTIONS`, `GET`, `POST`, and `DELETE` cases;
- consistency between the boundary matcher, the path-scoped CORS dispatcher, and `app.route('/v1/mcp', ...)`.

Without those tests or an implementation using one canonical path predicate at the boundary, a normalized-path mismatch could make a request bypass the MCP Origin policy or receive non-MCP global CORS behavior. The requested review specifically requires that this bypass be ruled out. Add an integration matrix for exact, trailing-slash, encoded, dot-segment, and unsupported-method forms, asserting untrusted Origin always returns `403`, has no CORS headers, and causes no token lookup. Confirm Hono/runtime normalization behavior rather than relying on `startsWith`.

This is unresolved because the source has not been changed and the current tests contain none of these cases (`apps/api/src/routes/mcp.test.ts:63-137`).

### Medium

#### M1 — The `draft` scope name remains semantically ambiguous for a publishable scheduled placeholder

**Evidence:** current implementation `apps/api/src/routes/mcp.ts:285-351`; planned contract `phase-1-handoff.md:137-141,148-150`; cron behavior inventory `phase-1-handoff.md:42-44`.

The documents correctly disclose that both tool names create a real `scheduled` row about 365 days in the future and that true non-publishable drafts require a later migration. They also preserve the existing `draft` scope for compatibility. That is a coherent compatibility choice, but the scope name can be read by clients and operators as authorizing only non-publishable drafting, while the actual row is eligible for cron publication when due.

Before implementation, the handoff should state this as an explicit authorization invariant: `draft` is the legacy scope label for this operation; it authorizes creation of a scheduled placeholder that remains publishable unless cancelled/rescheduled, and it does not provide non-publishable draft semantics. The tool description, audit event, and acceptance test should assert this behavior. This is not a new migration requirement, but it prevents a security/product misunderstanding during the alias rollout.

#### M2 — Alias parity is a plan requirement, not current evidence

**Evidence:** current tool definitions and dispatch `apps/api/src/routes/mcp.ts:21-123,137-145,285-387`; planned parity `phase-1-handoff.md:137-150,185-193`.

The remediation correctly specifies the compatibility shape, including eight listed entries, identical schemas, annotations, `draft` scope, and one underlying implementation. The current source proves none of those new properties: only seven tools are listed, `create_draft` has a weaker schema, and its implementation is inline. OpenCode must implement and test this as a new contract. Existing clients are not broken by the plan only if both names remain accepted in `tools/call` and listed for discovery.

### Low

#### L1 — Planned external/protocol evidence remains unexecuted

The documents classify SDK/package compatibility and client compatibility as unverified, which is appropriate. No approval should treat those claims as runtime evidence. This is bounded by the Hono fallback and the Phase 1 exclusion of OAuth and live-client tests (`phase-1-handoff.md:48-62,18-25`).

## Review 1 — Origin validation and CORS ordering

1. **Before global CORS:** The proposed structure is achievable if implemented exactly as specified: boundary middleware on `/v1/mcp` and `/v1/mcp/*` before the replacement path-scoped CORS dispatcher. The current source does not yet do this; global CORS still precedes the route (`apps/api/src/index.ts:37-59,73`).
2. **Both paths:** The plan names both exact and wildcard registrations (`phase-1-handoff.md:97-99`), but coverage of slash/encoded/normalized variants is not proven. This is H1.
3. **Methods:** The plan explicitly lists `OPTIONS`, `GET`, `POST`, and `DELETE` (`phase-1-handoff.md:99`), but has no required negative test for other methods or normalized path forms.
4. **Reject before `next()`:** The plan explicitly requires immediate `403`, no CORS headers, no auth, no DB lookup, and no MCP execution (`phase-1-handoff.md:108`; `final-blocker-remediation-report.md:30-34`). This is a correct acceptance condition, not current source behavior.
5. **No downstream work:** The planned `mockFrom` assertion is appropriate (`phase-1-handoff.md:166-171`). It must be extended to every path-form case in H1.
6. **Missing Origin:** The plan allows it for non-browser clients (`phase-1-handoff.md:100`). For `OPTIONS`, it deliberately allows CORS to short-circuit before auth; this is consistent with the stated preflight policy.
7. **Legitimate preflight:** The path-scoped MCP CORS middleware is planned to return `204` after Origin validation and before auth (`phase-1-handoff.md:119-121`).
8. **Non-MCP CORS:** The plan preserves the existing global configuration for non-MCP paths (`phase-1-handoff.md:117-119`). This must be regression-tested; current source is still the old unconditional global middleware.
9. **Bypass resistance:** Not established; see H1. A `startsWith('/v1/mcp/')` predicate alone is not sufficient evidence for runtime normalization and route-dispatch equivalence.

## Review 2 — MCP tool backward compatibility

- `create_draft` is currently available (`apps/api/src/routes/mcp.ts:90-103,285-387`).
- `create_scheduled_post_placeholder` is not currently available; its addition is planned.
- The current `tools/list` has seven entries (`apps/api/src/routes/mcp.ts:21-123,555-559`), not eight.
- The planned eight-entry list and exact shared handler are documented (`phase-1-handoff.md:137-150`) but not implemented or verified.
- The planned identical scope, validation, tenant isolation, and annotations are sufficiently explicit for implementation and regression tests.
- Deprecation is documented, and future removal requires explicit approval and a migration path (`phase-1-handoff.md:139-141`).
- Existing clients remain compatible only if the alias is retained in both discovery and dispatch; this must be proven by the parity tests before implementation handoff.
- The `draft` scope ambiguity is documented as M1 and must be made explicit in the tool contract.

## Review 3 — Previously resolved decisions

No regression is visible in the planning artifacts:

- Streamable HTTP only; legacy `2024-11-05` HTTP+SSE is explicitly excluded (`implementation-plan.md:1-6`, `phase-1-handoff.md:18-20`).
- Protocol negotiation is bounded to `2025-03-26` and `2025-06-18`, with unsupported versions counter-offered/rejected as specified (`phase-1-handoff.md:68-85`).
- Tenant isolation and analytics behavior are explicitly defined, including workspace predicates and empty results for foreign read filters (`phase-1-handoff.md:152-155`).
- Scheduled-placeholder semantics and cron risk are disclosed; no claim of a true draft row is made (`phase-1-handoff.md:137-141`; `final-blocker-remediation-report.md:76-81`).
- OAuth/CIMD/DCR, migrations, deployment, and production-mutating tests remain prohibited in Phase 1 (`phase-1-handoff.md:18-25`).
- Public exposure remains blocked until cross-isolate rate limiting (`implementation-plan.md:1-6,Phase 2`).
- Shared-helper extraction and existing AI/post regression suites remain required (`phase-1-handoff.md:129-132,185-189`).

These are documented plans, not executed verification results.

## Verification limits

No application tests, typecheck, build, `wrangler dev`, deployment, live-provider call, migration validation, or production-mutating test was run. No source or planning document was modified during review except this requested report. Existing untracked paths from the initial inspection remain untouched: `.ai/tasks/`, `packages/db/supabase/.temp/`, and `packages/db/supabase/packages/`.

## Required changes before approval

1. Define one canonical MCP path predicate at the application boundary, or otherwise demonstrate Hono/runtime matching equivalence for exact, trailing-slash, encoded, dot-segment, and unsupported-method forms.
2. Add safe mocked integration tests proving every untrusted-Origin form returns `403` before CORS/auth/DB/MCP execution, and every legitimate preflight returns `204` without authentication.
3. Make the legacy `draft` scope meaning explicit: it authorizes a scheduled, eventually publishable placeholder, not a non-publishable draft.
4. Implement and execute the eight-tool parity tests, including both discovery and direct calls to both names.

## Final verdict

**NOT APPROVED. OpenCode must not begin Phase 1 implementation until H1 is resolved and independently re-reviewed.** The two former blockers are directionally remediated in the documents, and the overall Phase 1 boundary is appropriately constrained, but the requested path-bypass proof is still absent and the current source does not yet provide implementation evidence.
