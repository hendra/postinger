# Independent Path Normalization Security Review

- **Task:** `TASK-MCP-COMPATIBILITY`
- **Reviewer:** Codex, Principal Engineer / Application Security Reviewer
- **Date:** 2026-12-06
- **Review mode:** Read-only source and dependency inspection plus local, non-mutating Hono/WHATWG experiments
- **Verdict:** **APPROVED WITH CHANGES**
- **May OpenCode begin Phase 1?** **Yes, for implementation, with the acceptance tests and clarifications below mandatory before handoff.**

## Executive decision

The amended handoff resolves the prior H1 design blocker. A single application-boundary classifier using `c.req.path` for the router-visible form and a single-pass canonicalization of `URL.pathname` for ambiguous forms is the right ownership boundary. It places Origin validation before CORS, authentication, and route execution for exact, subpath, and ambiguous MCP forms.

This approval is conditional. The remediation is not implemented in the inspected source: `apps/api/src/index.ts:35-59` still registers unconditional global CORS before the MCP route at `apps/api/src/index.ts:73`, and `apps/api/src/routes/mcp.ts:9-10` still owns authentication without an Origin boundary. The findings below are therefore implementation acceptance conditions, not claims that the H1 fix is already present.

## Findings by severity

### High

No unresolved High-severity design blocker remains in the amended handoff.

The implementation must preserve the proposed invariant: every request whose runtime-visible or one-pass-canonical path targets `/v1/mcp` must encounter Origin validation before CORS, auth, Supabase lookup, or MCP execution. Any implementation that reintroduces separate route registrations or checks only `URL.pathname` is not covered by this approval.

### Medium

#### M1 — The “safe percent-decoding” algorithm needs an explicit fail-closed rule

**References:** `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-handoff.md:104-112`.

“At most one safe percent-decoding pass” is directionally correct but leaves the decoder unspecified for malformed percent escapes, invalid UTF-8, and partially decodable strings. OpenCode must use a deterministic, non-recursive algorithm and document the result. A decode failure must not turn a path into `none` if the raw form could be an MCP-targeting variant; the safest outcome is to classify it as `ambiguous` and reject it after Origin validation. `%252f`, `%252e`, and `%256dcp` must remain only singly decoded and must never be recursively decoded.

This is not currently a demonstrated bypass, because Hono does not route the listed malformed or double-encoded forms to the MCP handler. It is an implementation ambiguity at a security boundary and must be removed before tests are considered complete.

#### M2 — The matrix does not cover enough mixed encodings to prove the classifier invariant

**References:** `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-handoff.md:190-220`.

The 25-row matrix covers the principal examples, but it groups several cases and omits combinations that can expose disagreement between `URL.pathname`, Hono `c.req.path`, and the canonical detector. Add explicit rows/tests for:

- `/%76%31/%6d%63%70`, `/v1/%6d%63%70%2f`, and mixed-case encoded bytes;
- `/v1%2fmcp%2f`, `/v1%2fmcp%5ctools`, and encoded separators on both sides of the endpoint;
- `/v1/mcp%252f`, `/v1/%256dcp`, `/v1/mcp%252e%252e%2ftools` (double-encoded separators/dot segments);
- malformed `%`, `%2`, invalid UTF-8 escapes, `%3f`, `%23`, and `%00` adjacent to the endpoint;
- three or more duplicate separators and trailing-slash combinations;
- all unsupported methods relevant to the deployed runtime, including `TRACE` and `CONNECT` if accepted by the edge/runtime, not only `PUT` and `PATCH`.

For every case, assert untrusted Origin is `403` with no CORS headers and no token lookup; trusted or missing Origin must never reach MCP unless the runtime-visible path is an exact supported route.

#### M3 — “No double-decoding” needs a direct assertion, not only status assertions

**References:** `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-handoff.md:108-111,188-218`.

The tests should observe the classification or boundary behavior for `%252f` and `%256dcp`, not only the final status. A useful invariant is that a second decode is never applied and that no path classified as `ambiguous` reaches `mcpRoutes` or `agentTokenAuthMiddleware`. If the classifier remains private, equivalent instrumentation through a mocked downstream handler is sufficient.

### Low

#### L1 — Current source and installed package metadata differ from the report’s “verified” framing

**References:** `apps/api/package.json:19`, `bun.lock:757`, `apps/api/src/index.ts:35-73`, `apps/api/src/routes/mcp.ts:9-10`.

The lockfile resolves Hono `4.13.23` while the package range remains `^4.6.0`; the installed package was independently inspected and is the expected resolved dependency. The remediation report correctly says no application source was changed, but future reports should consistently label Hono behavior as dependency-source and local-experiment evidence, and the new middleware as planned until implementation exists.

## Independent Hono and WHATWG verification

### Hono 4.13.23 source

