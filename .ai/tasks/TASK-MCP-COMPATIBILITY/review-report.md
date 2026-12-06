# Principal Engineer Review: TASK-MCP-COMPATIBILITY

- **Reviewer**: Codex (Principal Engineer / Independent Reviewer)
- **Review target**: `.ai/tasks/TASK-MCP-COMPATIBILITY/` planning artifacts; no implementation diff exists
- **Reviewed**: `AGENTS.md`, `.ai/workflow.md`, relevant `.ai/context/` files, and all five task documents
- **Verdict**: **APPROVED WITH CHANGES**

## Overall assessment

The audit correctly identifies the current server as a custom, static-token, POST-only JSON-RPC endpoint and correctly calls out the main Streamable HTTP, OAuth discovery, schema, rate-limit, and test gaps. The proposed direction—preserve `pst_*` tokens, bind any OAuth token to one workspace, and use a Web Standard transport where it is proven compatible with Workers—is sound.

The plan is not yet safe to implement as written. It combines a reasonable transport upgrade with a large, insufficiently specified authorization server, makes client/version claims that are labelled “verified” without reproducible evidence, and schedules mutating live-client tests against staging even though repository context says staging shares production Supabase and Tigris resources. The plan should be narrowed into separately reviewable transport, static-token compatibility, and OAuth deliverables.

The current implementation facts are independently consistent with the source: `apps/api/src/routes/mcp.ts` hardcodes `2024-11-05`, exposes only POST, always emits JSON, returns all tools regardless of scope, and has no MCP-specific rate limit or OAuth discovery. The seven existing tests are mocked unit tests, not transport or end-to-end compatibility tests.

## Findings

### Critical

#### C1 — The proposed live staging verification can mutate production-shared data

- **Evidence**: `implementation-plan.md:102-128`; `.ai/context/architecture.md` documents that staging shares the production Supabase project and Tigris bucket.
- **Problem**: The n8n plan creates drafts and schedules posts, and the deployment plan calls for live client calls, against a staging Worker that is documented to share production data/storage. This can create real posts, attach real media, consume quotas, or alter user-visible workspace data.
- **Required fix**: Make live compatibility tests read-only by default and use a dedicated disposable test workspace, synthetic accounts/fixtures, isolated object prefixes, and explicit cleanup. Do not run create/schedule/media tests until isolated data infrastructure exists and the test account has no production-connected social accounts. Add a human approval gate for any external side effect.

#### C2 — OAuth authorization-server security is underspecified for implementation

- **Evidence**: `implementation-plan.md:35-48, 55-68`; `architecture-assessment.md:42-48`.
- **Problem**: The plan names PKCE, exact redirect matching, resource binding, hashed tokens, and workspace selection, but does not specify the complete state machine: authorization-request CSRF/state handling, consent-session binding, code TTL and one-time atomic redemption, refresh-token rotation and reuse detection, client authentication/public-client rules, token revocation semantics, logout/session expiry, or how app cookies and cross-origin API calls are protected. “OAuth 2.1” is not a substitute for these decisions.
- **Required fix**: Add a threat-modelled protocol contract before coding. At minimum bind and atomically consume authorization codes to client ID, exact redirect URI, user, one workspace, scopes, PKCE challenge, resource, and expiry; use an unguessable state value and secure consent session; require S256; rotate refresh tokens and detect reuse; hash access/refresh tokens; define revocation and membership-removal behavior; never return token material to browser logs or user-facing tool output.

#### C3 — CIMD URL fetching is an SSRF-capable trust boundary, but the plan is not complete enough

- **Evidence**: `implementation-plan.md:37,67`; `architecture-assessment.md:47`.
- **Problem**: HTTPS, a size cap, a timeout, and blocking obvious private IPs are necessary but insufficient. DNS rebinding, IPv6-mapped/private ranges, redirects to internal addresses, alternate numeric IP forms, proxy behavior, unsupported content types, oversized compressed responses, and repeated fetch amplification remain unaddressed. Caching untrusted metadata also needs bounded freshness and validation.
- **Required fix**: Treat CIMD as a separate security design. Validate URL syntax and scheme, reject credentials/fragments and non-default ports unless explicitly allowed, resolve and validate every redirect and final address, block loopback/link-local/private/reserved/metadata ranges for IPv4 and IPv6, enforce response and decompressed-body limits, require JSON content, validate the metadata schema and client-ID consistency, cap cache size/TTL, and rate-limit/cache failures. Prefer a reviewed platform fetch/egress mechanism if available.

### High

