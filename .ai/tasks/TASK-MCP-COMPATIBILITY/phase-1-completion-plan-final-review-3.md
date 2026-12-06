# Final Independent Review 3 — `TASK-MCP-COMPATIBILITY` Phase 1 Completion Plan

- **Reviewer:** Codex (Principal Engineer / Independent Reviewer)
- **Reviewed:**
  - `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-completion-plan.md`
  - `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-completion-plan-reconciliation.md`
  - `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-completion-plan-final-review-2.md`
- **Verdict:** **NOT APPROVED**
- **Scope:** Execution-plan readiness only. This is not approval of Phase 1 implementation or compatibility claims.

## Executive verdict

F1, F3, F4, F5, F7, and F8 are resolved on reinspection. F2 is materially resolved by the revised launch procedure and is supported by the installed Wrangler source. F6 is not fully resolved: the cleanup procedure still has an unbounded `wait` path, does not prove that the tracked PID is terminated when its original process group disappears, and can falsely classify a normal shutdown as surviving termination because `ps` can report zombie members.

OpenCode may not safely begin the complete plan until the F6 lifecycle procedure is corrected and independently reviewed again.

## Answers to the mandatory questions

1. **May OpenCode safely begin executing the completion plan?** No. The root verification portion is sufficiently specified, but the complete execution plan includes a smoke-test cleanup procedure that can hang or remove runtime files before the tracked Wrangler process is confirmed terminated.
2. **Are F2 and F6 fully resolved?** F2: yes, subject to execution of the stated fail-closed evidence checks. F6: no.
3. **Are there remaining blockers?** Yes: F6 bounded termination and cleanup correctness.
4. **Exact required corrections:** Replace the group-only liveness test with bounded checks for the tracked PID and all descendants/processes belonging to the launched session; make every `wait` bounded or perform it only after confirmed child exit; exclude zombies from the “still alive” decision while still recording/reaping the leader; preserve and return a non-zero signal status for INT/TERM; fail if `ss`/port checks themselves fail; and do not remove `$TMP_SMOKE_DIR` until both the process/session termination checks and the port-release check have succeeded. Record diagnostics and retain the temporary directory whenever those checks cannot prove termination.

## F2 — Environment isolation

**Disposition: Resolved, with execution evidence required.**

The revised procedure launches from `$TMP_SMOKE_DIR` (`phase-1-completion-plan.md` §4.2 item 2 and §4.3 item 3, lines 127–134 and 276–297), while the temporary config uses absolute `main` and `tsconfig` paths (§4.2, lines 106–121). The installed Wrangler 3.114.17 source independently confirms the relevant discovery behavior:

- `getVarsForDev` resolves `.dev.vars` relative to `config.userConfigPath` (`apps/api/node_modules/wrangler/wrangler-dist/cli.js:147195-147208`). With `--config "$TMP_SMOKE_DIR/wrangler.toml"`, this is the temporary directory, not `apps/api`.
- Wrangler's CLI dotenv check loads `.env` from `process.cwd()` (`apps/api/node_modules/wrangler/wrangler-dist/cli.js:153152-153157`). The planned `cd "$TMP_SMOKE_DIR"` therefore removes repository-cwd `.env` discovery.
- `env -i` supplies only the six listed runtime variables, and temporary `HOME`, `XDG_CONFIG_HOME`, `XDG_CACHE_HOME`, and `TMPDIR` remove inherited credentials and user Wrangler state (§4.2, lines 123–134).
- The temporary config has no remote binding sections and uses loopback `SUPABASE_URL`; the matrix's authenticated-looking cases intentionally omit authorization so the MCP middleware returns before Supabase access (`apps/api/src/middleware/agent-token-auth.ts:7-18`).
- The seven inert variable names are exactly the seven entries in the temporary `[vars]` block (§4.2, lines 114–121). Wrangler's local startup binding printer includes vars and their names (`apps/api/node_modules/wrangler/wrangler-dist/cli.js:85696-85705`, `85746-85764`), so the planned fail-closed startup-log check is an executable evidence requirement rather than reliance on `env | sort` alone.

The plan correctly labels `env | sort` as supporting evidence only (§4.2 item 4 and §5.2). It also accurately records the residual limitations: repository source and workspace dependencies remain readable for bundling, and there is no OS network namespace (§4.2 item 3). Those limitations do not defeat the stated local, inert, pre-auth smoke objective, provided any unexpected outbound behavior or startup binding is treated as failure.

The execution report must show the active temporary config, temporary cwd, sanitized environment, and the startup binding output. It must not print `apps/api/.dev.vars` or unsanitized caller environment.

## F6 — Bounded termination and cleanup

**Disposition: Not resolved.** References: `phase-1-completion-plan.md` §4.3 lines 172–273, §4.3 item 4 lines 300–304, and §4.5 lines 376–380.

### Confirmed failure modes

1. **The fallback `wait` is unbounded.** If `pgid_alive "$WRANGLER_PID"` is false at line 182, line 183 executes `wait "$WRANGLER_PID"` without a deadline. The plan's 5-second and 2-second bounds apply only to polling the process group, not to this wait. A tracked process that has left the original process group, or a shell state in which group membership disappears before the child is reaped, can therefore hang cleanup indefinitely. This directly violates the bounded-termination requirement.

