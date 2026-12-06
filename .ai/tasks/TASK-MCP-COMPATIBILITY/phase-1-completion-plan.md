# Phase 1 Completion Plan (Revised) — `TASK-MCP-COMPATIBILITY`

> **Remediation pass 2 (2026-12-06, review follow-up):** Stage 2 remediation review (NOT APPROVED) required: (1) sanitize process evidence (no raw args/env/cmdline), (2) fail-closed scan semantics (no empty-list fallback; scan failure/parse/timeout incomplete), (3) preserve initial positive observations across bounded 250ms rescan with stable identity correlation, (4) resolve Wrangler 4.171.0 absolute tsconfig toml-path mangling without omitting intended tsconfig by using supported `wrangler dev --tsconfig` CLI arg, (5) replace undocumented `SMOKE_MATRIX_CMD` hook with documented bounded matrix-runner CLI contract (`--matrix-runner <path> [--matrix-timeout-ms <ms>]`, default 120000, max 300000; runs after health pass before SHUTDOWN; receives target/evidence args+env; exit 0 pass, nonzero/timeout/spawn error = failure recorded and shutdown requested; stdout/stderr captured to evidence). Source supervisor/keeper updated; focused probes and supervisor typecheck passed; no full Stage 1/2 rerun.

> **Remediation revision (2026-12-06):** Supervisor implementation review findings (H1-H6, M) were remediated. Hard deadline is now an OS-level watchdog process (`smoke-watchdog.ts`) in the same process group (no setsid), not a JS timer. Supervisor explicitly sends SHUTDOWN on all teardown paths and never calls keeper.kill()/PID/PGID signals. Wrangler exit status is observed from real subprocess exit metadata (no fabricated success). Evidence dirs are atomically unique (mkdtemp/explicit-must-not-exist). Focused typecheck passes via scoped tsconfig + local shim (`tsc -p tsconfig.supervisor-check.json`, `bun check` with shim). See `TASK-PHASE-1-SUPERVISOR-IMPLEMENTATION/remediation-report.md`.


- **Date:** 2026-12-06
- **Author:** Antigravity (Architect / Planner)
- **Revision Note:** Revised to resolve every High, Medium, and Low finding in `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-completion-plan-review.md` (Codex Verdict: `NOT APPROVED`).
- **Status:** PROPOSED — Pending Fresh Independent Codex Review & Approval
- **Phase 1 Approval Status:** **NOT APPROVED** (do not claim Phase 1 approval until this revised plan is approved by Codex, all checks below are executed and recorded, Codex independently reviews the evidence, and the human owner approves)
- **Scope Guardrails:** No application source code changes, no OAuth, no database migrations, no deployment, no production data mutation, no live external provider calls, and no reading/printing/copying of `apps/api/.dev.vars`.

---

## 1. Current Verification Baseline (Already Completed — Do Not Duplicate Unnecessarily)

The following focused checks have already been executed and independently verified in `linear-time-classifier-remediation-review.md` and `linear-time-classifier-remediation-report.md`:

1. **Focused MCP test suite** (`cd apps/api && bunx vitest run src/routes/mcp.test.ts src/routes/mcp.more.test.ts`)
   - **Result:** PASS — 2 files, **58 tests passed**.
   - **Covers:** Streamable HTTP (`2025-03-26`, `2025-06-18`), Origin validation ordering before MCP CORS/auth/DB, arbitrary-depth nested `%25` encoding (`1..500`, `2000`), mixed/malformed/null-byte/separator/backslash/dot-segment path forms, unrelated percent-encoded non-MCP paths, 8-tool contract + `create_draft` alias parity, and linear-time scaling sanity guard.
2. **AI & Posts shared-helper regression suite** (`cd apps/api && bunx vitest run src/routes/ai.test.ts src/routes/posts.test.ts src/routes/posts-immediate.test.ts`)
   - **Result:** PASS — 3 files, **24 tests passed**.
3. **Forced API TypeScript check** (`bunx turbo run typecheck --filter=@postinger/api --force`)
   - **Result:** PASS — uncached `@postinger/api:typecheck` succeeded.
4. **Algorithmic complexity & security boundary review**
   - Quadratic worst-case CPU finding (`M1` from `arbitrary-depth-encoding-remediation-review.md`) is resolved at the algorithm level (`O(n)` time, `O(n)` space).
   - **Governance note (`M1` in `linear-time-classifier-remediation-review.md`):** The timing assertion in `apps/api/src/routes/mcp.more.test.ts:462-489` is treated strictly as a coarse regression guard, not asymptotic proof; the structural complexity analysis is the authoritative proof.

*(Note: The 5 focused test files above do not need separate re-execution; they are covered as part of the full uncached `@postinger/api` run in Section 3.)*

---

## 2. Remaining Phase 1 Acceptance Blockers

Per `task-spec.md` §4 and `linear-time-classifier-remediation-review.md`, Phase 1 cannot be approved until two verification gaps are closed:

1. **Root / Monorepo Verification:** Proving with **uncached execution** that static migration validation, all `test`-defining workspaces, the root `seed-demo.test.ts` unit test, all 6 `typecheck`-defining workspaces, and all 3 buildable frontend workspaces pass on the current checkout without relying on Turbo cache hits.
2. **Cloudflare Workers (`workerd`) Runtime Smoke Testing:** Proving that `apps/api/src/index.ts` (which has no `build` script in `apps/api/package.json` and is excluded from `turbo run build`) bundles cleanly for Cloudflare Workers and enforces the MCP security/routing/CORS/auth boundary inside an **isolated, inert** `workerd` runtime (`export default { fetch }`), without loading `apps/api/.dev.vars`.

---

## 3. Blocker 1 — Root Verification Plan

### 3.1 Exact Workspace Coverage & Boundary Statement

Inspected directly from root `package.json`, `turbo.json`, and all workspace `package.json` files:

