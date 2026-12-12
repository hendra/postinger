# Phase 1 Implementation Report — MCP Compatibility

## Summary
Implemented Phase 1 (stateless Streamable HTTP MCP endpoint hardening) on `/v1/mcp` with a fail-closed path/origin boundary, protocol conformance updates, and backward-compatible tool aliasing. No OAuth, no DB migrations, no deploy, no production-mutating tests.

## Files changed
- `apps/api/src/index.ts` — added unified MCP boundary (`classifyMcpPath` + `validateMcpOrigin`) before route registration; MCP Origin validation before MCP CORS; ambiguous/subpath MCP-targeting requests rejected after Origin validation; non-MCP global CORS preserved.
- `apps/api/src/lib/mcp-path.ts` (new) — fail-closed MCP path classifier (router path first, single-pass canonicalization for ambiguous encoded/normalized MCP-targeting forms) and strict Origin validator.
- `apps/api/src/routes/mcp.ts` — rewrote MCP route for Streamable HTTP `2025-03-26`/`2025-06-18` (initialize negotiation/counter-offer, MCP-Protocol-Version handling, Accept negotiation JSON/SSE, 202 notifications, 400 parse/invalid/batch/unsupported version, 200 JSON-RPC method/param errors, GET/DELETE 405). Added `create_scheduled_post_placeholder` and kept deprecated `create_draft` alias sharing same implementation/validation/scope/tenant isolation. Added tool annotations/explicit schemas.
- `apps/api/src/lib/ai-caption.ts` (new) — extracted Groq caption generation helper reused by AI route and MCP.
- `apps/api/src/routes/ai.ts` — refactored to use shared caption helper (behavior-preserving response shape).
- `apps/api/src/lib/post-creation.ts` (new) — extracted scheduled-post creation/validation/media/target logic for reuse.
- `apps/api/src/routes/posts.ts` — refactored POST creation path to use shared post-creation helper (same route behavior/dispatch contract).
- `apps/api/src/routes/mcp.test.ts` — updated existing MCP tests to new protocol/tool contract.
- `apps/api/src/routes/mcp.more.test.ts` (new) — added Origin/middleware-order, adversarial path normalization, and protocol conformance tests.

## Implementation notes (security/binding requirements)
- **Fail-closed MCP path classification:** MCP classification uses Hono router path (`c.req.path`) for exact/subpath routing form and a single-pass canonicalization pass over `URL.pathname` for ambiguous/encoded MCP-targeting forms. Malformed/double-encoded/encoded-separator/backslash/duplicate-slash MCP-targeting variants are treated as ambiguous and rejected (`404`) after Origin validation; they do not reach MCP CORS/auth/route handlers.
- **Origin validation before MCP CORS/auth/lookup:** For MCP-classified paths, Origin is validated first. Missing Origin allowed (server-to-server/CLI). Present Origin must be exact origin serialization (`https:` or loopback `http://localhost|127.0.0.1|[::1]`) and allowlisted/configured. Disallowed/malformed Origin returns `403` JSON with no CORS headers and no `next()`.
- **No downstream work on rejected/ambiguous MCP paths:** Rejected Origin => 403 before CORS/auth/Supabase token lookup. Ambiguous/subpath MCP paths => 404 after Origin validation, before MCP CORS/auth/Supabase token lookup. OPTIONS preflight for valid/missing Origin is handled by MCP CORS (204) before route auth.
- **Non-MCP behavior preserved:** non-MCP paths use existing global CORS middleware unchanged.
- **Backward compatibility:** `create_draft` retained as deprecated alias; `create_scheduled_post_placeholder` added. Both exposed in `tools/list` (8 tools total), identical input schema/annotations/`draft` scope, same underlying implementation and same tenant/validation behavior. Tool descriptions state `+365 days` scheduled placeholder (not non-publishable draft).
- **Protocol/transport:** Streamable HTTP only (`2025-03-26`/`2025-06-18`), no legacy HTTP+SSE endpoint support. `GET/DELETE /v1/mcp` return 405. Unsupported `MCP-Protocol-Version` returns 400 JSON-RPC `-32600`. Notifications return 202 empty body. Batch/malformed envelope rejected with 400.
- **Auth preserved:** `agentTokenAuthMiddleware` unchanged (`pst_*` tokens, workspace scoping, `Cache-Control: private, no-store`).

