# Phase 1 Supervisor Implementation Remediation Report

- Date: 2026-12-06
- Implementer: OpenCode (Iceman Free)
- Scope: Remediate all blockers in `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-supervisor-implementation-review.md` (verdict NOT APPROVED)
- Constraint compliance: No MCP application source changes. No root tests. No live Wrangler smoke tests. No deployment/DB/production mutation. No commits/pushes. Bun 1.4.4 only.

## Files changed

- `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-supervisor.ts` (rewritten)
- `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-keeper.ts` (rewritten)
- `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-watchdog.ts` (new; narrowly necessary watchdog helper)
- `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/supervisor-shim.d.ts` (new; local typecheck shim, no runtime dep)
- `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/tsconfig.supervisor-check.json` (new; focused typecheck config)
- `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/implementation-report.md` (updated)
- `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/final-report.md` (updated)
- `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-supervisor-design.md` (updated)
- `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-completion-plan.md` (updated revision note)
- `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-completion-plan-reconciliation.md` (updated)

## Finding-by-finding remediation

| Review finding | Correction | Verification evidence |
|---|---|---|
| **H1 High — Supervisor never sends SHUTDOWN** (`smoke-supervisor.ts:285-294`) | Supervisor keeps `Bun.spawn` handle (`keeper`) and calls `keeper.send({type:"SHUTDOWN"})` via `requestShutdown()`. Every normal teardown path attempts SHUTDOWN: post-health success, post-health failure, init-not-ready timeout, shutdown latched before health, handled SIGINT/SIGTERM. Send failure is recorded (`shutdownSendError`), then IPC disconnect is attempted (`keeper.disconnect()`) to trigger Keeper-owned cleanup; Supervisor still waits boundedly for keeper exit and verifies port. No `keeper.kill()`. | Probe with fake READY keeper: supervisor logged `requesting shutdown: post_health_failure`, `SHUTDOWN sent`, received `CLEANUP_RESULT`. Command: `KEEPER_PATH_OVERRIDE=/tmp/opencode/fake_keeper_ready.ts /home/hendra/.bun/bin/bun .ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-supervisor.ts` => evidence showed SHUTDOWN sent and cleanup result received. |
| **H2 High — hard deadline not independent / explicitly cancelled** (`smoke-keeper.ts:94-113,176-225,236-247`) | Removed cancellable JS `setTimeout` hard-deadline. Keeper spawns OS-level watchdog (`smoke-watchdog.ts`, Bun process) in same process group (no setsid) before group-wide SIGTERM. Watchdog installs SIGTERM ignore handler, writes `READY`, sleeps grace seconds, then `process.kill(0,"SIGKILL")` (own process group, no captured numeric PID/PGID). Keeper waits for watchdog readiness (bounded). Watchdog deadline independent of Keeper JS event loop and not cancellable by IPC/CLEANUP_RESULT/wrangler exit. | Probe: setsid fake keeper started real watchdog (2s), printed READY, then busy-loop blocked event loop for 10s; harness sent SIGTERM to group. Result: `{"kind":"exited","code":137,"sig":"SIGKILL","ms":2002}`. Watchdog survived SIGTERM and killed group at deadline despite blocked keeper event loop. |
| **H3 High — final SIGKILL failure not represented accurately / fail-closed** (`smoke-keeper.ts:100-113,242-255,264-275`) | No fake "completed" state. Watchdog init/readiness failure => `watchdogReady=false`, `watchdogError` recorded, cleanup marked failed (`watchdog_not_ready:...`), no guaranteed-deadline claim, best-effort SIGTERM still attempted, keeper exits nonzero after bounded wait. Watchdog runtime/signal-delivery failure is surfaced by watchdog stderr/exit code and by keeper fail-safe (`watchdog deadline elapsed but keeper still alive; exiting nonzero`). Cleanup result includes `watchdogReady`, `watchdogError`, `cleanupFailed`, `cleanupReason`. | Watchdog bad-args probe: `--seconds nope` => `WATCHDOG_ERROR: Error: invalid --seconds: nope`, exit 2. Missing args => exit 2. Init-shutdown probe showed `watchdog_not_ready` recorded and keeper exited nonzero. |
| **H4 High — cleanup result fabricated / did not observe Wrangler** (`smoke-keeper.ts:88-92,169-221,427-439`) | Removed fabricated `wranglerExitCode: 0` / inferred signal. Keeper keeps real `wranglerProc` handle, observes `await proc.exited` with bounded timeout and reads `proc.signalCode`. Result fields: `wranglerExited`, `wranglerExitCode`, `wranglerSignalCode`, `wranglerExitObserved`, `wranglerExitObservationError`. Unknown/unobserved exit => cleanup failed. Group scan is containment evidence, not exit substitute. | Bun API probe: `exit 42` => `{"code":42,"signalCode":null,"exitCode":42}`; SIGTERM => `{"code":143,"signalCode":"SIGTERM","exitCode":null}`. Confirms actual metadata source. Keeper code uses same fields. |
| **H5 Medium — forbidden external Keeper kill fallback remains** (`smoke-supervisor.ts:234-241`) | Removed `keeper.kill()`. No positive-PID or negative-PGID signaling. Supervisor coordinates only via IPC, `keeper.exited`, and port check. On send failure uses `keeper.disconnect()` (IPC disconnection) not kill. | `grep -nP '\bkeeper\.kill\s*\(' ...` => NONE. Manual inspection: no process.kill with keeper pid/pgid. |
| **H6 Medium — evidence-path uniqueness/overwrite prevention not enforced** (`smoke-supervisor.ts:150-160,194-208,131-139`) | `ensureUniqueFreshDir()` uses atomic `mkdtempSync` or explicit path that must not already exist (`existsSync` + `mkdirSync` non-recursive) and rejects non-empty dir. Collision fails before preflight/spawn. Wrangler/keeper logs created inside fresh evidence dir. Evidence preserved on cleanup failure. | Collision probe: `EVIDENCE_DIR_EXPLICIT=/tmp/opencode/existing-evidence ... smoke-supervisor.ts` => fatal `jadwaloka-mcp-evidence path already exists (refusing reuse): ...` before spawn. Successful fake run created unique dirs `/tmp/jadwaloka-mcp-smoke-RlPOkq`, `/tmp/jadwaloka-mcp-evidence-NvZ2uK` with separate `keeper.stdout.log`/`keeper.stderr.log`. |
| **Typecheck 107 errors / no passing typecheck** | Checked `@types/bun`: not installed. No new deps added. Fixed real type issues (`NodeJS.Timeout` removed, `flushAndExit` removed, `__dirname` replaced by `dirname(process.argv[1])`, narrowing fixed). Added scoped `tsconfig.supervisor-check.json` + local `supervisor-shim.d.ts` (minimal typed declarations, no blanket `any`). | `/home/hendra/.bun/bin/bun --version` => `1.4.4`. `./node_modules/.bin/tsc -p .ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/tsconfig.supervisor-check.json` => EXIT 0. `bun check supervisor-shim.d.ts smoke-watchdog.ts smoke-keeper.ts smoke-supervisor.ts` => `✓ No type errors in 3 files`. Original `bun check` without shim still fails due missing repo @types/bun (expected; documented). |

