# Phase 1 Wrangler Smoke-Test Supervisor Review — Revision 2

- **Task:** `TASK-MCP-COMPATIBILITY`
- **Reviewer:** Codex, Principal Engineer / independent reviewer
- **Date:** 2026-12-06
- **Scope:** Execution-plan approval only. No application source, existing planning document, root test, Wrangler smoke test, deployment, commit, push, or production resource was modified or run.
- **Reviewed:** `phase-1-supervisor-design.md`, `phase-1-completion-plan.md`, `phase-1-completion-plan-reconciliation.md`, `phase-1-supervisor-review.md`, repository `package.json`, all `wrangler.toml` files, and relevant task/repository configuration.
- **Runtime observed:** Bun `1.4.4`; `ps`, `ss`, and `curl` are present.
- **Verdict:** **NOT APPROVED**

## Executive conclusion

The revision materially improves the lifecycle design. Separate stdout/stderr files, unique evidence directories, explicit reap state, signal latching, strict `ss` parsing, supplementary `curl`, and gated temporary-directory removal are all appropriate directions.

It nevertheless does not establish the required H1 identity guarantee. The proposed negative-PGID authorization is based on `childExitObserved`, which is a user-space promise/callback state and not a proof that the kernel has not already reaped the direct child. The plan also describes, but does not provide, the actual `smoke-supervisor.ts`; therefore the required `/proc` parser, signal ordering, latching, and flush behavior cannot be verified against implementation. These are execution blockers, not merely documentation gaps.

## Mandatory answers

1. **Is the supervisor safe to execute for this local smoke-test scope?** **No.** The local/inert scope reduces the consequence of a cleanup mistake, but the supervisor can still authorize a negative-PGID signal after the direct child’s numeric identity is no longer anchored. The implementation is not present for independent inspection.
2. **Are H1 and H3 resolved?** **H1: No.** Start-time fingerprints improve individual PID handling, but the PGID rule is not safe as specified and the ownership closure can admit a reused session identity. **H3: Design-level yes, implementation-level unverified.** Distinct paths in a fresh directory are the correct Bun 1.4.4 arrangement, but no supervisor source or captured evidence exists in the repository to prove complete stream capture and post-exit flushing.
3. **Is H2’s residual limitation acceptable?** **Yes, conditionally for this specific local, inert, pre-auth smoke test.** The documents accurately distinguish process-group containment from security isolation and explicitly state that detached/reparented descendants are outside the supported cleanup boundary. Port verification catches a survivor that still listens on `8799`, but cannot detect a detached process that does not hold that port. This limitation is acceptable only if the report and success criteria do not claim that every descendant was terminated.
4. **Are any Critical or High blockers remaining?** **Yes: H1 is High.** H3 is not a design blocker after the separate-file change, but remains unverified until the actual supervisor is supplied and its evidence path is exercised. No new Critical issue was established from the documents alone.
5. **May OpenCode begin Phase 1 completion verification?** **No.** It may not begin the Wrangler/root verification run under this supervisor revision.

## Findings

### High — H1 remains unresolved: `childExitObserved` does not prove PGID identity is still anchored

**Evidence:** `phase-1-supervisor-design.md:16-18,42-49,61-67`; `phase-1-completion-plan.md:160-168`.

The revision permits `process.kill(-childPgid, signal)` while `childExitObserved === false`, reasoning that the unreaped child PID anchors the PGID. That implication is not established. `childExitObserved` is set by a JavaScript callback attached to `child.exited`; it is not a kernel state query and the documents do not prove that the callback runs before Bun reaps the child. A child can exit while the event loop is blocked in a synchronous probe, while the boolean remains false. If Bun has already reaped it, the PID/PGID can subsequently be reused before the supervisor reaches the group signal, and the negative-PGID operation can target an unrelated process group.

