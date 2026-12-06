# Arbitrary-Depth Encoding Remediation Report

- **Task:** `TASK-MCP-COMPATIBILITY`
- **Date:** 2026-12-06
- **Scope:** Fix High finding from `double-encoding-remediation-review.md` (H1: deeper nested MCP-targeting paths classified as `none`)
- **Status:** Implemented + targeted verification passed. No Phase 1 approval claim. Fresh independent Codex review required.

## 1. Root cause

The previous fix (`double-encoding-remediation-report.md`) bounded decoding to 2 passes (`MAX_DECODE_PASSES = 2`, 3 candidates total) and used `isMcpPlausible()` heuristics that recognized only `%256d` / `%25256d` specific forms. For `/v1/%25252525256dcp` (6+ nesting layers), two decode passes left the path still percent-encoded and the heuristic did not recognize the deeper `%25...256d` form as MCP-plausible. `classifyMcpPath()` therefore returned `none`, sending the request to the global CORS branch instead of the MCP Origin-validation boundary (`apps/api/src/index.ts`).

The original `/v1/%256dcp` case was fixed because 2 passes were enough for that depth; the depth limit was arbitrary and the plausibility heuristic was incomplete.

## 2. New classification strategy

File: `apps/api/src/lib/mcp-path.ts`

### 2.1 Exact/subpath fast path (unchanged)
- `c.req.path === '/v1/mcp'` => `exact`
- `c.req.path.startsWith('/v1/mcp/')` => `subpath`
- Uses Hono router path only for this positive match. No decoded form is used for routing.

### 2.2 Full percent-decode for classification only (no arbitrary depth constant)
- `fullyDecodeForClassification()` decodes percent-encoding layer by layer until stable (no `%` remains or decode makes no progress).
- Bound is `input.length` passes (natural bound). Each decode pass must resolve at least one `%XX` layer; nested `%25` encoding worst case is `(len-1)/2` passes, which is always < `input.length`. There is no fixed "2/5/10" depth constant.
- Each candidate (raw + every decoded layer) is collected for MCP-target normalization checks.
- Decoded candidates are **never** used for routing/dispatch. They are used only to answer "could this path target MCP?".

### 2.3 Structural nested-%25 collapse (arbitrary depth)
- `collapseNestedPercent25()` repeatedly collapses `%25` -> `%` until stable, bounded by input length.
- This reveals the intended encoded byte regardless of nesting depth (e.g. `%25252525256d` collapses to `%6d`, then decodes to `m`).
- The collapsed form and collapsed+decoded form are both normalized and checked for MCP-target shape.

### 2.4 MCP-plausibility (tight, MCP-specific)
`isMcpPlausible()` returns true only when:
- any raw/decoded candidate normalizes (case-insensitive, slash/backslash/dot normalization) to `/v1/mcp` or `/v1/mcp/*` (or `/mcp/*` root form), OR starts with an MCP segment prefix with malformed residue (`/v1/mcp%...`, `/v1/mcp\...`); OR
- the `%25`-collapsed/decoded structural view normalizes to an MCP-segment prefix; OR
- the path has encoding signals and contains an MCP token hint in MCP-segment position under `/v1` (including encoded separator forms like `/v1%2fmcp`), or an encoded `/mcp` root prefix.

It does **not** mark arbitrary `/v1/*%...` paths as plausible. Non-MCP paths with percent-encoding (e.g. encoded spaces/slashes in other API paths) return `none`.

### 2.5 Fail-closed decision
For paths with encoding/normalization signals:
- If any candidate or collapsed candidate normalizes to MCP target/prefix => `ambiguous`.
- If not MCP-plausible => `none` (preserves unrelated API paths).
- If MCP-plausible but malformed percent, invalid UTF-8, encoded null, remaining undecodable percent, or decode-progress limit anomaly => `ambiguous`.
- If MCP-plausible with encoding signals and MCP-segment shape => `ambiguous`.
- Final fallback for MCP-plausible encoded paths: `ambiguous` (fail closed).

For malformed request URLs: fail closed only when MCP-plausible (`ambiguous`), otherwise `none`.

### 2.6 Middleware ordering (unchanged)
`apps/api/src/index.ts`:
- classify path
- `none` => existing global CORS middleware only
- MCP-classified (`exact`/`subpath`/`ambiguous`) => validate Origin first; invalid/untrusted Origin => 403 JSON with no CORS headers, no auth, no DB lookup
- ambiguous/subpath => 404 JSON after Origin validation, before MCP CORS/auth/route
- exact => MCP CORS then route/auth

## 3. Why arbitrary nesting cannot bypass