## Focused probe results (Bun 1.4.4, isolated, no live Wrangler)

| Probe | Command / method | Result |
|---|---|---|
| Watchdog readiness + SIGTERM survival + SIGKILL after grace while keeper event loop blocked | setsid fake keeper spawned real `smoke-watchdog.ts --seconds 2`, waited READY, busy-looped 10s; harness sent SIGTERM to group | `SUPERVISOR_SAW=WATCHDOG_READY`; group exited `code=137 signal=SIGKILL ms=2002` (deadline independent of blocked JS loop) |
| Watchdog startup/signal failure reporting | `bun smoke-watchdog.ts --seconds nope` / missing args | `WATCHDOG_ERROR ... invalid --seconds: nope` exit 2; missing args exit 2 |
| Supervisor sends SHUTDOWN on failure path | real supervisor + fake READY keeper override (`KEEPER_PATH_OVERRIDE`) | logs show `requesting shutdown: post_health_failure`, `SHUTDOWN sent`, `CLEANUP_RESULT received` |
| SHUTDOWN received during initialization | real keeper (patched probe copy with harmless child instead of wrangler) + immediate SHUTDOWN IPC | `SHUTDOWN received during init`; `shutdown requested before wrangler spawn; not launching wrangler`; no wrangler spawned (`wrangler_not_spawned`) |
| SHUTDOWN/disconnect race | fake child with message+disconnect handlers; send SHUTDOWN then disconnect | both observed: `GOT={"type":"SHUTDOWN"} n=1` and `DISCONNECT n=1` (idempotent handler required) |
| Accurate Wrangler exit metadata (synthetic) | `Bun.spawn` exit 42 child; SIGTERM child | `{"code":42,"signalCode":null}` and `{"code":143,"signalCode":"SIGTERM"}` |
| No external Keeper signaling | static grep for `keeper.kill(` | NONE (only comment text before reword; reworded, grep clean) |
| Evidence-directory collision rejection | `EVIDENCE_DIR_EXPLICIT=/tmp/opencode/existing-evidence` | fatal before spawn: `path already exists (refusing reuse)` |
| Separate stdout/stderr capture + retention | inspect fake-run evidence dir | unique evidence dir contained separate `keeper.stdout.log` and `keeper.stderr.log`; stderr retained message after exit |