- **`bun run test`** (`package.json:14`) executes three steps in sequence:
  1. `bun scripts/validate-migrations.mjs` — static, read-only validation of canonical migration files, workflow text, and shared constants. It does **not** connect to Supabase and does **not** execute SQL tests under `packages/db/supabase/tests` (no Supabase SQL test runner is invoked in Phase 1).
  2. `turbo run test` — runs `test` in the **3** workspaces that define a `test` script: `@postinger/api` (`vitest run`, 24 test files), `@postinger/app` (`vitest run`), and `@postinger/shared` (`vitest run`). Workspaces `@postinger/db`, `@postinger/admin`, and `@postinger/website` do **not** define a `test` script.
  3. `bunx vitest run scripts/seed-demo.test.ts` — pure unit test using example values; it does **not** invoke the mutating `scripts/seed-demo.ts` entry point or connect to Supabase.
- **`bun run typecheck`** (`package.json:15`) executes `turbo run typecheck` across the **6** workspaces that define `typecheck`: `@postinger/shared`, `@postinger/db`, `@postinger/api`, `@postinger/app`, `@postinger/admin`, and `@postinger/website`.
- **`bun run build`** (`package.json:13`) executes `turbo run build` across the **3** buildable frontend workspaces that define `build`: `@postinger/app`, `@postinger/admin`, and `@postinger/website`. `@postinger/api` (as well as `@postinger/shared` and `@postinger/db`) has no `build` script in `apps/api/package.json`; the Wrangler smoke test in Section 4 provides the API bundling and `workerd` runtime proof excluded from `turbo run build`.

### 3.2 Turbo Cache Policy (Forced Execution vs. Cached Execution)

In `turbo.json`:
- `test` (`turbo.json:11`) has `{}` (no `"cache": false`), so `turbo run test` can silently replay cached task results.
- `typecheck` (`turbo.json:8-10`) and `build` (`turbo.json:4-7`) are also cacheable by default.

**Rule:** A cached Turbo result (`cache hit`) is **not** accepted as Phase 1 proof. OpenCode must:
1. Run each canonical root script (`bun run test`, `bun run typecheck`, `bun run build`) and record the exact Turbo cache status (`cache hit` vs `cache miss`) for every workspace task.
2. Run explicit `--force` Turbo commands so every task executes uncached on the current checkout, and record the uncached execution output and per-workspace summary. (Running `--force` unconditionally after or alongside the canonical root commands eliminates any ambiguity.)

### 3.3 Exact Commands, Expected Outcomes, and Failure Criteria

Run from repository root (`/home/hendra/Documents/projects/personal/postinger`):

| Step | Command | Purpose & Cache Handling | Expected Outcome | Failure Criteria |
| :--- | :--- | :--- | :--- | :--- |
| **1.1a** | `bun run test` | Canonical root test entrypoint (static migration check + Turbo `test` + `seed-demo.test.ts`). Record Turbo cache status for `@postinger/api#test`, `@postinger/app#test`, `@postinger/shared#test`. | Exit code `0`. Migration check passes; `seed-demo.test.ts` passes. | Non-zero exit code, any migration validation error, or any failing/skipped test. |
| **1.1b** | `bunx turbo run test --force` | Uncached proof that all 3 `test`-defining workspaces (`@postinger/api`, `@postinger/app`, `@postinger/shared`) actually execute Vitest on the current checkout (mandatory if any task in 1.1a was a `cache hit`, or run unconditionally). | Exit code `0`; Turbo reports `cache bypass, force executing` (no `cache hit`); all Vitest suites in `@postinger/api` (24 files), `@postinger/app`, and `@postinger/shared` pass with `0` failures and `0` skipped/relaxed security tests. | Any `cache hit`, non-zero exit code, failing/hanging test, or unmocked external network call. |
| **1.2a** | `bun run typecheck` | Canonical root typecheck entrypoint. Record Turbo cache status for all 6 workspaces. | Exit code `0`. | Non-zero exit code or any TypeScript / Astro error. |
| **1.2b** | `bunx turbo run typecheck --force` | Uncached proof across all 6 `typecheck` workspaces (`shared`, `db`, `api`, `app`, `admin`, `website`). | Exit code `0`; `cache bypass, force executing`; all 6 workspaces pass `tsc --noEmit` / `astro check`. | Any `cache hit`, non-zero exit code, or type error. |
| **1.3a** | `bun run build` | Canonical root build entrypoint. Record Turbo cache status for all 3 buildable workspaces. | Exit code `0`. | Non-zero exit code or build error. |
| **1.3b** | `bunx turbo run build --force` | Uncached proof across all 3 buildable workspaces (`@postinger/app`, `@postinger/admin`, `@postinger/website`). | Exit code `0`; `cache bypass, force executing`; clean `dist/` / `.astro/` outputs. | Any `cache hit`, non-zero exit code, or bundling/build error. |

---

## 4. Blocker 2 — Cloudflare Workers Runtime Smoke Test Plan (`wrangler dev`)

### 4.1 Runtime Gap Addressed

- `apps/api/wrangler.toml` configures `main = "src/index.ts"`, `compatibility_date = "2025-01-01"`, `compatibility_flags = ["nodejs_compat"]`.
- `apps/api/src/index.ts` exports `default { fetch(request, env, ctx) }` which calls `createApp(env)` per request—distinct from the static `export const app` used in Vitest.
- Running `wrangler dev` against an isolated local config and loopback port verifies:
  1. `esbuild`/Wrangler bundling of `apps/api/src/index.ts` + `@postinger/shared` + `@postinger/db` succeeds for `workerd`.
  2. `workerd` runtime behavior (WHATWG `Request`/`URL` handling, `c.req.path`, `c.req.url`, `c.env`, and Hono middleware ordering) enforces the expected security boundary end-to-end.

