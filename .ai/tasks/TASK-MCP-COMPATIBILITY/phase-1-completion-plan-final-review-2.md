# Final Independent Review 2 — `TASK-MCP-COMPATIBILITY` Phase 1 Completion Plan

- **Reviewer:** Codex (Principal Engineer / Independent Reviewer)
- **Reviewed:**
  - `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-completion-plan.md`
  - `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-completion-plan-reconciliation.md`
  - `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-completion-plan-final-review.md`
- **Verdict:** **NOT APPROVED**
- **Phase 1 approval:** Not granted. This review assesses execution-plan readiness only; it does not approve the MCP implementation or Phase 1.

## Executive verdict

The revision correctly resolves F4 and F5, and preserves the resolutions for F1, F3, F7, and F8. F2 is materially improved but still overclaims what its evidence proves. F6 remains unresolved: the shown trap does not guarantee bounded Wrangler termination or fail on every cleanup failure. OpenCode must not begin execution under the plan as currently written.

## Finding-by-finding assessment

### F1 — Root verification cache policy: Resolved

References: `phase-1-completion-plan.md` §3.1–§3.3, especially commands `1.1a`–`1.3b`; root `package.json:13-15`; `turbo.json:4-14`.

The plan now runs each canonical root command and requires unconditional forced Turbo execution for `test`, `typecheck`, and `build`, with per-workspace cache status. The stated coverage matches the actual scripts: three test workspaces, six typecheck workspaces, and three frontend build workspaces. No regression found.

### F2 — Environment isolation: Partially resolved; still open

References: `phase-1-completion-plan.md` §4.2 items 1–5, §4.3 startup command, and §5.2 evidence; `apps/api/wrangler.toml`; `apps/api/.dev.vars` (present locally); `apps/api/src/index.ts:33-87,189-205`; `apps/api/src/middleware/agent-token-auth.ts:7-18`.

Resolved aspects:

- The smoke config is outside `apps/api`, contains no remote bindings, and uses only inert `[vars]`, including loopback `SUPABASE_URL` and dummy Supabase keys.
- `env -i` removes inherited Cloudflare/provider/database/OAuth/Slack/Tigris variables from the Wrangler child process.
- Isolated `HOME`, XDG directories, `TMPDIR`, and Wrangler persistence reduce user-level Wrangler state leakage.
- The request matrix is limited to health, CORS, routing, ambiguity, and missing-token paths that do not reach the Supabase client. The exact MCP middleware confirms missing authorization returns before `createSupabaseAdmin`.

Remaining issue: `env | sort` proves only the environment of the command used to print it. It does not prove that Wrangler did not load a dotenv file or other configuration from the current working directory, nor does a startup log necessarily enumerate or print all effective bindings. The command still changes directory to `apps/api` before launching Wrangler while an ignored `apps/api/.dev.vars` exists. The plan explains why the external config should select the temporary `.dev.vars`, but it does not make the no-repository-file-read invariant independently observable or eliminate other cwd-based dotenv discovery.

The loopback URL prevents the intended Supabase destination from being reached in normal operation, but the plan should not claim that `env | sort` alone proves no external service is reachable. `env -i`, temporary cwd/config, absent remote bindings, inert vars, and the pre-auth request discipline together provide the safety boundary.

Required correction:

1. Run the smoke command from the validated temporary directory (or another explicitly isolated cwd), while retaining absolute `main` and `tsconfig` paths and the temporary config. State that no repository `.env`/`.dev.vars` file may be used.
2. Add a deterministic effective-configuration check: record the exact sanitized child environment and temporary config, and verify the Wrangler startup output/bindings for the expected inert names only. Treat inability to establish that evidence as failure, not as absence of evidence.
3. Keep `env | sort` as supporting evidence, but label it insufficient by itself to prove file/config isolation.

### F3 — Unrelated non-MCP route/auth semantics: Resolved

References: `phase-1-completion-plan.md` §4.4 C (`W11a`–`W11c`); `apps/api/src/routes/posts.ts:22,39,157`; `apps/api/src/middleware/auth.ts:20-29`.

The revised matrix correctly separates unmatched `GET /v1/posts/%2561` (`404`) from registered `PATCH /v1/posts/%2561` (`401` before database access), and keeps the unrelated health-path case at `404`. The plan no longer describes the unmatched GET as passing through posts authentication. No regression found.

### F4 — Deep-path length and nesting: Resolved

References: `phase-1-completion-plan.md` §4.4 B (`W8b`, `W8c`) and §5.3; `apps/api/src/routes/mcp.more.test.ts:447-451`.

The repository generator starts with `6d`, prepends `25` for each additional layer, and emits `/v1/%${token}cp`. Therefore the plan’s shell construction has the correct values:

- depth 500: `/v1/` (4) + `%` (1) + `499 * 2` + `6dcp` (4) = **1007** characters;
- depth 2000: **4007** characters, which is below `MAX_PATHNAME_LENGTH = 4096`.

