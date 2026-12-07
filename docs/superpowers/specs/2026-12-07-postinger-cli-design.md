# Postinger CLI (`postinger`) Design Document

**Date:** 2026-12-07
**Status:** Draft (Pending Builder Check & Human Approval)
**Author:** Antigravity (Architect / Planner)

---

## 1. Intent & Why

Postinger already exposes a workspace-scoped REST API at `/v1/api` (`apps/api/src/routes/api-v1.ts`) and an OAuth 2.1 PKCE server (`/oauth/*`). However, customers who prefer terminal workflows, scripting, or CI/CD automation have no official command-line client.

This project introduces `postinger` (`apps/cli`), a Buffer-style customer-facing CLI built with Bun. It lets customers authenticate from their browser (OAuth 2.1 PKCE) or with a workspace API key, inspect their active workspace and connected social accounts, upload media, manage drafts/scheduled/published posts, and view account statistics and top-performing posts.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- **Customer-ready installation:** Ship as `@postinger/cli` (`bunx` / `npm`) and as compiled standalone native binaries (`bun build --compile`) so customers do not need Bun installed.
- **Dual authentication:** Support both browser-based OAuth 2.1 PKCE login (with automatic refresh token rotation) and static workspace API keys (`pst_...`), plus `POSTINGER_API_KEY` environment variable override.
- **Complete `/v1/api` coverage for the five core domains:** `whoami`, `accounts`, `media`, `posts`, and `analytics`.
- **Great human + script ergonomics:** Clean, scannable tables/summaries by default, `--json` flag on every command for machine/script consumption, and meaningful exit codes.
- **Zero schema drift:** Reuse `@postinger/shared` Zod schemas and platform constants (`PLATFORM_RULES`, `RestCreatePostSchema`, `RestUpdatePostSchema`, `PresignUploadSchema`, `AnalyticsRangeSchema`).

### Non-Goals
- Interactive TUI (full-screen curses/ratatui-style dashboard). Commands are standard POSIX-style subcommands.
- Multi-account/multi-workspace simultaneous fan-out in one command (each token/key is scoped to a single workspace; switching workspaces means logging in or using another profile/API key).
- Admin-only endpoints (`/v1/admin/*`) or internal dashboard-only routes (`/v1/posts`, `/v1/workspaces`, `/v1/bulk`, `/v1/ai`, `/v1/templates`). The CLI is strictly a `/v1/api` REST client.
- Replacing the web dashboard's OAuth social-account connection flow (connecting a new Instagram/YouTube/TikTok account still happens in the web app).

### Anti-Goals
- **Never** store tokens in world-readable files or print raw tokens/secrets in logs or `whoami` output.
- **Never** duplicate backend validation rules or invent custom error envelopes—surface `/v1/api` RFC 9457 `application/problem+json` errors cleanly.
- **Never** require customers to install Bun or Node to run the distributed binary.

---

## 3. Constraints

1. **Runtime & Monorepo:** Must live in the Bun/Turbo monorepo (`apps/cli`), follow TypeScript conventions (2-space indent, semicolons, single quotes), and pass `turbo run typecheck`, `turbo run test`, and `turbo run build`.
2. **Backend Auth Contract (`apps/api/src/middleware/agent-token-auth.ts`):**
   - `/v1/api/*` accepts `Authorization: Bearer <token>` where `<token>` is either a static workspace API key (`pst_...`, excluding `pst_oa_`/`pst_or_`/`pst_oc_`) or an OAuth 2.1 access token (`pst_oa_...`).
   - OAuth 2.1 tokens expire and must be refreshed via `POST /oauth/token` (`grant_type=refresh_token`). Note that OAuth grants require `owner` or `admin` workspace membership.
3. **OAuth 2.1 PKCE Contract (`apps/api/src/routes/oauth.ts`):**
   - Supports Dynamic Client Registration (`POST /oauth/register`) with `token_endpoint_auth_method: "none"`, `grant_types: ["authorization_code", "refresh_token"]`, `response_types: ["code"]`, and `redirect_uris` on `http://127.0.0.1:<port>/callback` (or `localhost`).
   - Requires `S256` PKCE (`code_challenge`, `code_challenge_method=S256`).
   - `POST /oauth/revoke` revokes tokens on logout.
4. **API Gap:** `/v1/api` currently lacks a `whoami` endpoint. A small `GET /v1/api/whoami` route must be added to `apps/api/src/routes/api-v1.ts` (scoped with `requireAgentScope('read')`).
5. **Security:** Config/credentials file must be written with `0600` permissions (directory `0700`) under XDG config (`$XDG_CONFIG_HOME/postinger/credentials.json` or `~/.config/postinger/credentials.json`, `%APPDATA%\postinger\credentials.json` on Windows).

---

## 4. Approaches Considered