### 4.2 Isolation, Environment Sanitization, & `.dev.vars` Safety Controls

Inspected from `apps/api/wrangler.toml`, `apps/api/src/types.ts`, `apps/api/src/middleware/auth.ts`, `apps/api/src/middleware/agent-token-auth.ts`, `bunx wrangler dev --help`, and the available host utilities (`/home/hendra/.bun/bin/bunx`, `/home/hendra/.nvm/versions/node/v24.18.0/bin/node`, `/usr/bin/ss`, `/usr/bin/setsid`, `/usr/bin/ps`):

1. **Why `apps/api` cwd, `apps/api/wrangler.toml`, and inherited shell/user environments must NOT be used:**
   - Wrangler automatically loads `.dev.vars` from the directory containing the active `wrangler.toml` (`apps/api/.dev.vars`).
   - Launching Wrangler with `cwd = apps/api` also leaves cwd-based `.env`/dotenv discovery active while `apps/api/.dev.vars` exists locally.
   - Inheriting the caller's `process.env` or user-level Wrangler config (`~/.wrangler`, `$XDG_CONFIG_HOME`) can expose `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, or provider/database secrets.
2. **Isolated temporary working directory + minimal `env -i` environment:**
   - Create two separate validated directories outside the repository:
     - `$TMP_SMOKE_DIR` (`/tmp/postinger-mcp-smoke-XXXXXX`): isolated Wrangler `cwd`, config, `.dev.vars`, `HOME`, `XDG_*`, `TMPDIR`, and persistence state.
     - `$EVIDENCE_DIR` (`/tmp/postinger-mcp-evidence-XXXXXX`): separate pre-validated directory for `wrangler.log` and lifecycle evidence so `rm -rf "$TMP_SMOKE_DIR"` never destroys required evidence.
     ```bash
     TMP_SMOKE_DIR="$(mktemp -d /tmp/postinger-mcp-smoke-XXXXXX)"
     EVIDENCE_DIR="$(mktemp -d /tmp/postinger-mcp-evidence-XXXXXX)"
     mkdir -p "$TMP_SMOKE_DIR/home" "$TMP_SMOKE_DIR/xdg-config" "$TMP_SMOKE_DIR/xdg-cache" "$TMP_SMOKE_DIR/tmp" "$TMP_SMOKE_DIR/state"
     : > "$TMP_SMOKE_DIR/.dev.vars"
     ```
   - Create `$TMP_SMOKE_DIR/wrangler.toml` with ONLY inert, loopback-safe `[vars]` and NO remote bindings (`kv_namespaces`, `d1_databases`, `r2_buckets`, `durable_objects`) and NO `tsconfig` key:
     ```toml
     name = "postinger-api-smoke"
     main = "/home/hendra/Documents/projects/personal/postinger/apps/api/src/index.ts"
     compatibility_date = "2025-01-01"
     compatibility_flags = ["nodejs_compat"]

     [vars]
     FRONTEND_SITE_URL = "http://localhost:4321"
     FRONTEND_APP_URL = "http://localhost:5173"
     FRONTEND_ADMIN_URL = "http://localhost:5174"
     API_PUBLIC_URL = "http://127.0.0.1:8799"
     SUPABASE_URL = "http://127.0.0.1:59999"
     SUPABASE_ANON_KEY = "inert-test-anon-key"
     SUPABASE_SERVICE_ROLE_KEY = "inert-test-service-role-key"
     ```
   - Construct the minimum `PATH` from the inspected `bun`/`node` directories + `/usr/bin:/bin` (do **not** forward arbitrary caller `PATH` entries or secrets):
     ```bash
     SAFE_PATH="$(dirname "$(command -v bunx)")":"$(dirname "$(command -v node)")":/usr/bin:/bin
     ```
   - Launch Wrangler with **`cwd = $TMP_SMOKE_DIR`** (never `apps/api`) inside `env -i` with ONLY:
     - `PATH="$SAFE_PATH"`
     - `HOME="$TMP_SMOKE_DIR/home"`
     - `XDG_CONFIG_HOME="$TMP_SMOKE_DIR/xdg-config"`
     - `XDG_CACHE_HOME="$TMP_SMOKE_DIR/xdg-cache"`
     - `TMPDIR="$TMP_SMOKE_DIR/tmp"`
     - `WRANGLER_SEND_METRICS="false"`
   - Explicitly **omit** `--env` and `-r`/`--remote` (local `workerd` mode only). No repository `.env` or `.dev.vars` file may be read or used.
3. **Combined isolation guarantees & documented remaining limitations:**
   - **Combined boundary:** `env -i` (no inherited secrets/tokens) + isolated `cwd` (`$TMP_SMOKE_DIR`, no repo `.dev.vars`/`.env`) + isolated `HOME`/`XDG_CONFIG_HOME` (no user `~/.wrangler` config) + external `wrangler.toml` (no remote bindings) + 0-byte `.dev.vars` + loopback `SUPABASE_URL` + absent provider secrets + pre-auth request discipline **together** prevent remote resource access and credential leakage.
   - **Remaining limitations (explicitly documented):**
     - `env | sort` inside the child subshell is **supporting evidence** of the child process environment only; by itself it does **not** prove file or config isolation.
     - `esbuild`/Wrangler module resolution still reads `apps/api/src/**`, `apps/api/tsconfig.json`, and workspace `node_modules` from the repository.
     - `workerd` is not inside an OS network namespace, so outbound-call prevention relies on absent provider secrets, loopback `SUPABASE_URL`, and the pre-auth/pre-DB request matrix.
