# Phase 1 Finish Design — MCP Compatibility

Date: 2026-12-06
Status: PROPOSED (awaiting user approval before verification/Stage 2)

## Scope
Finish only unresolved Stage 2 final-remediation findings **2** and **4** from `phase-1-stage2-final-remediation-review.md`. No redesign of approved components. No Node/Bun-version change, no new deps, no app source changes.

## Remaining blockers (exact)

### Finding 2 — PARTIAL (smoke-keeper scan semantics evidence/contract)
- `ProcessScan` had only `ok/error/incomplete`; no explicit failure kind.
- `psFailureReason()` reported exit/signal but did not classify timeout distinctly from command failure.
- Prior probe covered command-failure/parse shape but not a real timeout path.
- Safety properties already present (fail-closed, initial/final scan preservation) were not the issue.

### Finding 4 — NOT SATISFIED (matrix-runner trust boundary + lifecycle)
- `--matrix-runner` accepted any path and executed via `/bin/sh <path>` (arbitrary code execution trust-boundary failure).
- Timeout killed only the shell subprocess, not descendants (no process-group containment).
- SIGINT/SIGTERM latched but did not interrupt active runner; shutdown waited for runner completion/timeout.

## Root causes
- Finding 2: scan result type/formatter omitted a `kind` field; Bun.spawnSync timeout classification was not made explicit.
- Finding 4: runner contract was convenience-first (path passthrough) and runner was spawned as a normal child process (no session/group isolation, no group kill, no signal propagation to runner).

## Chosen minimal solutions

### Finding 2 (minimal, in keeper)
- Add explicit `ScanFailureKind = "timeout" | "command_failure" | "parse_failure" | "empty" | "ok"` to `ProcessScan`.
- Classify spawn failure by canonical evidence: `exitCode === null` => `timeout` (Bun.spawnSync timeout kills process; observed real path), numeric nonzero => `command_failure`. Keep exit/signal/stderr in reason string (`timeout:...` / `command_failure:...`).
- Keep parse failures explicit (`parse_failure:...`).
- Mark successful scans as `ok` or `empty` explicitly.
- Preserve all existing fail-closed behavior, initial/final/transient scan preservation, and no-args/cmdline/env evidence policy.
- Small safety fix exposed by probe: `ps --ppid` returns exit 1 with empty stdout/stderr when no matching processes exist on this host; treat only that narrow shape as empty success, otherwise remain fail-closed.
- Export helper(s) for focused probes and guard `main()` with `import.meta.main` (no runtime behavior change when executed as script).

### Finding 4 (minimal, in supervisor)
- Trust boundary: require `--matrix-runner` to realpath-resolve to an existing regular `.sh` file under approved directories only (`smoke-supervisor.ts` dir and `TASK-MCP-COMPATIBILITY` task dir). Reject missing path, realpath/stat failure, non-file, non-.sh, traversal/symlink escape outside approved dirs.
- Lifecycle/containment: spawn runner with `/usr/bin/setsid /bin/sh <canonical-runner> ...` (own session/process group). On timeout or latched SIGINT/SIGTERM, send SIGTERM to runner process group, wait boundedly, escalate SIGKILL to group, record evidence. Do not wait for runner to finish naturally after interruption.
- Post-run bounded `ps` group scan records remaining member count; any remaining members => failure.
- Signal handling: latched signal marks runner interrupted and triggers runner-group kill before/with shutdown request.
- No Keeper PID/PGID signaling added; runner-group signaling is limited to the runner process group the supervisor spawned.

## Alternatives considered
1. **Fixed trusted command name in evidence dir** (for finding 4): simpler trust model but awkward with supervisor-created fresh evidence dir and existing invocation shape; rejected.
2. **Async scan refactor for timeout proof**: larger change; unnecessary because Bun.spawnSync real timeout is observable and classified. Rejected.
3. **Broader runner allowlist / external policy file**: more flexible but adds surface; not needed. Rejected.

## Required source changes (candidate already applied locally, pending approval)
- `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-keeper.ts` — scan kind/timeout classification, narrow no-child ps quirk handling, export/test guard.
- `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-supervisor.ts` — trusted runner path validation, runner process-group spawn/kill/interrupt/evidence, import.meta.dir.
- `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/supervisor-shim.d.ts` — minimal type shim additions for used APIs (`realpathSync`, `statSync`, `resolve`, `ImportMeta.main/path`, `BunSubprocess.killed`).
- `.ai/tasks/TASK-MCP-COMPATIBILITY/probe-finding2-timeout.ts` — focused timeout/scan probe (evidence).
- `.ai/tasks/TASK-MCP-COMPATIBILITY/probe-finding4-runner.ts` — focused trust-boundary + descendant/interruption probe (evidence).

## Focused verification (already run for candidate)
- `bunx tsc -p .ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/tsconfig.supervisor-check.json` — PASS.
- `bun .ai/tasks/TASK-MCP-COMPATIBILITY/probe-finding2-timeout.ts` — PASS (real Bun.spawnSync timeout classified as `timeout`; command failure classified; canonical scan helpers return explicit kinds; no args/cmdline/env).
- `bun .ai/tasks/TASK-MCP-COMPATIBILITY/probe-finding4-runner.ts` — PASS (rejects outside-approved path, traversal, symlink escape, non-.sh; accepts canonical approved .sh; descendant process-group kill bounds child; interruption kills runner group).

## Focused verification remaining after approval
- Reproduce previous failing scenarios by argument/probe: untrusted runner path rejected; runner descendant dies on timeout/interruption; timeout scan kind is explicit.
- Confirm W13/W11a source expectations unchanged (no app source touched) and existing focused MCP/API tests still pass if rerun as confidence check.
- Confirm supervisor `--help`/arg validation behavior.

## Final acceptance criteria (for Phase 1 finish)
- Findings 2 and 4 resolved with evidence.
- W13 raw-URL canonicality and W11a expectation remain as frozen.
- Required Stage 1 uncached root verification rerun PASS (because app source changed earlier in cycle; this pass made no app source changes but Stage 1 must be fresh per plan before final claim).
- Full Stage 2 isolated Wrangler/workerd matrix PASS with approved supervisor/keeper lifecycle, preserved evidence, and cleanup outcome not false-success.
- Final report maps every acceptance criterion to actual evidence.
- Final status is exactly one of: `PHASE 1 VERIFICATION PASSED` / `PHASE 1 VERIFICATION FAILED` / `PHASE 1 VERIFICATION INCOMPLETE`.

## Accepted residual limitations
- Watchdog-originated cleanup success cannot be independently proven by current architecture; unknown remains fail-closed (existing accepted design).
- Bun.spawnSync timeout classification is based on observed runtime contract (`exitCode===null` timeout kill) and is explicitly labeled `timeout`; an externally signaled null-exit would be labeled timeout but still fails closed.
- Supervisor runner-group kill uses process-group signaling for the runner it spawned (not keeper). This is bounded to runner lifecycle evidence.
- Full Stage 2 / root Stage 1 not run in this design step.

## Recommendation
Approve this minimal design, then proceed to: focused verification rerun, Codex independent implementation review scoped to findings 2/4, Stage 1 uncached rerun, Stage 2 full matrix run, final evidence report.
