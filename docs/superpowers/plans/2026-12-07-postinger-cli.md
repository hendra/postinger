# Postinger CLI (`postinger`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `apps/cli` (`@postinger/cli`), a Buffer-style customer CLI REST client in Bun for Postinger's `/v1/api` and OAuth 2.1 PKCE endpoints, plus `GET /v1/api/whoami` in `apps/api`.

**Architecture:** `apps/cli` lives in the Bun/Turbo monorepo and imports `@postinger/shared` schemas and platform constants directly to prevent drift. It persists profiles with `0600` permissions in XDG config, authenticates via browser OAuth 2.1 PKCE (`Bun.serve` on `127.0.0.1:0`) or static API keys (`pst_...`), wraps `/v1/api/*` with automatic OAuth token refresh and RFC 9457 error handling, and compiles both to a Bun JS bundle (`dist/index.js`) and standalone native binaries (`bun build --compile`).

**Tech Stack:** Bun (`1.4+`), TypeScript (`strict`), Zod (`@postinger/shared`), Hono (`apps/api`), `bun:test`.

**Spec:** [2026-12-07-postinger-cli-design.md](file:///home/hendra/Documents/projects/personal/postinger/docs/superpowers/specs/2026-12-07-postinger-cli-design.md)

## Global Constraints

- TypeScript style: 2-space indentation, semicolons, single quotes, `strict: true`.
- Workspace package name: `@postinger/cli` in `apps/cli`, binary name `postinger`.
- Runtime target for JS bundle: Bun (`#!/usr/bin/env bun`), using `Bun.file` and `Bun.serve`; non-Bun users use `bun build --compile` binaries.
- Credentials file permissions: `0700` for config directory, `0600` for `credentials.json`; never log or print raw tokens.
- Exit codes: `0` success, `1` API/runtime error, `2` CLI usage/validation error, `3` authentication/authorization error (`401`/`403`).
- Global flags on every command: `--json`, `--api-url <url>`, `--profile <name>`, `--help`, `--version`.
- Env overrides: `POSTINGER_API_KEY`, `POSTINGER_API_URL`, `POSTINGER_PROFILE`.
- Default API URL: `https://api.postinger.id`.
- Only backend addition allowed: `GET /v1/api/whoami` in `apps/api/src/routes/api-v1.ts`.

## Review Focus

- Expired OAuth access token triggers `POST /oauth/token` (`grant_type=refresh_token`), updates `credentials.json` (`0600`), and retries once; failed refresh exits with code `3` (Task 3).
- `POSTINGER_API_KEY` overrides saved profiles without modifying `credentials.json`, and `whoami`/`auth status` mask raw tokens (Task 2, Task 4).
- `media upload <path>` validates file existence/non-empty size before presigning, and surfaces `PUT` upload failure with exit code `1` (Task 5).
- `posts create` validates `RestCreatePostSchema` (including required `platformOptions` for YouTube/TikTok/Pinterest) locally and exits with code `2` before sending invalid requests (Task 6).
- OAuth callback rejects mismatched `state` or `error` query params and always closes the ephemeral `Bun.serve` listener (Task 4).

---

### Task 1: Add `GET /v1/api/whoami` Endpoint to `apps/api`

**Files:**
- Modify: `apps/api/src/routes/api-v1.ts:351-370`
- Test: `apps/api/src/routes/api-v1.test.ts`

**Interfaces:**
- Consumes: `agentTokenAuthMiddleware`, `requireAgentScope('read')`, `c.get('workspace')`, `c.get('user')`, `c.get('agentToken')`, `c.get('supabaseAdmin')`
- Produces: `GET /v1/api/whoami` returning `200 { workspace: { id, name, role }, user: { id, email }, auth: { type, tokenId, label, scopes } }`

- [ ] **Step 1: Write the failing test in `apps/api/src/routes/api-v1.test.ts`**

Add tests for `GET /v1/api/whoami`:
- Static API key (`type: 'static'`) returns `200` with `workspace`, `user`, and `auth` including `label` from `workspace_agent_tokens.name`.
- OAuth token (`type: 'oauth'`) returns `200` with `auth.type === 'oauth'` and `label` from `mcp_oauth_clients.client_name`.
- Missing token returns `401` RFC 9457 Problem Details; token without `read` scope returns `403`.

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test apps/api/src/routes/api-v1.test.ts -t "whoami"`
Expected: FAIL (404 Not Found from `api-v1` notFound handler).

- [ ] **Step 3: Implement `GET /whoami` in `apps/api/src/routes/api-v1.ts`**

Register `apiV1Routes.get('/whoami', requireAgentScope('read'), async (c) => { ... })`:
- Read `workspace`, `user`, `agentToken` from `c.get(...)`.
- Look up `label: string | null`: if `agentToken.authType === 'static'`, query `workspace_agent_tokens.name` by `id = agentToken.id`; if `'oauth'`, query `mcp_oauth_grants` joined with `mcp_oauth_clients(client_name)` by `id = agentToken.id` (falling back to `null` if lookup fails).
- Return `c.json({ workspace, user: { id: user.id, email: user.email }, auth: { type: agentToken.authType, tokenId: agentToken.id, label, scopes: agentToken.scopes } }, 200)`.

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test apps/api/src/routes/api-v1.test.ts`
Expected: PASS (all `api-v1` tests pass).

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/routes/api-v1.ts apps/api/src/routes/api-v1.test.ts
git commit -m "feat(api): add GET /v1/api/whoami endpoint"
```

---

### Task 2: Scaffold `apps/cli`, Credentials Store, and Output Formatter

**Files:**
- Create: `apps/cli/package.json`
- Create: `apps/cli/tsconfig.json`
- Create: `apps/cli/src/types.ts`
- Create: `apps/cli/src/config.ts`
- Create: `apps/cli/src/output.ts`
- Test: `apps/cli/src/config.test.ts`

**Interfaces:**
- Produces in `apps/cli/src/types.ts`:
  - `EXIT_CODES = { OK: 0, ERROR: 1, USAGE: 2, AUTH: 3 } as const`
  - `CliProfile`, `CredentialsFile`, `ResolvedAuth`, `GlobalOptions`
- Produces in `apps/cli/src/config.ts`:
  - `getConfigPath(env?: Record<string, string | undefined>): string`
  - `loadCredentials(path?: string): Promise<CredentialsFile>`
  - `saveCredentials(data: CredentialsFile, path?: string): Promise<void>`
  - `resolveAuth(opts: GlobalOptions, env?: Record<string, string | undefined>): Promise<ResolvedAuth | null>`
  - `maskToken(token: string): string`
- Produces in `apps/cli/src/output.ts`:
  - `printResult(data: unknown, humanFn: () => void, jsonMode: boolean): void`
  - `printTable(headers: string[], rows: string[][]): void`
  - `printError(err: unknown, jsonMode: boolean): number` (returns exit code)

- [ ] **Step 1: Create `apps/cli/package.json` and `apps/cli/tsconfig.json`**

`apps/cli/package.json`:
- `"name": "@postinger/cli"`, `"version": "0.1.0"`, `"private": true`, `"type": "module"`, `"bin": { "postinger": "./dist/index.js" }`
- `"scripts"`: `"test": "bun test"`, `"typecheck": "tsc --noEmit"`, `"build": "bun build src/index.ts --outdir dist --target bun"`, `"build:binaries": "bun run scripts/build-binaries.ts"`
- `"dependencies"`: `{ "@postinger/shared": "workspace:*" }`
- `"devDependencies"`: `{ "@types/bun": "^1.4.5", "typescript": "^5.6.0" }`

`apps/cli/tsconfig.json` extends `../../tsconfig.base.json`.

- [ ] **Step 2: Write failing tests in `apps/cli/src/config.test.ts`**

Test:
- `getConfigPath` respects `XDG_CONFIG_HOME` and falls back to `~/.config/postinger/credentials.json`.
- `saveCredentials` creates parent dir (`0o700`) and file (`0o600` on POSIX), and `loadCredentials` round-trips profiles.
- `resolveAuth` prioritizes `POSTINGER_API_KEY` env var over saved `default_profile` without writing to disk, and respects `--profile` / `POSTINGER_PROFILE` and `--api-url` / `POSTINGER_API_URL`.
- `maskToken('pst_live_1234567890abcdef')` returns `'pst_live_...cdef'` (never exposes full secret).

- [ ] **Step 3: Run test to verify it fails**

Run: `bun test apps/cli/src/config.test.ts`
Expected: FAIL (modules not found).

- [ ] **Step 4: Implement `apps/cli/src/types.ts`, `apps/cli/src/config.ts`, and `apps/cli/src/output.ts`**

Implement the exact exported functions and types above. Ensure `saveCredentials` uses `mkdir(..., { recursive: true, mode: 0o700 })` and `writeFile(..., { mode: 0o600 })` plus explicit `chmod(..., 0o600)`.

- [ ] **Step 5: Run test to verify it passes**

Run: `bun test apps/cli/src/config.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/cli/package.json apps/cli/tsconfig.json apps/cli/src/types.ts apps/cli/src/config.ts apps/cli/src/output.ts apps/cli/src/config.test.ts
git commit -m "feat(cli): scaffold @postinger/cli config store and output formatter"
```

---

### Task 3: Typed `/v1/api` REST Client with OAuth Refresh & Problem Details

**Files:**
- Create: `apps/cli/src/client.ts`
- Test: `apps/cli/src/client.test.ts`

**Interfaces:**
- Consumes: `ResolvedAuth`, `saveCredentials`, `loadCredentials` from `./config`
- Produces in `apps/cli/src/client.ts`:
  - `CliError` class (`status?: number`, `code: string`, `exitCode: 1 | 2 | 3`, `errors?: Array<{ field?: string; message: string }>`)
  - `PostingerClient` class with `request<T>(method: string, path: string, opts?: { query?: Record<string, string | number | undefined>; body?: unknown; idempotencyKey?: string }): Promise<T>`
  - Convenience methods: `whoami()`, `listAccounts()`, `listMedia()`, `getMedia()`, `presignUpload()`, `deleteMedia()`, `listPosts()`, `getPost()`, `createPost()`, `updatePost()`, `publishPost()`, `deletePost()`, `getAnalyticsOverview()`, `listAnalyticsPosts()`, `syncAnalytics()`.

- [ ] **Step 1: Write failing tests in `apps/cli/src/client.test.ts`**

Using an injectable `fetch` mock:
- Injects `Authorization: Bearer <token>` and `Idempotency-Key` on `POST` requests.
- Parses RFC 9457 `application/problem+json` errors (`400` -> `exitCode: 1`, `401`/`403` -> `exitCode: 3`) and preserves `detail` and `errors`.
- When OAuth token is expired (or API returns `401` on `authType === 'oauth'`), calls `POST /oauth/token` with `grant_type=refresh_token`, persists rotated tokens via `onTokenRefresh`, and retries the original request once.
- When refresh fails (`400`/`401`), throws `CliError` with `exitCode: 3`.
- Does NOT attempt refresh for `authType === 'static'`.

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test apps/cli/src/client.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `apps/cli/src/client.ts`**

Implement `CliError` and `PostingerClient` with injectable `fetchFn` (defaulting to `globalThis.fetch`) and `onTokenRefresh` callback so tests stay fast and hermetic.

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test apps/cli/src/client.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/cli/src/client.ts apps/cli/src/client.test.ts
git commit -m "feat(cli): add typed /v1/api REST client with OAuth refresh"
```

---

### Task 4: OAuth 2.1 PKCE Browser Flow, `auth`, and `whoami` Commands

**Files:**
- Create: `apps/cli/src/auth/oauth.ts`
- Create: `apps/cli/src/commands/auth.ts`
- Create: `apps/cli/src/commands/whoami.ts`
- Test: `apps/cli/src/auth/oauth.test.ts`
- Test: `apps/cli/src/commands/auth.test.ts`

**Interfaces:**
- Consumes: `PostingerClient`, `CliError`, `config.ts`, `output.ts`
- Produces:
  - `generatePkcePair(): Promise<{ verifier: string; challenge: string }>`
  - `loginWithBrowserOAuth(opts: { apiUrl: string; openBrowser?: (url: string) => Promise<void>; timeoutMs?: number }): Promise<OAuthTokenResult>`
  - `revokeOAuthToken(apiUrl: string, token: string): Promise<void>`
  - `runAuthCommand(args: string[], opts: GlobalOptions): Promise<number>`
  - `runWhoamiCommand(args: string[], opts: GlobalOptions): Promise<number>`

- [ ] **Step 1: Write failing tests in `apps/cli/src/auth/oauth.test.ts` and `apps/cli/src/commands/auth.test.ts`**

Test:
- `generatePkcePair()` produces base64url `S256` challenge matching SHA-256 of `verifier`.
- `loginWithBrowserOAuth()` registers client (`POST /oauth/register`), starts `Bun.serve` on `127.0.0.1:0`, receives callback with matching `state` & `code`, exchanges at `POST /oauth/token`, and shuts down server.
- Callback with mismatched `state` or `error=access_denied` rejects and shuts down `Bun.serve`.
- `auth login --api-key <key>` verifies via `GET /v1/api/whoami` and saves profile; `auth status` masks token; `auth logout` calls `/oauth/revoke` for OAuth profiles and removes profile.
- `whoami` prints workspace, user, auth type, label, and scopes (and supports `--json`).

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test apps/cli/src/auth/oauth.test.ts apps/cli/src/commands/auth.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `oauth.ts`, `commands/auth.ts`, and `commands/whoami.ts`**

Include cross-platform browser opener (`open` on darwin, `xdg-open` on linux, `cmd /c start` on win32) that falls back to printing the authorize URL to `stderr` if spawning fails.

- [ ] **Step 4: Run tests to verify they pass**

Run: `bun test apps/cli/src/auth/oauth.test.ts apps/cli/src/commands/auth.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/cli/src/auth/oauth.ts apps/cli/src/commands/auth.ts apps/cli/src/commands/whoami.ts apps/cli/src/auth/oauth.test.ts apps/cli/src/commands/auth.test.ts
git commit -m "feat(cli): add OAuth 2.1 PKCE browser login, auth, and whoami commands"
```

---

### Task 5: `accounts` and `media` Commands

**Files:**
- Create: `apps/cli/src/commands/accounts.ts`
- Create: `apps/cli/src/commands/media.ts`
- Test: `apps/cli/src/commands/media.test.ts`

**Interfaces:**
- Consumes: `PostingerClient`, `PresignUploadSchema` (`@postinger/shared`), `output.ts`
- Produces:
  - `runAccountsCommand(args: string[], opts: GlobalOptions, client?: PostingerClient): Promise<number>`
  - `runMediaCommand(args: string[], opts: GlobalOptions, client?: PostingerClient): Promise<number>`

- [ ] **Step 1: Write failing tests in `apps/cli/src/commands/media.test.ts`**

Test:
- `accounts list --platform instagram --status connected` passes query params and formats table / `--json`.
- `media list --status pending` passes `status=pending` to `GET /v1/api/media`.
- `media upload <path>`:
  - Missing or empty file fails with exit code `2` before any network call.
  - Valid file calls `POST /v1/api/media/uploads` (validated with `PresignUploadSchema`), then `PUT`s file bytes to `uploadUrl` with `Content-Type`, and outputs `asset.id` + `publicUrl`.
  - Non-2xx response from `uploadUrl` `PUT` fails with exit code `1`.
- `media delete <id>` deletes asset via `DELETE /v1/api/media/:id`.

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test apps/cli/src/commands/media.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `apps/cli/src/commands/accounts.ts` and `apps/cli/src/commands/media.ts`**

Use `Bun.file(filePath)` for `media upload` (`file.exists()`, `file.size`, `file.type`).

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test apps/cli/src/commands/media.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/cli/src/commands/accounts.ts apps/cli/src/commands/media.ts apps/cli/src/commands/media.test.ts
git commit -m "feat(cli): add accounts and media commands with presigned upload"
```

---

### Task 6: `posts` and `analytics` Commands

**Files:**
- Create: `apps/cli/src/commands/posts.ts`
- Create: `apps/cli/src/commands/analytics.ts`
- Test: `apps/cli/src/commands/posts.test.ts`
- Test: `apps/cli/src/commands/analytics.test.ts`

**Interfaces:**
- Consumes: `PostingerClient`, `RestCreatePostSchema`, `RestUpdatePostSchema`, `AnalyticsRangeSchema` (`@postinger/shared`), `output.ts`
- Produces:
  - `runPostsCommand(args: string[], opts: GlobalOptions, client?: PostingerClient): Promise<number>`
  - `runAnalyticsCommand(args: string[], opts: GlobalOptions, client?: PostingerClient): Promise<number>`

- [ ] **Step 1: Write failing tests in `posts.test.ts` and `analytics.test.ts`**

Test:
- `posts list --status scheduled` and `posts get <id>`.
- `posts create`:
  - Supports `--account <id>` (repeatable), `--caption` / `--caption-file`, `--media <id>`, `--schedule <iso>` / `--now` / `--draft`.
  - Merges `--platform-options <json|@file>` with shorthand flags (`--youtube-title`, `--tiktok-privacy`, `--tiktok-music-consent`, `--pinterest-board`, `--pinterest-link`).
  - Rejects invalid input locally via `RestCreatePostSchema` (exit code `2`), including missing `youtube.title` / `tiktok` / `pinterest` options if invalid, or invalid UUIDs.
- `posts update <id> --caption "..." --schedule "..."` validates with `RestUpdatePostSchema` and calls `PATCH /v1/api/posts/:id`.
- `posts publish <id>` and `posts delete <id>`.
- `analytics overview --range 30d` displays totals, `byPlatform`, and `topPosts` (best posts).
- `analytics posts --range 7d --platform tiktok` and `analytics sync`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test apps/cli/src/commands/posts.test.ts apps/cli/src/commands/analytics.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `apps/cli/src/commands/posts.ts` and `apps/cli/src/commands/analytics.ts`**

Note on `--draft`: `POST /v1/api/posts` treats omitted `scheduledAt` with `publishNow: false` as a draft (placeholder schedule), so `--draft` simply omits `scheduledAt` and sets `publishNow: false`. Reject mutually exclusive combinations (`--now` + `--schedule`, `--now` + `--draft`) with exit code `2`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `bun test apps/cli/src/commands/posts.test.ts apps/cli/src/commands/analytics.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/cli/src/commands/posts.ts apps/cli/src/commands/analytics.ts apps/cli/src/commands/posts.test.ts apps/cli/src/commands/analytics.test.ts
git commit -m "feat(cli): add posts and analytics commands"
```

---

### Task 7: CLI Entrypoint, Binary Build Script, and Full Verification

**Files:**
- Create: `apps/cli/src/index.ts`
- Create: `apps/cli/scripts/build-binaries.ts`
- Test: `apps/cli/src/index.test.ts`

**Interfaces:**
- Consumes: all command runners from `apps/cli/src/commands/*`
- Produces: executable CLI entrypoint `apps/cli/src/index.ts` (`#!/usr/bin/env bun`), `dist/index.js`, and cross-compile binary build script.

- [ ] **Step 1: Write failing tests in `apps/cli/src/index.test.ts`**

Test:
- `--help` and `--version` exit with `0`.
- Unknown command or missing subcommand exits with `2` and prints usage to `stderr`.
- Global flags (`--json`, `--api-url`, `--profile`) are stripped and forwarded to command handlers regardless of position.

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test apps/cli/src/index.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `apps/cli/src/index.ts` and `apps/cli/scripts/build-binaries.ts`**

- `index.ts` parses global flags, routes `auth`, `whoami`, `accounts`, `media`, `posts`, `analytics`, handles uncaught `CliError` via `printError`, and exits with the returned code.
- `build-binaries.ts` runs `bun build src/index.ts --compile --target=<target> --outfile=dist/bin/postinger-<target>` for `bun-linux-x64`, `bun-linux-arm64`, `bun-darwin-arm64`, `bun-darwin-x64`, `bun-windows-x64`.

- [ ] **Step 4: Run full workspace verification**

Run:
- `bun test apps/cli`
- `bun test apps/api/src/routes/api-v1.test.ts`
- `bun run typecheck`
- `bun run build`

Expected: All tests, typecheck, and builds pass with 0 errors.

- [ ] **Step 5: Commit**

```bash
git add apps/cli/src/index.ts apps/cli/src/index.test.ts apps/cli/scripts/build-binaries.ts
git commit -m "feat(cli): add CLI entrypoint, binary build script, and verification"
```