4. **Deterministic effective-configuration check (fail closed):**
   - Never `cat`, `head`, `grep`, or print `apps/api/.dev.vars` or the caller's unsanitized `env`.
   - Record the sanitized subshell's `env | sort`, `ls -la "$TMP_SMOKE_DIR"` (showing 0-byte `.dev.vars` and no `.env*`), and `$TMP_SMOKE_DIR/wrangler.toml`.
   - Inspect `$EVIDENCE_DIR/wrangler.stdout.log` and `$EVIDENCE_DIR/wrangler.stderr.log` for Wrangler's startup bindings/vars output and confirm **only** the 7 expected inert `[vars]` names appear, with zero `.dev.vars` or secret keys. **Fail closed** if either stream file is missing/unreadable, Wrangler's startup output cannot establish the active bindings/vars, or any unexpected binding/var name appears.

### 4.3 Bun TypeScript Smoke-Test Supervisor & Keeper-Owned `kill(0)` Cleanup (`phase-1-supervisor-design.md`)

OpenCode must execute the smoke suite through a minimal, dependency-free **TypeScript supervisor + Keeper run exclusively on Bun (`bun@1.4.4`)**, written to `$EVIDENCE_DIR/smoke-supervisor.ts` and `$EVIDENCE_DIR/smoke-keeper.ts` as specified in `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-supervisor-design.md`. The Supervisor **never** calls `process.kill(keeperPid, ...)`, `process.kill(-keeperPgid, ...)`, or `keeper.kill()`.

1. **Isolated Keeper & F2 Isolation Preservation:**
   - Invoke `/home/hendra/.bun/bin/bun "$EVIDENCE_DIR/smoke-supervisor.ts"` with `TMP_SMOKE_DIR`, `EVIDENCE_DIR` (created once per run via `mktemp -d`), and `SAFE_PATH` (`/home/hendra/.bun/bin:/home/hendra/.nvm/versions/node/v24.18.0/bin:/usr/bin:/bin`).
   - Supervisor spawns Keeper (`setsid /home/hendra/.bun/bin/bun "$EVIDENCE_DIR/smoke-keeper.ts"`) via `Bun.spawn()` with `cwd: tmpSmokeDir`, `env: sanitizedEnv`, `stdin: 'ignore'`, `stdout: Bun.file(keeperStdoutPath)`, `stderr: Bun.file(keeperStderrPath)`, and `ipc(msg)` enabled.
   - Keeper (`KEEPER_PID === KEEPER_PGID === KEEPER_SID`) installs `process.on('SIGTERM', () => {})`, registers `process.on('message', ...)` and `process.on('disconnect', ...)`, verifies its own `PID === PGID === SID` via `ps`, spawns `bunx wrangler dev --config "$TMP_SMOKE_DIR/wrangler.toml" --tsconfig "/home/hendra/Documents/projects/personal/postinger/apps/api/tsconfig.json" --persist-to "$TMP_SMOKE_DIR/state" --ip 127.0.0.1 --port 8799 --show-interactive-dev-session false` **without** `setsid` (inheriting `PGID = KEEPER_PID`), redirects Wrangler's `stdout` and `stderr` to `$EVIDENCE_DIR/wrangler.stdout.log` and `$EVIDENCE_DIR/wrangler.stderr.log`, and sends `{ type: 'READY', ... }` over IPC only after all checks succeed. The intended tsconfig is passed via Wrangler's supported `--tsconfig` CLI arg (not the toml `tsconfig` key) because Wrangler 4.171.0 mangled an absolute tsconfig path from the generated toml config during `wrangler dev` (missing leading slash; preserved in attempt-1 evidence), preventing startup.
   - `setsid` + Keeper `kill(0)` provide process-group containment for cooperative descendants, **not** security isolation (which is provided by F2). Detached/reparented descendants remain an explicitly accepted residual limitation (`phase-1-supervisor-design.md` §5).

2. **Explicit Readiness Gate & Preflight (Fail-Closed):**
   - **Preflight (`2,000 ms` `Bun.spawnSync` timeout each):** Verify `bunx`, `setsid`, `ps`, `ss`, `curl` exist and run `verifyPortReleasedFailClosed(8799)` before spawning Keeper.
   - **Readiness gate (`10,000 ms` init deadline):** Supervisor waits for `{ type: 'READY' }` from Keeper before authorizing any group cleanup or smoke requests. On `INIT_FAIL`, premature `keeper.exited`, or init timeout, Supervisor fails closed (`cleanupFailed = true`) and retains `$TMP_SMOKE_DIR` without signaling any PID/PGID.
   - **Startup deadline (`30,000 ms`):** After `READY`, poll `http://127.0.0.1:8799/v1/health` (`fetch` with `AbortSignal.timeout(2000)`); abort immediately if `keeperExitObserved`, Wrangler exits prematurely, `latchedSignal !== null`, or `$EVIDENCE_DIR/wrangler.stdout.log` / `wrangler.stderr.log` fail the F2 7-var bindings check. Capture `$EVIDENCE_DIR/wrangler-startup-ps.txt`.

3. **Keeper-Owned `kill(0)` Cleanup & Port Verification:**
   - Supervisor sends `{ type: 'SHUTDOWN' }` over Bun IPC (never falls back to PID/PGID signaling if `send()` fails or IPC disconnects).
   - Keeper's idempotent cleanup executes `process.kill(0, 'SIGTERM')` (Keeper survives via its `SIGTERM` handler; Wrangler and group members receive `SIGTERM`), waits up to `5,000 ms` (`Promise.race([wrangler.exited, Bun.sleep(5000)])`) + `ps -eo pid=,pgid=,stat=` check for non-keeper group members, sends `{ type: 'CLEANUP_RESULT', ... }` over IPC, and executes `process.kill(0, 'SIGKILL')` as its final operation.
   - Supervisor awaits `Promise.race([keeper.exited, Bun.sleep(8000)])`. `keeperExitObserved` and `keeperReapConfirmed` are set `true` **only** when `keeper.exited` resolves. If Keeper crashed unexpectedly after `READY`, Supervisor fails closed (`cleanupFailed = true`), never signals PID/PGID, and runs `verifyPortReleasedFailClosed(8799)`.
   - **Fail-closed port check (`verifyPortReleasedFailClosed`):** Validates `ss -ltn` header + every row's grammar and `Local Address:Port` column, plus supplementary `Bun.spawnSync(['curl', '-sS', '--max-time', '2', 'http://127.0.0.1:8799/v1/health'], { timeout: 3000 })` requiring `exitCode === 7` (`ECONNREFUSED`).

