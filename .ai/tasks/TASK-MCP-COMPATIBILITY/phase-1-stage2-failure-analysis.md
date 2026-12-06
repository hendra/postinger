# Phase 1 Stage 2 Failure Analysis

Date: 2026-12-06  
Scope: read-only analysis of Stage 2 evidence; no application, harness, database, deployment, commit, or push changes.

## Executive conclusion

Stage 2 has two distinct causes:

1. **W13-trusted is a source defect.** The global boundary trusts `c.req.path === '/v1/mcp'` before inspecting the original request URL. Wrangler/workerd/Hono supplied a normalized router path for `/v1/m%63p`, so the encoded alias was treated as exact MCP and reached MCP CORS/auth. The minimum correction is to require the URL pathname to be the canonical literal `/v1/mcp` before accepting the router-path fast path. Encoded or otherwise noncanonical MCP-targeting forms must continue through the ambiguous classifier.
2. **W11a is an expected middleware-order result, not an authentication defect.** `/v1/posts/%2561` is non-MCP and receives global CORS behavior, but the mounted posts router applies `authMiddleware` to `*` before Hono’s application-level `notFound` handler. Missing credentials therefore produce 401. The test expectation should be corrected to 401, while retaining the no-ACAO and non-MCP assertions.
3. **Cleanup failure is genuine as reported, but the remaining process cannot be identified from the preserved evidence.** Both cleanup diagnostics report `nonKeeperMembersRemaining: 1`, but the Keeper serializes only the count. No process-group snapshot or member PID/PPID/PGID/SID/STAT/command record exists in the retained evidence. Port release does not prove group cleanup.
4. **The executed supervisor was not the approved supervisor.** It added a matrix hook and omitted the configured tsconfig. The hook is a harness behavior change requiring formal approval or replacement with an explicitly approved external matrix runner. Omitting tsconfig is not a safe final correction because it changes Wrangler’s effective Worker build configuration.

## Evidence reviewed

- Stage 2 evidence: `/tmp/postinger-mcp-evidence-8Iy5Zm/stage2-1796561697-1084393/`
- `matrix2/matrix-summary.md`, raw W13/W11a response files, Wrangler logs, Keeper logs, supervisor logs, both `cleanup-diagnostics.json` files.
- `apps/api/src/lib/mcp-path.ts`
- `apps/api/src/index.ts`
- `apps/api/src/routes/posts.ts`
- Executed and preserved approved supervisor copies.
- `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-completion-plan.md`
- `.ai/tasks/TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/implementation-review-4.md`

Stage 1 remains preserved as passed evidence. Stage 2 remains failed: 35 cases passed, 2 failed, and cleanup was reported failed.

## W13-trusted — `/v1/m%63p`

### Observed behavior

The raw response is:

```text
HTTP/1.1 401 Unauthorized
Access-Control-Allow-Origin: https://app.postinger.id
{"error":"Sesi tidak valid atau sudah berakhir. Silakan masuk kembali."}
```

The untrusted variant correctly returned 403 with no ACAO. This proves Origin validation still ran before authentication for the request, but the trusted request entered the exact-MCP CORS/auth path instead of the ambiguous 404 path.

### Source-backed mechanism

`apps/api/src/index.ts:71-87` calls `classifyMcpPath(c.req.path, c.req.url)`, validates Origin for every non-`none` classification, returns 404 for non-exact classes, and invokes MCP CORS for `exact`.

`apps/api/src/lib/mcp-path.ts:260-262` currently has an early fast path:

```ts
if (routerPath === '/v1/mcp') return 'exact';
if (routerPath.startsWith('/v1/mcp/')) return 'subpath';
```

That fast path executes before `new URL(requestUrl).pathname` is inspected. The Wrangler log preserves the raw request as `POST /v1/m%63p`, while the response proves that the runtime-provided router path was treated as `/v1/mcp`. Therefore the failure is consistent with Hono/workerd path normalization occurring before `c.req.path` reaches the boundary. The original encoded form remains available in `c.req.url`/the request URL pathname: `%63` is not the canonical literal pathname.

