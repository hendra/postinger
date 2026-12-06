# MCP OAuth 2.1 Design (Discovery, PKCE, and Dynamic Client Registration)

**Date:** 2026-12-07
**Status:** Draft (pending builder check and user approval)
**Scope:** `apps/api`, `apps/app`, `packages/db`, `packages/shared`

---

## 1. Intent & Why

Postinger already exposes an MCP server at `/v1/mcp` (`apps/api/src/routes/mcp.ts`) supporting JSON-RPC 2.0 (`2025-03-26` and `2025-06-18`). Today, connecting an MCP client requires an owner/admin to manually generate a static `workspace_agent_tokens` bearer token in App Settings and paste it into client configuration.

Standard MCP clients (Claude Desktop, Cursor, ChatGPT, VS Code, etc.) expect to connect via **MCP OAuth 2.1**:
1. Probe `/v1/mcp` and receive `401` with `WWW-Authenticate` pointing to Protected Resource Metadata (RFC 9728).
2. Discover the Authorization Server via RFC 8414 metadata.
3. Dynamically register via RFC 7591 (DCR) without pre-shared credentials.
4. Complete an Authorization Code + PKCE (`S256`) flow in the browser, where the user signs in and grants access to a specific workspace and scopes.
5. Exchange the code for short-lived access tokens and rotating refresh tokens.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- Full MCP OAuth 2.1 compliance:
  - Protected Resource Metadata (`/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/v1/mcp`)
  - Authorization Server Metadata (`/.well-known/oauth-authorization-server`)
  - Dynamic Client Registration (`POST /oauth/register`)
  - Authorization Code + PKCE `S256` (`GET /oauth/authorize` + `apps/app` consent UI)
  - Token issuance & refresh token rotation (`POST /oauth/token`)
  - Token revocation (`POST /oauth/revoke`)
- **Single-workspace isolation per OAuth connection:** Each OAuth grant binds to exactly one workspace chosen on the consent screen, matching `workspace_agent_tokens` and requiring no changes to existing MCP tool schemas.
- **Role-gated consent:** Only active `owner` or `admin` members of a workspace may authorize an MCP OAuth connection to that workspace.
- **Open DCR with strict controls:** Any valid MCP client can register dynamically if its `redirect_uris` satisfy RFC 8252 (`https://` or loopback `http://localhost` / `http://127.0.0.1` / `http://[::1]`), protected by IP rate limiting and TTL cleanup of unused registrations.
- **Dashboard visibility & revocation:** Workspace owners/admins can view and revoke connected OAuth MCP clients in App Settings.
- **Backward compatibility:** Existing static `workspace_agent_tokens` (`pst_...`) continue working on `/v1/mcp` unchanged.

### Non-Goals
- Multi-workspace / cross-workspace OAuth grants.
- `implicit`, `password`, or `client_credentials` OAuth grant types.
- Plain (`code_challenge_method=plain`) PKCE or unauthenticated non-PKCE authorization requests.
- Using OAuth tokens on non-MCP REST endpoints (`/v1/posts`, `/v1/workspaces`, etc.).
- Changing existing MCP tools, scopes (`read`, `draft`, `schedule`), or publishing safety rules.

### Anti-Goals
- Weakening `/v1/mcp` origin or path-confusion protections (`classifyMcpPath`, `validateMcpOrigin`).
- Exposing Supabase user JWTs or social provider OAuth tokens to MCP clients.
- Allowing `member`-role workspace users to mint or revoke MCP OAuth grants.

---

## 3. Constraints

- **Runtime:** Hono on Cloudflare Workers (`apps/api`) — completely stateless between requests; all OAuth clients, codes, grants, and tokens must live in Supabase Postgres.
- **Frontend:** Preact + `wouter-preact` (`apps/app`) using existing Supabase Auth session handling.
- **Database:** Supabase Postgres with Row Level Security (`packages/db`).
- **Routing & CORS (`apps/api/src/index.ts`):**
  - `classifyMcpPath` and `validateMcpOrigin` protect `/v1/mcp` specifically.
  - OAuth discovery and protocol endpoints (`/.well-known/*`, `/oauth/*`) must be reachable by both native/CLI MCP clients (no `Origin` header) and browser-based MCP clients/inspectors (CORS enabled) without weakening `/v1/mcp` path checks.
- **Auditability:** MCP tool calls and OAuth grant/revocation events must integrate with `recordWorkspaceAudit` without logging raw tokens, codes, or secrets.

---

## 4. Approaches Considered

