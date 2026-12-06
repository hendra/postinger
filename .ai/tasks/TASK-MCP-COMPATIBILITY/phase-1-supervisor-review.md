# Phase 1 Wrangler Smoke-Test Supervisor Review

- **Task:** `TASK-MCP-COMPATIBILITY`
- **Reviewer:** Codex, Principal Engineer / independent reviewer
- **Date:** 2026-12-06
- **Review scope:** Supervisor design and Phase 1 execution plan only; no application source, plan, production resource, root test, or Wrangler smoke-test changes/execution.
- **Reviewed:** `phase-1-supervisor-design.md`, `phase-1-completion-plan.md`, `phase-1-completion-plan-reconciliation.md`, `phase-1-completion-plan-final-review-4.md`, relevant package/Wrangler configuration, and relevant API source.
- **Verdict:** **NOT APPROVED**

## Executive conclusion

The Bun choice is appropriate and the design improves the former shell procedure substantially. The installed Bun 1.4.4 probes confirm the basic child-process and timeout behavior claimed by the design. However, the supervisor is not yet safe to execute as a fail-closed lifecycle supervisor. F6 is not fully resolved, and there are additional concrete evidence and ownership defects.

### Mandatory answers

1. **Is the Bun supervisor design safe to execute?** No. It can signal an unrelated process group under PID/PGID reuse, and its shared stdout/stderr log setup can lose evidence.
2. **Are all F6 findings resolved?** No. Descendant escape/reparenting and identity-safe signaling remain unresolved; bounded waits and explicit zombie classification are improved but not sufficient to establish ownership-safe termination.
3. **Are there remaining Critical or High blockers?** Yes: ownership/identity validation before group or PID signaling, and complete descendant coverage. The shared log stream is also a High evidence-integrity blocker for F2/startup verification.
4. **What exact corrections are required?** See “Required corrections.”
5. **Can OpenCode safely begin Phase 1 completion verification?** No. A new independent review is required after these corrections are incorporated.

## Verified facts and limits

- `/home/hendra/.bun/bin/bun --version` returned `1.4.4`.
- A bounded Bun probe using `Bun.spawn(["setsid", ...])` observed `PID = PGID = SID` for the direct child (`ps` reported identical values). This verifies the expected Linux `setsid` behavior for the probe, not all Wrangler descendant behavior.
- The probe showed `process.kill(-child.pid, "SIGTERM")` succeeds for the owned process group. A signal-terminated child then resolved `child.exited` with `exitCode === null` and `signalCode === "SIGTERM"`.
- `Bun.spawnSync(["sh", "-c", "sleep 2"], { timeout: 50 })` returned `exitedDueToTimeout === true`, `exitCode === null`, and `signalCode === "SIGTERM"`.
- A controlled probe that supplied `stdout: Bun.file(path)` and `stderr: Bun.file(path)` separately for the same path emitted only `ERR`; the `OUT` bytes were lost. This is direct runtime evidence against the design’s two independent `Bun.file(wranglerLogPath)` assignments.
- `/usr/bin/ss -ltn` was not usable in this restricted review environment (`Cannot open netlink socket: Operation not permitted`). The design’s fail-closed handling should therefore reject this condition; no Wrangler or repository smoke test was run.
- No root tests, Wrangler smoke tests, deployment, commit, push, or production mutation was performed.

## Findings

### High

#### H1 — PGID/ PID checks do not establish process identity before signaling

**Evidence:** `phase-1-supervisor-design.md:52-65,87-92` and `phase-1-completion-plan.md:160-168`.

The startup assertion that `pid === pgid === sid === child.pid`, followed later by “a validated process currently holds `pgid === childPgid`,” proves only numeric relationships in a `ps` snapshot. It does not prove that the row is the originally spawned process or one of its descendants. After the direct child exits, the numeric PID/PGID/SID can be reused; a new session leader can satisfy the same equality. A negative `process.kill(-childPgid, sig)` can then signal an unrelated group. The same TOCTOU problem applies to individual PID signals between inventory and `process.kill`.