### Approach 1: Monorepo `apps/cli` reusing `@postinger/shared` + standalone binaries & `npm`/`bunx` *(Selected)*
- **Design:** Create `apps/cli` in the workspace importing `@postinger/shared`. Use Bun's native `fetch`, `Bun.file`, and `Bun.serve` (for the ephemeral `127.0.0.1` OAuth callback). Compile standalone binaries via `bun build --compile` for macOS/Linux/Windows alongside `npm`/`bunx` distribution. Add `GET /v1/api/whoami` to `apps/api/src/routes/api-v1.ts`.
- **Trade-offs:** Requires bundling `@postinger/shared` and a cross-compile release step, in exchange for zero-runtime customer installation and zero schema drift.

### Approach 2: Monorepo `apps/cli` as a Bun-only package (no compiled binaries)
- **Design:** Same architecture as Approach 1, distributed solely via `bun install -g` / `bunx`.
- **Trade-offs:** Simpler release pipeline, but forces every customer to install Bun first. Rejected because it creates unnecessary friction for external customers.

### Approach 3: Decoupled REST client without `@postinger/shared`
- **Design:** Standalone TypeScript CLI with duplicated request/response types and platform rules.
- **Trade-offs:** Easy to extract into a separate repo, but duplicates validation and platform limits already maintained in `packages/shared`. Rejected due to drift risk.

---

## 5. Architecture & Detailed Design

### 5.1 Workspace Layout
- `apps/cli/package.json` (`@postinger/cli`, `bin: { "postinger": "./dist/index.js" }` or `./src/index.ts` for Bun, workspace dep `@postinger/shared`).
- `apps/cli/src/index.ts` — CLI entrypoint, global flags (`--json`, `--api-url`, `--profile`, `--help`, `--version`), command dispatch.
- `apps/cli/src/config.ts` — XDG config/credentials persistence (`0700` dir, `0600` file), profile resolution, env var overrides (`POSTINGER_API_KEY`, `POSTINGER_API_URL`, `POSTINGER_PROFILE`).
- `apps/cli/src/client.ts` — Typed REST client over `fetch` targeting `/v1/api/*`:
  - Injects `Authorization: Bearer <token>`.
  - Automatically refreshes expired (or `401` on OAuth) access tokens using `refresh_token` via `POST /oauth/token`, persists rotated tokens, and retries the request once.
  - Parses RFC 9457 `application/problem+json` errors and rate-limit headers (`Retry-After`, `X-RateLimit-*`).
  - Generates `Idempotency-Key` (UUID v4) on mutating `POST` requests where appropriate.
- `apps/cli/src/auth/oauth.ts` — Dynamic Client Registration (`POST /oauth/register` cached per `apiUrl` or per login), PKCE `S256` verifier/challenge generation, ephemeral `Bun.serve` on `127.0.0.1:0` for `/callback`, browser open (`xdg-open` / `open` / `cmd /c start`) with fallback URL print, and token exchange/revocation.
- `apps/cli/src/commands/` — One module per command group: `auth.ts`, `whoami.ts`, `accounts.ts`, `media.ts`, `posts.ts`, `analytics.ts`.
- `apps/cli/src/output.ts` — Table/summary formatter (human default) and `--json` printer, plus masked token display (`pst_...abcd`).

### 5.2 Backend Addition (`apps/api/src/routes/api-v1.ts`)
Add `GET /v1/api/whoami` protected by `agentTokenAuthMiddleware` + `requireAgentScope('read')`:
- Reads `c.get('workspace')`, `c.get('user')`, and `c.get('agentToken')`.
- Optionally queries `workspace_agent_tokens.name` (when `authType === 'static'`) or `mcp_oauth_clients.client_name` via `mcp_oauth_grants` (when `authType === 'oauth'`) for display label.
- Returns `200`:
  ```json
  {
    "workspace": { "id": "...", "name": "...", "role": "owner" },
    "user": { "id": "...", "email": "..." },
    "auth": {
      "type": "oauth" | "static",
      "tokenId": "...",
      "label": "Postinger CLI",
      "scopes": ["read", "draft", "schedule", "publish"]
    }
  }
  ```

### 5.3 Authentication & Profiles
- **Default API base URL:** `https://api.postinger.id` (overridable via `--api-url`, `POSTINGER_API_URL`, or saved per profile for local dev like `http://localhost:8789`).
- **Resolution precedence:**
  1. `POSTINGER_API_KEY` env var (stateless override; `authType: static`).
  2. Active profile (from `--profile <name>`, `POSTINGER_PROFILE`, or `default_profile` in `credentials.json`).
- **Commands:**
  - `postinger auth login` — Interactive or flag-driven:
    - Default (no `--api-key`): Browser OAuth 2.1 PKCE flow. Registers client (or reuses cached `client_id` for `apiUrl`), starts `127.0.0.1` callback server, opens browser to `/oauth/authorize` requesting scopes `read draft schedule publish`, exchanges code for tokens, calls `GET /v1/api/whoami` to verify, and saves profile.
    - `--api-key <key>` (or `--api-key -` / prompt): Validates key format (`pst_...`), calls `GET /v1/api/whoami` to verify workspace & scopes, and saves profile.
  - `postinger auth status` — Shows active profile, auth method, masked token, token expiry (if OAuth), and `apiUrl` without making a network call (or use `whoami` for live check).
  - `postinger auth logout` — Revokes OAuth token via `POST /oauth/revoke` (if OAuth) and removes the profile from `credentials.json`.