### Approach 1: Built-in Hono OAuth 2.1 Server + `apps/app` Consent UI *(Selected)*
`apps/api` implements the OAuth 2.1 Authorization Server and Protected Resource Metadata in Hono backed by Postgres tables, delegating user login and workspace/scope consent to a new `/oauth/authorize` page in `apps/app` authenticated with the user's Supabase JWT.
- *Pros:* Full control over single-workspace + `read`/`draft`/`schedule` consent, zero new infrastructure (no KV or external IdP), clean integration with `workspace_members` and `recordWorkspaceAudit`, straightforward Vitest integration testing.
- *Cons:* We own and test the OAuth 2.1 state machine (PKCE, single-use code, refresh rotation, reuse detection).

### Approach 2: Supabase Auth as OAuth 2.1 Server *(Rejected)*
Point `/.well-known/oauth-protected-resource` at Supabase's built-in OAuth 2.1 Server.
- *Tradeoffs:* Offloads OAuth endpoints, but Supabase issues user-level tokens without Postinger's single-workspace selection or `read`/`draft`/`schedule` consent flow, couples local testing to Supabase project settings, and still requires custom workspace-binding plumbing.

### Approach 3: Cloudflare `workers-oauth-provider` + KV *(Rejected)*
Front `apps/api` with `@cloudflare/workers-oauth-provider` using Cloudflare KV.
- *Tradeoffs:* Reuses a Worker library, but introduces Cloudflare KV (unused in Postinger) and splits OAuth grant state away from Postgres (`workspace_members`, dashboard revocation, audit logs).

---

## 5. Architecture & Detailed Design

### 5.1 Token Formats & Middleware Unification

Existing static agent tokens use `pst_<32+ base64url chars>`. To distinguish them cleanly without ambiguity:
- **Static agent tokens:** `pst_<base64url>` (unchanged, `workspace_agent_tokens`).
- **OAuth access tokens:** `pst_oa_<32 bytes base64url>` (1-hour TTL).
- **OAuth refresh tokens:** `pst_or_<32 bytes base64url>` (30-day TTL, single-use rotating).
- **OAuth authorization codes:** `pst_oc_<32 bytes base64url>` (10-minute TTL, single-use).
- **OAuth client IDs:** `mcpc_<16 bytes base64url>`.

All tokens, codes, and optional client secrets are stored **only as SHA-256 hex digests** (reusing `hashAgentToken` or a shared SHA-256 helper).

`agentTokenAuthMiddleware` (`apps/api/src/middleware/agent-token-auth.ts`):
1. If `Authorization: Bearer <token>` is missing or invalid:
   - Return `401` with `WWW-Authenticate: Bearer resource_metadata="<API_PUBLIC_URL>/.well-known/oauth-protected-resource"`.
2. If `<token>` starts with `pst_oa_`:
   - Look up `mcp_oauth_tokens` by `access_token_hash`, joined with `mcp_oauth_grants`.
   - Verify token is not revoked (`revoked_at IS NULL`), not expired (`access_expires_at > now()`), and parent grant is not revoked (`grant.revoked_at IS NULL`).
   - Verify user has an `active` `workspace_members` row with `role IN ('owner', 'admin')` for `grant.workspace_id`, and workspace exists.
   - Update `mcp_oauth_grants.last_used_at` best-effort.
   - Populate `c.set('user', ...)`, `c.set('workspace', ...)`, and `c.set('agentToken', { id: grant.id, workspaceId: grant.workspace_id, scopes: grant.scopes, authType: 'oauth' })` (and `authType: 'static'` for static tokens; *architect call: add `authType` to `AgentTokenContext` so `recordWorkspaceAudit` routes `token_id` vs `oauth_grant_id` cleanly*).
3. Otherwise, validate as static `workspace_agent_tokens` (`isAgentTokenFormat`, excluding `pst_oa_` / `pst_or_` / `pst_oc_`).

Because `c.get('agentToken')` and `c.get('workspace')` keep the exact same shape, `apps/api/src/routes/mcp.ts` requires **no tool-handler changes**.

### 5.2 Discovery Endpoints (`apps/api`)

Mounted at root (outside `/v1/mcp` path-confusion middleware, with permissive `GET`/`OPTIONS` CORS):

1. **`GET /.well-known/oauth-protected-resource`** and **`GET /.well-known/oauth-protected-resource/v1/mcp`** (RFC 9728):
   ```json
   {
     "resource": "<API_PUBLIC_URL>/v1/mcp",
     "authorization_servers": ["<API_PUBLIC_URL>"],
     "scopes_supported": ["read", "draft", "schedule"],
     "bearer_methods_supported": ["header"]
   }
   ```