## Watchdog signal-delivery failure detection/reporting

- Startup/readiness failure: watchdog prints `WATCHDOG_ERROR` to stderr and exits 2; Keeper reads readiness with bounded timeout, records `watchdogReady=false` + `watchdogError` (includes stderr snippet), marks cleanup failed, does not claim guaranteed deadline.
- Runtime delivery failure after ready: if `process.kill(0,"SIGKILL")` throws, watchdog catches and exits 2 with `WATCHDOG_ERROR`. If watchdog dies early, Keeper's fail-safe (`await Bun.sleep(deadline+5s)` then "watchdog deadline elapsed but keeper still alive; exiting nonzero") detects and reports failure.
- Successful SIGKILL: watchdog kills its own process group (including itself and Keeper) at deadline; Supervisor observes Keeper exit and records cleanup result/port evidence.

## Limitations / not run

- No live Wrangler smoke tests (forbidden by task).
- No root tests/typecheck/build (forbidden by task).
- `@types/bun` is not installed in repo; adding it would be a new dev dependency and was not approved. Focused typecheck uses local shim + scoped tsconfig (documented).
- The cleanup-result contains wrangler exit metadata when wrangler was spawned; for shutdown-during-init before spawn it reports `wrangler_not_spawned` (accurate, not success).
- Watchdog is Bun-based OS process (satisfies "Bun 1.4.4 / no Node runtime" constraint).
- Real end-to-end Wrangler lifecycle still requires the approved isolated smoke run.

## Status

Remediation implemented for the reviewed blockers with focused probe evidence. Not claiming Phase 1 completion/approval.

---

## Review 2 Remediation (2026-12-06)

Scope: address only 3 findings in `implementation-review-2.md` (verdict NOT APPROVED).

### H1 — Watchdog SIGKILL failure must never yield successful cleanup

**Fix (supervisor):** Added explicit `cleanupOutcome` (`success|failed|unknown`) separate from cleanup attempt/result. Success requires ALL: `cleanupResult` received, `cleanupResult.cleanupFailed===false`, `watchdogReady===true`, `keeperExitObserved===true`, `keeperSignalCode==="SIGKILL"` (expected watchdog group-kill), and no other recorded failures (port/logs/send/etc.). Any other keeper exit (code 1, exit 0, other signal) after a "successful" pre-kill cleanup result => `cleanupOutcome=failed`. Missing result / missing SIGKILL evidence / ambiguous disappearance => failed/unknown (never success). Evidence preserved on any non-success outcome.

