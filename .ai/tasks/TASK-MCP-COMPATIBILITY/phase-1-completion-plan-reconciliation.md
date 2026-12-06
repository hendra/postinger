# Phase 1 Completion Plan Reconciliation Report — `TASK-MCP-COMPATIBILITY`

> **Remediation revision (2026-12-06):** Supervisor implementation review findings (H1-H6, M) were remediated. Hard deadline is now an OS-level watchdog process (`smoke-watchdog.ts`) in the same process group (no setsid), not a JS timer. Supervisor explicitly sends SHUTDOWN on all teardown paths and never calls keeper.kill()/PID/PGID signals. Wrangler exit status is observed from real subprocess exit metadata (no fabricated success). Evidence dirs are atomically unique (mkdtemp/explicit-must-not-exist). Focused typecheck passes via scoped tsconfig + local shim (`tsc -p tsconfig.supervisor-check.json`, `bun check` with shim). See `TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/remediation-report.md`.


- **Date:** 2026-12-06
- **Author:** Antigravity (Architect / Planner)
- **Reviews Addressed:**
  - `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-completion-plan-review.md` (`NOT APPROVED`)
  - `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-completion-plan-final-review.md` (`NOT APPROVED`)
  - `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-completion-plan-final-review-2.md` (`NOT APPROVED`)
  - `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-completion-plan-final-review-3.md` (`NOT APPROVED`)
  - `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-completion-plan-final-review-4.md` (`NOT APPROVED`)
  - `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-supervisor-review.md` (`NOT APPROVED`)
  - `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-supervisor-review-2.md` (`NOT APPROVED`)
  - `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-supervisor-review-3.md` (`NOT APPROVED` — 2 High PID/PGID signaling races + 2 Medium readiness/timing findings)
- **Revised Plan:** `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-completion-plan.md`
- **Supervisor Design:** `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-supervisor-design.md` (Bun `1.4.4` IPC + Keeper-owned `process.kill(0, ...)`)

---

## Supervisor Review 3 Reconciliation (`phase-1-supervisor-review-3.md`)

