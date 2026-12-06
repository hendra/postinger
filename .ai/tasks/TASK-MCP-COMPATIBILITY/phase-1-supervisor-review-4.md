# Phase 1 Independent Supervisor Review 4 — `TASK-MCP-COMPATIBILITY`

- **Reviewer:** Codex (Principal Engineer / independent reviewer)
- **Date:** 2026-12-06
- **Reviewed:**
  - `phase-1-supervisor-design.md`
  - `phase-1-completion-plan.md`
  - `phase-1-completion-plan-reconciliation.md`
  - `phase-1-supervisor-review-3.md`
- **Scope:** Bun `1.4.4` supervisor architecture only. No application source, planning document, root test, Wrangler smoke test, deployment, or production resource was modified or run.
- **Verdict:** **APPROVED WITH CHANGES**

## Executive conclusion

The redesign resolves both Review 3 High findings. The Supervisor has no positive-PID or negative-PGID signaling path; group signaling is Keeper-owned through `process.kill(0, ...)`. `setsid` creates a dedicated Keeper session/process group, Wrangler is explicitly spawned without `setsid`, and the READY gate prevents cleanup authorization before the Keeper has installed handlers, verified identity, and spawned Wrangler.

The architecture is suitable for the isolated, inert, pre-auth local smoke test, subject to one implementation-level lifecycle correction: Keeper cleanup must guarantee that `process.kill(0, 'SIGKILL')` remains the final operation even if IPC disconnects or CLEANUP_RESULT delivery fails during cleanup. The current `cleaningUp` guard can suppress a concurrent disconnect path, and the design does not explicitly require a `try/finally` or equivalent best-effort-send/finally-kill structure.

## H1 — Process-group signaling

H1 is resolved.

- The external Supervisor is explicitly forbidden from calling `process.kill()` with Keeper PID/PGID, `keeper.kill()`, `Subprocess.kill()`, or an equivalent fallback. It uses IPC only.
- All group signaling is inside Keeper using `process.kill(0, 'SIGTERM')` and `process.kill(0, 'SIGKILL')`.
- `setsid` starts Keeper as `PID === PGID === SID`, creating a dedicated session and group before Wrangler starts. Wrangler is spawned directly, without `setsid`, and the Keeper verifies Wrangler has the Keeper PGID/SID before READY.
- The Supervisor is outside that group. An unrelated process cannot join a process group in Keeper's separate session under the stated Linux model; ordinary descendants can inherit it. The design does not change Keeper session/group membership after startup.
- Keeper installs a SIGTERM handler before READY, so its own group-wide SIGTERM does not terminate the Keeper before the grace period and result report. SIGKILL is specified as the final operation, with no cleanup work after it.
- Keeper crash after Wrangler startup remains fail-closed: the Supervisor does not signal a numeric PID/PGID, retains evidence, and performs only the bounded port check.

## H2 — IPC lifecycle

The Bun `1.4.4` API choices are supported by the documented probes: parent `Subprocess.send()`/`Bun.spawn({ ipc })`, child `process.on('message')`, and child `process.on('disconnect')` are all represented and were probed. The lifecycle state is otherwise coherent:

- READY is emitted only after signal handlers, IPC handlers, Keeper identity, Wrangler spawn, Wrangler group identity, and non-premature exit checks succeed.
- `cleaningUp` provides an exactly-once entry gate for SHUTDOWN and disconnect, including near-simultaneous delivery. The Supervisor does not assume a particular ordering between IPC messages, disconnect, and `keeper.exited`; it waits on the explicit cleanup result and subprocess exit with bounded deadlines.
- Normal order is SHUTDOWN → SIGTERM/grace → CLEANUP_RESULT → Keeper-owned SIGKILL → `keeper.exited`. Cleanup success requires both the result payload and observed Keeper exit.
- Startup failure, Keeper crash, send failure, IPC disconnect, grace timeout, SIGKILL timeout, and port-check failure all retain evidence and avoid external signaling.

### Finding 1 — Cleanup can stop before final group SIGKILL

**Severity:** Medium

**Affected sections:** `phase-1-supervisor-design.md` §3 steps 1, 4, and 5; §4 “IPC disconnect / send() failure”; `phase-1-completion-plan.md` §4.3.3 and §4.5.