4. **Signal Latching & Exit-Status Preservation (All 7 Scenarios):**
   - `SIGINT` (`130`) and `SIGTERM` (`143`) call `latchSignal(sig, code)` (`latchedSignal ??= sig`, `latchedExitCode ??= code`), checked between every bounded `Bun.spawnSync` probe (max delay `<= 8,000 ms`). Repeated signals during cleanup are recorded without re-entering shutdown.
   - Final exit code: `latchedExitCode ?? (origExitCode !== 0 ? origExitCode : (cleanupFailed ? 1 : 0))`, preserving `130`/`143` and non-zero failure statuses across all 9 failure modes (`phase-1-supervisor-design.md` §4).

### 4.4 Executable Smoke Matrix (Every Request Is a Separate Command)

All `curl` requests use `-sS -i --path-as-is --max-time 5` so `curl` preserves raw dot-segments and percent-encodings on the wire and fails cleanly if any request hangs.

#### A. Health, Non-MCP Global CORS, and Exact MCP Boundary (`W1`–`W6`)

| ID | Exact Command | Expected Status, Headers & Body | Invariant / Path Category |
| :--- | :--- | :--- | :--- |
| **W1** | `curl -sS -i --path-as-is --max-time 5 http://127.0.0.1:8799/v1/health` | `200 OK`; JSON contains `"ok":true` and `"service":"postinger-api"`. | Worker `fetch()` entrypoint + `createApp(env)` + non-MCP routing in `workerd`. |
| **W2** | `curl -sS -i --path-as-is --max-time 5 -X OPTIONS http://127.0.0.1:8799/v1/health -H "Origin: https://app.postinger.id" -H "Access-Control-Request-Method: GET"` | `204 No Content`; `Access-Control-Allow-Origin: https://app.postinger.id`. | Non-MCP global CORS regression check in `workerd`. |
| **W3** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1/mcp -H "Origin: https://evil.example" -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"initialize"}'` | `403 Forbidden`; **no** `Access-Control-Allow-Origin` header. | Untrusted Origin rejected before MCP CORS, auth, and DB. |
| **W4** | `curl -sS -i --path-as-is --max-time 5 -X OPTIONS http://127.0.0.1:8799/v1/mcp -H "Origin: https://evil.example" -H "Access-Control-Request-Method: POST"` | `403 Forbidden`; **no** `Access-Control-Allow-Origin` header. | Untrusted preflight rejected before MCP CORS. |
| **W5** | `curl -sS -i --path-as-is --max-time 5 -X OPTIONS http://127.0.0.1:8799/v1/mcp -H "Origin: https://app.postinger.id" -H "Access-Control-Request-Method: POST" -H "Access-Control-Request-Headers: Content-Type, Authorization, MCP-Protocol-Version"` | `204 No Content`; `Access-Control-Allow-Origin: https://app.postinger.id`; `Access-Control-Allow-Methods` includes `POST`. | Valid MCP preflight succeeds without auth/DB. |
| **W6** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1/mcp -H "Origin: https://app.postinger.id" -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"initialize"}'` | `401 Unauthorized`; `Access-Control-Allow-Origin: https://app.postinger.id`. | Exact `/v1/mcp` with trusted Origin reaches `agentTokenAuthMiddleware` and fails closed on missing token before `createSupabaseAdmin`. |

#### B. Encoded, Arbitrary-Depth, Subpath, and Normalized MCP Paths (`W7`–`W14`)

Before running `W8b` and `W8c`, construct and assert the generated deep paths in the shell (`5 + (depth - 1) * 2 + 4` characters, matching `nestedMcpPath(depth)` in `apps/api/src/routes/mcp.more.test.ts:447-451`):

```bash
P500="/v1/%$(printf '25%.0s' {1..499})6dcp"
P2000="/v1/%$(printf '25%.0s' {1..1999})6dcp"
[ "${#P500}" -eq 1007 ] || { echo "ERROR: P500 length ${#P500} != 1007"; exit 1; }
[ "${#P2000}" -eq 4007 ] || { echo "ERROR: P2000 length ${#P2000} != 4007"; exit 1; }
[ "${#P2000}" -lt 4096 ] || { echo "ERROR: P2000 (${#P2000}) >= MAX_PATHNAME_LENGTH (4096)"; exit 1; }
```

