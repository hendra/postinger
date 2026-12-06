# Phase 1 Finish Plan (single)

1. **Focused verification (findings 2/4 only)**
   - Run supervisor typecheck.
   - Run probe-finding2-timeout.ts (real timeout classification, explicit kinds, no sensitive fields).
   - Run probe-finding4-runner.ts (trusted path allowlist/symlink-traversal rejection, descendant timeout kill, signal interruption).
   - Run supervisor --help / arg validation smoke.
   - Confirm no app source diff.

2. **Independent implementation review (Codex role, scoped)**
   - Review actual diff against findings 2/4 and frozen invariants (no keeper/supervisor PID signaling to keeper, no raw args/env, fail-closed cleanup, W13/W11a unchanged).
   - Record pass/fail with evidence; fix only if real defect found.

3. **Stage 1 uncached rerun (required after prior app-source change in cycle)**
   - From repo root: `bun run test`, `bunx turbo run test --force`, `bun run typecheck`, `bunx turbo run typecheck --force`, `bun run build`, `bunx turbo run build --force`.
   - Capture cache status/exit codes.

4. **Stage 2 full isolated Wrangler/workerd matrix**
   - Use approved supervisor/keeper/watchdog task-dir implementation.
   - Prepare isolated evidence/tmp dirs; run supervisor with documented trusted `--matrix-runner` script under approved dir.
   - Execute full W-matrix per completion plan; capture raw HTTP responses, headers, Wrangler logs, supervisor/keeper logs, cleanup diagnostics, process evidence.
   - Confirm cleanup outcome evidence-based (no false success).

5. **Final acceptance report**
   - Update/create single final report mapping criteria to evidence.
   - Status: PHASE 1 VERIFICATION PASSED / FAILED / INCOMPLETE.
