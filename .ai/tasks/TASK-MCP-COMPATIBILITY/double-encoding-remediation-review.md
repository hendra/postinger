# Double-Encoding Remediation Review

- **Task:** `TASK-MCP-COMPATIBILITY`
- **Review date:** 2026-12-06
- **Review mode:** Independent, read-only application review with local non-mutating tests and classifier probes
- **Verdict:** **NOT APPROVED**

## Executive decision

The targeted original bypass is fixed: `/v1/%256dcp` now classifies as `ambiguous`, receives `403` for an untrusted Origin and `404` for a trusted or missing Origin, and does not invoke token lookup in the composed-app tests.

Phase 1 is nevertheless not accepted. The remediation report claims deeper nesting remains fail-closed, but the implementation’s bounded heuristic does not support that claim. A progressively nested MCP-targeting path such as `/v1/%25252525256dcp` is classified as `none` after the two permitted decode passes. It therefore enters the global CORS branch instead of the MCP Origin-validation boundary. Current Hono routing returns 404 for this representation, but that is an incidental router behavior and does not establish the required normalization invariant.

No Critical issue was found. The unresolved High finding is sufficient to reject Phase 1 and keep public exposure blocked.

## Findings by severity

### High

#### H1 — Deeper nested MCP-targeting paths still classify as `none`

**References:** `apps/api/src/lib/mcp-path.ts:3,38-66,68-111`; `apps/api/src/index.ts:71-87`.

The implementation correctly constructs at most three inspection candidates: raw pathname, decode 1, and decode 2 (`MAX_DECODE_PASSES = 2`). Decoded candidates are not used for routing. The problem is the fallback heuristic: after the limit, it does not recognize all remaining nested `%25...%6dcp` forms as MCP-plausible.

Independent direct probes using `classifyMcpPath('/other', 'http://localhost' + path)` produced:

```text
/v1/%256dcp                  ambiguous
/v1/%25256dcp                ambiguous
/v1/%2525256dcp              ambiguous
/v1/%252525256dcp            ambiguous
/v1/%25252525256dcp          none       <-- unresolved
/v1/%2525252525256dcp        none
```

The first result confirms the original reported bypass is remediated. The latter results demonstrate that the documented “deeper nesting remains fail-closed” behavior is not implemented generally. Because `index.ts:73-75` sends `none` to `globalCorsMiddleware`, these paths do not receive MCP Origin validation before the non-MCP branch. Current Hono routing did not dispatch the tested strings to `mcpRoutes`, so this is not evidence of current handler execution; it remains a confirmed boundary-classification defect and can become a bypass if an upstream, proxy, or runtime representation normalizes the path differently.

**Required resolution:** make all unresolved nested encodings that can plausibly represent the MCP target classify as `ambiguous`, or replace the heuristic with a conservative bounded representation check whose fail-closed behavior is proven for progressively nested forms. Add composed-app assertions for depths beyond the current two-pass examples, including untrusted-Origin 403, trusted/missing-Origin 404, and zero auth/database calls.

## Original bypass assessment

The original `/v1/%256dcp` failure is fixed in the current source. The raw path is inspected, decoded twice, and the third candidate normalizes to `/v1/mcp`, causing `ambiguous` classification. The remediation test passes this exact case and verifies:

- trusted or missing Origin: 404;
- untrusted Origin: 403 with no `Access-Control-Allow-Origin`;
- no `mockFrom` invocation.

This is a successful targeted remediation, but not a complete remediation of the stated fail-closed invariant.

## Bounded decoding and encoding analysis

Passed by source inspection and probes:

- The decode loop is explicitly capped at two passes (`mcp-path.ts:3,80-91`).
- Decoded candidates are used only for classification/normalization, never for route dispatch (`mcp-path.ts:68-111`; router registration remains `/v1/mcp` in `index.ts:89`).
- Remaining percent signs after bounded decoding are rejected when the path is already MCP-plausible (`mcp-path.ts:99-102`).
- Covered double-encoded separators, backslashes, traversal, `%00`, malformed `%`, and invalid UTF-8 adjacent to MCP tokens classify fail-closed in the supplied tests.
- Ordinary `/v1/health` and `/v1/posts` behavior remains on the global CORS path in the regression test.

Not fully supported:

- The fail-closed condition is conditional on `isMcpPlausible()`. Deep nested encodings can evade that heuristic before the remaining-percent check (`mcp-path.ts:45-59,93-111`).
- `/v1/%E0%A4%A` remains `none` in a direct probe because it has malformed encoding but no MCP-plausibility signal. This is not by itself a confirmed MCP bypass, but it shows malformed input is not globally fail-closed; the security argument depends on the plausibility detector.
- The report’s claim that deeper nesting remains fail-closed is therefore unsupported as written.

## Normalization and routing consistency

The middleware compares `c.req.path` first for exact/subpath routing and parses `new URL(requestUrl).pathname` for bounded inspection (`mcp-path.ts:68-79`). Hono’s current behavior normalizes some URL forms before the router sees them; the existing tests confirm encoded-unreserved and dot-segment forms can reach the exact route and therefore receive Origin validation.

For `/v1/%256dcp`, raw URL inspection catches the alternate representation before global CORS. For the deeper counterexample, classifier output is `none`, so the implementation relies on Hono not matching it. That reliance violates the required representation-independent boundary invariant.

## Middleware security assessment

Passed for classified MCP requests:

- Origin validation occurs before MCP CORS and before downstream middleware/route execution (`index.ts:71-87`).
- Invalid or untrusted Origin returns 403 without CORS headers.
- Ambiguous and subpath requests return 404 after Origin validation and before auth/Supabase lookup.
- Missing Origin remains supported.
- Valid MCP preflight returns 204 without auth lookup.
- Non-MCP CORS behavior remains covered by the health and posts regression checks.

The H1 counterexample is outside that guarantee because it is classified `none`.

## Test evidence

Executed independently:

- `cd apps/api && bunx vitest run src/routes/mcp.test.ts src/routes/mcp.more.test.ts` — **PASS**, 2 files, **45 tests passed**.
- `cd apps/api && bunx vitest run src/routes/ai.test.ts src/routes/posts.test.ts src/routes/posts-immediate.test.ts` — **PASS**, 3 files, **24 tests passed**.
- `bunx turbo run typecheck --filter=@jadwaloka/api` — **PASS**, one successful task; Turbo replayed a cached result.
- Direct Bun classifier probes — reproduced the fixed original case and the deeper-nesting `none` cases above.

The 45 MCP tests cover the reported remediation matrix but do not cover progressively nested forms beyond the currently asserted examples. The 24 AI/post tests and API typecheck passed. Full monorepo tests, full typecheck, production build, and Wrangler/runtime smoke tests were not run.

## Phase 1 requirements rechecked

Source and supplied reports support the following, with no contrary finding in this review:

- Streamable HTTP-only support and protocol negotiation.
- Eight-tool registration.
- Backward-compatible `create_draft` alias and `create_scheduled_post_placeholder`.
- Tenant/workspace scoping and shared AI/post helper behavior.
- OAuth exclusion.
- No database migrations or production-mutating tests.
- Public exposure remains appropriately blocked pending cross-isolate rate limiting.

These passing areas do not offset H1 at the MCP Origin boundary.

## Final decision

**NOT APPROVED.** The original `/v1/%256dcp` bypass is remediated, but an unresolved High-severity classification gap remains for deeper nested MCP-targeting encodings. Phase 1 implementation is not accepted. No application code was modified by this review; only this review report was created.