**Failure scenario:** Keeper receives SHUTDOWN and sets `cleaningUp = true`. During the grace period or while sending CLEANUP_RESULT, the Supervisor exits or the IPC channel disconnects. The disconnect handler runs but returns because `cleaningUp` is already true. If the CLEANUP_RESULT send throws, rejects, or otherwise aborts the cleanup continuation, the specified final `process.kill(0, 'SIGKILL')` is not reached. Wrangler or another cooperative group member can remain alive until the Supervisor timeout and port check, while Keeper has no second cleanup attempt.

**Minimum required correction:** Implement cleanup so CLEANUP_RESULT delivery is best effort and the final `process.kill(0, 'SIGKILL')` is in a `finally`-equivalent path that executes after every bounded cleanup failure. Preserve the idempotency gate, but record send/disconnect failure and ensure the first cleanup invocation cannot leave the group without attempting final SIGKILL. Add focused implementation evidence for SHUTDOWN/disconnect races and CLEANUP_RESULT send failure. The Supervisor must continue to treat any such failure as cleanup failure and retain evidence.

This is a bounded cleanup-correctness issue, not an unsafe-signaling issue: the correction must not add a PID or PGID fallback.

### Finding 2 — H2 residual-limit wording is technically inaccurate

**Severity:** Low

**Affected section:** `phase-1-supervisor-design.md` §5, H2 residual-limit bullet.

**Failure scenario:** A reader could interpret “leaves `PGID = keeper.pid`” as saying that a `setsid()` descendant remains in the Keeper's process group, understating the escape condition. In fact, `setsid()` places the descendant outside the Keeper PGID/SID boundary and normally makes it leader of a new session/process group.

**Minimum required correction:** Say that the descendant leaves the Keeper PGID/SID containment boundary and may become a new session/process-group leader; retain the explicit accepted-risk and port-check limitations.

### H2 residual limitation

The accepted detached/reparented-descendant limitation remains appropriate for this local, inert smoke test and is not materially worsened. The wording correction above is documentation-only and does not reopen the accepted residual risk.

### Finding 3 — Reconciliation does not name preserved F6

**Severity:** Low

**Affected section:** `phase-1-completion-plan-reconciliation.md` §“Preserved Decisions (`H2`, `H3`, and `F1`–`F8`)”.

**Failure scenario:** The heading claims F1–F8 preservation, but the bullets list F1–F5, F7, and F8 only. A handoff reader could conclude that the F6 cleanup requirements were omitted, even though the current completion plan contains the lifecycle requirements.

**Minimum required correction:** Include F6 in the preserved-decisions list and summarize that its bounded, fail-closed cleanup requirements are now expressed by the Keeper/IPC design and still require execution evidence.

## H3 — Logs and completion evidence

The design preserves separate, fresh, unique evidence paths: a fresh `$EVIDENCE_DIR` and distinct `wrangler.stdout.log` and `wrangler.stderr.log` files. No same-path overwrite or stale-file reuse is specified. Complete live Wrangler/workerd flushing and CLEANUP_RESULT timing are explicitly left as implementation-level execution requirements; they are not claimed as verified by this review.

## H4 — Preserved limitations and prior findings

- H2 detached/reparented descendants remain explicitly accepted and bounded to the local inert smoke-test threat model.
- M3 synchronous `Bun.spawnSync` signal-delivery delay remains documented as bounded at 8 seconds.
- Keeper crash after Wrangler starts remains fail-closed, with no numeric signaling fallback and retained evidence.
- Port-release verification remains fail-closed through strict `ss` parsing plus the required `curl` `ECONNREFUSED` check; inability to prove release retains evidence.
- F1–F8 remain represented in the current plan: root/cache verification (F1), environment isolation (F2), unrelated route/auth semantics (F3), deep-path length (F4), WHATWG encoded-dot behavior (F5), bounded/fail-closed lifecycle and cleanup (F6), verification scope (F7), and per-request evidence separation (F8). The reconciliation's preserved-decisions list names F1–F5, F7, and F8 but omits F6; that list should be corrected to avoid implying that F6 was dropped. The current §4.3/§4.5 lifecycle requirements are the controlling text.

## Final decision

**APPROVED WITH CHANGES.** The two previous High process-signaling findings are resolved, and no Critical or High architecture defect remains. OpenCode may implement the supervisor after incorporating the single Medium cleanup correction and the minor H2 wording/F6 reconciliation corrections. It must then provide the explicitly pending live Wrangler stream-flush, CLEANUP_RESULT timing, disconnect-race, and cleanup-failure evidence. This review does not approve execution results or Phase 1 completion.
