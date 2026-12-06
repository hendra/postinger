# Final Independent Review 4 — `TASK-MCP-COMPATIBILITY` Phase 1 Completion Plan

- **Reviewer:** Codex (Principal Engineer / Independent Reviewer)
- **Reviewed:**
  - `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-completion-plan.md`
  - `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-completion-plan-reconciliation.md`
  - `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-completion-plan-final-review-3.md`
  - Relevant API middleware, route, path-classifier, and repository configuration files
- **Verdict:** **NOT APPROVED**
- **Scope:** Execution-plan readiness only. This is not approval of Phase 1 implementation or compatibility claims.

## Executive verdict

The revision materially addresses the specific F6 symptoms from Review 3: the intended leader `wait` is guarded by a process-state check, process inventory distinguishes `Z` state, signal traps use 130/143 exits, and post-teardown `ss` failure is not treated as success. However, the actual shell procedure is still not a safe fail-closed lifecycle implementation.

OpenCode may **not** begin execution of the complete Phase 1 plan. F6 is **not fully resolved**. The remaining defects concern process coverage and races, zombie success classification, suppressed signaling/inventory failures, and malformed `ss` output being accepted as proof that port 8799 is free.

## Mandatory answers

1. **May OpenCode safely begin execution?** No. The smoke-test cleanup procedure can report successful process termination while tracked descendants remain, or report the port released from ambiguous listener output.
2. **Is F6 fully resolved?** No.
3. **Remaining blockers:** bounded and race-safe process-tree termination, descendant zombie handling, fail-closed `kill`/inventory handling, and structural validation of `ss` output.
4. **Exact corrections:** listed under “Required F6 corrections” below.

No root tests or Wrangler smoke tests were run, per the review instruction. This review is based on the actual planned shell procedure and relevant checked-in source/configuration.

## F6 — Bounded wait and reaping

### What is resolved

The direct unbounded-wait path identified in Review 3 is removed in intent. `reap_leader_if_exited` rejects `LEADER_STATE=live`, invokes `wait` only after the inventory reports `absent` or `zombie`, and performs a second inventory (`phase-1-completion-plan.md:255-269`). The 5-second and 2-second polling loops are bounded (`:307-331`).

### Remaining problem: the post-wait inventory is not a complete termination proof

After `wait`, `reap_leader_if_exited` only checks whether the leader is still a zombie (`:262-268`). It does not reject newly discovered `LIVE_PIDS` or `ZOMBIE_PIDS` belonging to descendants. A descendant can fork after the prior inventory says `LIVE_PIDS` is empty, or a process can change state between snapshots; the post-wait inventory can then find a live descendant, but `reap_leader_if_exited` returns success and `terminate_wrangler_bounded` proceeds to `PROCESS_TERMINATED_OK=1` for the deliberate-SIGTERM path (`:345-357`). That can gate temporary-directory removal at `:405-414` despite a surviving descendant.

The process inventory is also not atomic with respect to fork/exit/reparent events. `ps` provides one snapshot, but the PPID closure in `awk` (`:198-237`) cannot prevent a child from being created after the snapshot or from being reparented before a later snapshot. A bounded algorithm can be safe, but it must explicitly repeat inventory after reaping and fail unless the leader and all tracked descendants are absent or otherwise proven safely reaped.

### Ambiguous `ps` output is not rejected

The code fails closed only when `ps` exits non-zero (`:194-197`). It does not validate that every row has numeric PID/PPID/PGID/SID and a valid state field before using it in the closure. A successful but malformed/truncated `ps` result can therefore produce an incomplete tracked set and be interpreted as absence. This conflicts with the mandatory fail-closed requirement for ambiguous process state.

### Required correction

Define and validate a machine-readable inventory format. Reject malformed rows, missing leader state, duplicate/conflicting leader records, and ambiguous command output. After every wait and after every signal deadline, perform a validated inventory and fail if any tracked live process remains or any descendant zombie remains outside a documented reap responsibility. Do not set `PROCESS_TERMINATED_OK` based only on leader state.

## F6 — PID/PGID/SID and descendant coverage

### What is covered

The PPID closure is iterative and starts from the leader, recorded PGID, and recorded SID (`:163-168`, `:210-230`). It excludes the shell PID and PID 1, and it signals both discovered PIDs and the recorded process group (`:244-252`). This is materially better than the prior PGID-only procedure.