This is not permitted by the approved invariant. The classifier’s decoded/collapsed views are classification-only and must not cause a noncanonical alias to enter the exact route. The existing 401 is therefore not an acceptable alternate result.

### Minimum correction

Keep routing authority and the existing non-MCP behavior, but gate the exact fast path on the request URL pathname as well:

- Parse `requestUrl` before returning `exact`.
- Return `exact` only when the router path is `/v1/mcp` **and** the URL pathname is the canonical literal `/v1/mcp`.
- For `/v1/m%63p`, URL-normalized dot-segments, encoded separators, malformed forms, and other noncanonical MCP-plausible forms, continue through the existing classifier. The classifier must return `ambiguous` for the encoded-token case.
- Preserve the existing `c.req.path` route checks for actual route/subpath ownership; do not use decoded candidates for routing.

This is a narrow correction in `apps/api/src/lib/mcp-path.ts`. It does not change MCP auth, CORS, or the non-MCP middleware. The exact-URL check must be designed alongside the existing W10 dot-segment expectations: WHATWG URL normalization of `/v1/./mcp` and equivalent encoded-unreserved dot segments is intentionally allowed to become exact and return 401 for trusted Origin, while `%63` remains noncanonical and ambiguous.

### Required regression proof

Rerun the complete W matrix, with focused assertions for:

- W13-trusted: 404, no auth lookup, no MCP ACAO.
- W13-untrusted: 403, no ACAO.
- W6 exact `/v1/mcp`: unchanged 401 with trusted ACAO.
- W10a/W10b/W10c trusted dot-segment cases: unchanged expected 401.
- W7/W8/W9/W12/W14 encoded and malformed cases: unchanged 404/403 behavior.
- Existing API MCP tests and API typecheck.

## W11a — `GET /v1/posts/%2561`

### Observed behavior

The raw response is:

```text
HTTP/1.1 401 Unauthorized
Vary: Origin
{"error":"Sesi tidak valid atau sudah berakhir. Silakan masuk kembali."}
```

There is no `Access-Control-Allow-Origin`, and the response is not the MCP 403 boundary response.

### Source-backed mechanism

`apps/api/src/index.ts:72-75` classifies this path as `none`, so the request uses the existing global CORS middleware rather than MCP Origin handling. `apps/api/src/index.ts:97` mounts the posts router. `apps/api/src/routes/posts.ts:20-23` applies `authMiddleware` to `*` before `workspaceMiddleware` and before any route handler.

The posts router has collection and item operations, but no `GET /:id` handler. That does not prevent a router-level `use('*', authMiddleware)` middleware from running for the mounted `/v1/posts` scope. With no Authorization header, the auth middleware intentionally returns 401 before Hono reaches the application-level `app.notFound` handler. This matches W11b’s expected 401 behavior for a registered PATCH path and is consistent with the normal posts authentication boundary.

### Recommendation

Correct W11a’s expected status to **401**, not the application source. Keep the independent assertions that:

- the path is not MCP-classified;
- no ACAO is emitted for the untrusted Origin; and
- authentication remains the first posts-router operation for unauthenticated requests.

Do not weaken or reorder posts authentication to manufacture a 404. If a 404-specific non-MCP not-found case is still required, add or use an unmatched path outside an authenticated mounted router, such as the existing health-shaped non-MCP control used by W11c, rather than changing posts security behavior.

## Cleanup failure — `group_members_remaining:1`

### Facts established by evidence

Both runs independently reported the same condition:

| Run | Keeper | Wrangler | Watchdog | Wrangler result | Remaining count | Port |
|---|---:|---:|---:|---|---:|---|
| `supervisor-evidence` | PID/PGID/SID 1089037 | PID 1089057, PGID/SID 1089037 | 1089804 | exit 1 | 1 | released |
| `supervisor-evidence2` | PID/PGID/SID 1092881 | PID 1092901, PGID/SID 1092881 | 1093729 | exit 143 | 1 | released |