This directly violates the requested invariant that every dangerous signal operation validate process identity and that group signaling cannot affect unrelated processes. The design’s `pgidOwned` flag is not an identity proof; it is derived from the same reusable numeric identifiers.

**Required correction:** use an ownership boundary that is not reusable by unrelated processes for this operation (for example, a dedicated cgroup with a verified membership/lifecycle boundary), or remove group signaling and use a mechanism with stable process identity semantics. If PID enumeration remains, capture and validate Linux process start identity (including start time) and specify how the check is made safe against the check-to-signal race; a `ps` PID/PGID/SID snapshot alone is insufficient. Do not claim F6 resolved until the design proves this property.

#### H2 — Detached and reparented descendants remain an admitted cleanup escape

**Evidence:** `phase-1-supervisor-design.md:57-68,130-133`; reconciliation `phase-1-completion-plan-reconciliation.md:25`.

The design explicitly acknowledges that a descendant can call `setsid()`, have its parent exit, be reparented to PID 1, and disappear from the supervisor’s PPID/PGID/SID closure before inventory observes it. The stated mitigation—startup `ps`, 200 ms polling, a double final inventory, and a port check—narrows the race but does not prove termination of that descendant. A process can survive without listening on port 8799, and the port check cannot establish that every Wrangler descendant terminated or that a retained process is owned by this run.

This is a remaining F6 process-coverage gap, not merely a documentation limitation. It prevents the claimed `processTerminatedOk` invariant and makes temporary-directory cleanup logically dependent on an indirect symptom.

**Required correction:** use a kernel-enforced ownership boundary covering the launched process tree/session, or explicitly downgrade the supervisor guarantee and prohibit treating cleanup as successful when descendants can escape. The final success predicate must be based on the ownership boundary, not only `ps` ancestry and port state.

#### H3 — Shared stdout/stderr `Bun.file` targets can destroy startup evidence

**Evidence:** `phase-1-supervisor-design.md:28-47`; `phase-1-completion-plan.md:152-155,161,254`.

The proposed spawn passes two separately created `Bun.file(wranglerLogPath)` handles for stdout and stderr. In Bun 1.4.4, the controlled probe showed that writing `OUT` to stdout and `ERR` to stderr with this arrangement left only `ERR` in the file. Consequently the required Wrangler bindings/startup output may be truncated or missing, while the supervisor cannot distinguish “bindings absent” from “one stream overwrote the other.” This undermines the fail-closed F2 log assertion and the required evidence bundle.

**Required correction:** use one correctly shared append-capable sink/pipe with explicit serialization, or separate stdout and stderr files and merge them deterministically after the child is reaped. Specify truncation, ordering, flush, and failure behavior, and fail closed if either stream cannot be captured.

### Medium

#### M1 — `Promise.race` bounds observation, not reaping

**Evidence:** `phase-1-supervisor-design.md:19,49-50,79-81`; `phase-1-completion-plan.md:165-168`.

The design correctly does not treat the timeout branch as proof that the child exited. However, the wording still describes the race plus inventory as “reap & settle” without a precise postcondition for the direct child’s actual wait/reap completion. `child.exited` resolving is the relevant Bun lifecycle signal, while the timeout branch only says that observation stopped. The implementation must preserve that distinction in its state machine and diagnostics; otherwise a later `ps` absence could be confused with a reaped direct child or a PID-reuse disappearance.

**Required correction:** record separate `childExitObserved`, `childReapConfirmed`, and `childExitCode/signalCode` states, and only set `processTerminatedOk` after the direct child’s `child.exited` completion and the ownership-boundary check both succeed. A timeout must retain the evidence directory even if a later snapshot is empty.

#### M2 — Final inventory is not a quiescence or ownership proof

**Evidence:** `phase-1-supervisor-design.md:79-81`.

