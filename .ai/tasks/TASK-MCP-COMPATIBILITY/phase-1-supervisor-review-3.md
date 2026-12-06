# Phase 1 Independent Supervisor Review 3 — `TASK-MCP-COMPATIBILITY`

- **Reviewer:** Codex (Principal Engineer / independent reviewer)
- **Date:** 2026-12-06
- **Reviewed:**
  - `phase-1-supervisor-design.md`
  - `phase-1-completion-plan.md`
  - `phase-1-completion-plan-reconciliation.md`
  - `phase-1-supervisor-review-2.md`
- **Scope:** Design and plan review only. No application source, planning document, root test, Wrangler smoke test, deployment, or production resource was modified or run.
- **Runtime checked:** Bun `1.4.4` on Linux.
- **Verdict:** **NOT APPROVED**

## Executive conclusion

The Keeper redesign fixes the earlier numeric-session admission problem on the normal path: Linux `setsid` makes the Keeper the session and process-group leader, and a Wrangler child launched without `setsid` inherits that group. The design also correctly makes Keeper reap completion depend on `keeper.exited`, rather than on a reused PID appearing non-zombie.

It does not establish the claimed H1 guarantee. The `await Bun.sleep(0)` check is a scheduling guard, not an atomic kernel ownership operation. An external Keeper termination can occur after the final state check and before either negative-PGID signal. The Keeper's numeric PID/PGID can then be reused before `process.kill(-keeperPgid, signal)`, allowing an unrelated process group to be signaled. The same race independently applies to the positive-PID `SIGUSR1` release. `exitCode === null` and `signalCode === null` are Bun subprocess bookkeeping state, not a reservation against external termination or PID reuse.

The documents also require readiness but do not define an explicit readiness handshake/state that must precede process-group signaling. H3 is directionally corrected by separate fresh paths, but remains implementation-unverified as the supervisor is still generated rather than reviewable source.

## Evidence and API assessment

### `setsid`, PGID inheritance, and Keeper lifetime

The Linux claim in `phase-1-supervisor-design.md` §1.1 is correct under the stated normal startup path. A direct Bun `1.4.4` probe using:

```text
Bun.spawn(["/usr/bin/setsid", "/home/hendra/.bun/bin/bun", ...])
```

reported the spawned PID with identical `pid`, `pgid`, and `sid` values in `ps`. `setsid` creates a new session whose leader is also the process-group leader; `exec` does not change that PID. A child launched without `setsid` inherits the parent's process group and session unless the child/runtime itself deliberately creates a new one. The Wrangler command shown has no such option. This does not prevent a detached descendant from calling `setsid`, which remains the documented H2 limitation.

Bun `1.4.4` exposes the APIs used by the design: `Bun.spawn`, `Bun.sleep`, `Bun.file`, `process.kill`, and subprocess `exited`, `exitCode`, `signalCode`, `send`, and `disconnect`. A probe also showed the expected transition from `exitCode === null` before completion to `exitCode === 0` after `await subprocess.exited`.

Those observations do not prove atomic signaling. `subprocess.exited` is an asynchronous completion notification, and `exitCode`/`signalCode` being null means Bun has not recorded subprocess completion; it does not prove that the kernel process is still alive at every later instruction.

## Findings

### High — H1: the negative-PGID signal is still vulnerable after the final check

**Affected design sections:** `phase-1-supervisor-design.md` §1.3, §3 Phase A and Phase B; `phase-1-completion-plan.md` §4.3.3, §4.5; reconciliation §H1.1 and §H1.2.

**Failure scenario:**

1. Keeper is alive; `keeperExitObserved === false`, `keeper.exitCode === null`, and `keeper.signalCode === null` pass.
2. Before the next `process.kill(-keeperPgid, ...)`, Keeper receives an external `SIGKILL`, crashes, or otherwise exits.
3. The kernel removes the old process-group leader and a newly created unrelated process group reuses the numeric PGID.
4. Supervisor calls `process.kill(-keeperPgid, "SIGTERM")` or `"SIGKILL"` and signals the unrelated group.

The single-threaded JavaScript turn prevents Bun's event-loop callback from being processed between the check and the call. It does not prevent an external signal, kernel exit, scheduling, and PID/PGID reuse during that interval. The same-turn guard therefore narrows observation delay but does not provide the claimed identity guarantee. The documents explicitly consider external Keeper `SIGKILL`, so this is within the documented failure scenarios, not a purely hypothetical application threat.

**Minimum required resolution:** Remove the claim that the current negative-PGID operation is identity-safe. Before implementation, use a kernel ownership boundary that survives/atomically rejects this race (for example, a verified cgroup/job-control primitive), or redesign cleanup so no unverified numeric process-group signal is issued. If retaining a process-group approach, the implementation must demonstrate an ownership primitive stronger than `sleep(0)`, `exitCode`, `signalCode`, or an asynchronous callback; a bounded probe cannot establish that guarantee.

