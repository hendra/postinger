# Phase 1 Stage 2 Targeted Remediation Review

Date: 2026-12-06  
Verdict: **NOT APPROVED**

This is a read-only review. No implementation, plan, or supervisor source was modified. Root tests and Stage 2 were not rerun, as requested.

## Review basis

Reviewed:

- `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-stage2-remediation-report.md`
- `apps/api/src/lib/mcp-path.ts`
- `apps/api/src/index.ts`
- `apps/api/src/routes/mcp.more.test.ts`
- `apps/api/src/routes/posts.ts`
- `apps/api/src/middleware/auth.ts`
- `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-keeper.ts`
- `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-supervisor.ts`
- Preserved Stage 2 evidence and the reported verification results.

The historical residual process identity cannot be reconstructed. The prior evidence recorded only `nonKeeperMembersRemaining: 1`; it did not retain the member PID or process snapshot.

## Findings

### F1 — High: cleanup diagnostics write unsanitized command arguments

Location: `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-keeper.ts:16,202-227`

`ps -eo ... args=` is parsed into `ProcessMember.args` and sent through `CLEANUP_RESULT` at lines 327-344. Command-line arguments can contain bearer tokens, credentials, URLs with secrets, or future test data. The current code has no redaction or allowlist. The isolated current run used inert values, but the canonical diagnostic contract is unsafe if a command with secrets is ever spawned.

Reproduction: run the keeper with a same-process-group descendant whose command line contains `SECRET=value` or a token argument; the matching process row is serialized verbatim into IPC and `cleanup-diagnostics.json`.

Minimum correction: do not record raw `args`. Use a fixed safe command identity (`comm` plus an allowlisted executable basename), or redact command arguments before IPC/evidence. If arguments are required for diagnosis, replace sensitive values and record only bounded, explicitly approved fields. Add a regression probe proving a sentinel secret is absent from Keeper logs, IPC diagnostics, and cleanup JSON.

### F2 — Medium: watchdog-child scan failures are silently converted to an empty exclusion set

Location: `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-keeper.ts:186-198,285-289`

`listChildPids()` returns `[]` both when the watchdog has no children and when `ps --ppid ...` fails. The caller does not retain an error. A process belonging to the watchdog can then be counted as a non-Keeper member, or the evidence cannot distinguish an exclusion-scan failure from a clean exclusion. This conflicts with the requirement that process-scan errors be retained rather than silently ignored.

Reproduction: make the `ps --ppid` probe fail or time out while the watchdog has a child; cleanup continues with no `groupScanError` for that failure.

Minimum correction: return a typed `{ ok: false, reason }` result from `listChildPids`, include the failure in cleanup diagnostics and `cleanupReason`, and fail closed. Do not treat probe failure as “no watchdog children.”

### F3 — Medium: the bounded rescan does not retain the first positive observation

Location: `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-keeper.ts:290-309,311-316`

When the first scan finds members, the code waits 250 ms and overwrites `nonKeeperMembers` and `nonKeeperMembersRemaining` with the second scan. If the member disappears before the second scan, the first positive observation is lost and `cleanupFailed` can become false. The evidence then cannot show that a member existed during the initial cleanup boundary.

This is not currently converted into a final supervisor `success` because the supervisor conservatively reports watchdog-origin uncertainty as `unknown`, but the Keeper’s cleanup result itself can claim no cleanup failure after a prior positive scan. That is insufficient for the requested complete evidence contract.

Reproduction: arrange for a same-PGID child to exit during the 250 ms interval. The first scan sees it; the second scan reports zero; the result reports `nonKeeperMembersRemaining: 0` and `cleanupFailed: false` without preserving the first row.

Minimum correction: retain both `initialMembers` and `finalMembers` (or a scan history with timestamps), retain an `initialMembersObserved`/`transientMembersObserved` failure fact, and make the result’s cleanup-failure semantics explicit. A rescan may establish that the group is now empty, but must not erase the prior positive observation or silently convert it into a clean result. Continue to require complete approved evidence before any success outcome.

### F4 — High: canonical supervisor still emits the unresolved absolute tsconfig path

Location: `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-supervisor.ts:208-226`

The canonical supervisor still writes:

```toml
tsconfig = "/home/hendra/Documents/projects/personal/jadwaloka/apps/api/tsconfig.json"
```

The prior Stage 2 evidence showed Wrangler 4.171.0 resolving this as `home/hendra/...` and failing startup. The remediation report documents the problem but does not implement a supported, reproducible path correction. Omitting the setting was done only in the preserved executed copy; it is not an acceptable final solution because it changes Wrangler’s effective build configuration.

Reproduction: execute the canonical supervisor in the same isolated Wrangler 4.171.0 environment; the generated config retains the absolute path that previously failed.

Minimum correction: generate and verify a Wrangler-supported relative tsconfig path from the temporary config directory, or place the generated config at a location where the approved relative path resolves to `apps/api/tsconfig.json`. Record the exact generated config and invocation, and fail preflight if resolution is not verified. Do not omit tsconfig or rely on inferred configuration.

### F5 — High: external matrix-runner lifecycle is not defined or implemented

Location: `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/smoke-supervisor.ts:342-360`; remediation report §4-5.

