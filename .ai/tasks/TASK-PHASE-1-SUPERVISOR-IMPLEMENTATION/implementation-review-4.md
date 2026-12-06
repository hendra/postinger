# Phase 1 Supervisor Implementation Review 4

- Reviewer: Codex (Principal Engineer / independent reviewer)
- Date: 2026-12-06
- Scope: targeted H1/H2 remediation only. No application source, root verification, live Wrangler smoke test, deployment, or production mutation.
- Verdict: **APPROVED**

## Executive conclusion

The two High findings are addressed for the local Phase 1 smoke-test scope.

H1’s false-success defect is eliminated: the Supervisor has no path that classifies cleanup as `success`. A pre-SIGKILL intent marker, `watchdogReady`, a `CLEANUP_RESULT`, released port, clean group scan, and Keeper `SIGKILL` remain circumstantial evidence only. When those facts are present but watchdog origin is unproven, the result is explicitly `unknown`, the diagnostic evidence is retained, and the process exits nonzero. Missing result/IPC, watchdog loss, and Keeper crash paths cannot reach success.

The architecture still cannot independently verify that the watchdog originated the Keeper’s `SIGKILL`. That is an honest and conservative limitation, not a blocker for this local Phase 1 smoke-test scope, because the implementation no longer claims that it can. It would be a blocker for any acceptance criterion requiring verified watchdog provenance or a successful cleanup classification.

H2 is fail-closed. Only `wait "$sleep_pid"` returning zero, followed by confirmation that the timer is no longer running, reaches `kill -KILL 0`. Nonzero/interrupted/abnormal waits, startup failures, and unavailable timer-status checks do not reach that branch. No numeric PID/PGID is used for signaling.

OpenCode may proceed to root verification and isolated live Wrangler smoke tests, subject to the task’s existing restrictions and without treating `unknown` as verified watchdog-originated cleanup.

## H1 — Watchdog-originated cleanup

### State-machine assessment

Source confirms the following outcome logic in `smoke-supervisor.ts`:

- `cleanupFailed` immediately yields `failed`.
- Keeper not observed yields `unknown` and records a failure.
- Missing `CLEANUP_RESULT` yields `failed`.
- `cleanupResult.cleanupFailed` yields `failed`.
- `watchdogReady !== true` yields `failed`.
- Any Keeper termination other than `SIGKILL` yields `failed`.
- The remaining case—pre-kill checks pass and Keeper is observed as `SIGKILL`—still yields `unknown` with `cleanup_outcome_unknown_watchdog_origin_unproven`.
- Only `success` permits temporary-directory removal; no current branch assigns `success`.

The marker is written before `kill -KILL 0` and is recorded as `watchdogIntentMarkerExists`; the source comments and diagnostics treat it as intent, not proof. `watchdogPid` is evidence only. The Supervisor cannot wait on this Keeper-owned grandchild, and successful group SIGKILL also terminates the watchdog, so origin is not independently observable here.

Therefore:

1. Keeper `SIGKILL` is not treated as proof of watchdog origin.
2. The intent marker is not treated as proof of signal delivery.
3. Ambiguous termination is `unknown` or `failed`, never `success`.
4. Circumstantial evidence cannot establish success.
5. Missing result, IPC loss, watchdog disappearance, and Keeper crash are fail-closed.
6. Failure/unknown diagnostics and both temporary/evidence directories are retained.

The distinction is material: false-success is eliminated; independent proof of watchdog-originated cleanup remains unavailable. The latter limitation is acceptable because the local scope now reports it honestly.

## H2 — Interrupted watchdog sleep

Line-by-line source inspection of `smoke-watchdog.sh` confirms:

- Input validation fails before readiness for missing, nonnumeric, or nonpositive seconds.
- `/usr/bin/sleep` is started in the watchdog’s inherited process group; no `setsid` or new process group is created.
- `kill -0` and `ps`/`comm` checks must pass before `READY`; failure exits without readiness.
- `wait` is guarded with an explicit status variable, so `set -e` does not turn an interrupted wait into an accidental continuation.
- Any nonzero wait status exits 2 before the SIGKILL branch.
- A zero wait status is additionally followed by `kill -0`; if the timer is still running, the watchdog exits 2.
- Only then is the pre-signal intent marker written and `kill -KILL 0` attempted.
- Signaling uses the current process group, not a captured numeric PID or PGID.

The `TERM` trap is installed before timer startup, so the intended group-wide `SIGTERM` does not terminate the watchdog or its inherited timer on the target Linux behavior. The wait-status branch remains fail-closed for interruption or abnormal timer termination. The implementation does not claim hard real-time timing; scheduling and signal delivery can affect when the deadline is reached.

No source-level race was found that converts an interrupted/nonzero wait into successful timer completion. The post-wait liveness check also fails closed if the timer remains present.

## Regression checks

Source-confirmed:

- `INIT_FAIL` records failure and explicitly attempts `SHUTDOWN`, including the already-exited race handling.
- SHUTDOWN and disconnect handling remain idempotent through the Keeper’s `cleanupStarted` gate.
- No `keeper.kill()` or Supervisor external Keeper PID/PGID signaling exists. The only Keeper-owned signals are `process.kill(0, "SIGTERM")` and watchdog `kill -KILL 0`.
- Wrangler exit code/signal metadata comes from the retained subprocess exit observation; no fabricated metadata is introduced.
- Temporary and evidence directories are uniquely created, and Wrangler stdout/stderr evidence paths remain distinct and retained on non-success.

Verified by actual Bun/Linux probe:

- Bun `1.4.4`.
- Focused TypeScript config exits 0.
- Focused `bun check` reports no type errors.
- Normal watchdog run emitted `READY`, wrote the intent marker, and group-exited with status 137 after about 1 second.
- Killing the timer child with `SIGKILL` after `READY` produced watchdog exit 2 and `WATCHDOG_ERROR:sleep_wait_failed status=137`; no premature group SIGKILL occurred.
- Shell syntax check passed.

Reported or simulated, not independent OS syscall-failure proof:

- The retained remediation report’s fake-Keeper and INIT_FAIL probe outputs were not replayed from scripts present in this task directory.
- Abnormal timer termination is a simulated child-process failure, not injection of a failed `kill -KILL 0` syscall.
- The retained report’s exact `SIGINT` exit-130 result was not reproduced in my run; the watchdog did not perform an early group kill. That report claim is therefore treated as unconfirmed, not as necessary proof of H2.
- No live Wrangler lifecycle or real external Keeper-kill provenance test was run.

## Remaining limitation

This architecture can demonstrate cleanup conditions and preserve evidence, but cannot attribute a Keeper `SIGKILL` to the Keeper-owned watchdog. Any future requirement for a `success` outcome meaning “watchdog-originated cleanup independently verified” needs an architectural change that gives the Supervisor an authentic watchdog completion/provenance observation channel. No such guarantee should be added by inference.

## Verdict

**APPROVED** for the targeted remediation. The false-success defect is fixed, H2 fails closed, and the inability to prove watchdog origin is an explicitly reported limitation acceptable for local Phase 1 smoke-test scope. OpenCode may proceed to root verification and isolated live Wrangler smoke tests; those later steps must preserve the same conservative interpretation and must not claim watchdog provenance from Keeper `SIGKILL` alone.
