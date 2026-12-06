# Reconciliation Review: TASK-MCP-COMPATIBILITY

- Review date: 2026-12-06
- Reviewed: original `review-report.md`, updated reconciliation report, implementation plan, architecture assessment, gap analysis, compatibility matrix, and task specification.
- Review mode: documentation and source inspection only; no application changes.

## 1. Executive verdict

**NOT APPROVED**

The updates address the direction of every original finding, but they do not prove that every finding is resolved. Several are only partially resolved because the documents still contain unverified external claims, underspecified protocol behavior, or acceptance criteria that defer essential decisions. Phase 1 is not ready to hand to OpenCode as currently written.

The safest handoff is a narrowed transport/static-token spike with explicit, objectively testable gates. OAuth, CIMD/DCR, migrations, and production-mutating tests remain separate blocked milestones.

## 2. Finding reconciliation

| ID | Classification | Evidence and rationale |
|---|---|---|
| C1 | Partially resolved | Phase 7 makes tests read-only by default, requires a disposable workspace, synthetic accounts, cleanup, and human approval for mutation. However, staging still shares the production Supabase/Tigris resources; the plan does not require an isolated object-storage prefix or prove cleanup, and “zero production workspace rows” conflicts literally with creating a disposable workspace in the shared production project. Keep all mutating tests blocked until isolation and cleanup are evidenced. |
| C2 | Partially resolved | The documents now state state/CSRF binding, S256, 120-second single-use codes, resource/redirect/client binding, refresh rotation/reuse revocation, hashing, revocation, and membership checks. They still do not specify the complete browser/session cookie policy, exact state return/validation flow, authorization-session expiry/invalidation, client authentication rules per registration path, or all revocation/logout semantics. A threat-model contract is improved but not implementation-complete. |
| C3 | Partially resolved | Redirect limits, URL restrictions, IP ranges, content type, size, timeout, exact client ID, caching, and negative caching are named. DNS validation before a normal fetch does not by itself prevent DNS rebinding between validation and connection, and compressed/decompressed limits and redirect/final-address enforcement need executable tests and an implementation mechanism. SSRF rollout remains blocked pending an egress/DNS strategy and tests. |
| H1 | Partially resolved | The documents claim npm registry verification and list two packages/exports, but no command output, lockfile entry, installed dependency, or Worker spike exists in the reviewed state. The fallback is good. Treat package existence/export/Worker compatibility as unverified until the spike actually runs. |
| H2 | Partially resolved | Evidence labels and “zero live-tested clients” are improvements. References remain broad homepages without pinned sections, versions, plans, captured exchanges, or reproducible artifacts. Some commands/configuration claims remain operationally specific despite being unverified. Do not publish support claims from this matrix. |
| H3 | Partially resolved | Future dates are downgraded to assumptions, but the plan still prescribes four revisions as “published” while saying the exact list is pending SDK/adapter confirmation. No exact revision-to-behavior matrix or authoritative evidence is included. Version support must be selected and evidenced, not listed provisionally. |
| H4 | Partially resolved | Canonical URLs and byte-consistency tests are specified. The documents do not fully define path-aware metadata selection, discovery redirects, issuer/resource derivation for every deployed path, or test behavior for malformed/alternate paths. RFC metadata claims therefore remain design intent. |
| H5 | Partially resolved | The plan names JSON/SSE negotiation, notifications, errors, version checks, batching, 405, and rollback. It does not specify Accept quality/wildcard handling, SSE event framing/termination, session and Last-Event-ID semantics, initialization negotiation rules, duplicate/unknown session behavior, or exact per-revision batching behavior. The contract is not yet conformance-test precise. |
| H6 | Partially resolved | The per-isolate limitation is correctly acknowledged and cross-isolate infrastructure is required before OAuth. “WAF/binding/Durable Object” remains an unresolved alternative, with no selected configuration, exact limits for every endpoint, or evidence that `Retry-After` is enforced. Public OAuth and LLM-cost exposure remain blocked. |
| H7 | Partially resolved | Tables, hashes, atomic fields, RLS intent, type updates, migration validation, and a revocation interface are listed. Constraints/indexes, cleanup jobs, secret-column grants, safe RPC authorization, token-family state transitions, and database-vs-API tenant tests are not concrete enough to validate. |
| H8 | Partially resolved | Stable discovery, required fields, integer limits, annotations, and shared-helper intent are added. `outputSchema` versus text-only is still “decide”; platform option schemas are named but not defined; annotation semantics for scheduling are not justified; and “all 7 tools” does not itself prove each runtime ownership/error contract. |
| M1 | Resolved | The plan is materially decomposed and places a human/security gate before OAuth. Dependencies still exist between phases, but the major transport/static-token and OAuth separation is clear. |
| M2 | Partially resolved | Phase 3 asks for cross-workspace-ID, ownership, and scope tests, and Phase 6 adds OAuth negatives. The Phase 6 list does not explicitly require every account/media/post/analytics identifier matrix, malformed workspace context, second-workspace consent, or demotion/role-change behavior. Expand the test matrix before calling it complete. |
| M3 | Partially resolved | The plan directs shared-helper extraction and a thin adapter. It does not first identify the responsible existing helpers or define behavior-preserving tests proving no duplicated authorization/provider logic remains. This is a sound direction, not completed design evidence. |
| L1 | Resolved | The documents distinguish eight requested platform groupings, nine mode entries, and unofficial Grok bots; placeholder draft behavior is documented. Keep terminology synchronized when the plan is implemented. |
| L2 | Partially resolved | Publishing snippets is gated on live-tested evidence in Phase 8, but the matrix and Phase 7 still contain unverified client-specific commands and configuration assertions. Keep every such item explicitly as a test hypothesis until observed and version-pinned. |