## Tests added/updated
- Updated `apps/api/src/routes/mcp.test.ts` for new MCP contract (initialize negotiation, 8 tools, alias parity fields, structuredContent only for 2025-06-18, scope errors as tool `isError`).
- Added `apps/api/src/routes/mcp.more.test.ts` covering:
  - Origin validation across methods (OPTIONS/GET/POST/DELETE/PUT/PATCH/HEAD), missing Origin allowed, disallowed/malformed/rebinding Origins => 403 with no CORS header and no `mockFrom` token lookup.
  - Middleware order assertions (preflight 204 without auth/token lookup; disallowed origin before CORS/auth).
  - Non-MCP CORS regression check (`/v1/health` OPTIONS behavior).
  - Adversarial path matrix cases (exact, trailing slash, subpaths, encoded separators `%2f`/`%5c`, encoded prefix, duplicate slashes, case variants, query/trailing-slash query, dot-segment/encoded-unreserved normalized forms) with trusted vs untrusted Origin expectations and no-auth assertions for ambiguous/subpath cases.
  - Protocol conformance: initialize counter-offer for 2024-11-05, omitted MCP-Protocol-Version => 2025-03-26 (no `structuredContent`), unsupported version => 400, notification => 202, malformed JSON/batch/unknown method/missing tool name, GET 405 / incompatible Accept 406.

## Verification (exact commands & results)
Run from repo root unless noted.

1. `bunx turbo run typecheck --filter=@jadwaloka/api`
   - Result: PASS (`@jadwaloka/api:typecheck` success)

2. `cd apps/api && bunx vitest run src/routes/mcp.test.ts src/routes/mcp.more.test.ts`
   - Result: PASS (`2 passed`, `30 passed` tests)

3. `cd apps/api && bunx vitest run src/routes/ai.test.ts src/routes/posts.test.ts src/routes/posts-immediate.test.ts`
   - Result: PASS (`3 passed`, `24 passed` tests)

## Not run / limitations
- Did not run full root `bun run test` / full monorepo typecheck / full build (only targeted required API tests + API typecheck).
- Did not run `wrangler dev` smoke test in this pass.
- Did not add explicit runtime tests for every malformed-percent/double-encoded case name from the review text (e.g. `%252f`, `%256dcp`, invalid UTF-8/%00) beyond fail-closed classifier logic; added representative adversarial matrix + encoded-separator/dot-segment/case/duplicate-slash/query/method coverage. A follow-up should extend the matrix with those exact raw-byte cases in a controlled test harness.
- No lint script exists for `@jadwaloka/api`.
- The background test runs I started earlier via root `bun run test ...` were mis-invoked (triggered root test script/turbo path) and appeared hung; I terminated them (SIGTERM) and reran the correct package-scoped vitest commands.

## Compatibility / security confirmation
- `pst_*` static token auth preserved (middleware unchanged).
- Tenant isolation preserved (workspace from token context; existing workspace-scoped queries/ownership checks retained).
- No OAuth added.
- No DB schema/migration changes.
- No production-mutating tests.
- No real social publishing tests.
- No deployment performed.
- No commit or push performed.

## Status
IMPLEMENTED (Phase 1 code + targeted verification passed; see limitations for checks not run).

## Addendum — Double-encoding fail-closed fix (2026-12-06)
- Fixed classifier gap reported in `phase-1-implementation-review.md` (`/v1/%256dcp` classified as `none`).
- `apps/api/src/lib/mcp-path.ts` now uses bounded inspection (max 2 decode passes, 3 candidates total) and fails closed for MCP-plausible nested/double-encoded, malformed-percent, invalid-UTF-8, and encoded-null-byte MCP-targeting path forms.
- Added regression tests in `apps/api/src/routes/mcp.more.test.ts`.
- Verification after fix:
  - `cd apps/api && bunx vitest run src/routes/mcp.test.ts src/routes/mcp.more.test.ts` — PASS (2 files, 45 tests)
  - `cd apps/api && bunx vitest run src/routes/ai.test.ts src/routes/posts.test.ts src/routes/posts-immediate.test.ts` — PASS (3 files, 24 tests)
  - `bunx turbo run typecheck --filter=@jadwaloka/api` — PASS
- See `double-encoding-remediation-report.md` for details. No deploy/commit/push/DB change/production mutation.

## Addendum — Arbitrary-depth nested-encoding fail-closed fix (2026-12-06, follow-up)