| ID | Exact Command | Expected Status & Headers | Path Category & Rationale |
| :--- | :--- | :--- | :--- |
| **W7-untrusted** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1/%256dcp -H "Origin: https://evil.example"` | `403 Forbidden`; **no** `Access-Control-Allow-Origin`. | Double-encoded MCP path rejected at Origin boundary. |
| **W7-trusted** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1/%256dcp -H "Origin: https://app.postinger.id"` | `404 Not Found` (`{"error":"Endpoint tidak ditemukan."}`). | Double-encoded MCP path classified `ambiguous`, rejected `404` before MCP CORS/auth. |
| **W8a-untrusted** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1/%25252525256dcp -H "Origin: https://evil.example"` | `403 Forbidden`; **no** `Access-Control-Allow-Origin`. | Short (5-layer) nested `%25` MCP path rejected at Origin boundary. |
| **W8a-trusted** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1/%25252525256dcp -H "Origin: https://app.postinger.id"` | `404 Not Found`. | Short (5-layer) nested `%25` MCP path classified `ambiguous`. |
| **W8b-untrusted** | `curl -sS -i --path-as-is --max-time 5 -X POST "http://127.0.0.1:8799${P500}" -H "Origin: https://evil.example"` | `403 Forbidden`; **no** `Access-Control-Allow-Origin`; completes without timeout. | Deep 500-layer nested `%25` path (`1007` chars, under `MAX_PATHNAME_LENGTH=4096`) rejected at Origin boundary in `workerd`. Record depth (`500`), length (`1007`), and elapsed time. |
| **W8b-trusted** | `curl -sS -i --path-as-is --max-time 5 -X POST "http://127.0.0.1:8799${P500}" -H "Origin: https://app.postinger.id"` | `404 Not Found`; completes without timeout. | Deep 500-layer nested `%25` path (`1007` chars) classified `ambiguous` in `workerd` with linear CPU. Record depth (`500`), length (`1007`), and elapsed time. |
| **W8c-untrusted** | `curl -sS -i --path-as-is --max-time 5 -X POST "http://127.0.0.1:8799${P2000}" -H "Origin: https://evil.example"` | `403 Forbidden`; **no** `Access-Control-Allow-Origin`; completes without timeout (if `workerd` enforces a lower URL-length cap, record exact `414`/status as a **held runtime-limit exception requiring review**, NOT a pass; must not be `500` or hang). | Near-4096-char 2000-layer nested `%25` path (`4007` chars `< 4096`) tested in `workerd`. Record depth (`2000`), length (`4007`), and elapsed time. |
| **W8c-trusted** | `curl -sS -i --path-as-is --max-time 5 -X POST "http://127.0.0.1:8799${P2000}" -H "Origin: https://app.postinger.id"` | `404 Not Found`; completes without timeout (if `workerd` enforces a lower URL-length cap, record as a **held runtime-limit exception requiring review**, NOT a pass; no `500`/hang). | Near-4096-char 2000-layer nested `%25` path (`4007` chars) rejected fail-closed in `workerd`. Record depth (`2000`), length (`4007`), and elapsed time. |
| **W9-untrusted** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1/mcp/tools -H "Origin: https://evil.example"` | `403 Forbidden`; **no** `Access-Control-Allow-Origin`. | MCP subpath rejected at Origin boundary. |
| **W9-trusted** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1/mcp/tools -H "Origin: https://app.postinger.id"` | `404 Not Found`. | MCP subpath rejected after Origin check. |
| **W10a-untrusted** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1/./mcp -H "Origin: https://evil.example"` | `403 Forbidden`; **no** `Access-Control-Allow-Origin`. | Plain dot-segment normalizing to `/v1/mcp` still hits Origin guard. |
| **W10a-trusted** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1/./mcp -H "Origin: https://app.postinger.id"` | `401 Unauthorized`; `Access-Control-Allow-Origin: https://app.postinger.id`. | Plain dot-segment normalized via WHATWG `URL` to `/v1/mcp` reaches MCP auth and fails closed on missing token. |
| **W10b-untrusted** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1/%2e/mcp -H "Origin: https://evil.example"` | `403 Forbidden`; **no** `Access-Control-Allow-Origin`. | Single-encoded dot-segment (`/v1/%2e/mcp`) rejected at Origin boundary. |
| **W10b-trusted** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1/%2e/mcp -H "Origin: https://app.postinger.id"` | `401 Unauthorized`; `Access-Control-Allow-Origin: https://app.postinger.id`. *(A `404` or other status is a **failed runtime-compatibility result** requiring review, NOT an alternate pass.)* | WHATWG `URL` normalizes `/v1/%2e/mcp` to `/v1/mcp`, so it reaches `agentTokenAuthMiddleware` and fails closed on missing token. |
| **W10c-untrusted** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1/%2e%2e/v1/mcp -H "Origin: https://evil.example"` | `403 Forbidden`; **no** `Access-Control-Allow-Origin`. | Encoded parent-traversal (`/v1/%2e%2e/v1/mcp`) rejected at Origin boundary. |
| **W10c-trusted** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1/%2e%2e/v1/mcp -H "Origin: https://app.postinger.id"` | `401 Unauthorized`; `Access-Control-Allow-Origin: https://app.postinger.id`. *(A `404` or other status is a **failed runtime-compatibility result** requiring review, NOT an alternate pass.)* | WHATWG `URL` normalizes `/v1/%2e%2e/v1/mcp` to `/v1/mcp`, so it reaches `agentTokenAuthMiddleware` and fails closed on missing token. |
| **W10d-untrusted** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1/%252e/mcp -H "Origin: https://evil.example"` | `403 Forbidden`; **no** `Access-Control-Allow-Origin`. | Double-encoded dot-segment rejected at Origin boundary. |
| **W10d-trusted** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1/%252e/mcp -H "Origin: https://app.postinger.id"` | `404 Not Found`. | Double-encoded dot-segment is not decoded by WHATWG `URL`, classified `ambiguous`. |
| **W12a-untrusted** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1%252fmcp -H "Origin: https://evil.example"` | `403 Forbidden`; **no** `Access-Control-Allow-Origin`. | Nested encoded separator before `mcp` rejected at Origin boundary. |
| **W12a-trusted** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1%252fmcp -H "Origin: https://app.postinger.id"` | `404 Not Found`. | Nested encoded separator classified `ambiguous`. |
| **W12b-untrusted** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1/mcp%252ftools -H "Origin: https://evil.example"` | `403 Forbidden`; **no** `Access-Control-Allow-Origin`. | Nested encoded separator in MCP subpath rejected at Origin boundary. |
| **W12b-trusted** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1/mcp%252ftools -H "Origin: https://app.postinger.id"` | `404 Not Found`. | Nested encoded separator in MCP subpath classified `ambiguous`. |
| **W13-untrusted** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1/m%63p -H "Origin: https://evil.example"` | `403 Forbidden`; **no** `Access-Control-Allow-Origin`. | Mixed encoded/unencoded MCP token rejected at Origin boundary. |
| **W13-trusted** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1/m%63p -H "Origin: https://app.postinger.id"` | `404 Not Found`. | Mixed encoded/unencoded MCP token classified `ambiguous`. |
| **W14a-untrusted** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1/mcp%zz -H "Origin: https://evil.example"` | `403 Forbidden`; **no** `Access-Control-Allow-Origin`. | Malformed percent-encoding on MCP-plausible path rejected at Origin boundary. |
| **W14a-trusted** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1/mcp%zz -H "Origin: https://app.postinger.id"` | `404 Not Found`. | Malformed percent-encoding on MCP-plausible path classified `ambiguous` fail-closed. |
| **W14b-untrusted** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1/%6dcp%00 -H "Origin: https://evil.example"` | `403 Forbidden`; **no** `Access-Control-Allow-Origin`. | Null-byte encoded MCP-plausible path rejected at Origin boundary. |
| **W14b-trusted** | `curl -sS -i --path-as-is --max-time 5 -X POST http://127.0.0.1:8799/v1/%6dcp%00 -H "Origin: https://app.postinger.id"` | `404 Not Found`. | Null-byte encoded MCP-plausible path classified `ambiguous` fail-closed. |

