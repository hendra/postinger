# Phase 1 Supervisor Implementation Review 3

- Reviewer: Codex (Principal Engineer / independent reviewer)
- Date: 2026-12-06
- Scope: Bun 1.4.4 supervisor/keeper/watchdog implementation only. No application source, root verification, live Wrangler smoke test, deployment, or production mutation was run.
- Verdict: **NOT APPROVED**

## Executive conclusion

The targeted remediation genuinely resolves M1 (`INIT_FAIL` now attempts explicit `SHUTDOWN`) and removes the previous Bun-event-loop watchdog deadline. Focused validation also passes:

- Bun version: `1.4.4`
- `tsc -p .ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/tsconfig.supervisor-check.json`: exit `0`
- focused `bun check`: no type errors in the three source files
- `sh -n smoke-watchdog.sh`: pass
- direct isolated watchdog probe: `READY`, group exit `137`, approximately `1015 ms` for a one-second timer

H1 is not fully resolved. The Supervisor treats `keeperSignalCode === "SIGKILL"` as proof that the watchdog successfully signaled the dedicated group, but that signal code has no source attribution. An unexpected external SIGKILL or Keeper crash can satisfy the same success predicate. In addition, the watchdog explicitly handles an interrupted/failed sleep by killing the group immediately, yet the Keeper still reports `cleanupFailed: false`; this can produce successful cleanup evidence for an early, unplanned kill. The reports correctly admit that no OS-level forced SIGKILL failure was injected, but the source-level false-success paths remain.

OpenCode may not proceed to root verification or isolated live Wrangler smoke tests until these H1 defects are corrected or the success claim is narrowed to an explicitly weaker, non-verified termination result.

## Findings

### 1. High — Keeper SIGKILL does not prove watchdog-originated group cleanup

**Location:** `smoke-supervisor.ts:417-442`; `smoke-keeper.ts:298-312`; `smoke-watchdog.sh:58-62`

**Problem:** The success predicate requires a received `CLEANUP_RESULT`, `cleanupFailed === false`, `watchdogReady === true`, and `keeperSignalCode === "SIGKILL"`. The last condition proves only that the Keeper was observed terminating by SIGKILL. It does not prove that `smoke-watchdog.sh` executed `kill -KILL 0` successfully. The watchdog cannot send a post-kill success message, and no authenticated pre-kill marker or equivalent provenance is included in `CLEANUP_RESULT`.

**Reproducible failure scenario:** After the Keeper sends the pre-kill `CLEANUP_RESULT` and before the watchdog deadline, an unrelated actor kills the Keeper with SIGKILL. If Wrangler has already exited, the port is released, and no other Supervisor check fails, the Supervisor observes `keeperSignalCode === "SIGKILL"` and reaches `cleanupOutcome = "success"` at `smoke-supervisor.ts:437-442`, even though the watchdog never delivered the group kill. The same ambiguity exists for a Keeper crash/termination caused by an external OS action. The dedicated process group and absence of Supervisor signaling do not make the signal source observable.

**Minimum correction:** Do not describe `keeperSignalCode === "SIGKILL"` alone as verified watchdog cleanup. Add reliable watchdog-attempt provenance and use it to distinguish watchdog execution from unrelated Keeper termination, or classify this condition as `unknown`/failed and retain evidence. The correction must not add external PID/PGID signaling. If the design accepts only a best-effort attribution, narrow the success wording and acceptance criteria accordingly rather than calling it verified cleanup.

### 2. High — Interrupted watchdog sleep can silently yield early successful cleanup

**Location:** `smoke-watchdog.sh:50-61`; `smoke-keeper.ts:282-312`; `smoke-supervisor.ts:432-442`

**Problem:** After READY, if `wait "$sleep_pid"` returns nonzero, the watchdog writes `WATCHDOG_ERROR:sleep_exited_unexpectedly` and immediately executes `kill -KILL 0`. If that kill succeeds, the Keeper is SIGKILLed before the configured grace deadline. The Keeper's `cleanupFailed` value was computed before this event and remains false; the Supervisor does not read the watchdog's post-READY stderr and accepts the resulting `SIGKILL` as success. Thus an interrupted timer, sleep failure, or unexpected sleep termination can silently become successful cleanup rather than an explicitly failed/unknown outcome.

**Reproducible failure scenario:** Start the watchdog in the dedicated group, wait for `READY`, then terminate its `/usr/bin/sleep` child with a signal that is not ignored by the child (or otherwise make `wait` return nonzero). The shell enters lines 51-56 and kills the entire group immediately. The Keeper's result still has `watchdogReady: true` and, assuming Wrangler had exited and the group scan passed, `cleanupFailed: false`; the Supervisor sees Keeper SIGKILL and selects success. The reported sleep-startup-failure probe does not cover this post-READY interrupted-wait branch.

**Minimum correction:** Treat any post-READY sleep/wait failure as watchdog failure, propagate it into the structured cleanup outcome, and prevent success even if the fallback group kill succeeds. Preserve evidence. If an immediate fail-safe kill is required, report the termination as failed/unknown rather than as successful completion of the configured deadline.

## M1 assessment — INIT_FAIL shutdown

M1 is resolved in source:

- `smoke-supervisor.ts:319-328` prioritizes `INIT_FAIL`, records failure, and calls `requestShutdown(keeper, "keeper_init_fail")` unless Keeper exit was already observed.
- `requestShutdown()` at `smoke-supervisor.ts:162-187` records send failure and attempts `disconnect()` as the documented IPC fallback.
- If Keeper exits before delivery, lines 323-325 record that shutdown was not deliverable and retain failure state.
- The branch is evaluated before READY handling, so an INIT_FAIL/READY ordering cannot bypass the failure branch.
- Keeper's initialization gate at `smoke-keeper.ts:342-400` prevents Wrangler launch after shutdown during initialization; `cleanupStarted` prevents competing cleanup transitions at lines 242-245.
- The Supervisor's bounded init/exit waits remain in place.

The reported INIT_FAIL probes support the alive and already-exited race paths, but the source is the controlling evidence.

## M2 assessment — OS-timed watchdog

The main M2 correction is present:

- `smoke-keeper.ts:138-165` spawns `smoke-watchdog.sh` through `/bin/sh` before group SIGTERM and waits for `READY`.
- `smoke-watchdog.sh:25-29` installs `trap '' TERM` before starting `/usr/bin/sleep`; the shell and sleep inherit the Keeper's process group/session because no `setsid` or `setpgid` is used.
- `smoke-watchdog.sh:32-48` verifies the sleep process is running before READY.
- `smoke-watchdog.sh:50-61` waits on the sleep process and uses `kill -KILL 0`, with no captured PID/PGID for termination.
- `smoke-watchdog.ts:19-30` is only a compatibility wrapper and delegates to the shell script; Keeper does not use it (`startWatchdog()` selects `.sh` at line 140).

The direct probe and report establish independence from the Keeper's Bun event loop, not hard real-time behavior. OS scheduling and signal delivery remain appropriately documented as limitations. However, the interrupted-wait behavior is a concrete failure-reporting defect (Finding 2), and the watchdog's `kill -0 "$sleep_pid"`/`ps` readiness checks are necessarily a bounded race rather than proof that the timer can never disappear after READY. The latter is fail-closed only if the post-READY failure is propagated, which it currently is not.

## H1 success-state assessment

The implementation does distinguish `success`, `failed`, and `unknown` at `smoke-supervisor.ts:423-442`, and the following do not independently produce success:

- missing Keeper exit observation;
- missing `CLEANUP_RESULT`;
- `cleanupResult.cleanupFailed === true`;
- watchdog readiness false;
- non-SIGKILL Keeper termination;
- port release or log presence alone.

Cleanup-result send failure is fail-closed when the result is absent; `sendIpc()` swallows the Keeper-side error, but the Supervisor then cannot receive the result and does not select success. Failed/unknown outcomes retain evidence at lines 451-462.

The remaining issue is evidentiary strength: watchdog readiness plus Keeper SIGKILL is still an inference about signal origin, and the watchdog's interrupted-wait branch can deliberately produce that same signal before the deadline. Therefore the stated verified-cleanup success claim is stronger than the available evidence.

## Previous-finding regression checks

- Applicable Supervisor teardown paths send `SHUTDOWN`, including INIT_FAIL, normal post-health paths, init timeout, and latched SIGINT/SIGTERM.
- No `keeper.kill()`, positive-PID Keeper termination, or negative-PGID signaling is present. Group termination is confined to Keeper/watchdog `kill(0, ...)` / `kill -KILL 0`.
- Wrangler exit metadata comes from the retained subprocess `exited` promise and `signalCode` at `smoke-keeper.ts:220-239`; no fabricated exit code is used.
- Evidence directories use `mkdtempSync()` or non-recursive explicit creation with existing-path rejection at `smoke-supervisor.ts:125-143`.
- Wrangler stdout/stderr paths are distinct at `smoke-keeper.ts:403-434`; Supervisor waits after Keeper exit before checking them at `smoke-supervisor.ts:364-388`. Live Wrangler flushing remains untested.
- Keeper crash/IPC loss has no external termination fallback and is fail-closed when Keeper exit or cleanup result is absent.
- Focused Bun 1.4.4 TypeScript checks pass as listed above.

## Evidence classification

Source-confirmed:

- M1 branch ordering, shutdown/disconnect fallback, idempotent cleanup gate, watchdog spawn path, process-group signal forms, outcome predicate, and evidence retention.
- Shell syntax and invalid-argument failures.

Actual focused probe:

- Direct `setsid` probe of `smoke-watchdog.sh 1`: stdout `READY`; group terminated with code `137`; elapsed approximately `1015 ms`.
- Bun 1.4.4 focused typecheck and `bun check`.

Reported but not independently replayed from retained artifacts:

- Fake-Keeper H1 and INIT_FAIL probe outputs; the fake probe scripts are not present in this task directory.
- Sleep startup-failure simulation.

Untested assumptions:

- Actual Wrangler/workerd exit metadata and stream flushing.
- Real CLEANUP_RESULT timing under Wrangler.
- Actual OS syscall failure from `kill -KILL 0`.
- Post-READY sleep interruption and external/unexpected Keeper SIGKILL provenance.

The early-exit/simulated failure evidence is useful for fail-safe control flow, but it is not equivalent to injecting a failed `kill -KILL 0` syscall and does not resolve Findings 1 or 2.

## Verdict

**NOT APPROVED.** M1 and the core M2 event-loop independence change are resolved. H1 remains unresolved because Keeper SIGKILL is insufficient provenance for watchdog group cleanup, and the post-READY interrupted-sleep path can silently produce a successful outcome before the configured deadline. OpenCode may not proceed to root verification or isolated live Wrangler smoke tests until these findings are corrected and focused evidence is refreshed.