- Addressed High finding H1 from `double-encoding-remediation-review.md`: deeper nested MCP-targeting encodings (e.g. `/v1/%25252525256dcp`) were classified as `none` by the previous 2-pass heuristic.
- Reworked `apps/api/src/lib/mcp-path.ts` classification:
  - Full percent-decode for classification only (bounded by input length, no fixed 2/5/10 depth constant); decoded candidates never used for routing.
  - Structural `%25`-collapse + decode view to reveal arbitrarily nested encoded MCP bytes.
  - Tight MCP-plausibility check (MCP-segment-specific) to avoid false positives on unrelated percent-encoded API paths.
  - MCP-plausible but undecidable/malformed/remaining-percent paths fail closed as `ambiguous`.
- Middleware ordering unchanged: Origin validation before MCP CORS/auth/DB; ambiguous/subpath rejected after Origin validation; exact MCP still routed by Hono `c.req.path`.
- Tests added in `apps/api/src/routes/mcp.more.test.ts` for arbitrary-depth nesting (4/6/10/14 layers), nested separators/subpaths, mixed encoded/unencoded components, encoded dot-segments, encoded backslashes, malformed percent, invalid UTF-8, encoded null bytes, missing/trusted/untrusted Origin behavior, and unrelated percent-encoded non-MCP path false-positive checks.
- Verification:
  - `cd apps/api && bunx vitest run src/routes/mcp.test.ts src/routes/mcp.more.test.ts` — PASS (2 files, 54 tests)
  - `cd apps/api && bunx vitest run src/routes/ai.test.ts src/routes/posts.test.ts src/routes/posts-immediate.test.ts` — PASS (3 files, 24 tests)
  - `bunx turbo run typecheck --filter=@jadwaloka/api` — PASS
- No OAuth. No DB schema/migration changes. No deploy/commit/push. No production-mutating tests.
- See `arbitrary-depth-encoding-remediation-report.md` for details. Fresh independent Codex review still required.

## Addendum — Linear-time classifier remediation (2026-12-06, follow-up 2)

- Addressed M1 from `arbitrary-depth-encoding-remediation-review.md`: quadratic worst-case CPU in nested %25 decode/collapse.
- Reworked `apps/api/src/lib/mcp-path.ts` to linear-time single-pass analysis:
  - `decodeOnce()` single left-to-right pass.
  - `collapseNestedPercent25Linear()` single pass with forward greedy %25-chain consumption (no repeated whole-string replace).
  - `fullyDecodeLinear()` constant number of linear passes (one-level decode + collapse + collapsed decode; <=2 extra linear passes only for rare mixed residuals).
  - `classifyMcpPath()` uses fixed candidate set; no per-depth rescan loop; no quadratic candidate growth.
- Preserved invariants: Hono `c.req.path` routing authority; decoded/collapsed values classification-only; arbitrary-depth nested encoding detection (no fixed depth limit); fail-closed MCP-plausible ambiguous paths; Origin validation before MCP CORS/auth/DB/MCP handling; malformed percent/invalid UTF-8/null/separator/backslash/dot-segment handling; unrelated percent-encoded non-MCP routes unaffected.
- Added adversarial/near-limit tests in `apps/api/src/routes/mcp.more.test.ts` (deep nested depths 1..500 classify ambiguous; linear-scaling sanity; near-limit depth-2000 composed boundary test: trusted 404, missing 404, untrusted 403/no CORS/no DB; long non-MCP percent-encoded path remains none).
- Verification:
  - `cd apps/api && bunx vitest run src/routes/mcp.test.ts src/routes/mcp.more.test.ts` — PASS (2 files, 58 tests)
  - `cd apps/api && bunx vitest run src/routes/ai.test.ts src/routes/posts.test.ts src/routes/posts-immediate.test.ts` — PASS (3 files, 24 tests)
  - `bunx turbo run typecheck --filter=@jadwaloka/api --force` — PASS (cache bypass)
- No OAuth. No DB schema/migration changes. No deploy/commit/push. No production-mutating tests.
- See `linear-time-classifier-remediation-report.md`. Fresh independent Codex review still required.

## Addendum — Phase 1 completion verification attempt (2026-12-06, Bun 1.4.4)

- Executor: OpenCode (Iceman Free)
- Inputs: approved plan `phase-1-completion-plan.md`; supervisor review approval `TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/implementation-review-4.md`.
- Evidence dir: `/tmp/jadwaloka-mcp-evidence-8Iy5Zm` (external, unique).

