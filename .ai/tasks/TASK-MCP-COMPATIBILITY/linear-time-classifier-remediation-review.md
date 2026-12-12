# Independent Linear-Time MCP Classifier Remediation Review

- **Task:** `TASK-MCP-COMPATIBILITY`
- **Review date:** 2026-12-06
- **Review mode:** Independent read-only security and performance review of source, tests, and composed Hono boundary
- **Verdict:** **APPROVED WITH CHANGES**
- **Phase 1 approval:** **Not granted**

## Executive decision

The previous quadratic classifier finding is resolved at the algorithm level. `decodeOnce()` and `collapseNestedPercent25Linear()` advance monotonically; `fullyDecodeLinear()` performs a fixed number of linear passes; candidate construction is fixed-size; and the complete `classifyMcpPath()` path has no loop whose iteration count is proportional to nesting depth while rescanning the complete pathname. Under the normal RAM/string-operation cost model, the complete classification path is O(n) time and O(n) auxiliary space for pathname length n.

The security boundary also remains correctly composed: decoded values are classification-only, Hono's `c.req.path` remains the routing authority, Origin validation precedes MCP CORS/authentication/DB/MCP execution, and the focused adversarial tests pass.

This is not full Phase 1 approval. The timing test is not a proof of asymptotic complexity, and the Phase 1 acceptance record still lacks independent root test/build and Worker-runtime smoke evidence. The remediation is acceptable subject to the evidence changes below.

## Findings

### Medium — M1: Timing test does not establish linear complexity

**References:** `apps/api/src/routes/mcp.more.test.ts:462-489`.

The test runs only three sizes, measures each once, uses a generous `<60x` ratio for a 16x size increase, and skips the ratio assertion when the smallest timing is zero. It therefore cannot distinguish O(n), a bounded quadratic implementation at these small inputs, or a noisy runtime. The `<500ms` absolute bound is a resource sanity check, not a complexity proof.

**Evidence:** The test passed independently as part of 58 MCP tests, but no timing result is recorded by the test and no statistical repetitions or near-limit scaling are used. The O(n) conclusion is supported by source inspection, not by this assertion.

**Required remediation:** retain the structural complexity argument as the authoritative proof and either weaken the test name/assertion to a bounded regression guard or make it a more reproducible benchmark (multiple samples, monotonic size series through the 4096-character boundary, and explicit reporting). Do not use this test alone to approve a future classifier rewrite.

### Low — Full Phase 1 verification remains incomplete

**References:** `apps/api/src/index.ts:71-87`; Phase 1 acceptance criteria in `.ai/tasks/TASK-MCP-COMPATIBILITY/task-spec.md:61`.

The focused MCP tests and forced API typecheck pass, but the required full Phase 1 evidence is not present in this review: root `bun run test`, root `bun run typecheck`, root `bun run build`, and a `wrangler dev` smoke check were not independently run here. This is an approval-evidence gap, not a demonstrated classifier defect.

**Required remediation:** run and record the applicable full Phase 1 commands, including Worker-runtime smoke coverage, before granting Phase 1 approval.

## Complexity proof and source review

- `decodeOnce()` (`apps/api/src/lib/mcp-path.ts:44-62`) advances `i` monotonically and consumes either one character or one `%XX` token.
- `collapseNestedPercent25Linear()` (`:76-129`) advances the outer cursor monotonically. Its inner cursor only reads forward through a `%25` chain and the outer cursor jumps to that consumed endpoint (`:103-116`), so each input position is consumed a constant number of times overall.
- `fullyDecodeLinear()` (`:131-170`) invokes a fixed set of scans. The residual-percent branch has at most two additional decode passes (`:147-160`), and the final check is one additional constant pass (`:162`). There is no loop bounded by nesting depth.
- `classifyMcpPath()` (`:270-347`) constructs four decode candidates (`:304-305`) and two structural candidates (`:321-328`). All candidate loops have constant cardinality. `normalizePath()` and the fixed regular expressions operate over strings whose total size is O(n).
- The long-path branch (`:294-300`) still performs classification work, but it now uses the same linear collapse/decode operations; it no longer invokes repeated whole-string replacement.
- The implementation retains O(n) space: a constant number of O(n) strings and a fixed-size candidate array. It does not retain one intermediate string per nesting layer.

The proof assumes the runtime's ordinary amortized handling of `out +=` string construction. If a supported runtime demonstrates repeated flattening/copying that makes those concatenations quadratic, switch the builders to an indexed byte/character buffer; no such regression was observed in the executed API runtime.

## Security and routing review

### Nested, mixed, and malformed encodings

The direct and composed tests cover arbitrary nested `%25` chains, nested separators, mixed encoded/unencoded components, backslashes, dot segments, malformed percent sequences, invalid UTF-8, and encoded null bytes (`apps/api/src/routes/mcp.more.test.ts:210-412`, `:444-538`). All MCP-plausible undecidable forms are classified `ambiguous` and rejected at the application boundary. Direct probes for depths through 500 also classified as `ambiguous`.

The mixed-component cases preserve fail-closed behavior: a single encoded component, a nested encoded MCP token combined with plain components, and encoded tool/separator components do not become an exact route. No decoded representation is passed to Hono dispatch.

### Hono path and WHATWG URL behavior

`classifyMcpPath()` first honors only the router path for exact/subpath classification (`:270-273`), then uses `new URL(requestUrl).pathname` only for classification (`:274-304`). The tests demonstrate that WHATWG-normalized dot-segment forms can reach the exact Hono route only after the same Origin check, while encoded separators and alternate forms remain ambiguous (`mcp.more.test.ts:96-140`, `:396-412`).

### Origin ordering and downstream work

`apps/api/src/index.ts:71-87` performs classification, then `validateMcpOrigin()` at `:77`, returns `403` without `next()` for an untrusted Origin at `:78-80`, and returns `404` for non-exact MCP classes at `:82-85`. MCP CORS is reached only for the exact class at `:87`; the route's auth middleware is downstream (`apps/api/src/routes/mcp.ts:10-11`). Focused tests cover methods including OPTIONS and assert no Supabase token lookup for rejected paths (`mcp.more.test.ts:48-82`, `:279-412`, `:492-526`).

### Unrelated routes

The non-MCP cases in `mcp.more.test.ts:267-276` and `:415-441` remain outside the MCP 403 boundary and retain global CORS behavior. No decoded candidate controls their routing.

## Independent verification

- `cd apps/api && bunx vitest run src/routes/mcp.test.ts src/routes/mcp.more.test.ts` — **PASS**, 2 files, 58 tests.
- `bunx turbo run typecheck --filter=@jadwaloka/api --force` — **PASS**, one uncached successful task.
- Direct classifier probes for nested encodings through depth 500 — **PASS**, all MCP-plausible cases were `ambiguous`.
- Source/call-graph inspection of `classifyMcpPath()` and its sole production middleware caller — completed; no decoded value is used for dispatch.

Not independently run: full monorepo tests, full monorepo typecheck, full build, or `wrangler dev`/deployed-runtime smoke tests.

## Final disposition

The linear-time remediation genuinely removes the previously identified quadratic decode/collapse structure, and the reviewed security invariants hold. Approve the classifier remediation with the two evidence changes above. Do not record full Phase 1 approval until the missing Phase 1 verification is executed and the timing assertion is treated only as a regression guard, not asymptotic proof.