Both logs show watchdog readiness, Keeper-owned group SIGTERM, and Keeper survival through its SIGTERM handler. Both diagnostics report `cleanupFailed: true` solely with `group_members_remaining:1`; watchdog intent markers exist. The port checks passed, but the supervisor correctly retained both evidence/temp directories and reported cleanup failure.

### What cannot be determined

The retained `cleanup-diagnostics.json` contains only `nonKeeperMembersRemaining: 1`; it does not contain the `pids` array returned internally by `countNonKeeperGroupMembers`. There are no retained process snapshots. The evidence therefore does **not** establish the residual PID, PPID, PGID, SID, state, command, or parent/reparenting history. The processes have since exited and cannot be identified retrospectively from the supplied artifacts.

It is consequently not valid to claim that the member was a zombie, sleep child, shell, workerd, or a genuinely surviving Wrangler descendant.

### Mechanism and minimum safe remediation

The scan is performed immediately after the bounded `wranglerProc.exited` observation (`smoke-keeper.ts:265-276`). It runs `ps -eo pid=,pgid=,stat=` and counts every non-Keeper PID with the Keeper PGID (`:199-219`). The scan excludes the watchdog PID and only its direct children (`:269-275`), but it does not record the matched rows and does not classify `STAT=Z`.

The evidence is compatible with three possibilities:

- a real Wrangler/workerd descendant still in the original group;
- a short cleanup race where a child had not disappeared/reaped when the one scan ran; or
- a zombie retained in the process table and counted as a group member.

An escaped process group is less consistent with the reported condition because the scan only counts the original Keeper PGID; an escaped descendant would not explain this count. A port release also cannot distinguish these cases.

The minimum safe supervisor/keeper remediation is diagnostic and timing-focused, not a relaxed acceptance rule:

1. Capture the matching rows, including `pid,ppid,pgid,sid,stat,comm,args`, in the cleanup result/evidence before the final watchdog kill.
2. Add one short, bounded post-exit settling/re-scan after the first scan. Keep `nonKeeperMembersRemaining > 0` a failure; never convert it to success based on port release.
3. Retain the member identity and state in `cleanup-diagnostics.json`, allowing the next run to distinguish race, zombie, reparented descendant, and real survivor.
4. Preserve Keeper-owned `process.kill(0, ...)` signaling and the no-external-PID/PGID-signaling constraint. Do not add Supervisor PID/PGID kills.

The next retest must prove zero members after the bounded settling check, or preserve a named residual member and remain failed.

## Supervisor harness deviations

### `SMOKE_MATRIX_CMD`

The executed supervisor adds `SMOKE_MATRIX_CMD` at `smoke-supervisor.ts:355-372`, after health readiness and before shutdown. The approved supervisor has no such hook and shuts down immediately after health handling. The hook was necessary to keep Wrangler alive while the 37-case matrix ran, and the evidence shows it did not alter Keeper/watchdog source files or the IPC cleanup path.

It is nevertheless a material harness deviation: it runs an arbitrary `/bin/sh -lc` command inherited from the supervisor environment, with a configurable timeout, and changes the lifecycle from “health probe then shutdown” to “health probe, matrix, then shutdown.” It must not be treated as approved merely because the matrix results are useful.

Recommendation: formally approve a narrowly specified matrix phase in the supervisor, preferably as an explicit argv/configured runner with a bounded timeout and captured exit status, or use a separately approved external matrix runner that starts/holds the Worker lifecycle. Do not silently retain the ad-hoc shell hook in the approved supervisor.

### Omitted Wrangler tsconfig

The approved generated config includes:

```toml
tsconfig = "/home/hendra/Documents/projects/personal/postinger/apps/api/tsconfig.json"
```

The first execution failed before readiness because Wrangler 4.171.0 attempted to load `home/hendra/Documents/projects/personal/postinger/apps/api/tsconfig.json` without the leading slash. The executed copy omitted the line, allowing the second run to start.

Omission is not behavior-neutral: Wrangler then chooses its inferred/default TypeScript configuration. That can change Worker build/module resolution and is not a valid silent substitute for the approved Worker build configuration.