**Fix (keeper):** Watches watchdog process exit; if watchdog exits unexpectedly before group kill, keeper logs and exits 1 (fail-safe). Group-member scan excludes watchdog PID and its child PIDs (so watchdog/sleep are not miscounted as leaked wrangler members).

**Probe (SIGKILL failure / ambiguous watchdog termination):** fake keeper sent `CLEANUP_RESULT` with `cleanupFailed:false, watchdogReady:true, nonKeeperMembersRemaining:0` then exited code 1 (simulated watchdog SIGKILL failure / fail-safe exit). Supervisor result:
- command: `KEEPER_PATH_OVERRIDE=/tmp/opencode/fake_keeper_h1.ts /home/hendra/.bun/bin/bun .ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-supervisor.ts`
- diagnostics: `cleanupResult.cleanupFailed=false`, `cleanupResult.watchdogReady=true`, `keeperExitObserved=true`, `keeperExitCode=1`, `keeperSignalCode=null`, `portPost.ok=true`, `cleanupOutcome="failed"`, `cleanupFailed=true`, exit 1, evidence preserved.
This proves success is not reported from pre-kill cleanup result, watchdog READY, keeper exit alone, or port released alone.

### M1 — INIT_FAIL must attempt explicit SHUTDOWN

**Fix:** On `INIT_FAIL`, supervisor records failure and explicitly attempts `requestShutdown(keeper,"keeper_init_fail")` (unless keeper already exited, in which case it records `init_fail_keeper_already_exited` and remains fail-closed). Send failure uses existing disconnect fallback. Bounded wait still applies. Init-fail branch is prioritized over READY race.

**Probes:**
- INIT_FAIL, keeper stays alive: `KEEPER_PATH_OVERRIDE=/tmp/opencode/fake_keeper_init_fail.ts ... smoke-supervisor.ts` => logs `requesting shutdown: keeper_init_fail`, `SHUTDOWN sent`, `CLEANUP_RESULT received`; diagnostics `shutdownRequested:true shutdownSent:true initFail.reason=simulated_init_fail`.
- INIT_FAIL then keeper exits immediately (race): `KEEPER_PATH_OVERRIDE=/tmp/opencode/fake_keeper_init_fail_exit.ts ...` => `keeper exited after INIT_FAIL; shutdown not deliverable`, `init_fail_keeper_already_exited`, fail-closed exit 1. No external signal.

### M2 — Remove overclaimed watchdog deadline independence

**Fix:** Replaced Bun.sleep watchdog (`smoke-watchdog.ts` previous implementation) with OS-timed `smoke-watchdog.sh` (`/bin/sh`, `trap '' TERM`, background `/usr/bin/sleep $SECONDS`, verify running via `kill -0` + `ps` state/comm before READY, `wait` on OS sleep, then `kill -KILL 0`). Keeper spawns the .sh directly (no Bun event loop in watchdog). `smoke-watchdog.ts` kept as compat wrapper only.

**Environment verification:** /usr/bin/sleep inherits ignored SIGTERM disposition (Linux probe: sleep remained alive after group SIGTERM; watchdog.sh survived). No hard real-time guarantee claimed; OS scheduling/signal delivery can affect timing.

**Probes:**
- OS-timed watchdog with keeper JS event loop blocked: setsid keeper busy-looped 10s, watchdog.sh seconds=2, SIGTERM sent to group => `{"kind":"exited","code":137,"sig":"SIGKILL","ms":2002}`.
- Sleep startup failure: modified watchdog.sh with nonexistent sleep path => `WATCHDOG_ERROR:sleep_not_running`, exit 2, no READY.
- Existing typechecks: `tsc -p .ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/tsconfig.supervisor-check.json` EXIT 0; `bun check supervisor-shim.d.ts smoke-watchdog.ts smoke-keeper.ts smoke-supervisor.ts` => no type errors.