Two snapshots separated by 200 ms reduce, but do not close, fork/exit/reparent races. A surviving descendant can fork after the first snapshot, and a process can change identity after the snapshot used to authorize a signal. The design has no stated quiescence condition or kernel ownership check. This overlaps H1/H2 and must be resolved by the same ownership correction rather than by adding arbitrary polling.

#### M3 — Signal-handler behavior during synchronous probes is not fully specified

**Evidence:** `phase-1-supervisor-design.md:72-96`; `phase-1-completion-plan.md:171-173`.

The design specifies an idempotent handler, but the smoke requests use synchronous `Bun.spawnSync` calls. The documents do not specify whether a SIGINT/SIGTERM received during a synchronous call is observed immediately or only after the call returns, nor how a pending signal interacts with the suite cap, the child-exit callback, and the cleanup promise. The calls are individually bounded, so this is not by itself an unbounded-wait finding, but status preservation and cleanup behavior are not fully executable from the current specification.

**Required correction:** specify and implement signal latching independently of the async cleanup entry point, define the maximum delay while a synchronous probe is active, and ensure the latched 130/143 result cannot be overwritten by a later child or cleanup result.

## Port verification assessment

The redesigned port check is materially better than the prior regex-only check. The header assertion, row grammar, numeric local-port parsing, nonzero/timeout rejection, and requirement for curl exit 7 are the correct fail-closed direction. The actual `ss` command failed with a permission error in this review environment, which is correctly a failure rather than a pass.

Residual requirements before approval:

- Test the parser against the actual supported `ss` output variants, including header-only output, IPv4, IPv6 bracketed addresses, and `users:` suffixes.
- Keep `ss` authoritative and curl supplementary; any curl result other than confirmed `ECONNREFUSED` must fail the overall port check as specified.
- Do not let a successful port check compensate for H1/H2’s incomplete process-ownership proof.

## Previous findings regression check

- **F1 — Resolved on the plan:** canonical root commands plus forced Turbo execution and cache-state recording remain specified. Not executed in this review.
- **F2 — Not fully safe for execution:** isolation/configuration requirements remain present, but H3 makes the planned startup-log evidence unreliable until stream handling is corrected.
- **F3 — No concrete regression found:** the plan retains the separate non-MCP GET/PATCH cases and their expected boundary behavior.
- **F4 — Resolved on the plan:** explicit 500/1007 and 2000/4007 construction/held-exception requirements remain present.
- **F5 — Resolved on the plan:** trusted normalized cases require 401 and do not treat 404 as an alternate pass.
- **F7 — Resolved on the plan:** workspace coverage and excluded SQL test runner remain explicit.
- **F8 — Resolved on the plan:** requests remain separate executable commands with per-request evidence requirements.

These dispositions do not offset the F6 blockers or H3.

## Required corrections before approval

1. Replace numeric-only PID/PGID/SID ownership checks with an ownership boundary and signal mechanism that cannot target an unrelated process under PID/PGID reuse or a check-to-signal race.
2. Close or explicitly fail the detached/reparented descendant case; do not use port release as proof that all owned descendants terminated.
3. Define the direct-child reaping state separately from timeout observation, and retain evidence on any uncertain reap or ownership result.
4. Correct stdout/stderr capture so both streams are retained without truncation or overwrite, with deterministic failure handling.
5. Specify signal delivery while synchronous `spawnSync` probes are active and preserve the latched original signal status through cleanup.
6. Add focused supervisor-level verification for the ownership, PID reuse, detached descendant, zombie, signal-error, shared-log, malformed-`ps`, malformed-`ss`, and ambiguous-curl cases. These are design acceptance checks; they do not authorize running the repository smoke test during this review.

## Final decision

**NOT APPROVED.** OpenCode must not begin Phase 1 completion verification under this design. This review approves neither Phase 1 implementation nor production deployment; it only determines whether the proposed supervisor and execution plan are safe to execute, and they are not yet.
