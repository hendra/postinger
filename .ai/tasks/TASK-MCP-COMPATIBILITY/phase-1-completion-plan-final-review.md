# Final Independent Review: TASK-MCP-COMPATIBILITY Phase 1 Completion Plan

- **Reviewer:** Codex (Principal Engineer / Independent Reviewer)
- **Reviewed:** `phase-1-completion-plan.md`, `phase-1-completion-plan-review.md`, `phase-1-completion-plan-reconciliation.md`
- **Verdict:** **NOT APPROVED**
- **Phase 1 approval:** Not granted. This review concerns execution-plan readiness only.

## Executive verdict

The revision fully resolves F1, F3, F7, and F8. It materially improves F2, F4, F5, and F6, but those findings are not fully resolved. The remaining gaps affect execution safety, the correctness of the deep-path evidence, deterministic WHATWG expectations, and guaranteed cleanup.

OpenCode must not begin execution under the plan as written.

## Finding disposition

| Finding | Disposition | Independent result |
| --- | --- | --- |
| F1 | Resolved | Section 3.2–3.3 requires canonical commands plus unconditional `bunx turbo run ... --force`, and records per-task cache state. The stated 3/6/3 workspace coverage matches the repository scripts. |
| F2 | **Not fully resolved** | The temporary config prevents use of the repository `.dev.vars` only if Wrangler resolves local variable files relative to the temporary config. The launch still inherits the caller's environment and Wrangler/user configuration, and the plan does not require a sanitized environment or prove that inherited secrets/bindings cannot enter the Worker. “Unset” in §4.2.2 is not evidence that inherited variables are unavailable. |
| F3 | Resolved | W11a correctly expects unmatched `GET /v1/posts/%2561` to be 404; W11b uses registered `PATCH /:id` and expects pre-DB 401. This matches `apps/api/src/routes/posts.ts:22,39,157` and `apps/api/src/middleware/auth.ts:20-29`. |
| F4 | **Not fully resolved** | W8 now covers intended depths, but both generated length claims are off by one. The formulas produce 1007 and 4007 characters, not 1006 and 4006. The plan must define the generator and assert its computed depth/length before sending the request. |
| F5 | **Not fully resolved** | The encoded-dot cases are present and `--path-as-is` is appropriate, but W10b/W10c allow either 401 or 404 for trusted Origin. For the pinned WHATWG URL behavior, `/v1/%2e/mcp` and `/v1/%2e%2e/v1/mcp` normalize to `/v1/mcp`; the plan should require the resulting exact-route/auth outcome (401), while retaining 403 for untrusted Origin. A runtime limit may be an explicitly recorded exception, not a normal alternative. |
| F6 | **Not fully resolved** | The evidence bundle is substantially complete, but teardown uses `wait "$WRANGLER_PID" || true` (§4.5, lines 205-209), which discards the exit status despite requiring it in §5.2. There is also no trap/finally procedure for startup, curl, or assertion failure, so a failed run can leave Wrangler alive and port 8799 occupied. |
| F7 | Resolved | Section 3.1 accurately scopes test/typecheck/build tasks and explicitly excludes the Supabase SQL test runner. |
| F8 | Resolved | W7–W14b are separate commands, with separate trusted/untrusted cases and per-request evidence requirements. |

## Required corrections

1. **Sanitize the Wrangler process environment and configuration.** Correct `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-completion-plan.md:94-124` and `:130-143` to launch Wrangler with a temporary config directory and a deliberately sanitized environment (including a temporary config/home location as needed), with no inherited provider credentials, Cloudflare remote configuration, or secret-bearing environment variables. State explicitly that no `--env`/remote mode is used. Verify only expected inert bindings without printing values. Keep `SUPABASE_URL` loopback and dummy Supabase keys; these are needed for W11b’s validation path, but they do not by themselves prove that all inherited bindings are absent.

2. **Correct and validate deep-path construction.** Correct `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-completion-plan.md:168-171`. The shown formulas produce:
   - `P500`: 500 encoding layers and 1007 characters;
   - `P2000`: 2000 encoding layers and 4007 characters.

   Require a shell-side length/depth assertion before curl, and record the computed values. Keep the 4096 guard relationship explicit.

3. **Make encoded-dot expectations deterministic.** Correct `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-completion-plan.md:176-179`. Require trusted W10b and W10c to demonstrate the WHATWG-normalized exact route and therefore 401, with the trusted 404 outcome reserved for a documented runtime incompatibility/limit. The evidence must distinguish raw curl target, `new URL(request.url).pathname`, `c.req.path`, classifier decision, and observed response; the current §5.3 inference rule is otherwise appropriate.

4. **Guarantee cleanup and capture process status.** Correct `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-completion-plan.md:203-211` and the corresponding evidence requirements at `:234-237`. Install a trap immediately after starting Wrangler that attempts SIGTERM, waits, records the actual wait exit status, checks that port 8799 is released, and removes only the validated temporary directory. The normal path should fail if Wrangler does not terminate cleanly or the port remains bound; failure paths must run the same cleanup.

## Safety assessment

- **Root tests:** The reviewed test structure uses fixed test environments and mocks for database/provider calls, and the root seed test is pure. The root commands do not invoke the mutating `scripts/seed-demo.ts`. However, the plan does not add a process-level network/environment guard, so it should record the sanitized test environment (or an equivalent explicit proof) before claiming that no external production resource was reachable.
- **Worker smoke:** The loopback Supabase URL and inert values are directionally correct, and pre-auth requests avoid the downstream DB path. They are insufficient as the sole control while inherited environment/configuration remains unspecified.
- **Ordering:** `apps/api/src/index.ts:71-87` confirms classification, Origin validation, ambiguity rejection, then MCP CORS; the reviewed W3–W6/W11 cases align with that ordering.

## Execution decision

**OpenCode may not safely begin execution of the plan.** It may begin only after the four corrections above are incorporated and this plan receives a fresh independent review. This is not Phase 1 approval.