The required pre-request assertions for both lengths and the 4096 guard are present. The plan also correctly allows the runtime’s actual URL-length limit to be recorded for the 4007-character case, provided it is not treated as a hang or server error. No remaining F4 defect found.

### F5 — WHATWG URL normalization and encoded-dot behavior: Resolved with an execution caveat

References: `phase-1-completion-plan.md` §4.4 B (`W10a`–`W10d`), §4.6, and §5.3; `apps/api/src/index.ts:71-87`; `apps/api/src/lib/mcp-path.ts:270-322`; `apps/api/src/routes/mcp.ts:11`; `apps/api/src/middleware/agent-token-auth.ts:7-18`.

The trusted expectations are now correctly pinned to the WHATWG result: `/v1/%2e/mcp` normalizes to `/v1/mcp`, and `/v1/%2e%2e/v1/mcp` also normalizes to `/v1/mcp`; the exact route then reaches missing-token authentication and returns `401` with the allowed Origin header. Untrusted Origin is still rejected first with `403`. Double-encoded dot segments remain ambiguous and return `404` for trusted Origin.

The plan also correctly distinguishes raw curl target, Worker `request.url`/`URL.pathname`, Hono `c.req.path`, classifier decision, and directly observed response. Those intermediate values remain inferred unless a permitted runtime trace is added. That is acceptable for a black-box smoke test, but a `404` on W10b/W10c must be recorded as a failed runtime compatibility result requiring review, not silently accepted as a normal alternate pass. The same discipline applies to the W8c URL-length exception. Subject to that wording correction, F5 is resolved.

### F6 — Cleanup and lifecycle guarantees: Not resolved

References: `phase-1-completion-plan.md` §4.3 cleanup function and trap, §4.5, §4.6, and §5.2.

The current trap improves the previous version, but it does not meet the stated guarantee:

- After `kill -TERM`, `wait "$WRANGLER_PID"` has no timeout and no escalation to `SIGKILL`. If Wrangler or a child process does not exit, cleanup can hang indefinitely, including during a timeout or signal path.
- The captured `WRANGLER_WAIT_STATUS` is not checked. A non-zero Wrangler exit is recorded but does not set `CLEANUP_FAILED`, so the implementation does not actually enforce “terminate cleanly.”
- Only the Wrangler PID is terminated. The plan does not address a surviving `workerd` descendant; the port check detects a symptom but does not provide bounded cleanup.
- `rm -rf "$TMP_SMOKE_DIR"` has no error check. A failed removal can therefore be silently ignored, contrary to the requirement that cleanup failures cannot be ignored.
- `ss -ltn 2>/dev/null` is optional in the shell logic: if `ss` is unavailable, the conditional simply evaluates false and cleanup proceeds without a valid port-release check. The plan does not require a preflight that `ss` exists or define a reliable fallback.
- The trap removes the temporary directory, including `wrangler.log`, while §5.2 requires that log as evidence. The execution procedure must copy or summarize required evidence to a safe report location before teardown, without retaining secrets.

Required correction:

1. Implement bounded termination: send `SIGTERM`, wait for a short deadline, then send `SIGKILL` to the Wrangler process group/known descendants as appropriate, wait again, and fail if anything remains.
2. Treat a non-zero `wait` status as cleanup failure unless it is the expected status from the deliberate termination path, and record the distinction explicitly.
3. Check the result of temporary-directory removal and fail if the validated directory still exists. Require `ss` (or a tested equivalent) before starting and fail closed if no port-check tool is available.
4. Preserve the startup log and lifecycle evidence before removing the temporary directory, or write it to a separate pre-validated evidence path that is not the temporary directory.
5. State separately how normal completion, assertion/curl failure, shell timeout, `INT`, and `TERM` exercise the same bounded cleanup path.

### F7 — Verification scope boundary: Resolved

References: `phase-1-completion-plan.md` §3.1 and §3.3; root scripts and workspace manifests.

The plan explicitly identifies static migration validation, the three test workspaces, six typecheck workspaces, three frontend build workspaces, and the separate pure seed unit test. It explicitly excludes the Supabase SQL test runner and supplies Wrangler for API bundling/runtime coverage. No regression found.

### F8 — Per-request evidence and command separation: Resolved

References: `phase-1-completion-plan.md` §4.4 and §5.3.

Trusted and untrusted cases are now separate commands, and the evidence bundle requires each exact command, exit code, elapsed time, and raw `-i` response. The representation-layer observability rule also prevents the report from presenting inferred Hono/classifier values as direct observations. No regression found.

## Required plan corrections before approval

The plan must be revised for the remaining F2 and F6 issues above, and the F5 exception language must be tightened so a runtime incompatibility is a failed/held result rather than an automatic pass. A fresh independent review is required after those changes.

## Execution decision

**OpenCode may not safely begin execution of the plan.** It may begin only after the environment-isolation evidence, bounded cleanup/error handling, and runtime-exception acceptance rules are corrected and this plan receives a fresh independent review. This is not Phase 1 approval.