## 3. Cross-document inconsistencies and omissions

- Protocol scope is not actually frozen: the plan lists four revisions, while Phase 1 says the exact list is pending SDK/adapter confirmation. No document defines initialization negotiation, post-initialization header behavior, or rejection behavior per revision.
- The reconciliation report calls H1 “addressed” and says npm was verified, but the repository has neither package installed. The claim is not independently reproducible from the reviewed artifacts.
- The plan says “independently releasable phases,” yet Phase 1 acceptance is only a spike and Phase 2–4 hold the required transport, seven-tool, ownership, static-token, and rate-limit gates. Distinguish a spike from a releasable phase.
- Phase 1 does not include the requested MCP initialization, `tools/list`, `tools/call`, JSON/SSE negotiation, seven-tool schemas, workspace authorization, negative cases, rate limiting, or an explicit “no OAuth implementation” boundary.
- Phase 1 does not require production-mutating integration tests to be absent. The safety boundary is described later in Phase 7, not as a Phase 1 acceptance gate.
- “All clients marked supported” in Phase 7 is ambiguous because the matrix currently marks most clients partially compatible/not verified and none live-tested. Define whether “supported” means a planned target or an already-supported status.
- The OAuth plan specifies a `state_hash` column but does not clearly state how the original state is returned exactly to the client after consent; state correlation and CSRF session binding should be specified separately.
- The CIMD requirements do not identify a mechanism that binds DNS validation to the actual outbound connection. “Validate DNS/IP at every hop” is not sufficient evidence against rebinding.
- Rate limiting and isolation are alternatives rather than selected controls. The documents do not define whether WAF, Workers binding, or Durable Object is authoritative.
- The matrix’s source-confirmed status is not supported by pinned sections or captured evidence. This is material for client OAuth, n8n flags, OpenClaw/Hermes commands, and future product modes.

## 4. Phase 1 readiness

**Not ready.**

The current Phase 1 can be used as a research spike, but not independently handed to OpenCode as a complete implementation phase. Its two acceptance criteria prove only that one package/adapter boots and that a provisional version list is documented. They do not objectively verify:

