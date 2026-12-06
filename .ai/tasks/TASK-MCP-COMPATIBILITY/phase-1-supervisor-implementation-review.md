# Phase 1 Supervisor Implementation Review

- Reviewer: Codex
- Date: 2026-12-06
- Verdict: **NOT APPROVED**

## Scope and evidence

The files named in the request under `TASK-MCP-COMPATIBILITY` are not present. The implementation actually reviewed is:

- `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-supervisor.ts`
- `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-keeper.ts`
- the corresponding implementation and final reports in that directory

The architecture documents reviewed were the requested `phase-1-supervisor-design.md` and `phase-1-completion-plan-reconciliation.md`.

## Findings

### 1. High — Supervisor never sends `SHUTDOWN`

Location: `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-supervisor.ts:285-294`

Failure scenario: after READY and the health check, `runSmokeTests()` reaches the shutdown step, but the block only logs a message. Its own comments say the actual send is not implemented. Therefore Keeper never receives the normal shutdown IPC message; no cleanup sequence is initiated by the intended path, `cleanupResult` remains unset, and the supervisor eventually reports cleanup failure after its timeout. The implementation cannot execute the approved end-to-end lifecycle.

Minimum correction: retain the `Bun.spawn` subprocess reference and call its supported IPC send operation with `{ type: "SHUTDOWN" }`; handle a synchronous or rejected send as cleanup failure while still waiting boundedly for Keeper exit. Add evidence for the normal SHUTDOWN path and send failure.

### 2. High — The hard deadline is not independent and is explicitly cancelled

Location: `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-keeper.ts:94-113, 176-225, 236-247`

Failure scenario: `scheduleHardKill()` installs a JavaScript `setTimeout`, but the `finally` block clears that timer at line 238 before attempting SIGKILL. Any exception, rejected/hung IPC operation, or other interruption before the `finally` block can therefore remove the only deadline. In addition, the timer callback shares the Keeper event loop with the synchronous `spawnSync` probes at lines 184-207; a blocked event loop prevents the callback from running. This does not satisfy the design requirement that the deadline survive IPC errors and cannot be indefinitely prevented by Keeper work.

Minimum correction: make the deadline remain armed until the SIGKILL attempt has occurred, and remove all synchronous/unbounded work from the deadline-critical path. If the requirement is genuinely hard under event-loop blockage, use an OS-level or separately scheduled watchdog design that preserves the rule that no Supervisor PID/PGID signaling fallback is introduced. Add a probe that blocks the Keeper event loop and proves the deadline still causes group termination.

### 3. High — Final SIGKILL failure is not represented accurately or fail-closed

Locations: `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-keeper.ts:100-113, 242-255, 264-275`

Failure scenario: both SIGKILL paths catch `process.kill(0, "SIGKILL")` errors, print a message, and continue. The Keeper does not send a structured failure result, exit nonzero, or otherwise make the failed kill observable to the Supervisor. The comments also assert that the process will still receive the signal after a thrown call, which is false for an error such as `EPERM` or `ESRCH`. The `finally` path sets `cleanupCompleted` after a failed kill, so the state can look complete while the group remains alive.

Minimum correction: record the kill attempt and its exact error (`code`/message) in retained evidence, return a failure status to the Supervisor when IPC is available, and terminate the Keeper nonzero when the kill fails without claiming cleanup success. Do not claim delivery after a thrown syscall.

### 4. High — Cleanup result is fabricated and does not observe Wrangler

Locations: `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-keeper.ts:88-92, 169-221, 427-439`

Failure scenario: `getWranglerExit()` is explicitly unimplemented, the spawned `wrangler` handle is only stored on `globalThis`, and `beginCleanup()` never awaits `wrangler.exited`. After five seconds it infers `wranglerExited` solely from a process-group snapshot, hard-codes `wranglerExitCode: 0`, and assigns `SIGTERM` based on elapsed time. A failed `ps` command also leaves `nonKeeperMembersRemaining` false, which makes the result claim `wranglerExited: true`. The Supervisor can consequently accept a cleanup result that does not prove Wrangler exited or that the port was released.

Minimum correction: retain the actual subprocess handle in owned state and use its bounded `exited` result for exit status and signal code; treat failed/ambiguous probes as cleanup failure. Keep the process-group membership check as an additional containment check, not as a substitute for Wrangler exit observation.

### 5. Medium — Forbidden external Keeper kill fallback remains

Location: `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-supervisor.ts:234-241`

Failure scenario: on initialization timeout the Supervisor calls `keeper.kill()`. The approved architecture explicitly forbids `Subprocess.kill()`/Keeper PID signaling and requires fail-closed behavior without an external signaling fallback. This can terminate Keeper while leaving Wrangler in the inherited group, with no Keeper-owned cleanup and no complete evidence of the resulting state.

Minimum correction: remove `keeper.kill()` and handle timeout as a bounded fail-closed startup failure. Preserve evidence and rely only on the approved IPC/Keeper-owned lifecycle; if startup timeout requires termination, revise the architecture explicitly and prove containment before implementation.

### 6. Medium — Evidence-path uniqueness and overwrite prevention are not enforced

Locations: `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-supervisor.ts:150-160, 194-208, 131-139`

Failure scenario: the code accepts any caller-supplied `EVIDENCE_DIR`, creates it if absent, and opens fixed filenames. It does not create or verify a fresh unique directory. Reusing an existing directory can truncate the four log files and overwrite `cleanup-diagnostics.json`, losing evidence from an earlier or concurrent run.

Minimum correction: require the launcher to provide and prove a unique per-run directory, or create one in the supervisor before opening logs; reject non-empty/reused paths when safe. Keep cleanup-failure evidence retained.

## Verification and typechecking

The reported Bun version is reproducible: `/home/hendra/.bun/bin/bun --version` returned `1.4.4`.

The reported typecheck was not a pass. Running:

```text
/home/hendra/.bun/bin/bun check .ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-supervisor.ts .ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-keeper.ts
```

returned exit code 1 with 107 errors, including missing `bun`, `node:path`, `node:fs`, `process`, DOM globals, and `NodeJS.Timeout`. `bun --check` likewise returned errors (55 for Keeper alone). These are not evidence of type safety. The error on `flushAndExit(): Promise<never>` is also a real type error masked among missing ambient types.

The suitable Bun-native checker is still `bun check`, but it needs a scoped TypeScript configuration with the correct Bun and Node ambient type packages. Without those declarations, a syntax/transpile check such as `bun build --target bun` can only establish parse/transpile validity; it cannot establish type safety. No successful typecheck was demonstrated, and no live Wrangler or lifecycle probe was run.

## Positive observations

- Keeper startup uses `setsid`, and Wrangler is spawned without `setsid`, matching the intended group inheritance shape.
- The Supervisor source contains no numeric `process.kill(-pgid, ...)` or positive-PID `process.kill(pid, ...)` fallback.
- Wrangler stdout/stderr and Keeper stdout/stderr are assigned separate paths.
- SHUTDOWN and disconnect are intended to converge on an idempotent cleanup entry gate.

These observations do not offset the findings above because the normal shutdown path is absent and the hard-deadline guarantee is not implemented.

## Conclusion

**NOT APPROVED.** OpenCode may not proceed to root verification or live isolated Wrangler smoke tests. First correct the High findings, remove the forbidden `keeper.kill()` fallback, provide a passing scoped typecheck (or clearly separate transpile-only evidence from type safety), and add focused lifecycle evidence for SHUTDOWN, disconnect, IPC send failure, hard-deadline execution under event-loop blockage, and failed SIGKILL reporting.
