# Linear-Time Classifier Remediation Report

- **Task:** `TASK-MCP-COMPATIBILITY`
- **Date:** 2026-12-06
- **Scope:** Remediate M1 from `arbitrary-depth-encoding-remediation-review.md` (quadratic worst-case CPU in arbitrary-depth path classifier)
- **Status:** Implemented + targeted verification passed. No Phase 1 approval claim. Fresh independent Codex review required.

## 1. Finding addressed

`arbitrary-depth-encoding-remediation-review.md` (APPROVED WITH CHANGES, M1):
- `fullyDecodeForClassification()` performed up to `input.length` passes and each pass scanned the full string (`decodeOnce`/regex replace + `%` tests) => O(n^2) for nested inputs.
- `collapseNestedPercent25()` repeatedly rescanned/replaced `%25` across the whole string => O(n^2).
- Long-path guard still called the quadratic collapse.
- Candidate storage retained all intermediate decode strings (quadratic memory).

## 2. Implementation change

File: `apps/api/src/lib/mcp-path.ts`

Replaced the quadratic multi-pass decode/collapse with linear-time single-pass analysis:

1. **`decodeOnce()` (linear, single pass):** scans left-to-right once, decodes each `%XX` token once. O(n).
2. **`collapseNestedPercent25Linear()` (linear, single pass):** scans left-to-right once. When it encounters a `%25` token, it greedily consumes a nested `%25`-chain by reading raw hex pairs forward (`%25` + raw `25`/`XX` pairs) and emits a single collapsed `%<final-pair>` token. The index jumps forward to the end of the consumed chain (`i = j`); no whole-string rescan, no repeated replace loop. O(n).
3. **`fullyDecodeLinear()` (linear, constant number of passes):** computes
   - one-level decoded form (`decodeOnce`, 1 pass)
   - fully collapsed `%25` form (`collapseNestedPercent25Linear`, 1 pass)
   - fully decoded form (`decodeOnce` on collapsed result, 1 pass; at most 2 extra linear passes only for rare mixed residuals)
   Total O(n), constant pass count.
4. **`hasMalformedPercentEncoding()` (linear, single pass):** byte/index scan for malformed `%` / `%00`.
5. **`classifyMcpPath()`** now uses `fullyDecodeLinear()` candidates (`raw`, `oneLevelDecoded`, `fullyDecoded`, `fullyCollapsed`) plus one structural collapsed view. No per-layer full-string decode loop. No intermediate candidate list growth by nesting depth.

## 3. Why this is linear (complexity argument)

Let `n = pathname.length`.

- Every scan advances an index monotonically from left to right.
- In `collapseNestedPercent25Linear()`, the inner while may read ahead over raw hex pairs, but it only advances `j` forward and the outer loop continues at `i = j` after consuming a nested chain. Each character is consumed O(1) times total.
- `decodeOnce()` visits each character once.
- `fullyDecodeLinear()` performs a fixed maximum of 5 linear passes in the worst mixed-residual case (normally 3). Constant factor * O(n) = O(n).
- `normalizePath()` and string checks are O(n).
- `classifyMcpPath()` performs a fixed number of linear operations and candidate checks (4 candidates max from decode + 2 structural candidates). O(n).

There is no loop whose iteration count is proportional to nesting depth multiplied by string length. Nested `%25` depth is handled by forward consumption of the chain, not by repeated rescans.

Memory is O(n) for output strings/candidate strings (constant number), not O(n^2).

## 4. Security invariants preserved

- **Hono `c.req.path` authoritative for routing:** unchanged (`exact`/`subpath` only from `routerPath`; no decoded value used for dispatch).
- **Decoded/collapsed representations classification-only:** unchanged.
- **Arbitrary-depth nested percent-encoding detection preserved:** greedy `%25` chain collapse recognizes any nesting depth in one pass; no fixed decode-depth limit.
- **Fail-closed MCP-plausible ambiguous paths:** unchanged.
- **Origin validation ordering unchanged:** `index.ts` still validates Origin before MCP CORS/auth/DB/MCP handling for MCP-classified paths.
- **Malformed percent / invalid UTF-8 / encoded null / separators / backslashes / dot-segments:** preserved by linear scans + decodeOnce malformed handling + existing normalization checks.
- **Unrelated percent-encoded non-MCP routes unaffected:** MCP-plausibility remains MCP-segment-specific; non-MCP encoded paths still classify as `none`.
- **No OAuth / no DB / no migrations / no production behavior changes.**

## 5. Adversarial / scaling tests added

`apps/api/src/routes/mcp.more.test.ts` (`MCP classifier linear-time adversarial cases`):

- Direct classifier assertions: deeply nested MCP encodings at depths 1,2,5,10,20,50,100,200,500 all classify as `ambiguous` (no fixed depth limit).
- Scaling sanity test: nested depths 64/256/1024 (300 iterations each) all `ambiguous`; largest run < 500ms absolute bound; growth ratio capped generously (<60x for 16x input growth) to catch quadratic blow-up without flakiness.
- Composed near-limit/deep boundary test (depth 2000, path length >3000 and <4096): classifier `ambiguous`; trusted Origin => 404; missing Origin => 404; untrusted Origin => 403 with no CORS header; no `mockFrom` (no DB/token lookup / no downstream work).
- Long non-MCP percent-encoded path (`/v1/posts/` + repeated encoded segments, >1000 chars): classifies `none`, 500 iterations < 500ms (no false positive, linear).

## 6. Verification (exact commands/results)

1. `cd apps/api && bunx vitest run src/routes/mcp.test.ts src/routes/mcp.more.test.ts`
   - PASS. 2 files passed, **58 tests passed**.

2. `cd apps/api && bunx vitest run src/routes/ai.test.ts src/routes/posts.test.ts src/routes/posts-immediate.test.ts`
   - PASS. 3 files passed, **24 tests passed**.

3. `bunx turbo run typecheck --filter=@jadwaloka/api --force`
   - PASS. `@jadwaloka/api:typecheck` success (cache bypass, forced). 1 successful task.

## 7. Remaining limitations

- Timing assertions are coarse absolute/ratio sanity bounds (not a formal benchmark) to avoid flake; linearity is primarily established by the algorithm structure above.
- Full monorepo tests/typecheck/build and Wrangler/deployed smoke tests not run.
- Existing independent review reports not modified.
- Fresh independent Codex review still required before any Phase 1 approval/public exposure decision.