Recommended reproducible correction: keep the tsconfig setting, but generate it as a path that Wrangler resolves correctly in the isolated config location (for example, a verified relative path from the temporary Wrangler config directory to the repository’s `apps/api/tsconfig.json`), then assert the generated config and a startup/build log before running the matrix. If Wrangler still cannot resolve that path, fail preflight and obtain explicit approval for the exact configuration workaround. Do not simply omit the setting.

### Readiness, shutdown, timeout, IPC, and outcome handling

The diff shows no other executed-supervisor changes. The preserved Keeper/watchdog copies were unchanged. The executed supervisor still waited for Keeper `READY`, health readiness, sent `SHUTDOWN` over IPC, retained evidence on failure, and propagated the failed cleanup outcome. Those invariants were preserved in this run, but the two deviations above require formal disposition before the next acceptance run.

## Retest map and acceptance status

| Correction | Exact retest | Acceptance condition |
|---|---|---|
| W13 classifier ordering | W13 trusted/untrusted plus W6, W7-W10, W12, W14 and focused MCP tests | W13 trusted 404/no auth; all existing passes preserved |
| W11a expectation | W11a-W11c and posts/auth focused tests | W11a 401/no ACAO; W11b and W11c unchanged |
| Cleanup diagnostics/settling | Isolated Wrangler run with approved supervisor and Keeper; cleanup diagnostics inspection | Named member evidence; zero after bounded settle required for success; otherwise failed/unknown retained |
| Supervisor matrix integration | Supervisor typecheck, startup, matrix exit propagation, shutdown/IPC failure paths | Hook formally approved or external runner used; no unreviewed shell behavior |
| Wrangler tsconfig | Fresh isolated startup with configured tsconfig and log/config proof | Exact repository Worker tsconfig is used; no silent inferred-config fallback |

All 35 Stage 2 passing W cases and all Stage 1 evidence must be preserved. No production credentials, remote bindings, database mutations, deployment, commit, or push are required for remediation.

## Minimum remediation recommendation

Approve only this narrow next step:

1. Correct `classifyMcpPath` so raw URL pathname canonicality gates the router-path exact fast path.
2. Update W11a’s expected status to 401 with the security/header assertions retained.
3. Instrument and boundedly recheck cleanup members without weakening `group_members_remaining`; preserve failure when any named member remains.
4. Formally approve the matrix lifecycle hook (or run the matrix through a separately approved runner) and fix the Wrangler tsconfig path without omission.
5. Rerun focused MCP tests, the full 37-case matrix, and cleanup verification. Do not claim Phase 1 completion until all acceptance conditions and cleanup proof pass.

Status: **FAILURE ANALYSIS COMPLETE; PHASE 1 NOT COMPLETE.**

## 2026-12-06 Pass 2 (remediation review follow-up)

- F1: cleanup evidence sanitization fixed in source keeper/supervisor (no raw args/env/cmdline; minimal fields + sanitized basenames + pid:starttime identity). Runtime probe confirmed schema.
- F2: scan failure/parse/timeout/ps nonzero now explicit incomplete+fail-closed; no empty-list fallback. Child-pid scan failures also explicit.
- F3: initial/final scan snapshots preserved; initial positive observation blocks success even when final scan is empty or fails; transient observations recorded.
- F4: wrangler tsconfig no longer omitted. Keeper passes supported `wrangler dev --tsconfig <abs>` CLI arg; toml omits tsconfig key. This avoids Wrangler 4.171.0 absolute-path mangling observed in attempt-1 evidence without dropping intended tsconfig. No real wrangler dev session started.
- F5: undocumented `SMOKE_MATRIX_CMD` removed/replaced by documented bounded supervisor CLI contract (`--matrix-runner`, `--matrix-timeout-ms`). Supervisor owns invocation/timeout/result capture and triggers SHUTDOWN on runner failure.
- Remaining limitation: original Stage 2 residual non-keeper member identity is not retrospectively reconstructible; no full Stage 2 rerun performed; cleanup outcome semantics remain fail-closed.
