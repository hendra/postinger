# Plan Review: TASK-MCP-COMPATIBILITY — Phase 1 Completion Plan

- **Reviewer**: Codex (Principal Engineer / Independent Reviewer)
- **Spec Reviewed**: `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-completion-plan.md`
- **Verdict**: **NOT APPROVED**

## Summary

The plan correctly identifies the two remaining verification gates and does not propose deployment, migrations, OAuth, or intentional production mutation. The root command mapping is substantially correct: `bun run test` performs static migration validation, Turbo tests, and the pure unit-only seed test; `bun run typecheck` covers the six workspaces that define that script; and `bun run build` covers the three buildable frontend workspaces. The Worker smoke matrix also covers the principal Origin/CORS/auth boundary cases.

Approval is blocked by four material issues: the root test command is allowed to use Turbo cache without an uncached companion; W11 asserts a status not supported by the registered route; W8 and W10 do not adequately exercise the claimed arbitrary-depth and encoded dot-segment runtime behavior; and the proposed Wrangler invocation can automatically load the existing ignored `apps/api/.dev.vars`, contrary to the stated isolation guarantee. The plan also needs a more precise evidence procedure for the raw URL, Worker URL pathname, Hono path, classifier decision, process lifecycle, and outbound-call safety.

## Findings

### High

- **[High] Plan §3.2, lines 58 and 62; root `package.json:14`; `turbo.json:11` — root tests may be served from Turbo cache.** `bun run test` invokes `turbo run test`, and the `test` task has no `cache: false` setting. The plan only offers forced execution for typecheck and build. A successful cached test task is not proof that the current checkout’s 24 API suites, app tests, or shared tests executed. **Required change:** require the canonical `bun run test` result and, if any test task is cached, a follow-up uncached `bunx turbo run test --force` plus the root `scripts/seed-demo.test.ts`; alternatively require an explicitly uncached equivalent and record cache status for every task.

- **[High] Plan §4.2 line 86 and §4.3 lines 90–95 — local Wrangler can load real `.dev.vars`.** `apps/api/.dev.vars` exists locally, is ignored by Git, and is automatically a Wrangler local-development input. `--local` prevents Cloudflare remote bindings/deployment, but it does not by itself prevent the Worker from receiving local secrets or making ordinary outbound `fetch` calls. The plan says not to read or modify `.dev.vars`, but the proposed command can still consume it. **Required change:** run with an isolated temporary Wrangler configuration located outside `apps/api` and containing only inert values, or use an equivalent documented mechanism that demonstrably overrides/removes all secret and remote-service variables. State that the smoke process must not use the repository `.dev.vars`; verify the effective local configuration without printing secret values. Keep the requests limited to the pre-auth/pre-DB cases listed in the plan.

- **[High] Plan §4.3 W11, line 111 — expected `401` is not supported by the route table.** `apps/api/src/routes/posts.ts:22` installs `authMiddleware` on the posts subrouter, but `apps/api/src/routes/posts.ts:39` registers only `GET /v1/posts/`; there is no GET `/:id` route. `/v1/posts/%2561` therefore tests an unmatched non-MCP path and is expected to reach the global not-found handler (`404`), not posts authentication (`401`). The current criterion is liable to reject a correct Worker. **Required change:** either change W11’s exact expectation to `404` (while asserting it is not MCP `403` and has the normal non-MCP CORS behavior), or use a request that is actually registered and independently proves the intended non-MCP auth behavior. Do not describe an unmatched path as passing through posts auth.

### Medium

- **[Medium] Plan §4.3 W8, line 108 — the test is not arbitrary-depth.** The literal path contains only a few nested `%25` layers. The focused Vitest suite covers depths up to 500 and 2000, but this Worker plan is specifically intended to close the `workerd` runtime gap. **Required change:** add a generated `--path-as-is` request with the agreed deep depth (at least the 500-layer case that fits the classifier’s 4096-character guard, and the 2000-layer case if the intended runtime limit permits it), record the generated depth and elapsed/timeout result, and retain a shorter human-readable case if useful.

- **[Medium] Plan §4.3 W10, line 110 — only one plain dot segment tests normalization.** The plan claims WHATWG URL and dot-segment coverage, but does not test encoded dot segments or traversal normalization. The existing classifier tests cover those representations in `app.fetch`, but the stated Worker-runtime gap remains untested for `workerd`. **Required change:** add at least `/v1/%2e/mcp` and `/v1/%2e%2e/v1/mcp` with `--path-as-is`, and specify the expected trusted/untrusted results. Record the distinction that curl sends the raw path, `new URL(request.url).pathname` may normalize it, Hono exposes `c.req.path`, and the classifier makes its security decision from the values passed by the application.

