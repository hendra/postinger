# Phase 1 Supervisor Implementation Review 2

- Reviewer: Codex (Principal Engineer / independent reviewer)
- Date: 2026-12-06
- Scope: Bun 1.4.4 supervisor implementation only. No application source, root verification, live Wrangler smoke test, deployment, or production mutation was run.
- Verdict: **NOT APPROVED**

## Executive conclusion

The remediation resolves the previous review's missing normal `SHUTDOWN`, forbidden `keeper.kill()` fallback, fabricated Wrangler exit metadata, and evidence-directory reuse findings. The focused TypeScript check is reproducible and passes:

- `/home/hendra/.bun/bin/bun --version` => `1.4.4`
- `./node_modules/.bin/tsc -p .ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/tsconfig.supervisor-check.json` => exit `0`
- `/home/hendra/.bun/bin/bun check supervisor-shim.d.ts smoke-watchdog.ts smoke-keeper.ts smoke-supervisor.ts` => no type errors in 3 files

However, the implementation still has a failure-reporting hole around watchdog failure, and one initialization-failure path does not attempt the required explicit `SHUTDOWN`. The watchdog is also an independent Bun process, not a truly OS-native deadline mechanism; its own event loop can delay `Bun.sleep()` and therefore delay its deadline. The reported probe blocks only the Keeper event loop and does not establish the stronger claim.

OpenCode may not proceed to root verification or live isolated Wrangler smoke tests until the High finding below is corrected and the Medium lifecycle finding is resolved or explicitly narrowed by the owner.

## Findings

### 1. High — Watchdog SIGKILL failure can be reported as successful cleanup

**Location:** `smoke-watchdog.ts:40-50`; `smoke-keeper.ts:295-307`; `smoke-supervisor.ts:350-368,420-422`

**Problem:** After READY, the watchdog calls `process.kill(0, "SIGKILL")` without a local failure-reporting path. If that operation throws, `main().catch()` only writes `WATCHDOG_ERROR` and exits `2`. The Keeper has already sent `CLEANUP_RESULT` with `cleanupFailed: false` at `smoke-keeper.ts:279-293`; it then sleeps and exits nonzero only after its fixed fallback delay. The Supervisor records the result, but never treats a nonzero observed Keeper exit code as cleanup failure when a result exists. If the port and log checks happen to pass, the Supervisor can therefore finish with exit `0` even though the documented final group kill failed.

**Reproducible failure scenario:** Cause the watchdog's group-kill call to fail after READY (for example, the current process group is no longer signalable or the call returns an OS error). The watchdog exits `2`; the Keeper emits a success-shaped `CLEANUP_RESULT`, later exits `1`; `keeperExitObserved` is true, so the Supervisor does not enter its `!cleanupResult` failure branch, and `cleanupFailed` remains false unless another check fails. This is a source-level control-flow failure; the supplied runtime probes cover invalid watchdog arguments, not post-READY SIGKILL delivery failure.

**Minimum correction:** Make watchdog delivery failure observable in the structured cleanup result or an equivalent retained evidence record, and make the Supervisor require a successful cleanup result plus the expected Keeper termination outcome. A nonzero Keeper exit code must fail cleanup when it is not the expected group-wide `SIGKILL` observation. Do not add any external PID/PGID fallback.

### 2. Medium — `INIT_FAIL` path does not attempt explicit `SHUTDOWN`

**Location:** `smoke-supervisor.ts:259-262,319-327`

**Problem:** On `INIT_FAIL`, the Supervisor records the failure and then takes the empty branch at lines 322-323. It does not call `requestShutdown()`. This contradicts the stated requirement that initialization failure be handled through the explicit shutdown protocol and the remediation report's claim that every teardown path attempts `SHUTDOWN`. Some current Keeper initialization failures immediately call `process.exit(1)`, but that does not make the Supervisor's control path complete or safe for an initialization failure that leaves the Keeper alive (including a test double or a future failure branch).

**Reproducible failure scenario:** A Keeper sends `{ type: "INIT_FAIL" }` and remains alive. The Supervisor never sends `{ type: "SHUTDOWN" }`, waits until `SHUTDOWN_WAIT_MS`, and reports `keeper_exit_timeout`. The same omission is visible even when the Keeper exits quickly: no explicit shutdown attempt is made or recorded.

**Minimum correction:** On `INIT_FAIL`, attempt `requestShutdown(keeper, "keeper_init_fail")` when the subprocess is still available, retain send/disconnect errors, and continue bounded waiting. If the Keeper has already exited, record that no shutdown could be delivered and keep the path fail-closed.

### 3. Medium — Watchdog independence is overstated; its own event loop is not independent

**Location:** `smoke-watchdog.ts:28-44`; comments in `smoke-keeper.ts:42-43,303-307` and `smoke-watchdog.ts:4-8`

**Problem:** The watchdog is an independent Bun process and therefore is independent of the Keeper's event loop, which the reported busy-Keeper probe supports. It is not an OS-native deadline mechanism, however: the deadline is implemented by `await Bun.sleep(seconds * 1000)`. A synchronous block or runtime stall in the watchdog itself can delay its timer and its `process.kill(0, "SIGKILL")`. No supplied probe blocks the watchdog's own event loop. The implementation and remediation evidence use “OS-level hard-deadline” wording without this qualification.

