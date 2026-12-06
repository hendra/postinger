# Phase 1 Final PR Review — MCP Compatibility

## Verdict

**APPROVED WITH CHANGES**

The implementation is safe to merge from the reviewed security and tenant-isolation paths, subject to the two medium findings below. No critical or high-severity blocker was found. The accepted supervisor cleanup limitation is accurately treated as `unknown`, not success, and does not invalidate the HTTP compatibility matrix.

## Scope and diff review

- Base reviewed: `main...HEAD`.
- PR branch: `fix/mcp-compatibility-phase1-finish`.
- PR contains one implementation commit: `81fe78b fix(api): harden MCP path boundary and finalize phase 1 verification`.
- The PR includes MCP boundary/transport changes, shared AI/post helpers, MCP tests, supervisor/keeper/watchdog tooling, and extensive task documentation.
- No secrets, production credentials, generated build output, or evidence-directory files are present in the PR diff.
- The current worktree has unrelated, uncommitted local changes and untracked files: `AGENTS.md`, `.ai/workflow.md`, `packages/db/supabase/.temp/*`, `packages/db/supabase/packages/`, and `tsconfig.json`. These must remain excluded from the PR.

## Findings

### M1 — `Accept` quality factors with `q=0` are treated as acceptable

- **Severity:** Medium
- **Location:** `apps/api/src/routes/mcp.ts:211-225`
- **Failure:** `acceptsJson()` and `acceptsSse()` detect only media-type presence and ignore quality factors. Therefore `Accept: application/json;q=0` is accepted and returns JSON, and `Accept: text/event-stream;q=0` is accepted and returns SSE. A request that explicitly marks every supported response type unacceptable should receive `406 Not Acceptable`.
- **Evidence:** The implementation’s negotiation code parses q-values only later in `negotiateResponseType()` (lines 234-247), while the initial capability checks return true regardless of `q=0`.
- **Minimum correction:** Make the media-type checks honor effective `q=0` (including wildcard interactions), and add focused tests for JSON-only, SSE-only, combined weighted, and all-zero `Accept` headers.

This is a protocol correctness issue, not an authentication, origin, path-boundary, or tenant-isolation bypass.

### M2 — Stage 1 claims are not independently inspectable from the supplied evidence

- **Severity:** Medium
- **Location:** `.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-completion-report.md:52-72`
- **Failure:** The completion report asserts successful root tests, forced uncached tests, typecheck, and build, but the supplied evidence directory `/tmp/postinger-mcp-evidence-1796570416-1302921` contains Stage 2 artifacts only. No retained Stage 1 command output or machine-readable result is available there to independently verify those claims.
- **Evidence:** The evidence directory contains `matrix-result.txt`, `matrix-summary.tsv`, request/response artifacts, `cleanup-diagnostics.json`, and lifecycle logs, but no Stage 1 result files. The implementation report records earlier Stage 1 failures and later rerun assertions, but those assertions are not execution evidence by themselves.
- **Minimum correction:** Preserve the Stage 1 command outputs/summaries in the reviewable evidence set, or link the exact immutable CI/job artifacts used for the reported exits and uncached counts. Do not change the reported results unless the retained artifacts disagree.

This is a release-evidence gap; it is not evidence that Stage 1 failed.

## Verified acceptance evidence

- Stage 2 `matrix-result.txt` reports `FAILS=0`; `matrix-summary.tsv` contains 37 passing rows.
- Raw headers independently confirm W13-trusted `404` without ACAO, W13-untrusted `403` without ACAO, and W11a `401` without ACAO.
- The source places MCP Origin validation before MCP CORS/auth/route handling and keeps non-MCP global CORS separate.
- The path classifier rejects encoded/normalized MCP aliases fail-closed while routing only the canonical literal path.
- `create_draft` remains available as an explicitly deprecated alias and shares the same helper, validation, workspace predicates, and scope handling as the scheduled-placeholder tool.
- The supervisor records `cleanupOutcome: "unknown"` and explicitly records `cleanup_outcome_unknown_watchdog_origin_unproven`; it does not falsely claim watchdog-attributed success. The evidence shows Wrangler exited, the keeper was SIGKILLed, no non-keeper members remained in the keeper result, and port 8799 was released.

## Final conclusions

1. **Safe to merge:** Yes for the reviewed security and functional implementation, after addressing M1 and completing the evidence retention requested by M2.
2. **All Phase 1 criteria supported by evidence:** No. The 37/37 Stage 2 HTTP criteria are supported; the Stage 1 pass is asserted in the reports but not independently supported by the supplied evidence directory.
3. **Genuine merge blockers:** No critical/high security or functional blocker. M1 is a material protocol correctness change; M2 is a material verification-artifact requirement. The accepted cleanup `unknown` limitation is not a blocker.