- **[Medium] Plan §4.1 lines 72–74 and §4.3 lines 97–123 — black-box responses do not prove all claimed representations.** The current plan records curl responses but does not require capture of the exact command, raw request target, response headers/body, Worker startup log, process ID, exit status, or teardown/port check. It also asserts equivalence of `Request`/`URL`, Hono, and classifier behavior without an observable evidence rule. **Required change:** define an evidence bundle containing startup output, every exact curl command and raw `-i` response, curl exit status, timeout result, process PID, clean SIGTERM result, and post-teardown port check. Explicitly label representation facts as inferred from status behavior unless a permitted runtime trace exposes them; do not claim direct observation of `c.req.path` or classifier output when no such trace exists.

- **[Medium] Plan §3.1 lines 43–48 — test/build coverage needs an explicit boundary statement.** The package scripts confirm that `@jadwaloka/db`, `@jadwaloka/admin`, `@jadwaloka/website`, and some other workspaces do not define `test`; `bun run test` therefore does not run a test suite for every workspace. Migration SQL tests under `packages/db/supabase/tests` are also not executed by the static `scripts/validate-migrations.mjs` check. This is acceptable for the stated Phase 1 scope, but the plan currently phrases the result as all-workspace verification without documenting the omission. **Required change:** list the exact packages/tasks executed and explicitly state that migration validation is static, no Supabase SQL test runner is invoked, and the Worker smoke test supplies the API bundling/runtime proof excluded from Turbo build.

### Low

- **[Low] Plan §4.3 lines 107–111 — W7–W10 are written as non-executable compound requests.** Phrases such as `and -H "Origin: ..."` do not specify whether two separate curl invocations are required or whether the second header is appended to the same request. **Required change:** list each trusted and untrusted request as a separate command or provide a small read-only harness with named cases and recorded exit codes.

## Root Verification Assessment

The following mappings are correct based on the inspected configuration:

- `package.json:14` runs migration validation, `turbo run test`, then the pure `scripts/seed-demo.test.ts` unit test.
- `package.json:15` runs Turbo typecheck; the six workspaces with `typecheck` scripts are `shared`, `db`, `api`, `app`, `admin`, and `website`.
- `package.json:13` runs Turbo build; the buildable workspaces are app, admin, and website. API has no build script (`apps/api/package.json:6–12`), so Wrangler is the required API bundling proof.
- `scripts/validate-migrations.mjs:15–21` reads canonical migration files, workflow text, and shared constants only; it does not connect to Supabase.
- `scripts/seed-demo.test.ts:1–37` uses example values and pure helper assertions; it does not call Supabase. The mutating seed entry point is separate (`scripts/seed-demo.ts:102–121`) and is not invoked by `bun run test`.

The root verification is safe to execute only after the cache policy is made explicit and the execution record distinguishes tests actually run from cached results. No production mutation is implied by these commands, subject to confirming that the full test run has no unmocked external calls.

## Wrangler Smoke-Test Assessment

The boundary ordering is correctly identified in `apps/api/src/index.ts:71–87`: classify the path, validate Origin before MCP CORS, reject ambiguous paths, then apply MCP CORS. Exact MCP requests reach `apps/api/src/routes/mcp.ts:11` and the malformed/missing-token fast rejection is before Supabase client creation at `apps/api/src/middleware/agent-token-auth.ts:7–18`. Health is an in-memory response at `apps/api/src/routes/health.ts:7–16`.

However, the current W11 status, depth coverage, encoded-dot coverage, `.dev.vars` handling, and evidence requirements must be corrected before execution. The proposed `curl --path-as-is` flag is appropriate for preserving dot segments and raw encoded targets on the client side, but it does not by itself prove what `workerd`, WHATWG URL parsing, Hono, or the classifier subsequently received. The report must preserve that distinction.

## Execution Safety Gate

**Execution is not safe to begin under the plan as written.** Root verification may begin after the uncached-test rule is added. Wrangler smoke testing must wait until the effective environment is sanitized so the existing `apps/api/.dev.vars` cannot supply remote credentials, and until W11 plus the runtime path/evidence matrix are corrected.

## Additional Acceptance Criteria Before Final Phase 1 Approval

- All root test tasks are demonstrated as executed uncached, with migration validation and seed unit-test output separately recorded.
- Typecheck and frontend build complete with exit code 0, with Turbo cache status recorded or forced execution used.
- Wrangler starts from an isolated, inert local configuration and no repository `.dev.vars` values are used.
- W1–W11 (with corrected W11 semantics), added encoded-dot cases, and the agreed deep encoding case all return exact expected statuses, body assertions, and security-relevant headers.
- No smoke request produces a 5xx, timeout, outbound provider/Supabase call, OAuth action, database mutation, or publishing activity.
- Evidence includes exact commands, raw responses, startup/teardown logs, exit codes, PID/port cleanup, and an explicit mapping of raw curl target → runtime-normalized behavior → observed security decision.
- The final completion report remains separate from this review and does not claim Phase 1 approval until Codex independently reviews the recorded evidence and the human owner approves.

