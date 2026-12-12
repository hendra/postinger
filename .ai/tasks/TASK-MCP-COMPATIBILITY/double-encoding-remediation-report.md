# Double-Encoding MCP Path Bypass Remediation Report

## Scope
Targeted security fix for the High finding in `phase-1-implementation-review.md` (`/v1/%256dcp` classified as `none`). No OAuth, no DB/schema/migration changes, no deploy, no commit/push, no production mutation.

## Root cause
`apps/api/src/lib/mcp-path.ts` classified MCP paths using:
1. router path (`c.req.path`) exact/subpath match, then
2. one decode pass + canonicalization to detect ambiguous MCP-targeting forms.

For double/nested-encoded MCP forms (e.g. `/v1/%256dcp`), one decode produced `/v1/%6dcp` (not `/v1/mcp`), and the raw fallback heuristics did not consistently classify those forms as MCP-plausible/ambiguous. The result was `none` for some double-encoded MCP-targeting paths, which routed the request through the non-MCP global CORS branch instead of the MCP Origin boundary (a fail-closed invariant violation).

## Fix (systematic, bounded)
Updated `apps/api/src/lib/mcp-path.ts` to use bounded inspection only (no unbounded decode loop, no routing use of decoded candidates):

- **Exact/subpath first:** `routerPath === '/v1/mcp'` => `exact`; `routerPath.startsWith('/v1/mcp/')` => `subpath`.
- **Explicit decode limit:** max **2 decode passes** (3 candidates total: raw pathname, decode1, decode2) for inspection only.
- **Per-candidate normalization:** normalize `\` -> `/`, collapse duplicate slashes, resolve `.`/`..` segments.
- **Ambiguous MCP target:** if any bounded candidate normalizes to `/v1/mcp` or `/v1/mcp/*` => `ambiguous`.
- **Encoded traversal to `/mcp`:** if MCP-plausible and any candidate normalizes to `/mcp` or `/mcp/*` => `ambiguous`.
- **Malformed/unsafe encoding fail-closed (MCP-plausible only):** malformed percent encoding, invalid UTF-8 decode, encoded null byte (`%00`), or percent-encoding still present after the bounded decode limit => `ambiguous`.
- **MCP-plausible heuristic (narrow):** detects MCP-targeting encoded/nested-encoded/encoded-separator forms (including `%25` nested encoding, `%2f`/`%5c` separators, malformed `%` near `mcp`/`%6d`/`%4d`, `/v1%...` prefixes). Case-only variants without encoding/normalization signals are not treated as MCP-plausible (preserves existing case-variant `none` behavior).

This catches double- and triple-encoded MCP path variants within the bounded inspection window, and fails closed for MCP-plausible forms that remain unresolved/malformed after the limit. It does not recursively decode until match.

## Middleware/Origin behavior (unchanged)
`apps/api/src/index.ts` boundary remains the same:
- MCP-classified requests: Origin validated first.
- Disallowed/malformed Origin => `403`, no CORS headers, no `next()`, no auth/Supabase/MCP execution.
- `ambiguous`/`subpath` MCP paths => `404` after Origin validation, before MCP CORS/auth/Supabase/MCP execution.
- `exact` MCP path => MCP CORS then route/auth/handler.
- non-MCP (`none`) => existing global CORS middleware unchanged.

## Regression tests added
Updated `apps/api/src/routes/mcp.more.test.ts` with double-encoding/malformed-encoding fail-closed cases (trusted/missing-origin and untrusted-origin assertions; `mockFrom` not called):

- `/v1/%256dcp` (double-encoded `m`)
- `/v1/%25256dcp` (triple-encoded)
- `/v1/mcp%252f`
- `/v1/mcp%252ftools`
- `/v1%252fmcp`
- `/v1/%256d%2563%2570` (fully double-encoded `mcp`)
- Mixed single/double-encoded: `/v1/mcp%252e%252e%2ftools`, `/v1/%252e%252e/%256dcp`, `/v1/mcp%252f%252e%252e%2fmcp`
- Malformed percent encodings: `/v1/mcp%2`, `/v1/mcp%`, `/v1/mcp%80`, `/v1/mcp%C0%AF`, `/v1/%256dcp%zz`, `/v1/%256dcp%E2%28%A1`
- Invalid UTF-8 encoding: `/v1/mcp%E0%A4%A`
- Encoded null byte: `/v1/mcp%00`

Also retained existing legitimate non-MCP regression checks (`/v1/health` GET with evil origin not MCP-403; `/v1/posts` OPTIONS CORS preflight).

## Verification (exact commands/results)
1. `cd apps/api && bunx vitest run src/routes/mcp.test.ts src/routes/mcp.more.test.ts`
   - **PASS** (2 files, 45 tests passed)
2. `cd apps/api && bunx vitest run src/routes/ai.test.ts src/routes/posts.test.ts src/routes/posts-immediate.test.ts`
   - **PASS** (3 files, 24 tests passed)
3. `bunx turbo run typecheck --filter=@jadwaloka/api`
   - **PASS**

## Remaining limitations
- Bounded inspection uses max 2 decode passes (explicit). Paths requiring >2 decodes to reveal MCP target are still fail-closed when MCP-plausible/percent remains/malformed, but not exhaustively enumerated by tests.
- Did not add a direct exported “classification result” assertion API; tests assert boundary behavior (status, no CORS header, no auth/Supabase lookup) which is the security invariant.
- Did not run full monorepo tests/typecheck/build or `wrangler dev` smoke.
- No independent Codex review has approved this fix.

## Safety confirmation
- No OAuth, no DB schema/migrations, no deploy, no commit/push, no production mutation, no real social publishing.