#### H1 — The SDK/package recommendation appears incorrect and its Workers compatibility is unverified

- **Evidence**: `implementation-plan.md:11-17`; `architecture-assessment.md:7,37`.
- **Problem**: The plan names `@modelcontextprotocol/server`, while the repository has no such dependency and the commonly published TypeScript SDK surface is under `@modelcontextprotocol/sdk` (including server and Web Standard transport modules). The exact package, version, exports, runtime dependencies, and Cloudflare Workers support must be verified before the plan can prescribe it. The assertion that it automatically provides every listed behavior is also unverified.
- **Required fix**: Pin and verify the actual package/version and import paths from the package registry/source, then prove it with a minimal Worker-compatible transport spike under the repository’s `wrangler`/Vitest setup. If the SDK is not Worker-compatible, keep the existing Hono route and implement only the required Streamable HTTP semantics with conformance tests. Do not add a dependency based on a package name that has not been resolved.

#### H2 — Client compatibility claims are materially overconfident and not reproducible

- **Evidence**: `compatibility-matrix.md:19-31,37-75`; sources are mostly broad documentation homepages, and the matrix itself marks many rows expected/unverified.
- **Problem**: “Verified” is used for claims that were not live-tested and whose evidence is not pinned to a document section, version, date, or captured request/response. Static-token compatibility is inferred from generic HTTP support, while OAuth behavior varies by product, plan, client version, feature flag, and deployment. The task also says “8 target clients” while enumerating nine categories and several xAI/Grok variants. The n8n version/feature-flag claims, Hermes/OpenClaw command/config claims, and future model/version examples are especially unsafe to turn into setup documentation without direct verification.
- **Required fix**: Reclassify every row as `source-confirmed`, `code-inferred`, `live-tested`, or `unknown`. Record exact product/version/plan, URL and section, date checked, transport, auth mode, and observed result. Treat third-party Grok bots as out of scope. Do not promise a client until a minimal initialize/list/call test succeeds for that client and auth mode.

#### H3 — Protocol-version and future-spec scope is inconsistent

- **Evidence**: `task-spec.md:66,71`; `architecture-assessment.md:35,40,45-48`; `gap-analysis.md:10`.
- **Problem**: The documents mix `2024-11-05`, `2025-03-26`, `2025-06-18`, `2025-11-25`, and `2026-07-28`, and present a future-dated MCP authorization specification as an established basis for deprecating DCR. RFC 8414, RFC 7591, RFC 7636, RFC 8707, and RFC 9728 are separate OAuth specifications; they do not by themselves establish the claimed MCP client-registration policy. A compatibility server cannot implement a version list without defining exact behavior per version.
- **Required fix**: Select the currently published MCP version(s) that the chosen SDK supports, cite the exact official specification revisions, and define the supported-version matrix and fallback/rejection behavior. Treat any future/unpublished revision and DCR deprecation window as an assumption pending authoritative confirmation; do not use it as an implementation requirement. Update the report’s date/version language accordingly.

#### H4 — Resource metadata and OAuth discovery paths need exact RFC handling

- **Evidence**: `implementation-plan.md:26-35`; `gap-analysis.md:20-23`.
- **Problem**: The plan mentions both root and path-aware Protected Resource Metadata but does not define which URL is advertised or how it is derived. RFC 9728 discovery is resource-URI/path sensitive; the resource value, authorization server identifier, and `WWW-Authenticate` metadata URL must be byte-for-byte consistent with the deployed endpoint. RFC 8414 metadata is authorization-server metadata, not proof that an OAuth 2.1 implementation is complete. The sample header in `gap-analysis.md:20` contains a suspicious space in the metadata URL.
- **Required fix**: Define canonical production and staging resource URLs, the exact RFC 9728 well-known URI(s), exact `resource_metadata` challenge value, and RFC 8414 issuer/endpoint metadata. Test discovery from the actual `/v1/mcp` URL, including path-based lookup and redirect behavior. Remove malformed examples.

#### H5 — The proposed transport behavior needs conformance decisions, not just a library swap

- **Evidence**: `implementation-plan.md:11-21`; `gap-analysis.md:9-15`.
- **Problem**: Statelessness is a sensible Workers default, but it does not by itself prove Streamable HTTP compliance. The server must define POST `Accept` negotiation, JSON versus SSE responses, notification responses, `MCP-Protocol-Version` handling after initialization, request/session headers, unsupported-method status/`Allow`, malformed JSON, duplicate/unknown sessions, and version-specific batching behavior. Returning 405 for GET/DELETE may be correct for a stateless server, but it must be verified against the selected protocol revision and target clients rather than assumed to be universally compatible.
- **Required fix**: Write a transport contract and test it independently of business tools. Include positive and negative cases for each supported protocol version and both accepted media types. Preserve static-token behavior during the transport migration and add a rollback path if the SDK changes error/status semantics.

