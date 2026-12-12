# Phase 1 Stage 2 Targeted Remediation Report

Date: 2026-12-06
Scope: targeted remediation only. No full Stage 2 rerun. Stage 1/Stage 2 prior evidence preserved.

## 1) W13 — MCP raw URL canonicality defect (fixed)

- Cause: `classifyMcpPath()` returned `exact` when `routerPath === '/v1/mcp'` before inspecting raw URL pathname. Hono normalized `/v1/m%63p` so routerPath became `/v1/mcp`; request reached MCP CORS/auth (401).
- Fix (`apps/api/src/lib/mcp-path.ts`): parse URL pathname first; accept exact/subpath fast-path only when URL pathname is canonical literal (`/v1/mcp` or `/v1/mcp/...` with no normalization signals). Noncanonical MCP-targeting aliases fall through to existing ambiguous classifier (fail-closed). Raw URL pathname is used as best-available signal; no assumption that WHATWG URL preserves original request-target bytes.
- Preserved: Origin validation before CORS/auth/DB/MCP handling (`apps/api/src/index.ts` unchanged), non-MCP behavior, malformed/arbitrary-depth fail-closed, exact `/v1/mcp`.
- Tests (`apps/api/src/routes/mcp.more.test.ts`): updated dot-segment/encoded-unreserved case (`%6dcp` now ambiguous, not exact) and added `rejects noncanonical encoded MCP token aliases (raw URL canonicality) as ambiguous` covering `/v1/m%63p`, `/v1/m%63p/tools`, `%6dcp`, `mc%70`, `%4D%43%50` with trusted+untrusted Origin (404/403, no auth lookup). Composed app middleware via existing `app.request()` harness.
- Verification: `mcp.test.ts + mcp.more.test.ts` PASS (2 files, 59 tests). `posts.test.ts posts-immediate.test.ts ai.test.ts` PASS (3 files, 24 tests). `bunx turbo run typecheck --filter=@jadwaloka/api --force` PASS. Stage 1 previously passed unchanged source baseline; this code change requires re-running affected Stage 1 checks before next Stage 2 (API typecheck/tests already re-run; full root Stage 1 rerun recommended before Stage 2).

## 2) W11a — expected behavior corrected (plan only)

- Observed Stage 2: GET `/v1/posts/%2561` (untrusted Origin) returned 401 no ACAO (not 403). Source confirms `postRoutes.use('*', authMiddleware)` runs before route handlers; no GET /:id handler exists, but auth rejects unauthenticated request before notFound.
- Correction: updated `phase-1-completion-plan.md` W11a expected status to 401 no ACAO with middleware-order rationale. No auth implementation changed. W11b/W11c unchanged.

## 3) Cleanup — residual-member diagnostics improved

- Original evidence: `nonKeeperMembersRemaining:1` but only count recorded; no PID/PPID/PGID/SID/stat/command identity. Identity cannot be reconstructed retrospectively.
- Fix (`smoke-keeper.ts`): capture member details (`pid,ppid,pgid,sid,stat,comm,args`) via `ps -eo ...`; include `nonKeeperMembers` and `groupScanError` in CLEANUP_RESULT; one bounded 250ms re-scan when members remain (still fails if any remain). Supervisor type updated to accept fields. No Supervisor PID/PGID signaling added.
- Verification: supervisor focused `tsc -p .ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/tsconfig.supervisor-check.json` PASS (Bun 1.4.4 toolchain). No live cleanup probe rerun executed (would be a smoke run).

## 4) Supervisor deviations — formal disposition

- `SMOKE_MATRIX_CMD` hook: was an undocumented runtime deviation in prior Stage 2 execution. Disposition: **do not keep as undocumented hook**. Recommended canonical approach (A/B): B for now — use a separate external matrix runner while approved supervisor/keeper manage Wrangler lifecycle; if in-supervisor mode is needed, formalize a bounded explicit runner contract + tests and review before use. Prior hook removed from canonical task-dir supervisor source; stage2 executed copy remains preserved as evidence only.
- Wrangler `tsconfig` omission: caused by Wrangler 4.171.0 mangling absolute tsconfig path (missing leading slash) in isolated config; omission is not acceptable as silent final fix. Disposition: reproduce confirmed (prior attempt 1 evidence). Next run must use a Wrangler-supported path form (relative path from generated config dir to repo `apps/api/tsconfig.json`, or generated config placed so relative `tsconfig` resolves) and record exact config+invocation; fail preflight if unresolved. No silent omission.

## 5) Remaining before next Stage 2