- `apps/api/node_modules/hono/dist/hono-base.js:73-75` shows strict routing enabled by default and uses `getPath`.
- `apps/api/node_modules/hono/dist/hono-base.js:261-266` shows `HEAD` is dispatched as `GET`, then the same `path` returned by `getPath` is passed to `router.match` and stored in the request context.
- `apps/api/node_modules/hono/dist/utils/url.js:84-105` extracts the URL path, applies `decodeURI`-based decoding once when percent escapes exist, preserves `%25`, and does not collapse slashes or remove trailing slashes.
- `apps/api/node_modules/hono/dist/middleware/cors/index.js:73-105` confirms CORS terminates `OPTIONS` with `204` without calling `next()`.

These facts establish why `c.req.path` is the router-equivalent value and why global CORS before the boundary would bypass route-level Origin checks.

### Local non-mutating experiments

Using Bun’s WHATWG `Request`/`URL` and the installed Hono package, I independently observed:

- literal `.`/`..` segments, percent-encoded dot segments, and literal backslashes are normalized by the Request URL before Hono routing;
- `/v1/%6dcp` retains `'/v1/%6dcp'` in `URL.pathname` but becomes `'/v1/mcp'` for Hono’s `getPath`, so checking only `URL.pathname` would miss a routed MCP request;
- encoded `/` and encoded `\\` remain encoded in `URL.pathname` but Hono decodes them as path characters for `c.req.path`; they do not match the MCP route as ordinary paths;
- duplicate slashes and trailing slashes remain distinct under strict routing;
- `%256dcp` is not double-decoded by Hono and does not become `/v1/mcp`.

The matrix’s core rows for dot segments, unreserved encoding, encoded separators, backslashes, duplicates, case, query strings, and `HEAD` are accurate against these observations. The grouped rows must be expanded as described in M2.

## Middleware ordering and rejection invariants

The proposed ordering in `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-handoff.md:94-135` is correct if implemented as one `app.use('*', ...)` boundary before route registration:

1. logger;
2. classify path;
3. validate present Origin and return `403` without `next()`;
4. reject `ambiguous` with `404` without `next()`;
5. run MCP-scoped CORS, with valid `OPTIONS` terminating `204`;
6. otherwise continue to the MCP route, where auth runs;
7. use existing global CORS only for `none` paths.

The Origin comparison rule at `phase-1-handoff.md:118-125` is appropriately strict: exact serialization prevents accepting paths, queries, fragments, userinfo, or a trailing slash as an allowed origin. Missing Origin remains an intentional server-to-server exception. The implementation tests must verify all of these against the composed `app`, not an isolated middleware.

The proposed assertions also preserve the required no-downstream-work property: rejected requests must not invoke `next()`, `agentTokenAuthMiddleware`, Supabase `workspace_agent_tokens` lookup, or MCP execution. Valid preflights must not invoke auth. Non-MCP paths must retain the existing global CORS behavior.

## Previous blockers and required decisions

The amended handoff preserves the following:

- `create_draft` remains a deprecated alias beside `create_scheduled_post_placeholder`, with shared implementation, schema, annotations, scope, tenant checks, and direct-call/discovery tests (`phase-1-handoff.md:149-153`);
- Streamable HTTP scope is limited to `2025-03-26` and `2025-06-18`; legacy `2024-11-05` HTTP+SSE and OAuth are excluded (`phase-1-handoff.md:18-25,68-74`);
- tenant isolation remains workspace-scoped, including analytics filters (`phase-1-handoff.md:152-155`);
- no database migrations, production-mutating tests, production deployment, or production social authorization are permitted (`phase-1-handoff.md:18-25`);
- public exposure remains blocked until cross-isolate rate limiting exists, as documented in the phase plan and prior reviews.

One semantic risk remains documented rather than blocked: the legacy `draft` scope authorizes creation of a `scheduled` +365-day placeholder, not a true non-publishable draft. The implementation and tool description must state this explicitly so clients do not infer stronger draft semantics.

## Tests versus evidence status

| Evidence category | Status |
| --- | --- |
| Hono routing/source inspection | Independently verified above |
| WHATWG URL behavior | Independently verified with local non-mutating experiments |
| 25-row adversarial matrix | Specified in the handoff; not executed |
| Composed middleware ordering | Specified; not executed against the amended implementation |
| No-auth/No-Supabase rejection assertions | Specified; not executed |
| Alias parity, tenant isolation, protocol behavior | Planned in handoff; not executed in this review |
| Production deployment or production-mutating tests | Not run, as prohibited |

## Final verdict

**APPROVED WITH CHANGES.** The proposed H1 remediation is architecturally sufficient and removes the prior High design blocker. OpenCode may begin Phase 1 implementation, but must implement the single boundary exactly as specified, define fail-closed malformed-decoding behavior, expand the adversarial matrix, and execute the composed-app ordering and no-downstream-work tests before claiming Phase 1 complete. This review does not approve deployment or public exposure.