The undocumented `SMOKE_MATRIX_CMD` hook is absent from the canonical supervisor, which is correct. However, the proposed external runner is only a recommendation. The canonical supervisor still performs health readiness and immediately requests shutdown; no approved runner contract exists that keeps Wrangler alive until matrix completion.

Reproduction: run the canonical supervisor with no hook: after health succeeds it sends `SHUTDOWN` at line 360. Run a separate matrix process: it has no supervisor-owned readiness, timeout, exit-status, or shutdown handshake.

Minimum correction: define and approve one lifecycle contract before another Stage 2 run. The contract must specify:

- supervisor starts Keeper/Wrangler and waits for `READY` and health;
- an external matrix runner receives the verified endpoint, evidence directory, and bounded deadline;
- the supervisor holds the Worker open while the runner executes every case;
- runner exit status and timeout are observed and recorded;
- supervisor sends the approved IPC `SHUTDOWN` exactly once after matrix completion/failure;
- Keeper performs the existing cleanup, and matrix failure or cleanup failure remains a test failure;
- no runner or supervisor uses external PID/PGID signaling.

This can be implemented as a separately approved IPC-controlled matrix phase or as a narrowly specified external coordinator, but the current “B for now” recommendation is not executable acceptance criteria.

## W13 — acceptable with conditions

The W13 source correction is structurally sound:

- `classifyMcpPath()` parses `new URL(requestUrl).pathname` before exact/subpath acceptance (`mcp-path.ts:274-296`).
- Exact requires both `routerPath === '/v1/mcp'` and literal pathname `/v1/mcp`.
- Subpath acceptance requires the URL pathname prefix and no normalization signals.
- Encoded aliases fall through to the existing MCP-plausibility classifier and fail closed.
- The composed tests exercise `/v1/m%63p`, `/v1/m%63p/tools`, `/%6dcp`, `mc%70`, and uppercase encoded MCP, checking trusted 404, untrusted 403, no ACAO, and no Supabase token lookup (`mcp.more.test.ts:157-185`).
- Existing encoded separator, malformed, arbitrary-depth, and non-MCP composed cases remain covered.
- `index.ts:71-87` still validates Origin before MCP CORS/auth/DB/MCP execution, and canonical `/v1/mcp` remains the exact path.

The change is acceptable in principle, but not sufficient for approval because the composed tests do not establish that every possible proxy/workerd raw request-target normalization is preserved; `new URL().pathname` is explicitly only the best available signal. The next live run must retain the prior W13 evidence and rerun the full matrix after the supervisor prerequisites are fixed.

## W11a — accepted behavior

The 401 expectation is correct and no authentication workaround was introduced:

- `postRoutes.use('*', authMiddleware)` is registered at `posts.ts:20-23`.
- `authMiddleware` returns 401 for a missing Bearer header at `auth.ts:20-29`.
- The path is non-MCP, so the global CORS path is selected in `index.ts:71-75`.
- The application-level notFound handler at `index.ts:106` is not reached after the mounted posts middleware rejects the request.

The remediation report’s plan correction to 401/no ACAO is therefore source-backed and acceptable. This does not remove the prerequisites for Stage 2.

## Cleanup safety review

Positive findings:

- The scan is observational: it uses `ps` and does not add Supervisor PID/PGID signaling.
- PID, PPID, PGID, SID, `STAT`, and command fields are collected for matched members.
- `STAT` is retained, so a `Z` zombie state can be distinguished from a running state in principle.
- Main group-scan failures are retained through `groupScanError` and fail cleanup closed.
- The final condition still treats a positive final member count as cleanup failure.

The positive findings do not resolve F1-F3. In particular, raw arguments violate evidence hygiene, child-list probe failures are hidden, and the first scan’s positive result is not latched. The diagnostics change therefore needs another focused review/probe before acceptance.

## Verification evidence

The remediation report records:

- MCP tests: 2 files, 59 tests, PASS.
- Posts/AI tests: 3 files, 24 tests, PASS.
- API typecheck: forced uncached, PASS.
- Supervisor scoped TypeScript check: PASS with the Bun 1.4.4 toolchain.

These results are accepted as reported evidence for this review; they were not rerun. No root tests or Stage 2 execution was performed.

## Prerequisites before Stage 2

1. Fix F1-F3 and add focused supervisor probes for redaction, child-scan failure, transient member retention, zombie classification, and final cleanup outcome.
2. Resolve F4 with a supported tsconfig path and reproducible config/build proof.
3. Resolve F5 by approving and implementing the external matrix-runner lifecycle contract, or formally approving a bounded in-supervisor runner with tests. The old undocumented shell hook must not return.
4. Re-run the focused MCP/posts/AI/typecheck gates after any source changes; preserve the reported Stage 1 evidence and rerun required Stage 1 checks after W13 changes as planned.
5. Only then run Stage 2. Require all 37 matrix cases to pass, cleanup evidence to be complete and fail-closed, no untrusted ACAO, no downstream work on rejected MCP paths, and no remote credentials/resources.

## Verdict

**NOT APPROVED.**

The W13 classifier and composed tests are acceptable as a targeted direction, and the W11a expectation correction is correct. Cleanup diagnostics and supervisor lifecycle/configuration remain incomplete, so another Stage 2 execution must not be approved yet.