| Finding | Target Section(s) | Exact Change (This Revision) | Concrete Guarantee vs. Residual Limitation |
| :--- | :--- | :--- | :--- |
| **High 1: Supervisor-side `-keeperPgid` signaling vulnerable to external Keeper exit + PGID reuse** | `phase-1-supervisor-design.md` (`§1`, `§3`, `§5`), `phase-1-completion-plan.md` (`§4.3.1`, `§4.3.3`) | Removed **all** supervisor-side `process.kill(-keeperPgid, ...)` and `sleep(0)`/`exitCode`/`signalCode` reuse guards. Moved process-group signaling inside Keeper via Linux `process.kill(0, "SIGTERM")` and `process.kill(0, "SIGKILL")` (verified in Bun `1.4.4` probe: `0` targets Keeper's own current process group). | **Guarantee:** Eliminates external stale-PGID signaling race completely.<br>**Limitation:** If Keeper crashes/is `SIGKILL`ed after Wrangler starts, Supervisor fails closed without signaling any PID/PGID and relies on `verifyPortReleasedFailClosed(8799)` + retained evidence. |
| **High 2: Supervisor-side positive-PID `SIGUSR1` Keeper release vulnerable to PID reuse** | `phase-1-supervisor-design.md` (`§1`, `§3`), `phase-1-completion-plan.md` (`§4.3.3`, `§4.5.1`) | Eliminated `process.kill(keeper.pid, "SIGUSR1")` and `Subprocess.kill()` completely. Shutdown is triggered exclusively via Bun IPC (`keeper.send({ type: "SHUTDOWN" })`), and Keeper terminates itself and any remaining group members via `process.kill(0, "SIGKILL")` as its final operation. | **Guarantee:** Zero positive-PID signaling from Supervisor; if IPC `send()` fails or disconnects, Supervisor fails closed without PID fallback (and Keeper's `process.on("disconnect")` self-triggers `kill(0)` cleanup, verified in Bun `1.4.4` probe). |
| **Medium 1: Keeper readiness is described but not an explicit gating invariant** | `phase-1-supervisor-design.md` (`§2`, `§4`), `phase-1-completion-plan.md` (`§4.3.2`) | Defined explicit 6-step Keeper initialization and `{ type: "READY", ... }` IPC handshake (`10,000 ms` init deadline). Supervisor forbids process-group cleanup before `READY`; `INIT_FAIL` / premature exit / init timeout fails closed and retains `$TMP_SMOKE_DIR`. | **Guarantee:** Group cleanup and smoke probes cannot run before `SIGTERM` handler, IPC handlers, `PID === PGID === SID`, and Wrangler launch are all verified. |
| **Medium 2: Bun signal-handler and startup-failure timing** | `phase-1-supervisor-design.md` (`§1`, `§4`), `phase-1-completion-plan.md` (`§4.3.4`) | Documented all 9 failure modes explicitly (`§4` Failure Matrix), verified `setsid` + Bun IPC + `process.kill(0, ...)` + `disconnect` via Bun `1.4.4` probes, and distinguished probe-verified behavior from live Wrangler execution (`smoke-supervisor.ts`/`smoke-keeper.ts` generated at execution time). | **Limitation:** Live Wrangler stream flushing and `CLEANUP_RESULT` timing remain to be verified when OpenCode runs the approved plan. |
| **Medium 3: Cleanup can stop before final group SIGKILL** | `phase-1-supervisor-design.md` (`§3`), `phase-1-completion-plan.md` (`§4.3.3`, `§4.5`) | **Remediated (2026-12-06):** JS timer removed. Keeper spawns OS-level watchdog (`smoke-watchdog.ts`) in same process group (no setsid) before SIGTERM, waits for readiness, watchdog ignores SIGTERM and fires `process.kill(0,'SIGKILL')` at grace deadline independent of Keeper event loop. IPC/CLEANUP_RESULT/wrangler-exit cannot cancel watchdog. Watchdog init failure => fail closed, no guaranteed-deadline claim, evidence preserved. | **Guarantee:** Hard deadline is OS-process based and survives blocked Keeper event loop (probe: SIGKILL ~2002ms with busy-looped keeper). **Limitation:** If watchdog itself fails to deliver SIGKILL, keeper detects still-alive-after-deadline and exits nonzero; evidence retained. |

---

## Preserved Decisions (`H2`, `H3`, and `F1`–`F8`)

- **H2 (Detached descendants):** Preserved unchanged as an explicitly accepted residual limitation for this local, inert, pre-auth smoke test (`phase-1-supervisor-design.md` §5.2). Wording corrected to clarify that a `setsid()` descendant leaves the Keeper's PGID/SID containment boundary and becomes leader of a new session/process group.

- **H3 (Separate stdout/stderr capture):** Preserved unchanged (`$EVIDENCE_DIR/wrangler.stdout.log` and `$EVIDENCE_DIR/wrangler.stderr.log` under a fresh `mktemp -d` `$EVIDENCE_DIR`; verified in Bun `1.4.4` probe; live Wrangler flush to be verified on execution).

- **F6 (Bounded/fail-closed lifecycle and cleanup):** Preserved and implemented per `phase-1-supervisor-design.md` §3. The Keeper/IPC design now includes the verified Medium correction: guaranteed final SIGKILL via `try/finally`-equivalent path with independent hard-deadline timer. Execution evidence for SHUTDOWN/disconnect race and CLEANUP_RESULT send failure must be recorded.

- **F1–F5, F7, F8:** Preserved unchanged in `phase-1-completion-plan.md`.
## 2026-12-06 Addendum (Stage 2 targeted remediation)

- W13: source fixed (`mcp-path.ts` raw URL pathname canonicality gate before router-path exact/subpath fast-path). Focused MCP/non-MCP tests and API typecheck passed. Full Stage 1 rerun required before next Stage 2 because API source changed.
- W11a: plan expectation corrected to 401 no ACAO (posts `authMiddleware` on `*` runs before notFound); security invariants unchanged.
- Cleanup: keeper now records remaining member identity/details and does one bounded re-scan; still fails if members remain. No PID/PGID signaling added.
- Supervisor deviations: SMOKE_MATRIX_CMD hook and tsconfig omission documented as deviations; canonical disposition recorded (prefer external matrix runner / formal bounded contract; no silent tsconfig omission). No full Stage 2 rerun performed.

## 2026-12-06 Addendum (Pass 2 — remediation review follow-up)

| Finding | Change | Status / limitation |
|---|---|---|
| F1 raw process args/env in evidence | Keeper/supervisor process evidence sanitized: no `args/cmdline/environ`; ps collects only `pid,ppid,pgid,sid,stat,comm`; `exeBasename`/`comm` stored as sanitized basenames; identity uses `pid:starttime` when available else `pid_only` marker. | Focused probe confirmed no args/env/cmdline keys. |
| F2 scan failures treated as empty/success | `listChildPids`/`listGroupMembers` return explicit ok/error; nonzero exit, timeout, parse failure, or malformed row => scan incomplete + cleanup failure (fail-closed). No empty-list fallback. | Focused probes confirmed failure/parse explicitness. |
| F3 initial positive lost on rescan | Initial and final scan snapshots preserved (`initialScan`/`finalScan`, initial/final member lists). Rescan only when initial scan is positive+complete. Any positive in either scan => cleanup failure; transient members preserved; later incomplete scan cannot erase earlier positive. | Focused probe confirmed initial-positive+final-empty/final-failed still fail. |
| F4 Wrangler tsconfig omission | Generated wrangler config omits toml `tsconfig` key; keeper passes supported `wrangler dev --tsconfig <abs path>` CLI arg (env `WRANGLER_TSCONFIG` from supervisor). Preserves intended tsconfig without reproducing Wrangler 4.171.0 toml absolute-path mangling. | Harmless probe: `wrangler dev --help` confirms `--tsconfig` flag; `wrangler types --config ...` (without --tsconfig support) confirmed flag is dev-specific; preserved attempt-1 evidence shows original toml mangling. No real wrangler dev session started. |
| F5 undocumented `SMOKE_MATRIX_CMD` hook | Replaced by documented bounded supervisor CLI contract: `--matrix-runner <path> [--matrix-timeout-ms <ms>]` (default 120000, max 300000). Runner starts only after health pass, before SHUTDOWN; receives target/evidence via args+env; stdout/stderr captured; exit 0 pass, nonzero/timeout/spawn error records failure and triggers SHUTDOWN; timeout kills runner. No undocumented env hook. | Help/arg validation probes passed; lifecycle logic probe passed for success/failure/timeout/spawn-error patterns. Full supervisor+keeper+wrangler integration not rerun. |

Verification (focused, no full Stage 1/2 rerun): `bunx tsc -p .ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/tsconfig.supervisor-check.json` PASS; `bun /tmp/probe-keeper-remediation.ts` PASS (sanitization/scan-failure/rescan cases); `bun /tmp/probe-matrix-runner-contract.ts` PASS; supervisor `--help`/arg rejection probes PASS. Existing API focused tests previously PASS in this task context (mcp 59, posts/ai 24) and were not rerun in this pass because no app code changed.