**Reproducible failure scenario:** After the watchdog prints READY, synchronously block the watchdog's JavaScript thread for longer than the configured grace period. Its `Bun.sleep()` continuation cannot run until that block ends, so the group kill is delayed. The current probe, which blocks only the Keeper, does not exercise this condition.

**Minimum correction:** State precisely that this is a separate Bun process whose timer is independent of the Keeper event loop, not a truly OS-native hard deadline. Add a watchdog-self-block probe and document the resulting bound, or use a mechanism whose deadline is independent of the watchdog's event loop if the stronger guarantee is required. Do not claim the stronger guarantee based only on the existing probe.

## Requirement-by-requirement assessment

### Supervisor shutdown

- Normal post-health success/failure paths call `requestShutdown()` at `smoke-supervisor.ts:344-346`.
- Latched `SIGINT`/`SIGTERM` calls it at `smoke-supervisor.ts:297-308`.
- Shutdown during initialization is recorded and, when READY arrives, sent at `smoke-supervisor.ts:319-330`.
- Initialization failure is the exception: `INIT_FAIL` is recorded but does not call it (`smoke-supervisor.ts:259-262,319-327`).
- `requestShutdown()` records send failure and attempts `disconnect()` (`smoke-supervisor.ts:162-187`). Keeper cleanup is idempotently gated (`smoke-keeper.ts:228-230`), and disconnect converges on the same path (`smoke-keeper.ts:326-329`).

### Watchdog and hard deadline

The Keeper starts the watchdog before group `SIGTERM` (`smoke-keeper.ts:233-244`), with no `setsid` in the watchdog spawn (`smoke-keeper.ts:142-152`). The SIGTERM handler is installed before READY (`smoke-watchdog.ts:31-38`), and signaling uses `process.kill(0, "SIGKILL")`, not a captured PID/PGID (`smoke-watchdog.ts:42-44`). The deadline is not cancelled by IPC, result delivery, Wrangler observation, or Keeper state.

Those facts establish independence from the Keeper event loop, not from the watchdog's own event loop. Failure of the final kill is not currently propagated into the Supervisor's success decision (Finding 1).

### Wrangler exit status

`observeWranglerExit()` uses the retained subprocess's `exited` promise and `signalCode` (`smoke-keeper.ts:206-225`). Timeout and missing-handle cases remain unknown rather than fabricated success, and group membership is an additional check. The synthetic Bun 1.4.4 metadata probes support the API behavior for exit `42` and SIGTERM, but no live Wrangler exit was observed. The expected group-wide SIGKILL is not itself used to fabricate Wrangler metadata before the Keeper is killed.

### Signal restrictions

Inspection found no `keeper.kill()`, no positive-PID Keeper signaling, and no negative-PGID signaling in the implementation. The only `process.kill()` calls are Keeper/watchdog own-process-group calls with PID `0`. The shim's unused `BunSubprocess.kill()` declaration is not an implementation call and does not change this result.

### Evidence and logs

`ensureUniqueFreshDir()` rejects existing explicit paths and uses `mkdtempSync()` otherwise (`smoke-supervisor.ts:125-143`), before Keeper spawn at line 269. Wrangler stdout/stderr use distinct files (`smoke-keeper.ts:371-402`), and the Supervisor waits after Keeper exit before checking them (`smoke-supervisor.ts:354-377`). Cleanup failure preserves evidence. These blockers are resolved by source inspection. Live Wrangler/workerd flushing remains untested, as the reports correctly acknowledge.

### TypeScript validation

The focused config includes all three source files plus the shim, uses `strict: true`, and passes the documented checks. The shim is narrow and has no blanket `any`; `skipLibCheck` does not suppress errors in these source files. It is still a hand-maintained declaration surface rather than proof against the complete Bun 1.4.4 declarations, so the result should be described as scoped type validation. That limitation is accurately documented and is not itself a blocker.

## Probe evidence and scope

The remediation report provides plausible command/method descriptions for watchdog survival, Keeper-event-loop blockage, initialization shutdown, IPC race handling, synthetic subprocess metadata, path collision, and separate stream paths. The source supports the reported behaviors for the tested paths. The evidence is report-level rather than raw retained probe artifacts, and the fake Keeper/probe sources are not present in the task directory, so those claims cannot be independently replayed from this checkout. In particular, the following remain code inspection or synthetic-probe evidence, not live Wrangler evidence:

- real Wrangler/workerd exit metadata and stream flushing;
- CLEANUP_RESULT timing with real Wrangler;
- post-READY watchdog SIGKILL delivery failure;
- watchdog self-event-loop blockage;
- Supervisor behavior when `INIT_FAIL` is sent while Keeper remains alive.

## Verdict

**NOT APPROVED.** The previous review's main blockers are substantially remediated, and focused typechecking plus the forbidden-signal inspection pass. Findings 1 and 2 must be corrected before the supervisor is safe to advance; Finding 3 must at minimum be reflected in the guarantee language and probe scope. OpenCode may not proceed to root verification or live isolated Wrangler smoke tests under the current implementation.