The same issue affects the claimed permanent cutoff: disabling group signaling only after the callback runs is later than the required identity guarantee. A start-time check on individual PIDs does not repair a group-wide signal, because the group target has no start-time fingerprint in the proposed API.

**Required correction:** use an operation whose ownership boundary remains valid independently of event-loop observation (for example, a kernel-enforced cgroup or a platform primitive with stable process identity), or remove negative-PGID signaling. If the design retains the current mechanism, it must explicitly prove the Bun/Linux reap ordering that makes the callback state a valid pre-reap witness; the current documents do not do so.

### High — H1: the session/PGID inventory can admit a newly reused numeric session

**Evidence:** `phase-1-supervisor-design.md:46-49`; `phase-1-completion-plan.md:162`.

The inventory continues to select rows by `sid === childSid` and by `pgid === childPgid` while the child-observation flag is false. A numeric SID/PGID is reusable after its original session leader and members are gone. The described `knownOwnedPids` map rejects a previously seen PID whose start time changes, but it does not establish ownership for a new PID that appears in a newly reused numeric session. Such a row can be added to the owned set and later individually signaled.

**Required correction:** bind every tracked process to an identity established before the original child/session can disappear, and fail closed when the anchor identity is gone or ambiguous. Do not treat a matching numeric SID/PGID as sufficient after the anchor is no longer demonstrably alive.

### High — H1: the reap confirmation predicate is not identity-safe

**Evidence:** `phase-1-supervisor-design.md:63`; `phase-1-completion-plan.md:168`.

The plan says `childReapConfirmed` becomes true when `childExitObserved` is true and `ps` confirms the child PID is “absent (or not Z).” A reused process at the same PID can be present and non-zombie after the original child exited. “Not Z” therefore does not confirm that the observed row is the original child or that the direct child’s lifecycle has been safely reconciled.

**Required correction:** make reap confirmation a consequence of the Bun child lifecycle completion plus an identity-aware check that cannot accept a replacement PID. If the identity cannot be verified, keep `childReapConfirmed = false`, retain evidence, and fail cleanup.

### Medium — `/proc/<pid>/stat` parsing and fallback are specified but not reviewable

**Evidence:** `phase-1-supervisor-design.md:18,44,46-49`; `phase-1-completion-plan.md:160,162`.

No supervisor implementation exists in the repository; the plan only requires that one be generated later at `$EVIDENCE_DIR/smoke-supervisor.ts`. Consequently, the required field-22 parser cannot be verified. A correct parser must locate the final `)` terminating field 2 before splitting fields; process names may contain parentheses. A naïve whitespace split is incorrect. The design also permits an `lstart` fallback when `/proc` is unavailable, but does not define a stable, locale-independent fingerprint or require fail-closed behavior when it cannot be obtained.

**Required correction:** provide the actual supervisor source for review, parse `/proc/<pid>/stat` from the closing command-name parenthesis, and fail closed if the Linux start-time fingerprint cannot be read and validated. Do not use an unspecified `ps lstart` fallback as equivalent proof.

### Medium — synchronous-probe signal behavior is bounded but still implementation-unverified

**Evidence:** `phase-1-supervisor-design.md:56-67`; `phase-1-completion-plan.md:171-173`.

The maximum documented synchronous delay is 8,000 ms for a smoke probe, with shorter 2,000–3,000 ms preflight/port probes and 5,000 ms curl limits. This is bounded and materially better than the prior design. However, a JavaScript signal handler cannot be assumed to execute while synchronous `Bun.spawnSync` is active. The signal may be latched only when the synchronous call returns, so cleanup can begin up to the active probe’s timeout later. The plan says the latch is checked between probes, but no source proves that the handler latches independently, that cleanup is entered exactly once, or that a later child/cleanup status cannot overwrite the first 130/143 result.

This is not an additional High blocker apart from the missing implementation and H1, provided the supervisor records the delayed-observation bound and preserves the first latched code.

### Medium — port verification is directionally fail-closed; its exact parser remains unverified