#### H6 — Rate limiting cannot rely on the existing per-isolate limiter for public OAuth/CIMD/AI endpoints

- **Evidence**: `.ai/context/security.md` says the current limiter is best-effort in-memory per isolate and cross-isolate enforcement depends on WAF rules that are not configured; `implementation-plan.md:65-67` proposes `userRateLimit`.
- **Problem**: A public registration, CIMD fetch, authorization, token, and MCP endpoint protected only by an in-memory isolate counter is bypassable across isolates and easy to amplify. `generate_caption` also incurs external LLM cost. Limiting by workspace alone is insufficient before authentication, and limiting only after token resolution misses unauthenticated abuse.
- **Required fix**: Define separate limits for discovery, CIMD fetch, DCR, authorize, token, and MCP/tool calls, with keys appropriate to the stage (IP/client ID/user/workspace/token), maximum body/URL sizes, and Cloudflare-enforced or durable counters. Add upstream WAF/rate-limit configuration or explicitly block public OAuth rollout until cross-isolate enforcement exists.

#### H7 — OAuth schema/migration dependencies and RLS ownership are incomplete

- **Evidence**: `implementation-plan.md:48-50`; `.ai/context/database.md` and `.ai/context/security.md`.
- **Problem**: The plan lists three tables but does not define indexes/uniqueness, cleanup, atomic redemption, refresh-token family/reuse state, client metadata cache policy, or column grants/RLS for user revocation. It also does not call out updating `packages/db/src/types.ts`, migration validation, or tests for the new tables. Service-role token exchange is acceptable only if every API query still enforces the bound user/workspace/resource.
- **Required fix**: Add a migration design with constraints, indexes, expiry cleanup, service-role-only secret columns, safe user-owned revocation views/RPCs, atomic code/token transitions, and generated/manual database type updates. Specify how active membership changes invalidate or deny tokens and how tenant isolation is tested at the database and API layers.

#### H8 — Tool semantics and schemas need a contract before they are exposed to more clients

- **Evidence**: `apps/api/src/routes/mcp.ts:31-108,557-567`; `gap-analysis.md:29-33`; `implementation-plan.md:52-64`.
- **Problem**: The plan correctly spots the `create_draft` required-field mismatch and loose `platformOptions`, but it assumes that stricter JSON Schema alone fixes client behavior. The runtime also has business-specific platform/media requirements, uses `number` where integer is intended, returns `structuredContent` without a documented output schema, and exposes `generate_caption` as “read-only” despite making an external LLM request and incurring cost. Scope-filtering `tools/list` is a product/API decision that can break clients caching the tool list; it is not a free interoperability improvement.
- **Required fix**: Define input and output schemas from the existing Zod contracts, including platform-specific constraints that can be expressed safely. Decide whether to advertise output schemas or return text-only content for the selected MCP version. Annotate side effects accurately, preserve stable tool names, and choose/document either filtered tool discovery or stable discovery plus clean `isError` scope failures.

### Medium

#### M1 — OAuth and transport should be decomposed into independently releasable milestones

- **Evidence**: `implementation-plan.md` orders a package migration, complete OAuth server, tool changes, rate limiting, tests, docs, and live deployment as one chain.
- **Problem**: This creates a large failure domain and makes it difficult to identify whether a client failure is transport, discovery, authorization, schema, or business logic. It also couples a high-risk new OAuth/database surface to a transport rewrite.
- **Fix**: Sequence as: (1) freeze protocol/client evidence; (2) transport spike and conformance tests; (3) transport rollout preserving static tokens; (4) tool schema/annotation and complete tool tests; (5) cross-isolate rate limiting; (6) OAuth data model and metadata; (7) authorization/consent/token lifecycle; (8) OAuth middleware and end-to-end tests; (9) isolated live client tests; (10) production rollout. Require human approval between transport and OAuth production release.

#### M2 — The plan lacks explicit negative authorization tests for every workspace boundary

- **Evidence**: `implementation-plan.md:76-81` lists cross-workspace isolation but not the full matrix.
- **Problem**: A single positive OAuth flow and one mismatch test will not establish tenant safety. The existing route uses service-role queries and relies on explicit `workspace_id` predicates, so every new OAuth path and every tool needs adversarial coverage.
- **Fix**: Test user A’s OAuth token cannot read or mutate workspace B; changing active membership denies access; revoked/expired token fails; same user’s second workspace requires a separate consent/token; malformed/missing workspace context cannot fall back to personal workspace; account, media, post, and analytics IDs from another workspace are rejected.