2. **`GET /.well-known/oauth-authorization-server`** (RFC 8414):
   ```json
   {
     "issuer": "<API_PUBLIC_URL>",
     "authorization_endpoint": "<API_PUBLIC_URL>/oauth/authorize",
     "token_endpoint": "<API_PUBLIC_URL>/oauth/token",
     "registration_endpoint": "<API_PUBLIC_URL>/oauth/register",
     "revocation_endpoint": "<API_PUBLIC_URL>/oauth/revoke",
     "response_types_supported": ["code"],
     "grant_types_supported": ["authorization_code", "refresh_token"],
     "code_challenge_methods_supported": ["S256"],
     "token_endpoint_auth_methods_supported": ["none", "client_secret_post"],
     "scopes_supported": ["read", "draft", "schedule"]
   }
   ```

`API_PUBLIC_URL` resolves from `c.env.API_PUBLIC_URL` falling back to `new URL(c.req.url).origin` (matching `social-accounts.ts`).

### 5.3 Dynamic Client Registration (`POST /oauth/register`, RFC 7591)

- Rate-limited by client IP (`CF-Connecting-IP`) using the existing `apps/api/src/lib/rate-limit.ts` per-isolate limiter (e.g., 20 requests / minute / IP), paired with Cloudflare WAF rate-limiting rules in production (*architect call: matches existing `apps/api` rate-limiting pattern rather than adding a Postgres rate-limit table*).
- Validates JSON body:
  - `redirect_uris`: required non-empty array (max 10 URIs). Each URI must parse cleanly, have no `#fragment`, and be either:
    - `https:` with a valid non-IP hostname (or explicit public domain), OR
    - `http:` with hostname `localhost`, `127.0.0.1`, or `[::1]` (RFC 8252 loopback).
  - `client_name`: optional string (trimmed, 1–120 chars; defaults to `"MCP Client"`).
  - `token_endpoint_auth_method`: `"none"` (default) or `"client_secret_post"`.
  - `grant_types`: optional array; if present must be a non-empty subset of `["authorization_code", "refresh_token"]` (default `["authorization_code", "refresh_token"]`).
  - `response_types`: optional array; if present must be `["code"]`.
  - `scope`: optional space-delimited string; any listed scopes must be in `["read", "draft", "schedule"]`.
- Generates `client_id` (`mcpc_...`). If `token_endpoint_auth_method === "client_secret_post"`, generates `client_secret` and stores its SHA-256 hash.
- Sets `unused_expires_at = now() + 7 days` (cleared to `NULL` once a grant is created for the client; expired unused clients are rejected and eligible for cleanup).
- Returns HTTP `201` with standard RFC 7591 JSON.

### 5.4 Authorization & Consent Flow

1. **`GET /oauth/authorize`** (`apps/api`):
   - Validates query parameters:
     - `response_type === 'code'`
     - `client_id` exists and is not expired (`unused_expires_at IS NULL OR unused_expires_at > now()`)
     - `redirect_uri` is an **exact string match** in `client.redirect_uris` (if invalid `client_id` or `redirect_uri`, render/return a `400` error directly—never redirect to an unverified `redirect_uri`)
     - `code_challenge` is non-empty base64url (43–128 chars) and `code_challenge_method === 'S256'`
     - `state` is present (non-empty string)
     - `scope`: optional space-delimited list; each scope must be in `['read', 'draft', 'schedule']` (defaults to `'read'` if omitted)
     - `resource`: optional; if present, must equal `<API_PUBLIC_URL>/v1/mcp`
   - Packs validated parameters into an encrypted/signed state token (`oauth_auth_req`, 15-min TTL) using `TOKEN_ENCRYPTION_KEY` (reusing the AES-GCM pattern from `apps/api/src/lib/oauth-state.ts`).
   - Redirects (`302`) to `${FRONTEND_APP_URL}/oauth/authorize?req=<token>`.