### High — H1: positive-PID Keeper release has the same identity defect

**Affected design sections:** `phase-1-supervisor-design.md` §1.1, §3 Keeper Release & Reap; `phase-1-completion-plan.md` §4.3.3 and §4.5.1.

**Failure scenario:** After Phase A, the supervisor checks Keeper state and then calls `process.kill(keeper.pid, "SIGUSR1")`. Keeper is externally terminated before the call, and its numeric PID is reused. The positive-PID signal is delivered to the replacement process. A positive PID is not inherently safer than a negative PGID; it only narrows the target when the PID remains owned.

**Minimum required resolution:** Eliminate the positive-PID release signal. Bun `1.4.4` exposes `subprocess.send`/`disconnect`, so an IPC shutdown message is a plausible simpler replacement, but the exact `Bun.spawn({ ipc })` configuration, message delivery, handler-registration ordering, and failure behavior must be verified in the generated supervisor. If IPC is unavailable or untrustworthy for this lifecycle, retain the Keeper and evidence rather than signaling a numeric PID after an unproven liveness check.

### Medium — Keeper readiness is described but not an explicit gating invariant

**Affected design sections:** `phase-1-supervisor-design.md` §1.1–§1.2 and §3 Startup; `phase-1-completion-plan.md` §4.3.1–§4.3.3; reconciliation §H1.1.

**Failure scenario:** `Bun.spawn()` returns before the Keeper has installed its signal handlers, established/communicated its PID/PGID/SID identity, or successfully launched Wrangler. An abort or startup-failure path reaches cleanup. The plan has an anchor `ps` check and a health poll, but does not define a Keeper readiness message/state that proves all required conditions before any group signal is authorized. A health response alone is not a proof that the Keeper handler was installed and the intended Wrangler child was launched according to the Keeper lifecycle.

**Minimum required resolution:** Define a fail-closed readiness protocol. The Keeper must report readiness only after: its SIGTERM/SIGUSR1 (or replacement IPC) handlers are installed; its own PID/PGID/SID identity is established; and Wrangler has been successfully spawned. The supervisor must permit group cleanup signaling only after that readiness record and its corresponding anchor checks are validated. Before readiness, startup failure must retain evidence and avoid negative-PGID cleanup authorization.

### Medium — Bun signal-handler and startup-failure timing remains implementation-unverified

**Affected design sections:** `phase-1-supervisor-design.md` §1.1, §3 signal latching; `phase-1-completion-plan.md` §4.3.3–§4.3.4.

**Failure scenario:** Keeper crashes, throws an unhandled exception, receives a signal before handler registration, or Wrangler fails before the intended lifecycle message is emitted. The plan says the supervisor fails closed when `keeperExitObserved` is observed, but the actual generated Keeper/supervisor source is absent, so handler registration order, error propagation, exactly-once shutdown, and stdout event parsing cannot be confirmed.

**Minimum required resolution:** Include the generated supervisor and Keeper source in the execution evidence or provide it for review before approval. Make startup failure, pre-handler signals, unhandled exceptions, and interrupted cleanup explicit state transitions. A Keeper crash may legitimately leave the evidence directory and report cleanup failure; it must not authorize a numeric PGID/PID signal after anchor loss.

## H2 and H3 disposition

H2 remains acceptable for the stated local, inert, pre-auth smoke-test threat model. The documents explicitly limit the guarantee to cooperative descendants in the Keeper PGID and acknowledge detached/reparented descendants. The port check is only an additional listener check and must not be described as proof that every detached process exited.

H3 is design-correct but not implementation-verified. Fresh `$EVIDENCE_DIR` plus distinct `wrangler.stdout.log` and `wrangler.stderr.log` paths removes the prior same-path overwrite risk. Complete capture and flush cannot be claimed until the actual generated Keeper is executed and both files are checked after `wrangler.exited`.

## Previously resolved findings

No regression was found in the reviewed documents for the already-resolved path, isolation, workspace-scope, or smoke-matrix findings. This review does not reopen those findings. The only process-cleanup regressions identified here are the two signal-identity races above and the missing explicit readiness gate.

## Final decision

**NOT APPROVED.** The Keeper architecture correctly establishes PID = PGID = SID on normal Linux startup and improves the earlier reuse analysis, but the proposed `sleep(0)`/`exitCode`/`signalCode` checks do not make either negative-PGID signaling or positive-PID signaling identity-safe. OpenCode may not implement the supervisor or proceed with Phase 1 verification until the signal-ownership design, Keeper readiness gate, and implementation-level Bun 1.4.4 evidence are corrected and independently reviewed.