### Stage 1 (root verification)
- 1.1a `bun run test` (repo root, PATH prefixed with `/home/hendra/.bun/bin`): **EXIT 1 (FAIL)**.
  - Passed before failure: migration validation passed (14 canonical migrations, 12 tables, 4 functions); `turbo run test` 3/3 successful (`@jadwaloka/api` cache miss PASS 24 files/214 tests, `@jadwaloka/app` cache hit PASS 5 files/43 tests, `@jadwaloka/shared` cache hit PASS 1 file/56 tests).
  - Failure: 3rd step `bunx vitest run scripts/seed-demo.test.ts` collected `.worktrees/bun-native-migration/scripts/seed-demo.test.ts` (imports `bun:test`, FAIL) alongside real `scripts/seed-demo.test.ts` (PASS 6 tests). Vitest summary: 1 failed | 1 passed (2 files), 6 tests passed.
  - Diagnostics: pre-existing registered in-repo worktree `.worktrees/bun-native-migration` (`dd18b45 [feat/bun-native-migration]`) caused duplicate test discovery. No code/config changed; no worktree removed.
- 1.1b / 1.2a / 1.2b / 1.3a / 1.3b: **NOT RUN** (stopped on 1.1a failure per plan).
- Stage 2 Wrangler/workerd smoke suite: **NOT STARTED** (blocked by Stage 1).

### Deliverables/evidence
- `phase-1-completion-report.md` created with full status, diagnostics, skipped checks, and W1-W11 NOT RUN mapping.
- Evidence: `stage1/1.1a.cmd.txt`, `stage1/1.1a.out.txt`, `stage1/1.1a.summary.txt`, `stage1/diagnostics.md`.

### Status
PHASE 1 VERIFICATION INCOMPLETE (blocked at Stage 1.1a by pre-existing nested worktree test discovery; no smoke tests executed).

## Addendum — Stage 1.1a recovery rerun (2026-12-06)

- Inspected nested worktree: clean (`feat/bun-native-migration...origin/feat/bun-native-migration`, dd18b45), no active processes referencing it, no runtime script/config refs (only .git/config + task docs).
- Safe relocation (no deletion, no app/config change): `git worktree move .worktrees/bun-native-migration /home/hendra/Documents/projects/personal/jadwaloka-worktrees/bun-native-migration-moved-8Iy5Zm` (exit 0). Cross-device `/tmp` move first failed with "Invalid cross-device link" (exit 128); no manual deletion. Worktree verified moved, clean, same commit/branch.
- Stage 1 rerun (repo root, Bun 1.4.4, evidence `stage1-rerun/`):
  - 1.1a `bun run test`: EXIT 0. Migration validation PASS. Turbo 3/3 success but 3/3 cache hits (replay). Seed-demo freshly executed PASS 1 file/6 tests (only intended file collected).
  - 1.1b `bunx turbo run test --force`: EXIT 0. cache bypass/force executing 3/3, 0 cached. API 24 files/214 tests PASS; app 5/43 PASS; shared 1/56 PASS.
  - 1.2a `bun run typecheck`: EXIT 0 (6/6 cache hits).
  - 1.2b `bunx turbo run typecheck --force`: EXIT 0. cache bypass 6/6, 0 cached. All 6 workspaces PASS (website 0 errors/warnings/hints).
  - 1.3a `bun run build`: EXIT 0 (3/3 cache hits).
  - 1.3b `bunx turbo run build --force`: EXIT 0. cache bypass 3/3, 0 cached. app/admin/website built (website 33 pages).
- Stage 2 Wrangler/workerd smoke tests: NOT STARTED (gate met, but not executed in this recovery step).
- Status: Stage 1 PASS with required uncached proofs; Phase 1 overall remains INCOMPLETE until Stage 2 smoke evidence is captured.

## Addendum — Stage 2 isolated Wrangler/workerd smoke execution (2026-12-06)