#### C. Unrelated Encoded Non-MCP Paths (`W11a`–`W11c`)

Inspected from `apps/api/src/routes/posts.ts:22,39,96,157,181` (`postRoutes` registers `GET /`, `POST /`, `PATCH /:id`, `DELETE /:id`; there is **no** `GET /:id`) and `apps/api/src/middleware/auth.ts:26-29`:

| ID | Exact Command | Expected Status & Headers | Rationale |
| :--- | :--- | :--- | :--- |
| **W11a** | `curl -sS -i --path-as-is --max-time 5 http://127.0.0.1:8799/v1/posts/%2561 -H "Origin: https://evil.example"` | `401 Unauthorized` (`{"error":...}`); **not** `403`; **no** `Access-Control-Allow-Origin`. | Non-MCP path classified `'none'` (global CORS path). `postRoutes` applies `authMiddleware` to `*` before route handlers (`apps/api/src/routes/posts.ts`), so an unauthenticated GET to an unregistered posts subpath is rejected at auth (401) before Hono app-level `notFound`. Critical invariants preserved: no MCP `403`, no `Access-Control-Allow-Origin`. (Expectation corrected after Stage 2 evidence; original 404 assumption was wrong about middleware order.) |
| **W11b** | `curl -sS -i --path-as-is --max-time 5 -X PATCH http://127.0.0.1:8799/v1/posts/%2561 -H "Origin: https://evil.example"` | `401 Unauthorized` (`{"error":...}`); **not** `403`; **no** `Access-Control-Allow-Origin`. | `PATCH /v1/posts/:id` IS registered (`posts.ts:157`). Passes `globalCorsMiddleware` (`'none'`) and reaches `authMiddleware`, failing closed on missing `Authorization` before `createSupabaseAdmin` (`auth.ts:26-29`). |
| **W11c** | `curl -sS -i --path-as-is --max-time 5 http://127.0.0.1:8799/v1/health%2Fcheck -H "Origin: https://evil.example"` | `404 Not Found`; **not** `403`; **no** `Access-Control-Allow-Origin`. | Unrelated percent-encoded non-MCP path is not caught by MCP `403` Origin boundary. |

### 4.5 Teardown & Cleanup Verification

On normal completion (via the Bun `1.4.4` TypeScript supervisor in `§4.3` and `phase-1-supervisor-design.md`):
1. Supervisor sends `{ type: 'SHUTDOWN' }` over Bun IPC; Keeper runs `process.kill(0, 'SIGTERM')` -> `5,000 ms` grace (`wrangler.exited` + `ps` group check) -> sends `{ type: 'CLEANUP_RESULT', ... }` -> runs `process.kill(0, 'SIGKILL')`. **Medium correction (F6):** Cleanup guarantees `process.kill(0, 'SIGKILL')` occurs even if IPC disconnects or CLEANUP_RESULT delivery fails. Both `SHUTDOWN` IPC message and IPC disconnection invoke the same idempotent `beginCleanup()` state transition. An independent, bounded Keeper-owned hard-deadline timer is scheduled before group-wide SIGTERM; the timer does not depend on IPC availability, CLEANUP_RESULT delivery, Wrangler exit notification, or Supervisor acknowledgment. IPC errors do not cancel or bypass the final SIGKILL operation. If cleanup is already running, subsequent SHUTDOWN/disconnect events do not create competing cleanup sequences or cancel the existing deadline. At the grace-period deadline, Keeper attempts `process.kill(0, 'SIGKILL')` as its final operation. No external PID/PGID signaling fallback is permitted. Supervisor awaits `Promise.race([keeper.exited, Bun.sleep(8000)])`, verifying `keeperExitObserved === true`, `keeperReapConfirmed === true`, `cleanupResult.wranglerExited === true`, `cleanupResult.graceTimedOut === false`, and `cleanupResult.nonKeeperMembersRemaining === 0`.
2. Fail-closed `verifyPortReleasedFailClosed(8799)`: asserts valid `ss -ltn` header + all rows parsed with zero `:8799` listener, plus supplementary `curl --max-time 2 http://127.0.0.1:8799/v1/health` returning `exit 7` (`ECONNREFUSED`).
3. Remove `$TMP_SMOKE_DIR` **only after** `processTerminatedOk === true && portCheckOk === true`, and assert `!fs.existsSync(tmpSmokeDir)`.
4. **Cleanup failure is a test failure:** if `READY` was not reached, Keeper died prematurely, IPC `send()`/disconnect failed, `graceTimedOut === true`, `nonKeeperMembersRemaining > 0`, `keeperExitObserved` timed out, `ps`/`ss` failed, port `8799` remained bound, `curl` returned an ambiguous code, or `rmSync` failed, the supervisor marks `cleanupFailed = true`, retains `$TMP_SMOKE_DIR` + `$EVIDENCE_DIR/cleanup-diagnostics.json`, and exits non-zero.