#### M3 — The current source contains an architectural duplication that the plan should avoid expanding

- **Evidence**: `mcp.ts` comments that caption generation replicates existing AI route behavior; the plan adds a second authorization and transport path.
- **Problem**: Copying validation or provider behavior into MCP increases drift and makes security fixes inconsistent. OAuth should not create a parallel interpretation of workspace authorization.
- **Fix**: Put shared authorization/context and business operations in existing responsible helpers where they exist, and make MCP an adapter. Keep protocol serialization separate from provider/database logic. Add no abstraction solely for one implementation unless it removes demonstrated duplication.

### Low

#### L1 — Documentation and terminology are internally inconsistent

- **Evidence**: `task-spec.md:20,40`; `compatibility-matrix.md` enumerates 9 categories; `implementation-plan.md:9` says “all HTTP-capable clients”; source comments call a scheduled placeholder a draft.
- **Problem**: These inconsistencies make acceptance and support commitments ambiguous.
- **Fix**: Define the exact support matrix, distinguish native support from bridges and unofficial wrappers, and document the actual post status/side effects of each tool.

#### L2 — Some proposed client commands and versions are illustrative, not verified setup instructions

- **Evidence**: `implementation-plan.md:86-94,112-128`; `compatibility-matrix.md:26,74`.
- **Problem**: Commands such as client-specific doctor/test/login flows and future model/version examples can become false operational guidance when copied into product docs.
- **Fix**: Keep them in a test checklist until executed against a pinned client version; publish only observed, versioned configuration snippets.

## Standards and compatibility assessment

### Verified standards facts

- RFC 8414 defines OAuth Authorization Server Metadata; it does not implement authorization, token issuance, PKCE, registration, or revocation by itself.
- RFC 7636 defines PKCE. Public clients should use S256; the authorization code exchange must verify the received verifier against the stored challenge.
- RFC 7591 defines Dynamic Client Registration. Whether a particular MCP revision prefers or deprecates DCR is an MCP-version-specific claim and must be cited to that exact official revision; it is not a conclusion that follows from RFC 7591.
- RFC 8707 defines resource indicators. The resource value must be validated and bound through authorization-code and token issuance to prevent a token issued for one protected resource being replayed at another.
- RFC 9728 defines Protected Resource Metadata and the `WWW-Authenticate` discovery relationship. Both the metadata URL and the advertised resource identifier must match the deployed path exactly.
- OAuth metadata and PKCE do not solve workspace authorization. Workspace selection, active-membership checks, consent, token revocation, and tenant-scoped database access remain application invariants.