2. **Consent UI (`apps/app` `/oauth/authorize`)**:
   - Implemented as a route in `apps/app/src/app.tsx` (`<ProtectedRoute path="/oauth/authorize" component={OAuthAuthorize} />`, ensuring `ProtectedRoute` preserves the full path + query string across `/signin?redirect=...` if the user is not yet logged in).
   - Calls `GET /v1/oauth/authorize-context?req=<token>` (authenticated via Supabase JWT `authMiddleware`):
     - Decrypts/verifies `req` (rejects expired/tampered requests).
     - Loads `client_name`, requested `scopes`, and the user's workspaces where `workspace_members.status = 'active'` and `role IN ('owner', 'admin')`.
   - Displays:
     - Client name (`"<client_name> wants to access Postinger"`).
     - Workspace selector (only workspaces where user is `owner` or `admin`; if none, shows an informative message and only allows Cancel/Deny).
     - Scope checkboxes (`read`, `draft`, `schedule`), pre-checked from requested scopes (at least one required to Approve).
     - **Approve** and **Deny** buttons.
   - On **Approve**, calls `POST /v1/oauth/consent` (with Supabase JWT):
     - Re-verifies `req` token, `workspaceId` membership (`active` + `owner`/`admin`), and normalized `scopes`.
     - Inserts `mcp_oauth_codes` row (`code_hash`, `client_id`, `user_id`, `workspace_id`, `scopes`, `redirect_uri`, `code_challenge`, `resource`, `expires_at = now() + 10 min`).
     - Clears `unused_expires_at` on `mcp_oauth_clients`.
     - Records audit log (`oauth.authorize` via `recordWorkspaceAudit`).
     - Returns `{ redirectTo }` (`<redirect_uri>?code=<raw_code>&state=<state>`), and the browser navigates to `redirectTo`.
   - On **Deny**, calls `POST /v1/oauth/consent` with `decision: 'deny'` (or constructs the verified error redirect server-side) and navigates to `<redirect_uri>?error=access_denied&state=<state>`.

### 5.5 Token Exchange, Refresh Rotation, and Revocation

1. **`POST /oauth/token`** (`apps/api`):
   - Parses `application/x-www-form-urlencoded` (or `application/json`). Sets `Cache-Control: no-store` and `Pragma: no-cache`.
   - Authenticates client: looks up `client_id`. If `token_endpoint_auth_method === 'client_secret_post'`, verifies `client_secret` hash in constant time.
   - **`grant_type=authorization_code`:**
     - Requires `code`, `redirect_uri`, `code_verifier`.
     - Atomically consumes `mcp_oauth_codes`: `UPDATE mcp_oauth_codes SET used_at = now() WHERE code_hash = $hash AND used_at IS NULL AND expires_at > now() RETURNING *`.
     - If no row updated: if a row exists with `used_at IS NOT NULL`, return `400 invalid_grant` (and revoke any grant linked to that code if tracked).
     - Verify `client_id` and `redirect_uri` exact-match the code row, and if `resource` is sent, verify it matches `code.resource`.
     - Verify PKCE: `base64url(sha256(code_verifier)) === code.code_challenge`.
     - Verify user is still active `owner`/`admin` of `code.workspace_id`.
     - Create `mcp_oauth_grants` row and `mcp_oauth_tokens` row (`access_token` 1h TTL, `refresh_token` 30d TTL).
     - Return `{ access_token, token_type: "Bearer", expires_in: 3600, refresh_token, scope: scopes.join(" ") }`.
   - **`grant_type=refresh_token`:**
     - Requires `refresh_token`.
     - Looks up `mcp_oauth_tokens` by `refresh_token_hash` joined with `mcp_oauth_grants`.
     - **Reuse detection:** If `rotated_at IS NOT NULL` or `revoked_at IS NOT NULL`, immediately revoke the entire `mcp_oauth_grants` row and all its tokens (`revoked_at = now()`), and return `400 invalid_grant`.
     - Verify `grant.client_id === client_id`, `grant.revoked_at IS NULL`, `refresh_expires_at > now()`, and user is still active `owner`/`admin` of `grant.workspace_id`.
     - Atomically mark current token row `rotated_at = now()` (`WHERE id = $id AND rotated_at IS NULL AND revoked_at IS NULL`), insert new `mcp_oauth_tokens` row with fresh `access_token` (1h) and `refresh_token` (30d).
     - Return new token response.

2. **`POST /oauth/revoke`** (RFC 7009):
   - Accepts `token` (and optional `client_id` / `client_secret`).
   - Looks up `mcp_oauth_tokens` by `access_token_hash` or `refresh_token_hash`. If found (and `client_id` matches if client is confidential), revokes the parent `mcp_oauth_grants` row and all its tokens.
   - Always returns `200 OK` per RFC 7009 (even for unknown tokens) to avoid token-oracle leakage.

### 5.6 Workspace Dashboard Management

- `GET /v1/workspaces/:id/oauth-grants` (`authMiddleware`, `owner`/`admin` only): lists active/revoked OAuth grants (`id`, `client_name`, `scopes`, `created_by`, `last_used_at`, `revoked_at`, `created_at`).
- `POST /v1/workspaces/:id/oauth-grants/:grantId/revoke` (`authMiddleware`, `owner`/`admin` only): sets `revoked_at = now()` on the grant and its active tokens, and records workspace audit (`oauth.revoke`).
- `apps/app/src/pages/Settings.tsx`: adds a "Connected MCP Apps (OAuth)" section alongside the existing Agent Tokens section.