- `wrangler dev` and Vitest transport execution with exact request/response assertions;
- SDK verification/fallback with reproducible package/export evidence;
- Streamable HTTP, initialization/version handling, JSON/SSE negotiation, `tools/list`, or `tools/call`;
- existing `pst_*` authentication regression;
- all seven tool schemas and workspace ownership/negative cases;
- malformed JSON/JSON-RPC, notifications, unsupported methods, scope errors, or MCP-specific rate limiting;
- an explicit no-OAuth/no-migration/no-production-mutation boundary.

The acceptance criteria also use subjective terms (“verified,” “supported,” “version-appropriate,” “exact list”) without defining artifacts, commands, fixtures, or expected status/body/header assertions.

## 5. Remaining blockers, ordered by severity

1. **Critical — Phase 1 scope and gates are incomplete.** Add objective tests and explicitly exclude OAuth, migrations, deployment, live client authorization, and production-mutating integration tests.
2. **Critical — OAuth/CIMD remains design-only.** Do not implement or expose OAuth until a separate security review approves the browser state machine, token lifecycle, RLS/grants, and SSRF egress design.
3. **High — Protocol/version accuracy is unverified.** Independently confirm official revisions, exact SDK package/export/version behavior, and define a precise transport contract.
4. **High — Cross-isolate controls are unselected/unproven.** Select one authoritative control and record endpoint keys, limits, response behavior, and verification before public OAuth or LLM-cost exposure.
5. **High — Shared staging is not sufficient isolation.** Provide disposable workspace/object-prefix isolation and cleanup proof; keep mutating tests approval-gated.
6. **Medium — Tool schema/output and authorization matrices are incomplete.** Define all schemas, output behavior, annotations, and per-tool tenant/ownership negative tests.
7. **Low — Client evidence and terminology need a reproducible evidence ledger.** Keep unsupported commands as hypotheses, not setup guidance.

## 6. Recommendation

Do not hand Phase 1 to OpenCode as a complete implementation phase.

Before handoff, revise the planning artifacts to make Phase 1 a bounded transport/static-token spike with acceptance tests for:

- selected, evidenced package/export or documented Hono fallback;
- `wrangler dev` and Vitest execution;
- initialization negotiation and unsupported-version behavior;
- `tools/list` and `tools/call`;
- JSON and SSE Accept handling with exact framing/status assertions;
- all seven existing tool names and input schemas;
- existing `pst_*` authentication regression;
- workspace ownership and cross-workspace negative cases;
- malformed JSON/JSON-RPC, notifications, unsupported methods, and scope errors;
- MCP-specific rate-limit behavior or an explicit Phase 1 blocker;
- an explicit no-OAuth/no-migration/no-production-mutation boundary.

Then rerun an independent review. Keep OAuth as a separately approved milestone, and do not treat npm/vendor claims as verified without executed commands or captured authoritative evidence.

## 7. Verification limitations

Inspected directly:

- All seven requested task documents.
- `apps/api/package.json`, `apps/api/src/routes/mcp.ts`, `apps/api/src/routes/mcp.test.ts`, and `apps/api/wrangler.toml`.
- Git status and worktree list.

Commands actually executed:

- `git status --short`
- `git worktree list`
- `sed`, `nl`, `wc`, and `rg` read-only inspections of the files above.
- LSP workspace initialization and blast-radius query for the review documents; no code edits were analyzed.

Not independently verified:

- npm registry/package existence, package exports, installed dependency behavior, or Cloudflare Workers compatibility;
- MCP/RFC/vendor documentation or any client/version/plan claim;
- `wrangler dev`, Vitest, repository tests, typecheck, build, migrations, deployment, or live-client tests;
- any OAuth, RLS, rate-limit, CIMD, staging-isolation, or production behavior.

No application source, migration, runtime configuration, original review report, or existing task document was modified. This report is the only intended new file.