### 5.4 Command Tree

1. **`whoami`**
   - `postinger whoami` — Calls `GET /v1/api/whoami`. Displays workspace name & ID, authenticated user email, auth type (`oauth` / `api-key`), key/client label, masked token prefix/suffix if local, and granted scopes.

2. **`accounts`**
   - `postinger accounts list [--platform <p>] [--status <s>] [--limit <n>] [--cursor <c>]` — Calls `GET /v1/api/accounts`. Lists connected social accounts (`id`, `platform`, `username`/`displayName`, `status`).

3. **`media`**
   - `postinger media list [--status pending|attached] [--limit <n>] [--cursor <c>]` — Calls `GET /v1/api/media` *(aligned with existing `/v1/api/media` query contract — no `--type` filter)*.
   - `postinger media get <id>` — Calls `GET /v1/api/media/:id`.
   - `postinger media upload <file-path>` — Inspects file via `Bun.file` (determines filename, size, MIME type), calls `POST /v1/api/media/uploads` (`PresignUploadSchema`) to get `{ asset, uploadUrl, publicUrl }`, `PUT`s the file bytes directly to `uploadUrl` with `Content-Type`, and outputs the created `asset.id` and `publicUrl` ready to pass to `posts create --media <id>`.
   - `postinger media delete <id> [--yes]` — Calls `DELETE /v1/api/media/:id`.

4. **`posts`**
   - `postinger posts list [--status <status>] [--limit <n>] [--cursor <c>]` — Calls `GET /v1/api/posts`. Supports filtering drafts, scheduled, published, failed, etc.
   - `postinger posts get <id>` — Calls `GET /v1/api/posts/:id`.
   - `postinger posts create --account <accountId>... (--caption <text> | --caption-file <path>) [--media <mediaId>] [--schedule <iso8601> | --now | --draft] [--platform-options <json|@file>] [--youtube-title <t>] [--tiktok-privacy <level>] [--tiktok-music-consent] [--pinterest-board <id>] [--pinterest-link <url>]` — Maps to `POST /v1/api/posts` (`RestCreatePostSchema`), merging any shorthand platform flags into `platformOptions` and validating locally with `@postinger/shared` before sending.
   - `postinger posts update <id> [--caption <text>] [--schedule <iso8601>]` — Maps to `PATCH /v1/api/posts/:id` (`RestUpdatePostSchema`, which only supports `caption` and `scheduledAt`).
   - `postinger posts publish <id>` — Maps to `POST /v1/api/posts/:id/publish`.
   - `postinger posts delete <id> [--yes]` — Maps to `DELETE /v1/api/posts/:id` (cancels/deletes draft or scheduled post).

5. **`analytics`**
   - `postinger analytics overview [--range 7d|30d|90d] [--platform <p>] [--account <id>]` — Calls `GET /v1/api/analytics/overview`. Displays workspace totals (published posts, views, impressions, reach, likes, comments, shares, saves), platform breakdown, and **best posts (`topPosts`)**.
   - `postinger analytics posts [--range 7d|30d|90d] [--platform <p>] [--account <id>] [--limit <n>] [--cursor <c>]` — Calls `GET /v1/api/analytics/posts`. Lists per-post metrics.
   - `postinger analytics sync` — Calls `POST /v1/api/analytics/sync` (requires `publish` scope) to trigger an on-demand analytics refresh.

### 5.5 Error Handling & Output
- **Human mode (default):** Concise tables/key-value blocks to `stdout`; progress spinners/status and formatted errors to `stderr`.
- **JSON mode (`--json`):** Raw API JSON payload to `stdout`; structured error JSON to `stderr`.
- **Exit codes:** `0` success, `1` API/runtime error, `2` CLI usage/validation error, `3` authentication/authorization error (`401`/`403`).

### 5.6 Build & Distribution
- `bun run build` in `apps/cli` produces a Bun-targeted bundle (`dist/index.js` with `#!/usr/bin/env bun`) for `bunx` / `bun install -g` users.
- `bun run build:binaries` produces standalone native executables via `bun build --compile` for `linux-x64`, `linux-arm64`, `darwin-arm64`, `darwin-x64`, and `windows-x64` so customers without Bun installed can run `postinger` directly.

---

## 6. Left to the Builder

- Choice of lightweight argument parser (e.g., `node:util` `parseArgs` vs `citty`/`commander`) — keep dependencies minimal so binary size stays small.
- Exact ASCII table formatting and column widths for terminal output.
- Unit tests for config/credentials permissions, OAuth PKCE + token refresh retry logic, `media upload` two-step presign+PUT flow, and command argument validation (using mocked `fetch`), plus API route tests for `GET /v1/api/whoami` in `apps/api`.