### Remaining process-coverage gaps

1. **Reparenting gap remains acknowledged by the plan.** The reconciliation report explicitly concedes that a descendant which escapes the PGID/SID and reparents to PID 1 before collection is no longer linkable by PPID (`phase-1-completion-plan-reconciliation.md` F6 row). That is a known process-survival gap, not a fully resolved finding. A port check is only an indirect check and does not prove that every Wrangler descendant terminated.
2. **Recorded SID is used for discovery, not termination.** The procedure records `WRANGLER_SID`, but it has no session-level termination operation. A descendant that calls `setsid` and remains reachable only briefly, or reparents before a snapshot, can escape both the PGID signal and the PPID closure.
3. **PGID signaling is not protected against target reuse.** `signal_tracked_live` sends `kill -- -$WRANGLER_PGID` whenever the numeric PGID is greater than 1 (`:247-252`). It does not revalidate that the group still contains the recorded leader/session or that all members are part of the launched tree immediately before signaling. Under a PGID reuse race, the negative-group kill can signal unrelated processes. The plan therefore does not satisfy the requirement that the procedure cannot signal unrelated processes.
4. **Signal failures are discarded.** Both group and PID `kill` failures are suppressed with `|| true` (`:248`, `:251`). A permission error or other failure is not recorded as `CLEANUP_FAILED`; the next inventory may also miss the affected process due to an inventory race. The requirement explicitly calls for kill failures to be reported, not silently ignored.

### Required correction

Use a termination mechanism with an ownership boundary that cannot be confused with an unrelated process group, or eliminate unsafe group-wide signaling and signal only validated, owned PIDs. Revalidate ownership immediately before signaling, record every signal failure, and retain diagnostics on any uncertainty. The verification loop must fail if any discovered process is outside the owned session/tree or if the process tree disappears from the inventory without a safe ownership/termination conclusion.

## F6 — Zombie handling

The `stat ~ /^Z/` partition correctly prevents zombies from triggering SIGKILL escalation (`:224-230`, `:318-343`). The leader is also explicitly waited and checked again (`:255-268`).

The procedure nevertheless treats descendant zombies as successful termination. `ZOMBIE_PIDS` is collected but never tested after the final inventory; only `LEADER_STATE=zombie` causes failure, and only before/around the leader wait. Thus a descendant zombie can remain in `ZOMBIE_PIDS`, `LIVE_PIDS` is empty, and `PROCESS_TERMINATED_OK` becomes true (`:345-357`). This violates the requirement that unreaped zombies are not incorrectly treated as successful process termination.

The plan also does not establish which process is responsible for reaping descendant zombies. A shell can reap its direct child, but ordinarily cannot reap arbitrary grandchildren after they have been reparented. The procedure must either prove that descendant zombies are reaped by the owning launcher/session, or classify any remaining descendant zombie as cleanup failure and retain the evidence directory.

## F6 — Signal and exit-status preservation

The seven scenario descriptions correctly state the intended statuses and trap recursion prevention (`phase-1-completion-plan.md:460-468`). The implementation's `on_int` and `on_term` functions exit 130/143, and `cleanup` disables traps before cleanup (`:394-420`), so the normal signal-to-`EXIT` status path is materially improved.

Two issues remain:

- The prose says `on_int`/`on_term` set `SIGNAL_RC`, but the actual functions only `exit 130` and `exit 143`; no `SIGNAL_RC` variable is assigned (`:173`, `:422-423`). The exit status itself is preserved in the ordinary trap path, but the documented explicit signal-status state is not implemented.
- `terminate_wrangler_bounded || true` and `verify_port_released_fail_closed || true` suppress function failures (`:402-403`). The current functions set `CLEANUP_FAILED` for some failures, but suppressed `kill` failures and incomplete post-reap coverage show that status propagation is not comprehensive. Cleanup must make its final status depend on every cleanup uncertainty, while preserving the original non-zero status for the seven scenarios.

Repeated INT/TERM delivery after `trap - EXIT INT TERM` is safe from trap recursion, but the plan should state how a signal delivered during cleanup is handled and recorded. At minimum, cleanup must remain bounded and retain the temporary directory if interruption prevents a complete termination/port proof.