### Remaining limitations
- No live Wrangler smoke tests.
- No root tests/build.
- No forced SIGKILL-syscall-returns-error injection at OS level (simulated by watchdog early-exit/fail-safe path; supervisor still fails closed).
- OS scheduling can affect watchdog timing (not hard real-time). 
- @types/bun not installed in repo; local shim used for focused typecheck.

---

## Review 3 Remediation (2026-12-06)

Scope: only H1/H2 from `implementation-review-3.md`. M1 and core M2 preserved.

### H1 — Keeper SIGKILL does not prove watchdog-originated cleanup

**Investigation:** Watchdog is spawned by Keeper (grandchild of Supervisor). Supervisor cannot `waitpid` watchdog exit status. Watchdog cannot send post-signal success message because successful `kill -KILL 0` kills watchdog too. A pre-signal intent marker can be written, but is not proof of successful kill. Keeper SIGKILL proves Keeper was SIGKILLed, not who originated it.

**Changes:**
- `smoke-watchdog.sh`: writes intent marker (`arg2`) before `kill -KILL 0` (pre-signal intent record only).
- `smoke-keeper.ts`: passes intent marker path to watchdog; reports `watchdogPid` in CLEANUP_RESULT.
- `smoke-supervisor.ts`: records watchdog intent marker existence and watchdogPid; **never classifies cleanup as `success`** in this architecture. When pre-kill checks pass + keeper SIGKILL observed + port/logs ok, outcome is `unknown` with `cleanup_outcome_unknown_watchdog_origin_unproven` (evidence preserved). Fail/unknown remain fail-closed.

**Why not success:** no defensible independent proof of watchdog-originated SIGKILL. Keeper SIGKILL alone = ambiguous (external signal/crash possible). Intent marker alone = not proof kill succeeded.

**Smallest architectural change for reliable success reporting:** make watchdog a direct Supervisor-observed child process whose exit status/signal can be waitpid-observed by Supervisor, while still signaling keeper's process group without captured numeric PID/PGID. This requires an OS/launch mechanism that places watchdog in keeper's group without numeric PGID signaling (or an accepted explicit design change). Until then, success remains unclaimable.

**Evidence:** normal watchdog run wrote intent marker and exited SIGKILL (~978ms). But supervisor outcome remains `unknown` by design.

### H2 — Interrupted watchdog sleep cannot trigger successful early cleanup

**Change (`smoke-watchdog.sh`):** `wait` nonzero status => log `WATCHDOG_ERROR:sleep_wait_failed status=$wait_status` and `exit 2` (NO SIGKILL). Also verifies sleep no longer running after wait before signaling. Only wait status 0 allows SIGKILL path.

**Probes (actual):**
- Normal completion: `setsid /bin/sh smoke-watchdog.sh 1 /tmp/opencode/wd-intent.marker` => READY, exit 137 SIGKILL, ~978ms, marker `sigkill_intent=1` written.
- Abnormal sleep termination (SIGKILL to sleep child): watchdog reported READY, sleep child killed with SIGKILL => watchdog exited code 2, stderr `Killed` + `WATCHDOG_ERROR:sleep_wait_failed status=137`, no SIGKILL issued (timeout would have occurred if it hung; it exited). PASS (no premature group SIGKILL).
- Sleep startup failure (nonexistent sleep binary): exit 2, `WATCHDOG_ERROR:sleep_not_running`, no READY. PASS.
- SIGINT to watchdog group: watchdog died from SIGINT (130) without issuing group SIGKILL. PASS (no premature SIGKILL).

### Preserved / rechecked
- M1 INIT_FAIL probe: SHUTDOWN sent, `shutdownSent:true`. PASS.
- Typecheck: `tsc -p .../tsconfig.supervisor-check.json` EXIT 0; `bun check` no type errors. PASS.

### Limitations
- Success is intentionally unclaimable in current architecture (origin unproven). Evidence preserved as unknown.
- No live Wrangler smoke tests. No root tests/build.
- No OS-level forced kill() syscall error injection; simulated by abnormal sleep/wait failure and fail-safe paths.
- OS scheduling/signal delivery may affect timing.