### 4.6 Smoke Test Failure Criteria

The Worker-runtime smoke test **FAILS** (or is **HELD** for review) if any of the following occur:
- `wrangler dev` fails to bundle or start `workerd`, cannot verify the 7 inert `[vars]` across `$EVIDENCE_DIR/wrangler.stdout.log` / `$EVIDENCE_DIR/wrangler.stderr.log`, or loads any key from `apps/api/.dev.vars` or the caller's environment.
- Any `500` Internal Server Error, unhandled Worker exception, or `curl` timeout (`exit 28`) occurs on any smoke case.
- Any untrusted-Origin MCP/ambiguous/subpath request (`W3`, `W4`, `W7`–`W10d`, `W12a`–`W14b`) returns anything other than `403` or includes `Access-Control-Allow-Origin`.
- `W10b-trusted` or `W10c-trusted` returns anything other than `401` (**failed runtime-compatibility result**; Phase 1 held for review).
- Any ambiguous/subpath request with trusted Origin (`W7`, `W8a`–`W8c`, `W9`, `W10d`, `W12a`–`W14b`) returns `200`, `401`, or `405` instead of `404` (if `W8c` hits a `workerd` URL-length cap, it is a **held runtime-limit exception**, not a pass).
- Any unrelated encoded non-MCP request (`W11a`–`W11c`) returns MCP `403`.
- Any request attempts outbound network/Supabase calls or hangs.
- Cleanup fails (unexpected Wrangler exit, `SIGKILL` escalation, surviving PGID process, port `8799` still bound, or `$TMP_SMOKE_DIR` removal failure).

---

## 5. Required Evidence Bundle (For Reproducibility & Independent Codex Review)

OpenCode must record a structured verification report containing:

1. **Root Verification Evidence (Section 3):**
   - Exact commands executed (`1.1a`, `1.1b`, `1.2a`, `1.2b`, `1.3a`, `1.3b`).
   - Exit code for every command.
   - Turbo cache status (`cache hit` vs `cache bypass, force executing`) for every workspace task.
   - `scripts/validate-migrations.mjs` output, `scripts/seed-demo.test.ts` output, and per-workspace Vitest/typecheck/build summaries.
2. **Wrangler Isolation & Lifecycle Evidence (Section 4):**
   - Sanitized subshell `env | sort` output (supporting evidence only; confirming only `SAFE_PATH`, `HOME`, `XDG_CONFIG_HOME`, `XDG_CACHE_HOME`, `TMPDIR`, `WRANGLER_SEND_METRICS` are set).
   - `ls -la "$TMP_SMOKE_DIR"` and `$TMP_SMOKE_DIR/wrangler.toml` (inert `[vars]` only; 0-byte `.dev.vars`; no `.env*`; `cwd = $TMP_SMOKE_DIR`).
   - Preserved `$EVIDENCE_DIR/wrangler.stdout.log` and `$EVIDENCE_DIR/wrangler.stderr.log` showing clean bundle, `127.0.0.1:8799` bind, and startup bindings/vars confirming only the 7 inert `[vars]` were loaded.
   - Keeper `READY` payload, `$EVIDENCE_DIR/wrangler-startup-ps.txt`, `CLEANUP_RESULT` IPC payload, `keeperExitObserved`, `keeperReapConfirmed`, `keeperExitCode`/`keeperSignalCode`, `cleanupFailed`, `latchedSignal`/`latchedExitCode`, strict `ss -ltn` + `curl` port `8799` check, and confirmation `$TMP_SMOKE_DIR` was removed (or retained with `$EVIDENCE_DIR/cleanup-diagnostics.json` if cleanup failed).
3. **Per-Request Smoke Evidence (`W1`–`W14b`):**
   - Exact `curl` command, `curl` exit code, elapsed time, shell-asserted depth/length (`500`/`1007` for `W8b`, `2000`/`4007` for `W8c`), and raw `-i` response (status line, headers, body).
   - **Observability Rule:** Clearly separate all five layers for each path case:
     1. Raw client request target (`curl --path-as-is`),
     2. Worker `request.url` / `new URL(request.url).pathname` (*inferred* from WHATWG `URL` behavior unless logged),
     3. Hono `c.req.path` (*inferred* unless logged),
     4. `classifyMcpPath` decision (*inferred* from boundary response unless logged),
     5. **Directly observed** HTTP response (status, headers, body) and Wrangler stdout/stderr.
     Do not claim direct observation of `c.req.path` or `classifyMcpPath` output without a runtime trace.
4. **Failures, Skipped Checks, and Environmental Limitations:**
   - Explicitly record any failure, skipped check (such as `packages/db/supabase/tests` SQL runner not being part of Phase 1), or runtime limit (e.g., if `W8c` hits a `workerd` URL-length limit).

---

## 6. Execution & Approval Gate

1. **Current Gate:** Wait for fresh independent **Codex review and approval** of this revised plan (`phase-1-completion-plan.md`) and reconciliation report (`phase-1-completion-plan-reconciliation.md`).
2. **After Codex Approves Plan:** OpenCode executes Section 3 and Section 4, capturing the full Section 5 Evidence Bundle in a Phase 1 verification/completion report.
3. **Final Phase 1 Approval:** Submit recorded evidence to Codex for independent Phase 1 sign-off. Do not claim Phase 1 approval or proceed to Phase 2+ until Codex grants final Phase 1 approval and the human owner approves.
