# Phase 1 Wrangler Smoke-Test Supervisor Design (Bun 1.4.4 IPC + Keeper `kill(0)`) — `TASK-MCP-COMPATIBILITY`

- **Date:** 2026-12-06
- **Author:** Antigravity (Architect / Planner)
- **Purpose:** Eliminate **all** supervisor-side positive-PID and negative-PGID signaling races (`phase-1-supervisor-review-3.md` High findings) by moving process-group signaling inside the Keeper via Linux `process.kill(0, signal)` over Bun `1.4.4` IPC, with an explicit readiness handshake.

### Revision (2026-12-06) — Review 2 Remediation

- **H1:** Supervisor final `cleanupOutcome` is `success|failed|unknown`. Success requires cleanupResult.failed=false + watchdogReady + keeper observed SIGKILL exit + no other failures. Pre-kill cleanup result alone cannot yield success. Watchdog disappearance/SIGKILL failure => failed/unknown; evidence preserved.
- **M1:** On `INIT_FAIL`, supervisor records failure and explicitly attempts SHUTDOWN (disconnect fallback), awaits bounded exit, fail-closed if keeper already exited.
- **M2:** Deadline mechanism is OS-timed `smoke-watchdog.sh` (`/bin/sh`, `trap '' TERM`, `/usr/bin/sleep` background+verified, `wait`, then `kill -KILL 0`). No Bun.sleep deadline, no watchdog JS event loop dependency. Not hard real-time; OS scheduling/signal delivery may affect timing.

### Revision (2026-12-06) — Supervisor Implementation Remediation

This revision addresses all High/Medium findings in `phase-1-supervisor-implementation-review.md` (verdict NOT APPROVED).

- **Supervisor SHUTDOWN send (H1):** Supervisor retains the Keeper subprocess handle and explicitly sends `{ type: "SHUTDOWN" }` on every normal teardown path (smoke-test success, smoke-test failure, startup failure, handled SIGINT/SIGTERM). Send failure is recorded and triggers IPC disconnect (`proc.disconnect()`) where appropriate so Keeper's disconnect handler can start cleanup; Supervisor then waits boundedly for Keeper exit. No `keeper.kill()` / PID / PGID fallback.
- **Independent hard deadline (H2):** Removed the cancellable JS `setTimeout` hard-deadline. Keeper spawns an OS-level watchdog process (`smoke-watchdog.ts`, run by Bun) in the **same process group** (no `setsid`) before initiating group-wide SIGTERM. Watchdog ignores SIGTERM, emits `READY` on stdout, then sleeps the grace deadline and calls `process.kill(0, "SIGKILL")` (own process group, no captured numeric PID/PGID). Keeper waits for watchdog readiness before SIGTERM. If watchdog fails to initialize/readiness is not observed, Keeper fails closed, records the limitation, does not claim a guaranteed cleanup deadline, still attempts best-effort SIGTERM, and exits nonzero (evidence preserved). Watchdog signal-delivery failure is detected/reported by: watchdog stderr/exit code (nonzero on startup/runtime error), and Keeper fail-safe (`watchdog deadline elapsed but keeper still alive; exiting nonzero`) if it remains alive past deadline.
- **Accurate Wrangler exit (H4):** Keeper observes actual Wrangler exit via `proc.exited` and `proc.signalCode` (Bun-supported). No fabricated `exitCode: 0` or inferred signal. If exit cannot be observed, result records `wranglerExitObserved:false` and `wranglerExitObservationError` and cleanup is failed.
- **No external Keeper signaling (H5):** No `keeper.kill()`, no positive-PID, no negative-PGID signaling anywhere in supervisor/keeper/watchdog.
- **Evidence uniqueness (H6):** Supervisor creates evidence/tmp dirs atomically (`mkdtempSync` or explicit path that must not already exist). Reuse/collision fails before spawning Keeper or Wrangler. Logs are created inside the fresh evidence dir.
- **Typecheck (H3):** Repo has no `@types/bun`. Focused typecheck is reproducible via scoped `tsconfig.supervisor-check.json` + local `supervisor-shim.d.ts` (no new deps). Both `tsc -p .../tsconfig.supervisor-check.json` and `bun check` (with shim included) pass.
- **Verified Runtime & Utilities:**
  - Bun `1.4.4` (`/home/hendra/.bun/bin/bun`, `/home/hendra/.bun/bin/bunx`)
  - `setsid` (`/usr/bin/setsid`), `ps` (`/usr/bin/ps`), `ss` (`/usr/bin/ss`), `curl` (`/usr/bin/curl`)
  - Zero third-party dependencies; no Node.js supervisor; no cgroups/containers.

---

## 1. Architecture: Zero External PID/PGID Signaling

The external Supervisor (`$EVIDENCE_DIR/smoke-supervisor.ts`) **never** calls:
- `process.kill(-keeperPid, ...)`
- `process.kill(keeperPid, ...)`
- `Subprocess.kill()` on Keeper
- Positive-PID `SIGUSR1`
- `/proc` fingerprints, `ps` snapshots as signal authorization, or `sleep(0)`/`exitCode`/`signalCode` reuse guards.