## F6 — Fail-closed port verification

### What is resolved

`ss` command failure and empty output are rejected (`:364-373`), and the connection check is bounded. Temporary-directory removal is gated on both process and port flags (`:405-414`).

### Remaining fail-open parsing

The procedure accepts any non-empty successful `ss -ltn` output that does not match the port regex (`:374-378`). It does not validate the expected `ss` header, row grammar, address/port columns, or whether the output is a complete listener listing. A permission/error diagnostic written to stdout with exit status 0, truncated output, or malformed output containing no recognizable `:8799` token can be treated as “port free.” This directly violates the mandatory malformed-output fail-closed requirement.

The regex also only proves absence of the literal textual forms it recognizes. The plan must define a parser or strict validation for all `ss -ltn` rows and reject unknown rows before concluding that no local listener owns 8799. If `ss` cannot provide a trustworthy listing, `PORT_CHECK_OK` must remain 0.

The curl check is correctly bounded and rejects a successful connection (`:379-383`), but non-success exit codes other than 7 are only warnings (`:384-390`) and `PORT_CHECK_OK` is still set to 1. Timeout, name-resolution, or other inability-to-determine outcomes must not be converted into port-release success. The connection-refused check may remain supplementary, but an ambiguous curl result must be recorded as a failed supplementary check or otherwise explicitly justified by a trustworthy `ss` result; it must not silently pass.

## Previously resolved findings — regression check

I found no concrete regression requiring reopening the following findings:

- **F1 — Resolved:** the plan retains canonical root verification and forced Turbo execution/cache evidence in its Section 3 procedure.
- **F2 — Resolved for the stated execution-plan boundary:** the temporary cwd/config, `env -i`, isolated Wrangler state directories, inert vars, and fail-closed startup-binding evidence remain specified. The API source confirms the missing-Authorization early return in `agent-token-auth.ts`, supporting the stated pre-auth request discipline; this does not replace execution evidence.
- **F3 — Resolved:** the plan preserves separate GET/PATCH encoded non-MCP cases. The checked route/middleware source confirms the relevant distinction: PATCH `/v1/posts/:id` is registered and missing authorization returns 401 before the authenticated database path, while the unmatched GET reaches not-found handling.
- **F4 — Resolved:** the plan retains explicit 500/1007 and 2000/4007 path construction assertions and treats a lower runtime URL cap as a held exception, not a pass.
- **F5 — Resolved:** trusted normalized dot-segment cases require 401 and explicitly reject 404 as an alternate pass; ambiguous encodings remain fail-closed.
- **F7 — Resolved:** the documented workspace scope and excluded SQL runner remain explicit.
- **F8 — Resolved:** requests remain separate executable commands and the evidence rules distinguish directly observed HTTP responses from inferred URL/Hono/classifier layers.

These dispositions do not offset the F6 blockers.

## Required F6 corrections before approval

1. Make process inventory strict and fail closed on malformed, incomplete, ambiguous, or conflicting `ps` output.
2. After leader reaping, reject all remaining tracked descendants, including descendant zombies unless their reaping responsibility and completion are directly proven.
3. Close the fork/exit/reparent race with repeated bounded inventories and an explicit final ownership/termination proof; do not rely on the port check as the only evidence for escaped descendants.
4. Prevent unrelated-process signaling: validate the owned session/group immediately before signaling or use an ownership mechanism that makes group/PID reuse impossible for this cleanup operation.
5. Treat every `kill` failure as cleanup failure unless the target is conclusively absent in the same validated inventory, and preserve diagnostics.
6. Make `verify_port_released_fail_closed` validate `ss` structure/header/rows and reject malformed or incomplete output; do not use a non-empty/no-regex-match test as proof.
7. Do not set `PORT_CHECK_OK=1` for ambiguous curl results; require connection refusal or explicitly document the exact independent evidence that makes the supplementary result non-decisive.
8. Align the prose and implementation for `SIGNAL_RC`, and specify repeated-signal behavior during cleanup.

## Execution decision

**NOT APPROVED.** OpenCode must not begin Phase 1 completion execution. A new independent review is required after the F6 corrections are incorporated. This verdict concerns only whether the execution plan safely authorizes verification; it makes no claim about the Phase 1 implementation's compatibility status.