### 5.7 Database Schema (`packages/db`)

New forward-only migration (e.g. `0014_mcp_oauth.sql`):
- `mcp_oauth_clients`: `id uuid PK`, `client_id text UNIQUE NOT NULL`, `client_secret_hash text`, `client_name text NOT NULL`, `redirect_uris text[] NOT NULL`, `token_endpoint_auth_method text NOT NULL`, `grant_types text[] NOT NULL`, `response_types text[] NOT NULL`, `scope text`, `unused_expires_at timestamptz`, `created_at timestamptz NOT NULL DEFAULT now()`.
- `mcp_oauth_codes`: `id uuid PK`, `code_hash text UNIQUE NOT NULL`, `client_id text NOT NULL REFERENCES mcp_oauth_clients(client_id) ON DELETE CASCADE`, `user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`, `workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE`, `scopes text[] NOT NULL`, `redirect_uri text NOT NULL`, `code_challenge text NOT NULL`, `resource text`, `expires_at timestamptz NOT NULL`, `used_at timestamptz`, `created_at timestamptz NOT NULL DEFAULT now()`.
- `mcp_oauth_grants`: `id uuid PK`, `client_id text NOT NULL REFERENCES mcp_oauth_clients(client_id) ON DELETE CASCADE`, `user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`, `workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE`, `scopes text[] NOT NULL`, `last_used_at timestamptz`, `revoked_at timestamptz`, `created_at timestamptz NOT NULL DEFAULT now()`.
- `mcp_oauth_tokens`: `id uuid PK`, `grant_id uuid NOT NULL REFERENCES mcp_oauth_grants(id) ON DELETE CASCADE`, `access_token_hash text UNIQUE NOT NULL`, `refresh_token_hash text UNIQUE NOT NULL`, `access_expires_at timestamptz NOT NULL`, `refresh_expires_at timestamptz NOT NULL`, `rotated_at timestamptz`, `revoked_at timestamptz`, `created_at timestamptz NOT NULL DEFAULT now()`.
- Indexes on `mcp_oauth_clients(unused_expires_at)`, `mcp_oauth_codes(expires_at)`, `mcp_oauth_grants(workspace_id, revoked_at)`, `mcp_oauth_tokens(grant_id)`.
- `workspace_audit_logs`: add nullable `oauth_grant_id uuid REFERENCES public.mcp_oauth_grants(id) ON DELETE SET NULL` (plus index on `oauth_grant_id`) and update `recordWorkspaceAudit` to set `token_id` when `authType === 'static'` and `oauth_grant_id` when `authType === 'oauth'` (*architect call: preserves existing `token_id` FK integrity without dropping constraints or silently failing*).
- RLS enabled on all four tables with no permissive anon/user policies (all OAuth server and dashboard operations execute via `supabaseAdmin` after explicit server-side auth & workspace-role checks, matching `workspace_agent_tokens`).

---

## 6. Verification Scope

- Unit & integration tests in `apps/api`:
  - Discovery metadata responses & `401 WWW-Authenticate` header on `/v1/mcp`.
  - DCR validation (valid `https` & loopback `http`, rejection of `http` non-loopback, fragments, bad schemes, rate limiting).
  - `/oauth/authorize` parameter validation & encrypted request token verification.
  - Consent authorization: `owner`/`admin` allowed, `member`/non-member rejected (`403`).
  - `/oauth/token`: PKCE `S256` success & mismatch, single-use code replay rejection, refresh token rotation, refresh token reuse revocation of entire grant family.
  - `/v1/mcp` accepting both `pst_oa_...` OAuth tokens and legacy `pst_...` static tokens, and rejecting revoked/expired/demoted-member grants.
  - `/oauth/revoke` and workspace dashboard grant listing/revocation.
- Migration validation (`bun run validate:migrations`), typecheck (`bun run typecheck`), and workspace builds (`bun run build`).

---

## 7. Left to the Builder

- Exact migration sequence number (`0014_...` or next available).
- Exact UI layout/copy in `apps/app/src/pages/OAuthAuthorize.tsx` and `Settings.tsx` following existing app styles.
- Specific rate-limit window/count tuning for `/oauth/register` and `/oauth/token`.
- Opportunistic cleanup query vs. scheduled cleanup for expired `mcp_oauth_codes` and `unused_expires_at` clients.