2. **Group absence is treated as process termination.** `pgid_alive` only queries `ps -o pid= -g "$pgid"` (lines 172–175). It does not check that the tracked `WRANGLER_PID` is gone, nor does it enumerate descendants that changed process group/session. The cleanup then permits `$TMP_SMOKE_DIR` removal at lines 254–260 whenever the original PGID is absent. A surviving Wrangler/workerd process outside that PGID could still have open files or use the runtime while its files are removed.

3. **Zombie members can cause a false cleanup failure.** On this Linux process model, `ps -o pid= -g` reports zombie processes until their parent reaps them. The predicate counts any printed PID as alive. A normally SIGTERM-terminated Wrangler leader can consequently remain visible as a zombie during both bounded loops; the procedure sends SIGKILL to the already-dead group, marks `CLEANUP_FAILED=1`, and reports `surviving_after_sigkill` even though no runnable process remains. This makes normal cleanup nondeterministically fail and does not distinguish “terminated but unreaped” from “still running.”

4. **Signal exit status is not preserved as specified.** The `INT`/`TERM` trap calls `cleanup` directly (line 273). `cleanup` captures `$?` at line 240, but the procedure never sets an explicit non-zero `orig_rc` for the received signal. If the interrupted command's status is zero, cleanup can reach line 271 and exit zero, contrary to §4.3 item 4's statement that INT/TERM exits non-zero. The report must preserve the signal's conventional status (130/143) or another explicitly non-zero status.

5. **Port-check failures are not fail-closed.** Although `ss` is required in preflight, the post-teardown checks at lines 249–252 and §4.5 do not distinguish “port is free” from `ss` failing to execute or producing an unusable result. A failed diagnostic command can therefore be treated as proof that the port is released. The check itself must be asserted successful before interpreting its output.

6. **The process-group assumption is asserted, not verified.** `setsid` gives the launched process a new session/process group, but the plan does not record a process-tree/session check showing that Wrangler and `workerd` descendants remain in that group. A descendant that calls `setsid` or otherwise escapes the group is outside `kill -- -$WRANGLER_PID`; the port check is only an indirect symptom and does not cover every escaped descendant. The lifecycle evidence must either prove the descendant set remains covered or use a bounded descendant/session termination and verification procedure.

`terminate_wrangler_bounded || true` (line 247) is acceptable only because the function sets `CLEANUP_FAILED` for every handled failure. Under the current group/PID gaps, however, that suppression can conceal an unhandled command failure or an unbounded wait, so it does not make F6 safe by itself. The original non-zero test status is otherwise preserved for ordinary `EXIT` paths at lines 265–267.

### Required F6 correction

Revise §4.3 so that:

- termination is tracked by the actual child PID and a bounded process/session inventory, not only the original PGID;
- SIGTERM and SIGKILL each have bounded deadlines, and no unconditional `wait` can block beyond the documented deadline;
- zombie processes are identified as exited and reaped, while any live process outside the original PGID/session is retained as a cleanup failure with `ps` diagnostics;
- INT and TERM establish an explicit non-zero original status before cleanup;
- failures of `ps`, `ss`, `kill`, polling, or the post-teardown connection check are reported as cleanup failures rather than interpreted as “not alive” or “port free”;
- `$TMP_SMOKE_DIR` is removed only after direct PID/session termination and port-release checks succeed; otherwise it is retained with diagnostics; and
- normal completion, early Wrangler failure, assertion/curl failure, timeout, INT, and TERM each use the same bounded cleanup path and record its final status.

## F5 — Runtime exception wording

**Disposition: Resolved; no regression found.**

The revised matrix explicitly makes trusted `W10b`/`W10c` statuses other than `401` failed runtime-compatibility results (`phase-1-completion-plan.md` §4.4 B). It explicitly treats a `W8c` URL-length cap as a held runtime-limit exception, not a pass, and §4.6 rejects unexpected `500`, timeout, and status behavior. Unexpected runtime behavior therefore cannot be silently accepted under the written criteria.

## Previously resolved findings

- **F1 — Resolved, no regression:** §3.2–§3.3 retains canonical root commands plus unconditional forced Turbo runs and per-workspace cache evidence.
- **F3 — Resolved, no regression:** §4.4 C correctly distinguishes unmatched `GET /v1/posts/%2561` (`404`) from registered `PATCH` (`401` before DB), consistent with `apps/api/src/routes/posts.ts` and `apps/api/src/middleware/auth.ts:20-29`.
- **F4 — Resolved, no regression:** §4.4 B asserts the 1007/4007 generated lengths and keeps the 4096 guard; the documented W8c cap is held, not passed.
- **F7 — Resolved, no regression:** §3.1 accurately scopes the three test, six typecheck, and three frontend build workspaces and identifies the excluded SQL runner.
- **F8 — Resolved, no regression:** §4.4 and §5.3 require separate requests and distinguish directly observed responses from inferred URL/Hono/classifier layers.

## Execution decision

**NOT APPROVED.** OpenCode must not begin the complete Phase 1 completion plan until the F6 corrections above are incorporated and a fresh independent review confirms that termination, status handling, descendant coverage, and cleanup are bounded and fail-closed.