- Evidence: `/tmp/jadwaloka-mcp-evidence-8Iy5Zm/stage2-1796561697-1084393/` (external, unique). Stage 1 evidence preserved.
- Preflight: Bun 1.4.4, port 8799 free, worktree outside repo, approved supervisor/keeper/watchdog copies used (`smoke-keeper.ts`, `smoke-watchdog.sh`, `smoke-watchdog.ts` unchanged; `smoke-supervisor.approved.ts` preserved; executed `smoke-supervisor.ts` minimally adjusted with SMOKE_MATRIX_CMD hook + wrangler tsconfig-line omission due Wrangler 4.171.0 absolute-tsconfig path mangling; adjustment documented in `adjustment-note.txt`). First failed startup attempt preserved (`supervisor-evidence/`, `tmp-smoke/`).
- Isolation: supervisor invoked via `env -i` with restricted PATH/HOME/TMPDIR and explicit evidence/tmp dirs; keeper ran with sanitized env (isolated HOME/XDG/TMPDIR, WRANGLER_SEND_METRICS=false, no inherited secrets). Wrangler config had only 7 inert vars (localhost/loopback Supabase), empty `.dev.vars`, no remote bindings, no `--remote`.
- Wrangler startup: Ready on `http://127.0.0.1:8799`; bindings log showed only the 7 expected inert vars.
- Matrix (`matrix2/`, 37 cases): **35 PASS, 2 FAIL, 0 HELD**.
  - FAIL W13-trusted: expected 404 ambiguous; actual 401 + `Access-Control-Allow-Origin: https://app.jadwaloka.id` (runtime normalized `%63` -> `c`, treated as exact `/v1/mcp` auth path). Plan/runtime mismatch; not altered.
  - FAIL W11a: expected 404 no ACAO; actual 401 no ACAO (posts router `use('*', authMiddleware)` intercepted unmatched GET before notFound). Security invariants held (not 403, no ACAO) but status mismatched plan.
  - W8b/W8c deep paths asserted (500/1007, 2000/4007) and returned expected 403/404 within timeout.
- Cleanup: shutdown sent; watchdog ready; wrangler exited 143; keeper SIGKILL observed (exit 137); port released (ss clear + curl exit 7); intent marker exists; but keeper reported `nonKeeperMembersRemaining:1` and cleanupResult.cleanupFailed=true => supervisor cleanupOutcome **failed** (evidence preserved, no success claimed).
- Final: **PHASE 1 VERIFICATION FAILED** (Stage 1 passed; Stage 2 executed with 2 plan-mismatch failures + failed cleanup outcome).

## Addendum — Stage 2 targeted remediation (2026-12-06)

- Fixed W13 canonicality defect in `apps/api/src/lib/mcp-path.ts` (reject noncanonical encoded MCP token aliases like `/v1/m%63p` as ambiguous; do not let normalized router path override raw URL pathname). Added composed-app regression tests; MCP tests 2 files/59 pass; related API tests 3 files/24 pass; API typecheck force PASS.
- Corrected W11a plan expectation to 401 no ACAO (posts auth middleware runs before notFound); no app behavior change.
- Improved `smoke-keeper.ts` cleanup diagnostics to capture remaining member pid/ppid/pgid/sid/stat/comm/args + bounded re-scan; supervisor type updated; supervisor focused typecheck PASS.
- Documented supervisor deviations (SMOKE_MATRIX_CMD hook, wrangler tsconfig omission) and disposition in remediation report; no full Stage 2 rerun.
- Before next Stage 2: rerun required Stage 1 checks after API source change (at minimum full root test/typecheck/build as per plan gate) and do focused cleanup probe/harness formalization.

## 2026-12-06 Pass 2 (remediation review follow-up)

- Addressed 5 remaining findings from `phase-1-stage2-remediation-review.md` (source + docs only; no full Stage 1/2 rerun).
- `smoke-keeper.ts`: sanitized process evidence (no args/cmdline/env), explicit scan failure semantics (no empty-list fallback), initial/final scan snapshots + transient-member preservation; watchdog child-scan failure explicit.
- `smoke-supervisor.ts`: aligned sanitized cleanup types; removed need for undocumented `SMOKE_MATRIX_CMD` by adding documented bounded CLI contract `--matrix-runner <path> [--matrix-timeout-ms <ms>]`; runner runs after health pass before SHUTDOWN with bounded timeout and captured result/logs; wrangler tsconfig passed via supported `--tsconfig` CLI arg (no toml tsconfig key) to avoid Wrangler 4.171.0 absolute-path mangling.
- Plan/reconciliation/failure-analysis/remediation report updated.
- Verification: supervisor tsconfig check PASS; focused keeper-scan probes PASS; matrix-runner contract probes PASS; supervisor --help/arg validation PASS. No app code changed this pass.