- Run full required Stage 1 checks again after W13 source change (at minimum API tests/typecheck done; root turbo test/typecheck/build rerun recommended before Stage 2).
- Run focused cleanup diagnostic probe (isolated, no full matrix) to validate member-detail capture.
- Finalize supervisor matrix-runner approach (B) or formally approve bounded A with tests.
- Fix wrangler tsconfig path handling in canonical harness without silent omission.
- Then execute full Stage 2 matrix with preserved evidence.

## Status
Targeted remediation applied for W13 + plan correction for W11a + cleanup diagnostics improved + deviations documented. Phase 1 NOT complete.

## Pass 2 — 2026-12-06 (review follow-up for remaining 5 findings)

### F1 — process evidence sanitization
- `smoke-keeper.ts`: removed `args` from `ProcessMember`; `ps` now requests only `pid,ppid,pgid,sid,stat,comm` (no args/cmdline/environ). `comm`/`exeBasename` sanitized to conservative basenames. Identity is `pid:starttime` from `/proc/<pid>/stat` when available, else `pid_only` (explicitly marked). No raw command lines/env written to `CLEANUP_RESULT`.
- `smoke-supervisor.ts`: `ProcessMember`/cleanup types aligned (no args). Supervisor stores cleanup result as received.

### F2 — scan failure/timeout/parse/empty-success
- `listChildPids`/`listGroupMembers` return `{ok:true,...}` or `{ok:false,reason}`; nonzero exit/timeout/parse/malformed row => explicit error. No `return []` fallback.
- Watchdog child scan failure is recorded (`watchdogChildScanError`) and makes cleanup incomplete/fail-closed.
- Any incomplete scan => `cleanupFailed=true`, `groupScanError` set, no success.

### F3 — initial positive preserved across rescan
- Keeper records `initialScan` and `finalScan` snapshots (with timestamps, ok/error/members). Re-scan runs only when initial scan is positive and complete.
- `initialNonKeeperMembers`, `finalNonKeeperMembers`, `transientMembersObserved` preserved. Any positive in either scan => cleanup failure. Later incomplete scan cannot erase earlier positive.
- `cleanupReason` includes initial/final/transient details.

### F4 — Wrangler tsconfig (no omission)
- Reproduced original defect from preserved evidence: Wrangler 4.171.0 mangled absolute tsconfig path in generated toml during dev (`home/...` missing leading slash), preventing startup.
- Resolution: supervisor-generated wrangler.toml omits `tsconfig` key; supervisor passes `WRANGLER_TSCONFIG=/.../apps/api/tsconfig.json`; keeper passes supported `wrangler dev --tsconfig <path>` CLI arg. Intended tsconfig preserved.
- Harmless probe: `wrangler dev --help` confirms `--tsconfig` CLI arg exists. No real wrangler dev session started.

### F5 — matrix runner contract (replaces undocumented SMOKE_MATRIX_CMD)
- `smoke-supervisor.ts` now accepts documented CLI contract: `--matrix-runner <path> [--matrix-timeout-ms <ms>]` (default 120000, max 300000). No undocumented env hook.
- Runner starts only after health pass, before SHUTDOWN. Inputs: `--target-base-url`, `--evidence-dir` args and `STAGE2_TARGET_BASE_URL`/`STAGE2_EVIDENCE_DIR`/`STAGE2_TMP_SMOKE_DIR` env.
- stdout/stderr captured to `matrix-runner.stdout.log`/`matrix-runner.stderr.log`; result JSON written. Exit 0 => pass. Nonzero/timeout/spawn error => `recordFailure(...)`, then normal SHUTDOWN/fail-closed outcome.
- Timeout bounded; timeout kills runner (TERM then KILL after grace).

### Focused verification (this pass)
- `bunx tsc -p .ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/tsconfig.supervisor-check.json` — PASS.
- `bun /tmp/probe-keeper-remediation.ts` — PASS (a) no args/env/cmdline fields, (b) failure/parse explicit, (c) initial positive preserved across empty/failed rescan.
- `bun /tmp/probe-matrix-runner-contract.ts` — PASS (success/failure/timeout/spawn-error patterns).
- `bun .ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-supervisor.ts --help` — PASS (documents contract).
- Arg validation rejection probes — PASS (unknown arg / out-of-range timeout rejected).
- No full Stage 1 rerun. No full Stage 2 rerun. No app code changed in this pass.

### Status
Remaining 5 review findings addressed in source/docs with focused probes. Phase 1 still NOT complete (no full Stage 1 rerun after earlier W13 code change in this remediation cycle; no full Stage 2 rerun; cleanup outcome remains evidence-based/fail-closed by design).