- There is no fixed decode-count gate that can be exceeded by adding more `%25` layers. Full decode is bounded by `input.length` (natural property of percent encoding), not by a constant.
- `%25`-collapse is also bounded by `input.length` and structurally reveals nested encodings at any depth.
- Every decoded layer is checked, not only the final state; if any layer normalizes to `/v1/mcp...` the result is `ambiguous`.
- If a path is MCP-plausible but cannot be fully/provably decoded (malformed bytes, remaining percent, or progress anomaly), classification is `ambiguous` (fail closed).
- A >4096-char encoded pathname takes a cheap plausibility-only guard and fails closed as `ambiguous` when MCP-plausible (DoS guard; does not weaken MCP boundary).
- Decoded candidates are never passed to routing. Hono route registration remains `/v1/mcp` only.

## 4. False-positive analysis

Risk: rejecting unrelated percent-encoded API URLs.
Controls:
- Only paths with encoding/normalization signals are deeply inspected; plain paths return `none` (except Hono exact/subpath already handled).
- `isMcpPlausible()` requires MCP-segment targeting evidence (normalized MCP target, MCP segment prefix, or MCP token in MCP-segment position). Generic `/v1/*` paths with encoded spaces/slashes (`%20`, `%2F` in non-MCP segments) do not match.
- Regression tests include unrelated percent-encoded non-MCP paths (`/v1/health%2Fcheck`, `/v1/posts%20list`, query-encoded `/v1/posts?...`, `/v1/templates?name=foo%20bar`) and confirm they are not MCP-boundary 403 and do not trigger `workspace_agent_tokens` lookup.

Residual false-positive risk: an API path whose segment is literally named `mcp` under `/v1` with encoding/normalization signals could be classified ambiguous. No such route exists in this API. This is an acceptable fail-closed tradeoff for the MCP boundary.

## 5. Regression tests added/updated

`apps/api/src/routes/mcp.more.test.ts`:
- Arbitrary-depth nested MCP encodings (4, 6, 10, 14 layers) for `/v1/%25...256dcp`: trusted Origin => 404, missing Origin => 404, untrusted Origin => 403 + no CORS + no DB lookup.
- Nested-encoded MCP separator/subpaths at arbitrary depth (`%2525252f`, deeper prefix separator, nested m + nested separator, mixed nested/plain).
- Mixed encoded/unencoded components, encoded dot-segments in subpaths, nested-encoded backslashes, nested-encoded null bytes.
- Malformed percent / invalid UTF-8 (including nested + truncated/bare percent) with missing and untrusted origins.
- Encoded dot-segments that normalize to exact MCP (`/v1/%2e/mcp`, `/v1/%2e%2e/v1/mcp`, `/v1/foo/%2e%2e/mcp`) => trusted 200, untrusted 403/no CORS/no DB.
- Unrelated percent-encoded non-MCP paths are not MCP-boundary rejected and do not trigger `workspace_agent_tokens` lookup.

Existing MCP/protocol/origin tests remain.

## 6. Verification (exact commands/results)

Run from repo root unless noted.

1. `cd apps/api && bunx vitest run src/routes/mcp.test.ts src/routes/mcp.more.test.ts`
   - PASS. 2 files passed, **54 tests passed**.

2. `cd apps/api && bunx vitest run src/routes/ai.test.ts src/routes/posts.test.ts src/routes/posts-immediate.test.ts`
   - PASS. 3 files passed, **24 tests passed**.

3. `bunx turbo run typecheck --filter=@postinger/api`
   - PASS. `@postinger/api:typecheck` success (1 successful task).

## 7. Security confirmation

- Decoded candidates used only for classification, never routing.
- MCP exact/subpath routing still based on Hono `c.req.path` match.
- Origin validation remains before MCP CORS, auth, token lookup, and MCP handler execution for MCP-classified paths.
- Rejected/ambiguous MCP requests do not reach `workspace_agent_tokens` lookup (asserted in tests).
- Non-MCP CORS behavior preserved.
- No OAuth, no DB schema/migration changes, no deploy, no commit/push, no production-mutating tests.

## 8. Remaining limitations / review notes

- Full monorepo `bun run test`/typecheck/build not run (targeted MCP + required AI/post regressions + API typecheck run).
- No Wrangler local/production smoke test run.
- The classifier is intentionally fail-closed for MCP-plausible ambiguous encodings; a future legitimate MCP route shape containing unusual encoding would need explicit review (none exist now).
- Encoded dot-segment paths that URL-normalize to exact `/v1/mcp` are treated as exact (Origin/auth still enforced) — this matches existing behavior/tests.
- Independent Codex review still required before any Phase 1 acceptance/public exposure decision.