**Evidence:** `phase-1-supervisor-design.md:74-82`; `phase-1-completion-plan.md:169,245-249`.

The required `ss -ltn` header/row validation plus `curl` exit 7 is the correct relationship: `ss` is authoritative and `curl` is supplementary. A surviving detached process that does not listen on `8799` is not detected, and the documents do not claim otherwise. Temporary-directory removal is correctly gated on termination and port checks.

The actual parser is absent, so IPv4, wildcard, bracketed IPv6, header-only, `users:` suffix, malformed-row, timeout, and permission-error behavior remains unverified. Any inability to parse `ss`, or any curl result other than confirmed `ECONNREFUSED`, must keep cleanup failed and preserve evidence.

## H2 residual limitation assessment

The revised wording is accurate: `setsid` gives a process-group/session boundary for cooperative descendants, not security isolation. A descendant can call `setsid()`, outlive its parent, be reparented to PID 1, and disappear from the PPID/PGID/SID closure. Port `8799` verification detects only a remaining listener on that port; it cannot prove that a detached process with no listener has exited.

For this narrowly scoped local smoke test, the residual risk is acceptable because the workload is inert and pre-auth, the environment omits inherited secrets, the temporary configuration points Supabase at loopback, and no production resource is authorized. The limitation must remain explicit, and “process terminated” must mean “all processes within the documented supported cleanup boundary terminated,” not “all descendants in the universe terminated.” Containers/cgroups are not required solely to address this residual risk.

## H3 assessment

Using two different `Bun.file` destinations under one fresh `mktemp -d` evidence directory removes the previously identified same-path overwrite/truncation defect. It also prevents accidental reuse of an old log file. Waiting for `child.exited`, checking both files exist/read, and retaining the evidence directory on all failure paths are the right requirements.

The repository contains no generated or checked-in supervisor implementation and no new Bun 1.4.4 stream-capture evidence. Therefore this review accepts H3 as resolved in the revised design, but not as independently verified implementation behavior. OpenCode must not treat the design claim alone as proof that both streams are complete and flushed.

## Regression checks

- **F1:** No concrete regression found in the reviewed plan; root verification was not run.
- **F2:** Isolation requirements remain specified. H2 is explicitly bounded as a residual limitation; H3’s separate-file design removes the prior log-path defect but is not implementation-verified.
- **F3:** No concrete regression found in the separate non-MCP GET/PATCH cases.
- **F4:** The explicit 500/1007 and 2000/4007 path construction requirements remain present.
- **F5:** Trusted normalized cases still require `401`, with `404` not accepted as an alternate for those cases.
- **F7:** Workspace scope and the excluded SQL runner remain explicit.
- **F8:** Requests remain separate commands with per-request evidence requirements.

## Required corrections before approval

1. Remove or replace the negative-PGID signal path unless a stable kernel ownership/reap guarantee is demonstrated independently of `childExitObserved` callback timing.
2. Make session/PGID discovery fail closed when the original anchor is gone; do not admit new processes solely from reused numeric SID/PGID values.
3. Make `childReapConfirmed` identity-aware; “PID present and not Z” is not sufficient.
4. Supply the actual Bun 1.4.4 supervisor source for inspection, including the parenthesis-safe `/proc` field-22 parser, signal latching, exact cleanup state machine, and log handling.
5. Add focused supervisor-level evidence for PID reuse, child exit during synchronous probes, reused SID/PGID inventory rows, malformed `/proc`/`ps`/`ss`, separate stream capture, signal errors, and cleanup idempotence. Do not run the root or Wrangler smoke tests as part of this review.

## Final decision

**NOT APPROVED.** The detached-descendant limitation is acceptable for the stated local smoke-test scope, and the separate-log design addresses H3 conceptually. H1 remains a High blocker, and the absence of the actual supervisor implementation prevents the required independent verification. OpenCode must not begin Phase 1 completion verification until these corrections are addressed and reviewed.
