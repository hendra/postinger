# Phase 1 Stage 2 Final Remediation Review

Date: 2026-12-06  
Scope: the five targeted remediations in `phase-1-stage2-remediation-report.md` only.  
Verdict: **NOT APPROVED**

## Evidence executed

- `bunx tsc -p .ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/tsconfig.supervisor-check.json` — PASS.
- `bun /tmp/probe-keeper-remediation.ts` — PASS for field sanitization, simulated failure/parse handling, and initial-positive preservation.
- `bun /tmp/probe-matrix-runner-contract.ts` — PASS for the probe’s success, failure, timeout, and spawn-error models.
- `bun .ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-supervisor.ts --help` — PASS; documented runner arguments are exposed.
- `bunx wrangler dev --help` — PASS; Wrangler exposes `--tsconfig`.
- No root verification, Stage 2 run, or live `wrangler dev` was run.

## Findings

### 1. Process diagnostics contain no raw arguments, command lines, or environments — PASS

The keeper’s `ProcessMember` contains only numeric process identity, bounded `stat`, and sanitized `comm`/executable basenames (`smoke-keeper.ts:16-25,225-231`). The `ps` request is `pid,ppid,pgid,sid,stat,comm` and does not request `args`, `cmdline`, or environment data (`smoke-keeper.ts:277-279`). The cleanup IPC payload carries the sanitized members and scan snapshots only (`smoke-keeper.ts:437-458`).

The supplied probe passed and asserted the exact member key set and absence of `args`, `cmdline`, and `env`. No regression was found.

### 2. Process scans distinguish empty, incomplete, timeout, parse failure, and command failure; initial observations survive rescans — PARTIAL / NOT SATISFIED

The remediation correctly fixes the prior empty-list fallback and preserves positive observations. `listChildPids` and `listGroupMembers` return explicit success/failure results; malformed rows become failures; incomplete scans fail cleanup closed; `initialScan`, `finalScan`, and `transientMembersObserved` are retained (`smoke-keeper.ts:258-321,386-433`). The supplied keeper probe passed these modeled cases.

However, the canonical scan result has only `ok`, `error`, and `incomplete`; it has no failure-kind field. `psFailureReason()` reports exit and signal values (`smoke-keeper.ts:251-255`), but does not classify a timeout separately from a command failure. The supplied probe simulates a nonzero command and parse shape only; it does not exercise the canonical scan helpers with an actual timeout or prove a distinct timeout diagnostic. This leaves the requested timeout-versus-command-failure evidence contract unverified and not explicit in the implementation.

Required before approval: retain a bounded, explicit scan reason such as `empty`, `timeout`, `parse_failure`, or `command_failure`, and add a focused probe for the real timeout path.

### 3. Wrangler receives the intended API tsconfig through `--tsconfig` — PASS with live-runtime limitation

The supervisor supplies `WRANGLER_TSCONFIG` as the API tsconfig path (`smoke-supervisor.ts:339-354`). The keeper appends that value as the supported CLI option `--tsconfig <path>` when spawning `wrangler dev` (`smoke-keeper.ts:549-570`). The generated TOML does not silently omit the intended setting; the setting is transferred to the CLI invocation. `wrangler dev --help` confirms that Wrangler 4.171.0 exposes `--tsconfig`.

Without an actual `wrangler dev` session, the following remain unverified: Wrangler 4.171.0 accepts this exact generated invocation, resolves the absolute path correctly at runtime, loads the API tsconfig, and reaches health/readiness with that configuration. This is an explicit limitation, not a claimed pass for live compatibility.

### 4. Matrix-runner lifecycle is bounded, handles failures/interruption, preserves evidence, and cannot execute arbitrary untrusted paths — NOT SATISFIED

The implementation does capture stdout/stderr and a result JSON, records nonzero/spawn/timeout failures, runs only after health, and requests SHUTDOWN afterward (`smoke-supervisor.ts:425-479`). The supplied contract probe passed its synthetic cases.

The actual contract accepts any absolute or relative `--matrix-runner` path (`smoke-supervisor.ts:82-113`) and executes it as `/bin/sh <caller-supplied-path>` (`smoke-supervisor.ts:436-447`). There is no allowlist, repository-root containment check, canonicalization, or trusted-runner identity check. Therefore an untrusted path can execute arbitrary shell content. This directly fails the required trust boundary.

The timeout also kills only the shell subprocess (`smoke-supervisor.ts:452-457`); it does not establish process-group containment for descendants. A runner that forks a child can outlive the bounded shell wait. Signals received by the supervisor while the runner is active are latched, but the active runner is not interrupted by the signal handler; shutdown waits for runner completion or its timeout. Thus interruption handling is bounded eventually but not cleanly propagated to the runner and its descendants.

Required before approval: accept only a trusted, canonical runner under an approved directory (or use a fixed trusted command), reject traversal/symlink escapes, and bound the whole runner process tree with evidence of termination. Add interruption and descendant-lifetime probes.

### 5. Previous accepted requirements remain intact — PASS for inspected invariants

- W13 remains fail-closed in the current source/tests; no change in this remediation review reopens it.
- W11a remains the accepted `401`/no-ACAO behavior based on auth middleware ordering; no implementation regression was found.
- Supervisor code still uses IPC for Keeper coordination and contains no `keeper.kill()` or external numeric PID/PGID signaling fallback (`smoke-supervisor.ts:226-251,487-495`). Keeper-owned `process.kill(0, ...)` remains the cleanup mechanism.
- Cleanup reporting is honest: missing/failed watchdog or scans fail closed, evidence is retained for non-success outcomes, and watchdog-originated SIGKILL remains classified as `unknown` rather than falsely successful (`smoke-keeper.ts:351-365,413-458`; `smoke-supervisor.ts:541-601`).

No concrete regression was found in these previously accepted requirements.

## Conclusion

The implementation is not ready for final verification. Findings 1, 3, and 5 are acceptable within the stated evidence limits; finding 3 still requires live `wrangler dev` evidence during the eventual verification. Findings 2 and 4 require remediation, with finding 4 being a direct arbitrary-path execution failure and an unresolved descendant/interruption lifecycle issue.

No source or planning document was modified. Only this review document was created.