Normative references used for this assessment: [RFC 8414](https://www.rfc-editor.org/rfc/rfc8414), [RFC 7636](https://www.rfc-editor.org/rfc/rfc7636), [RFC 7591](https://www.rfc-editor.org/rfc/rfc7591), [RFC 8707](https://www.rfc-editor.org/rfc/rfc8707), [RFC 9728](https://www.rfc-editor.org/rfc/rfc9728), and the [MCP specification](https://modelcontextprotocol.io/specification/). Network access was unavailable during this review, so claims about the currently published MCP revision, vendor documentation, and product versions are deliberately classified as requiring source/version confirmation rather than presented as independently live-verified facts.

### Assumptions that must not be treated as facts

- That every listed client requires OAuth, supports CIMD, or accepts the same Streamable HTTP status/media-type behavior.
- That every listed client supports the same current MCP protocol revision.
- That a package named `@modelcontextprotocol/server` exists with the stated exports and runs in Cloudflare Workers.
- That n8n Cloud/self-hosted feature flags and versions in the matrix are current and universal.
- That OpenClaw, Hermes, Grok consumer connectors, or third-party Grok bots have stable, official, interoperable behavior matching the matrix.
- That 405 on GET/DELETE is sufficient for every client without live testing.

## Required changes before implementation

1. Correct and pin the MCP SDK/transport dependency, or explicitly retain the hand-rolled route after a Worker conformance spike.
2. Replace broad compatibility assertions with versioned, source-linked, reproducible evidence and separate native, bridge, static-token, and OAuth support.
3. Select published MCP protocol revisions and define exact negotiation, media-type, status, batching, and session behavior.
4. Produce an OAuth threat model and data/state contract covering CSRF/state, PKCE, code redemption, refresh rotation/reuse, revocation, resource binding, CIMD SSRF, and membership changes.
5. Design migrations/RLS/types and atomic transitions before implementing OAuth endpoints.
6. Establish cross-isolate/public rate limiting before exposing DCR, CIMD, token, or LLM-backed endpoints.
7. Create an isolated test environment; prohibit mutating live-client tests on the documented staging/production-shared resources.
8. Add protocol, auth, tenant-isolation, schema, error, and all-tool tests before client claims are promoted to supported.

## Recommended implementation sequence

1. Freeze scope and evidence: name the supported MCP revision(s), supported client/version/auth combinations, and explicitly exclude unofficial/unknown clients.
2. Build a minimal Cloudflare Worker transport spike using the verified SDK or a small compliant adapter. Test initialize, notifications, ping, tools/list, tools/call, accepted media types, version headers, 405/Allow, malformed requests, and static-token regression.
3. Roll out transport and schema fixes without OAuth. Add complete mocked and request-level tests for all seven tools, workspace ownership, tool errors, annotations, and output shape.
4. Add durable/public rate limiting and cost controls, including pre-auth endpoints and `generate_caption`.
5. Design and review the OAuth schema/migration, update database types, and validate migrations. Implement metadata and DCR/CIMD only after the chosen MCP revision and client requirements are confirmed.
6. Implement authorization/consent, one-workspace token binding, PKCE, exact redirect/resource validation, atomic codes, refresh rotation, revocation, and unified middleware. Test all negative paths.
7. Run isolated staging tests with MCP Inspector and one client per support mode. Add n8n, ChatGPT, Claude, Codex, Cursor, xAI, OpenClaw, and Hermes only when each has a pinned, observed result.
8. Obtain human approval for production OAuth/data rollout, then deploy with monitoring, rollback, token revocation capability, and a post-deploy compatibility check.

## Testing strategy

Automated tests should be layered:

- **Transport conformance**: request/response headers and status, JSON/SSE negotiation, protocol-version negotiation, notifications, malformed JSON-RPC, method handling, and CORS preflight/exposure.
- **Static auth regression**: unknown, malformed, expired, revoked, and creator-membership-invalid tokens; no raw-token logging; rate limits.
- **OAuth unit/integration**: metadata, exact redirect matching, state/CSRF, S256, code replay, expiry, resource mismatch, client metadata validation/SSRF, DCR limits, refresh rotation/reuse, revocation, and membership changes.
- **Tenant/business tests**: two users/two workspaces across all seven tools, cross-workspace IDs, media/account ownership, and scope errors.
- **Operational tests**: migration validation, typecheck, build, Worker runtime smoke test, and rollback/revocation procedure.

Real-client testing is necessary but must be evidence-producing: record client name/version/plan, configuration, request transport/auth mode, initialize/list/call results, known limitations, and whether the test was read-only or mutating. Use synthetic accounts and disposable workspace data. A green MCP Inspector run is not evidence for ChatGPT, Claude, Codex, Cursor, xAI, OpenClaw, Hermes, or n8n compatibility.

## Acceptance criteria review

- Streamable HTTP: **NOT READY** — gaps are correctly identified, but the selected library/version and exact conformance contract are unresolved.
- Static `pst_*` compatibility: **FEASIBLE** — preserve and regression-test before transport rollout.
- OAuth/RFC 9728/RFC 8414/PKCE/CIMD/DCR: **NOT READY** — direction is plausible, but security state machine, current MCP revision, and CIMD/DCR evidence are incomplete.
- Tool schemas/annotations: **FEASIBLE WITH CHANGES** — fix contracts and side-effect annotations from existing Zod/runtime behavior.
- Rate limiting/CORS: **NOT READY** — headers are straightforward; public cross-isolate rate limiting is not solved by the current plan.
- Automated and real-client tests: **NOT READY** — scope is directionally right, but live tests must be isolated and claims must be versioned and observed.

## Independent verification results

No application or database changes were made. Repository-wide test, typecheck, build, and migration commands were not run because this was a read-only plan review and no implementation diff exists. The source and task documents were inspected directly. Existing uncommitted paths (`.ai/tasks/`, `packages/db/supabase/.temp/`, and `packages/db/supabase/packages/`) were preserved.

## Final verdict

**APPROVED WITH CHANGES.** The problem framing and broad architectural direction are acceptable, but implementation must not begin from the current plan. Resolve C1–C3 and H1–H8, narrow the first milestone to a verified transport/static-token compatibility release, and obtain a separate security review/approval for the OAuth authorization server before adding migrations or production OAuth endpoints.