Instead, process-group cleanup is **Keeper-owned** using Linux `process.kill(0, signal)` (which targets the calling process's own current process group, never a stale numeric PGID) triggered via **Bun IPC** (`Bun.spawn({ ipc })` / `keeper.send()` / `process.on("message")`).

### Verified Bun `1.4.4` Probes vs. Source-Confirmed Behavior
- **Verified by actual Bun `1.4.4` probes on Linux:**
  1. `Bun.spawn(["/usr/bin/setsid", "/home/hendra/.bun/bin/bun", keeperPath], { ipc(msg) { ... } })` preserves the IPC channel across `setsid` + `exec` and sets `PID === PGID === SID` on Keeper.
  2. Keeper's child spawned via `Bun.spawn(["sleep", ...])` without `setsid` inherits `PGID === KEEPER_PID` and `SID === KEEPER_SID`.
  3. `process.on("message", ...)` and `process.send(...)` exchange JSON messages reliably between Supervisor and Keeper.
  4. `process.kill(0, "SIGTERM")` inside Keeper signals both Keeper (which survives via `process.on("SIGTERM", () => {})`) and Keeper's child (which terminates with `signalCode === "SIGTERM"`).
  5. `process.kill(0, "SIGKILL")` inside Keeper terminates Keeper (`signalCode === "SIGKILL"`) and any remaining group members.
  6. `process.on("disconnect", ...)` fires in Keeper when Supervisor exits unexpectedly, allowing Keeper to self-trigger cleanup.
  7. Separate `stdout: Bun.file(outPath)` and `stderr: Bun.file(errPath)` capture 100% of both streams without truncation.
- **Not yet verified against live Wrangler (pending execution):**
  - End-to-end `wrangler dev` + `workerd` stream flushing and `CLEANUP_RESULT` timing under real Wrangler startup/teardown.

---

## 2. Explicit Readiness Protocol & Keeper Initialization

Keeper (`$EVIDENCE_DIR/smoke-keeper.ts`) executes initialization in strict order before emitting `READY`:

1. Install `process.on("SIGTERM", () => {})` (keeps Keeper alive during `SIGTERM` grace period).
2. Register `process.on("message", ...)` (handles `{ type: "SHUTDOWN" }`) and `process.on("disconnect", ...)` (triggers idempotent cleanup if Supervisor exits unexpectedly).
3. Verify own identity via `ps -p ${process.pid} -o pid=,pgid=,sid=` (`2,000 ms` `Bun.spawnSync` timeout): assert `pid === pgid && pid === sid`. On failure, send `{ type: "INIT_FAIL", reason }` and `process.exit(1)`.
4. Spawn Wrangler (`bunx wrangler dev --config ... --persist-to ... --ip 127.0.0.1 --port 8799 --show-interactive-dev-session false`) **without** `setsid`, with `stdout: Bun.file(wranglerStdoutPath)` and `stderr: Bun.file(wranglerStderrPath)` (separate files in `$EVIDENCE_DIR`).
5. Verify Wrangler's `PGID === process.pid` and `SID === process.pid` via `ps -p ${wrangler.pid} -o pid=,pgid=,sid=` and confirm Wrangler has not exited prematurely.
6. Send `{ type: "READY", keeperPid, keeperPgid, keeperSid, wranglerPid, wranglerPgid, wranglerSid }` over IPC.

**Supervisor Readiness Gate:**
- Supervisor awaits `READY` with a `10,000 ms` init deadline (`initState: "PENDING" -> "READY" | "FAILED"`).
- Supervisor **must NOT** perform process-group cleanup before `READY`.
- If `SIGINT`/`SIGTERM` is latched while `initState === "PENDING"`, Supervisor records `shutdownRequestedDuringInit = true` and waits (up to the remaining init deadline) for either `READY` (then sends `{ type: "SHUTDOWN" }`) or `INIT_FAIL` / `keeper.exited` (fails closed, retains `$TMP_SMOKE_DIR`).

---

## 3. Keeper-Owned Cleanup & Shutdown State Machine

On `{ type: "SHUTDOWN" }` IPC message (or `process.on("disconnect")`):

**Guaranteed SIGKILL (remediated):**
Both `SHUTDOWN` IPC message and IPC disconnection invoke the same idempotent `beginCleanup()` state transition. Before sending group-wide SIGTERM, Keeper spawns an independent OS-level watchdog process (`smoke-watchdog.ts`, same process group, no setsid) and waits for its readiness line. The watchdog ignores SIGTERM and, at the grace-period deadline, sends `process.kill(0, "SIGKILL")` to its own process group (no captured numeric PID/PGID). The deadline is independent of Keeper's JS event loop and is not canceled by IPC failure, CLEANUP_RESULT failure, Wrangler exit, or Supervisor acknowledgment. If watchdog startup/readiness fails, Keeper fails closed (no guaranteed-deadline claim), records the limitation/evidence, attempts best-effort SIGTERM, and exits nonzero. No external PID/PGID signaling fallback is permitted.

1. **Idempotency:** `if (cleaningUp) return; cleaningUp = true;`
2. **Phase A (`SIGTERM`):** Call `process.kill(0, "SIGTERM")`. Keeper catches `SIGTERM` and stays alive; Wrangler and cooperative descendants in the group receive `SIGTERM`.
3. **Grace period (`5,000 ms`):** `await Promise.race([wrangler.exited, Bun.sleep(5000)])`. Check `ps -eo pid=,pgid=,stat=` (`2,000 ms` timeout) for any non-keeper rows remaining in `pgid === process.pid`.
4. **Report result before `SIGKILL`:** Send `{ type: "CLEANUP_RESULT", wranglerExited, wranglerExitCode, wranglerSignalCode, graceTimedOut, nonKeeperMembersRemaining }` over IPC to Supervisor.
5. **Final `SIGKILL`:** Call `process.kill(0, "SIGKILL")` as the final operation (terminates Keeper and any remaining group members). No further operations execute after `SIGKILL`.

**Supervisor Reap & Termination Accounting:**
- Supervisor awaits `Promise.race([keeper.exited, Bun.sleep(8000)])` (covering `5,000 ms` grace + `2,000 ms` `ps` + `SIGKILL`).
- `keeperExitObserved` and `keeperReapConfirmed` are set `true` **only** when `keeper.exited` resolves.
- `processTerminatedOk = true` **only** when `keeperExitObserved && keeperReapConfirmed && cleanupResult?.wranglerExited === true && cleanupResult?.graceTimedOut === false && cleanupResult?.nonKeeperMembersRemaining === 0 && !cleanupFailed`.

---

## 4. Failure Matrix (All 9 Required Failure Modes)

| Failure Mode | Supervisor / Keeper Behavior | `cleanupFailed` | `$TMP_SMOKE_DIR` |
| :--- | :--- | :--- | :--- |
| **Keeper startup failure** | `keeper.exited` resolves before `READY` or `10,000 ms` init timeout expires; no `-PGID`/PID signaling attempted. | `true` | Retained |
| **PGID/SID verification failure** | Keeper sends `{ type: "INIT_FAIL" }` and exits `1` before spawning Wrangler. | `true` | Retained |
| **Wrangler spawn failure** | Keeper sends `{ type: "INIT_FAIL" }` / exits `1` before `READY`; no group cleanup needed. | `true` | Retained |
| **Shutdown requested during init** | Latches signal/abort; waits boundedly for `READY` -> sends `SHUTDOWN` (or fails closed if `INIT_FAIL`/exit). | `true` if `INIT_FAIL`/timeout | Retained unless clean `READY`->`SHUTDOWN` |
| **Keeper crash after Wrangler starts** | `keeper.exited` resolves while `!shutdownRequested`; Supervisor **never** signals PID/PGID, runs port check, reports cleanup limitation. | `true` | Retained |
| **IPC disconnect / `send()` failure** | Supervisor catches `send()` error / disconnect, does **not** fall back to PID signaling, awaits bounded `keeper.exited`, runs port check. (Keeper's `disconnect` handler self-triggers `kill(0)` cleanup if still alive.) | `true` | Retained |
| **`SIGTERM` grace timeout** | `CLEANUP_RESULT` reports `graceTimedOut: true` or `nonKeeperMembersRemaining > 0` before Keeper executes `process.kill(0, "SIGKILL")`. | `true` | Retained |
| **`SIGKILL` delivery failure / timeout** | `keeper.exited` does not resolve within `8,000 ms` shutdown budget; `keeperReapConfirmed = false`. | `true` | Retained |
| **Port `8799` still occupied after Keeper exits** | `verifyPortReleasedFailClosed(8799)` (`ss -ltn` strict parser + `curl --max-time 2` `exitCode === 7`) fails. | `true` | Retained |

---

## 5. Residual Limitations & Resolution Assessment

5.1. Does this genuinely eliminate both H1 High findings?
   - **Yes.** Supervisor never calls `process.kill(keeperPid, ...)` or `process.kill(-keeperPgid, ...)` and never authorizes signals from stale numeric PID/PGID snapshots. Group signaling occurs exclusively inside Keeper via `process.kill(0, ...)` on its own current process group.
5.2. **Remaining limitations (explicitly documented):**
   - **Keeper crash after Wrangler starts:** If Keeper is externally `SIGKILL`ed after spawning Wrangler, Supervisor cannot safely signal Wrangler without risking PID/PGID reuse; it fails closed, retains evidence/temp dir, and relies on `verifyPortReleasedFailClosed(8799)` to report any lingering listener.
   - **Detached/reparented descendants (H2):** A descendant that calls `setsid()` leaves the Keeper's PGID/SID containment boundary and becomes leader of a new session/process group (accepted for this local, inert, pre-auth smoke test).
   - **Synchronous `Bun.spawnSync` probe delay (M3):** `SIGINT`/`SIGTERM` arriving during a `curl` `spawnSync` call is latched upon return (bounded `<= 8,000 ms`).
   - **Pending execution verification:** `smoke-supervisor.ts` and `smoke-keeper.ts` are materialized in `$EVIDENCE_DIR` at execution time; live Wrangler stream flushing and `CLEANUP_RESULT` must be verified during execution.