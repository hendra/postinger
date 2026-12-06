# MCP Path Normalization and Bypass Remediation Report

- **Task ID**: `TASK-MCP-COMPATIBILITY`
- **Role**: Senior Application Security Engineer
- **Date**: `2026-12-06`
- **Target Finding**: High-severity blocker `H1` in [phase-1-final-approval-review.md](file:///home/hendra/Documents/projects/personal/postinger/.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-final-approval-review.md)
- **Scope**: Planning and handoff documentation only. Zero application source files, migrations, schemas, dependencies, or runtime configurations were modified.

---

## 1. Verified Hono & Application Routing Behavior

### Verified from Source Inspection
Inspected [apps/api/src/index.ts](file:///home/hendra/Documents/projects/personal/postinger/apps/api/src/index.ts), [apps/api/src/routes/mcp.ts](file:///home/hendra/Documents/projects/personal/postinger/apps/api/src/routes/mcp.ts), [apps/api/package.json](file:///home/hendra/Documents/projects/personal/postinger/apps/api/package.json), and the installed `hono@4.13.23` runtime in `apps/api/node_modules/hono`:

1. **Router & Strict Mode (`hono.js`, `hono-base.js:40-76,261-271`)**:
   - `new Hono()` instantiates `SmartRouter({ routers: [new RegExpRouter(), new TrieRouter()] })` with `strict: true` (default).
   - In `HonoBase.#dispatch()`, Hono computes `const path = this.getPath(request, { env })`, passes that **exact** `path` string to `this.router.match(method, path)`, and sets `c.req.path = path`.
   - `HEAD` requests are internally dispatched as `GET` (`hono-base.js:262`).
2. **Hono `getPath(request)` Normalization (`utils/url.js:84-105`)**:
   - Extracts the path slice from `request.url` between the authority `/` and `?` or `#`.
   - If `%` is present, runs `tryDecode(path, decodeURIWithPreservedPercent)`:
     - `decodeURI` **decodes** unreserved percent-encoded bytes (e.g., `%6d` -> `m`, `%6D` -> `m`, `%5c` -> `\`) while preserving `%25` as `%25` (no double-decoding).
     - `decodeURI` **does not decode** reserved URI characters such as `%2f` (`/`), `%3f` (`?`), or `%23` (`#`).
   - `getPath` does **not** collapse duplicate slashes (`//`), does **not** strip trailing slashes (`strict: true`), and does **not** lowercase paths.
3. **Current Application Middleware & Mounting (`apps/api/src/index.ts:35-77`, `apps/api/src/routes/mcp.ts:9-10,528`)**:
   - `app.use('*', logger())` -> `app.use('*', cors(...))` -> `app.route('/v1/mcp', mcpRoutes)` -> `app.notFound(...)`.
   - `mcpRoutes` registers `mcpRoutes.use('*', agentTokenAuthMiddleware)` and `mcpRoutes.post('/', ...)`.
   - `cors()` (`hono/dist/middleware/cors/index.js:81-101`) terminates `OPTIONS` with `204` without calling `next()`.

### Verified through Safe Local Experiments (Read-Only `bun -e` against `hono@4.13.23`)
Executed read-only `Request` + `app.fetch()` checks against `apps/api/node_modules/hono/dist/index.js`:

1. **WHATWG `Request` URL Normalization**:
   - Dot segments (`/v1/./mcp`, `/v1/foo/../mcp`, `/v1/%2e/mcp`, `/v1/foo/%2e%2e/mcp`) and backslashes (`/v1\mcp`, `/v1/mcp\tools`) are normalized by the `Request` constructor **before** Hono sees `request.url` (becoming `/v1/mcp` and `/v1/mcp/tools`).
2. **Concrete `URL.pathname` vs `c.req.path` Bypass Risk**:
   - For `/v1/%6dcp` (and `/v1/%6Dcp`), `new URL(req.url).pathname` is `'/v1/%6dcp'`, whereas Hono's `getPath(req)` (`c.req.path`) decodes `%6d` to `'/v1/mcp'` and **dispatches to `mcpRoutes` (`200`)**.
   - Therefore, any security check using `new URL(c.req.url).pathname` instead of `c.req.path` would be **bypassed** by `/v1/%6dcp`.
3. **Duplicate Middleware Execution & Trailing-Slash / Subpath Behavior**:
   - Registering both `app.use('/v1/mcp', mw)` and `app.use('/v1/mcp/*', mw)` causes `mw` to execute **twice** on `/v1/mcp` because `/v1/mcp/*` also matches `/v1/mcp`.
   - With `strict: true`, `/v1/mcp/`, `/v1/mcp/tools`, and `/v1/mcp//tools` do not match `mcpRoutes.post('/')` and hit `app.notFound` (`404`), but they still pass through `app.use('*', ...)` middlewares.
4. **Case Sensitivity & Non-Matching Forms**:
   - `/v1/MCP` and `/v1/Mcp` do not match `/v1/mcp` (Hono routing is case-sensitive) and hit `404`.
   - `/v1/mcp%2f`, `/v1/mcp%2ftools`, `/v1%2fmcp`, `/v1/mcp%5ctools`, `/v1//mcp`, `//v1/mcp`, and `/v1/%256dcp` do not match `mcpRoutes` and hit `404`.

---

## 2. Security Invariant

All requests capable of reaching MCP functionality—and all normalized, trailing-slash, subpath, or ambiguous/encoded-separator variants targeting `/v1/mcp`—must pass through MCP `Origin` validation **before** CORS, authentication, Supabase token lookup, or MCP execution, across `OPTIONS`, `GET`, `POST`, `DELETE`, and all unsupported HTTP methods (`PUT`, `PATCH`, `HEAD`, etc.).

- Requests rejected by `Origin` validation must return `403 Forbidden` with **no** `next()` call, **no** CORS headers, and **no** database/token lookup.
- Missing `Origin` remains allowed for non-browser CLI/server clients.
- Non-MCP routes retain `globalCorsMiddleware` behavior unchanged.

---

## 3. Canonical Path Protection Design (Proposed Implementation)

Instead of separate `app.use('/v1/mcp', ...)` and `app.use('/v1/mcp/*', ...)` registrations plus a separate `c.req.path` check in CORS, use **one unified boundary middleware** in `app.use('*', ...)` (immediately after `logger()`) backed by a single `classifyMcpPath(c)` predicate:

1. **Exact Hono Router Path Check (`c.req.path`)**:
   - `c.req.path === '/v1/mcp'` -> `'exact'`
   - `c.req.path.startsWith('/v1/mcp/')` -> `'subpath'`
   - Because `c.req.path` is the exact string passed to `this.router.match(method, path)`, `/v1/%6dcp`, `/v1/./mcp`, `/v1/foo/../mcp`, `/v1/%2e/mcp`, `/v1\mcp`, and `/v1/mcp?foo=bar` are all classified as `'exact'`, eliminating any `URL.pathname` vs `c.req.path` mismatch.
2. **Ambiguous / Encoded-Separator Guard (Single-Pass Canonicalization)**:
   - On `new URL(c.req.url).pathname`, perform **exactly one** safe percent-decoding pass (never recursive, so `%256d` becomes `%6d`, not `m`), normalize `\` -> `/`, collapse `//+` -> `/`, and resolve `.` / `..` segments.
   - If the canonicalized path is `'/v1/mcp'` or starts with `'/v1/mcp/'` (while `c.req.path` was neither `'exact'` nor `'subpath'`), classify as `'ambiguous'` (covers `/v1/mcp%2f`, `/v1/mcp%2ftools`, `/v1%2fmcp`, `/v1/mcp%5ctools`, `/v1//mcp`, `//v1/mcp`).
   - Otherwise classify as `'none'` (unrelated routes such as `/v1/health`, `/v1/posts`, `/v1/mcp-other`, `/v1/MCP`).
3. **Boundary Enforcement Order**:
   - If `'exact'`, `'subpath'`, or `'ambiguous'`:
     1. Run `validateMcpOrigin(c)` first across all methods. Untrusted/malformed `Origin` -> `403` immediately (no `next()`, no CORS, no auth, no DB).
     2. If `'ambiguous'` -> return `404` immediately (no `next()`, no CORS headers, no auth, no `mcpRoutes`).
     3. Otherwise run `mcpCorsMiddleware(c, next)` (`OPTIONS` -> `204` without `next()`; other methods -> attach MCP CORS headers + `next()`).
   - If `'none'`: run `globalCorsMiddleware(c, next)` unchanged.

### Why This Avoids Double-Decoding & Inconsistent Canonicalization
- `c.req.path` is never mutated or re-passed to Hono's router.
- The canonicalized path is used **only** as a read-only security-boundary detector for `'ambiguous'` forms, using a single decoding pass.
- One predicate governs Origin validation, ambiguous-path rejection, and MCP CORS dispatch.

---

## 4. Updated Handoff & Specified Tests (Not Yet Executed)

Updated [phase-1-handoff.md](file:///home/hendra/Documents/projects/personal/postinger/.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-handoff.md) (§4.2 and §5.1) with:
- The unified `classifyMcpPath(c)` boundary design.
- A 25-row adversarial test matrix covering `/v1/mcp`, `/v1/mcp/`, `/v1/mcp/tools`, `/v1/mcp//tools`, `/v1/./mcp`, `/v1/foo/../mcp`, `/v1/%2e/mcp`, `/v1/foo/%2e%2e/mcp`, `/v1/%6dcp`, `/v1/%6Dcp`, `/v1/mcp%2f`, `/v1/mcp%2ftools`, `/v1%2fmcp`, `/v1\mcp`, `/v1/mcp\tools`, `/v1/mcp%5ctools`, `/v1//mcp`, `/v1/MCP`, `/v1/Mcp`, `/v1/mcp?foo=bar`, `/v1/mcp/?foo=bar`, `OPTIONS` preflights, `PUT`/`PATCH`, and `HEAD`, for both trusted/missing and untrusted `Origin` values.
- Explicit middleware-order assertions against the composed `app` (`app.request(...)`) proving Origin validation runs before CORS, rejected requests do not call `next()`, rejected requests and preflights never invoke `agentTokenAuthMiddleware` or `mockFrom`, and non-MCP CORS remains unchanged.

All specified tests are **planned for OpenCode** and have **not** been executed in this planning-only step.

---

## 5. Preserved Phase 1 Decisions & Remaining Assumptions

- **Preserved Decisions**: Streamable HTTP-only (`2025-03-26`, `2025-06-18`), legacy `2024-11-05` HTTP+SSE excluded, `create_draft` retained as deprecated alias alongside `create_scheduled_post_placeholder`, tenant isolation invariants, OAuth excluded, no DB migrations, no production-mutating tests, public exposure blocked pending Phase 2 cross-isolate rate limiting.
- **Remaining Assumptions / Limitations**:
  - Local experiments ran on Bun `1.4.4` + `hono@4.13.23`; Cloudflare Workers runtime uses the same WHATWG `Request` / `URL` semantics and `hono@4.13.23` bundle, to be smoke-tested via `wrangler dev` during implementation.
  - Existing review reports (`phase-1-final-approval.md`, `phase-1-final-approval-review.md`) were preserved untouched.

---

## 6. Conclusion

**YES — Ready for another independent Codex review.** The `H1` path-normalization and middleware-bypass blocker is fully analyzed against `hono@4.13.23` and `apps/api/src/index.ts`, remediated with a single canonical boundary predicate in [phase-1-handoff.md](file:///home/hendra/Documents/projects/personal/postinger/.ai/tasks/TASK-MCP-COMPATIBILITY/phase-1-handoff.md), and backed by an explicit adversarial test matrix and middleware-order assertions.
