# Independent Arbitrary-Depth Encoding Remediation Review

- **Task:** `TASK-MCP-COMPATIBILITY`
- **Review date:** 2026-12-06
- **Review mode:** Independent read-only security review of the implementation and composed application boundary
- **Verdict:** **APPROVED WITH CHANGES**
- **Phase 1 approval:** **Not granted**

## Executive decision

The remediation closes the previously reported arbitrary-depth classification bypass for the tested MCP path forms. Full decoding and `%25` collapsing are used only for classification, decoded values are not routed, and the composed middleware validates Origin before MCP CORS, authentication, Supabase access, or MCP handling for classified requests.

The implementation still has a material denial-of-service concern: both arbitrary-depth loops repeatedly rescan the pathname, giving nested inputs quadratic CPU complexity. The current 4096-character guard limits the input size but does not make the work constant or linear; the long-path branch itself performs repeated `%25` collapse before returning. This requires remediation before public exposure. Because the Phase 1 report also records that full build/runtime smoke checks were not run, this review does not constitute full Phase 1 approval.

## Findings

### Medium — M1: Arbitrary-depth classification has quadratic worst-case CPU cost

**References:** `apps/api/src/lib/mcp-path.ts:48-67`, `:95-106`, `:224-236`.

`fullyDecodeForClassification()` runs up to `input.length` passes and each `decodeOnce()` scans the whole current string. `collapseNestedPercent25()` likewise calls `replace()` once per possible layer. A pathname containing deeply nested `%25` layers therefore causes O(n²) string scanning. The `pathname.length > MAX_PATHNAME_LENGTH` branch does not fully prevent this: it calls `collapseNestedPercent25()` before returning, and paths at or below the limit still execute both strategies.

**Evidence:** independent Bun probes of nested `%25`-encoded MCP paths measured approximately 5 ms/20 requests at 207 bytes, 25 ms/20 at 1007 bytes, 80 ms/20 at 2007 bytes, and 214 ms/20 at 4007 bytes in the local runtime. These are not production latency measurements, but they demonstrate the expected superlinear growth. The classifier remained `ambiguous`; no bypass was observed.

**Required remediation:** replace repeated whole-string decoding/collapse with a linear or otherwise explicitly bounded representation scan, or impose a documented maximum encoded nesting/work budget that returns `ambiguous` before excessive work. The fix must preserve arbitrary-depth fail-closed classification and include a composed boundary regression test for a near-limit/deep input asserting rejected Origin is `403`, trusted/missing Origin is `404`, and no downstream calls occur. Re-run an API typecheck and focused tests after the change.

## Security checks performed

### Arbitrary-depth encoding and nested `%25` collapsing

Passed for the tested representation. Independent direct probes generated 1 through 16 successive `encodeURIComponent` layers around `%6dcp`; every encoded representation classified as `ambiguous`. The composed tests cover 4, 6, 10, and 14 layers at `apps/api/src/routes/mcp.more.test.ts:278-321`, and they verify:

- trusted Origin => `404`;
- missing Origin => `404`;
- untrusted Origin => `403` with no `Access-Control-Allow-Origin`;
- no `mockFrom` invocation.

The full candidate loop at `mcp-path.ts:232-248` and structural view at `mcp-path.ts:250-257` do not pass decoded candidates to routing.

### Mixed encoding, separators, backslashes, dot segments, malformed input, UTF-8, and null bytes

Passed by source inspection and composed tests at `mcp.more.test.ts:323-412`:

- nested and mixed encoded separators are rejected;
- backslashes and dot segments normalize into the MCP boundary or are rejected;
- malformed percent sequences and invalid UTF-8 remain `ambiguous` when MCP-plausible;
- encoded null bytes are treated as malformed by `decodeOnce()` at `mcp-path.ts:17-31` and fail closed;
- dot-segment forms normalized by WHATWG URL/Hono to the exact route still receive Origin validation before authentication.

The classifier’s `new URL(requestUrl).pathname` handling is consistent with the tested Hono boundary. No decoded candidate is used for dispatch; the positive route fast path remains based on `c.req.path` at `mcp-path.ts:200-202`.

### Hono `getPath()` / WHATWG URL interactions

Passed for the supplied matrix. `mcp.more.test.ts:395-412` confirms that URL-normalized dot-segment forms can reach the exact MCP handler only with trusted Origin and that untrusted Origin is rejected before `mockFrom`. Encoded separators, duplicate slashes, encoded-unreserved forms, trailing slashes, and subpaths are covered at `mcp.more.test.ts:112-205` and `:211-249`.

### Middleware ordering and downstream execution

Passed for the composed application boundary. `apps/api/src/index.ts:71-87` classifies first, validates Origin at `:77-80`, rejects ambiguous/subpath forms at `:82-85`, and invokes MCP CORS only at `:87` for the exact class. The MCP route’s authentication middleware is mounted downstream in `apps/api/src/routes/mcp.ts:10-11`.

The tests exercise all listed methods, including `OPTIONS`, at `mcp.more.test.ts:39-63`, and assert no database/token lookup for rejected requests. Valid preflight is handled without authentication at `:20-35`.

### Non-MCP routes

Passed for the tested cases. `mcp.more.test.ts:266-275` and `:414-440` confirm ordinary health/posts CORS behavior and that unrelated percent-encoded paths do not produce the MCP `403` boundary or call `workspace_agent_tokens`.

The classifier intentionally allows a possible false positive for an encoded/normalized API path whose segment is literally `mcp`; that is a documented fail-closed tradeoff and no such route exists in the inspected route table.

## Verification evidence

Executed independently:

- `cd apps/api && bunx vitest run src/routes/mcp.test.ts src/routes/mcp.more.test.ts` — **PASS**, 2 files, 54 tests.
- `bunx turbo run typecheck --filter=@jadwaloka/api` — **PASS**, with Turbo replaying a cached successful API typecheck result.
- Direct Bun classifier probes for nested MCP encodings through 16 layers — **PASS**, all `ambiguous`.
- Direct composed-app probes for representative deep encodings — **PASS**, untrusted Origin `403` before downstream work.
- Local CPU probes for near-limit nested encodings — **RISK CONFIRMED**, no functional bypass.

Not run: full monorepo tests/typecheck/build and Wrangler or deployed-runtime smoke tests. No application code or existing reports were modified.

## Phase 1 conclusion

The requested path-boundary remediation is functionally effective for the inspected and tested cases, but M1 remains open and the Phase 1 report itself lists incomplete full-build/runtime verification. Therefore this review verdict is **APPROVED WITH CHANGES**, not full Phase 1 approval. Public exposure should remain blocked until the classifier work budget is made explicitly safe and the required verification is rerun.
