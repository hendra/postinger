# Jadwaloka Security & Auth Controls

## Authentication & Authorization
- **User API auth (`apps/api/src/middleware/auth.ts`)**:
  - `authMiddleware` extracts `Authorization: Bearer <jwt>`, verifies it via `supabaseAdmin.auth.getUser(jwt)`, reads `profiles.role`, and attaches `user`, `supabaseAdmin` (service role), and `supabaseUser` (user-JWT-scoped client enforcing RLS). Sets `Cache-Control: private, no-store`.
  - `adminMiddleware` requires `user.role === 'admin'` (`403` otherwise).
  - `apps/admin` additionally checks `profiles.role === 'admin'` client-side in `ProtectedRoute.tsx` before rendering the dashboard; all admin API endpoints enforce `authMiddleware` + `adminMiddleware` server-side.
- **Workspace context (`apps/api/src/lib/workspace.ts`)**:
  - `workspaceMiddleware` resolves the active workspace from `x-workspace-id` header (verifying `workspace_members` active membership), falling back to `profiles.active_workspace_id` or the user's personal workspace. Rejects non-members with `403`.
  - `requireWorkspaceRole(allowed)` enforces `owner | admin | member` checks on privileged workspace actions.
- **MCP Agent Token auth (`apps/api/src/middleware/agent-token-auth.ts` & `apps/api/src/lib/agent-tokens.ts`)**:
  - Tokens use prefix `pst_` + 32 random bytes base64url-encoded; only `token_prefix` and SHA-256 `token_hash` are stored in `workspace_agent_tokens`.
  - Middleware rejects revoked (`revoked_at`), expired (`expires_at <= now`), malformed, or unknown tokens, and verifies the token creator (`created_by`) still has an active `workspace_members` row.
  - Tool calls check `requireScope(scopes, def.requiredScope)` and write outcomes to `workspace_audit_logs` via `recordWorkspaceAudit` (without raw tokens or credentials).

## Row Level Security (RLS) & Column Grants
- All public tables have RLS enabled.
- `profiles`: `authenticated` users can only `SELECT` their own row and `UPDATE` only `(full_name, updated_at, timezone)` via column-level `GRANT UPDATE`. Role/workspace escalation via `profiles` is blocked.
- `social_accounts`: `authenticated` has column-level `SELECT` excluding `encrypted_access_token` and `encrypted_refresh_token` (revoked from `anon`, `authenticated`). Only `service_role` reads/writes token columns.
- `email_logs`, `newsletter_subscribers`, `account_daily_publish_usage`, and publishing RPCs (`claim_due_targets`, `finalize_post`, `reserve_daily_publish_slot`, etc.): Restricted to `service_role`.
- **Caveat in `0012_workspaces_and_mcp_tokens.sql`**: Comment notes `workspace_agent_tokens` does not have a column-level revoke on `token_hash`; API routes explicitly select non-hash columns (`id, name, token_prefix, scopes, ...`).

## OAuth & Token Cryptography
- **Token encryption (`apps/api/src/lib/crypto.ts`)**: AES-256-GCM with random 96-bit IV per encryption, formatted as `v1:<base64_iv>:<base64_cipher>`. Uses 64-hex-char `TOKEN_ENCRYPTION_KEY` directly or SHA-256 of the secret.
- **OAuth state (`apps/api/src/lib/oauth-state.ts`)**: Encrypted with `encryptToken` (AES-256-GCM) and base64url-encoded, containing `{ purpose: 'oauth_state', userId, workspaceId, platform, exp, nonce, codeVerifier? }` with a 10-minute TTL (`OAUTH_STATE_TTL_MS`). `decodeOAuthState` returns `null` on tampered, expired, or wrong-purpose state without throwing.
- **PKCE**: TikTok uses S256 PKCE (`generateCodeVerifier`, `codeChallengeS256`).
- **Provider error handling (`apps/api/src/lib/oauth.ts`)**: Provider payloads are inspected only to classify (`oauth_invalid_grant`, `oauth_exchange_failed`, `oauth_refresh_failed`) and never attached to `OAuthProviderError` or forwarded to clients.

## Media Upload & Webhook Security
- **Presigned uploads (`apps/api/src/routes/uploads.ts`)**: Validates MIME type and byte size server-side (`PresignUploadSchema`), enforces pending upload quota (`5`), sanitizes filenames, and cleans up the `media_assets` row if Tigris presigning fails.
- **Post creation (`apps/api/src/routes/posts.ts`)**: Verifies media ownership (`workspace_id`), `status = 'pending'`, platform/media compatibility, and object existence in Tigris (`headTigrisObject` with ranged `GET` fallback) before atomically attaching (`status = 'attached'`, `attached_post_id`).
- **Internal signup webhook (`apps/api/src/routes/internal-notifications.ts`)**: Authenticates via `x-signup-webhook-secret` (or `Authorization: Bearer`) using a constant-time-style XOR comparison against `SUPABASE_SIGNUP_WEBHOOK_SECRET` (returns `503` if unconfigured).
- **Slack redaction (`apps/api/src/lib/slack.ts`)**: `sanitizeErrorForSlack` redacts `Bearer ...`, `xox*-...`, and `sk_/rk_/pk_...` patterns and truncates messages to 300 chars; request bodies/cookies/headers are never sent.

## Cross-Origin & Rate Limiting
- **Open-redirect protection (`apps/app/src/lib/auth-gate.ts`)**: `SignOut.tsx` validates `?next=` against `websiteOrigins(PUBLIC_SITE_URL)` + `window.location.origin` via `sanitizeNextUrl`.
- **Rate limiting (`apps/api/src/lib/rate-limit.ts` & `apps/api/src/middleware/rate-limit.ts`)**: Best-effort in-memory per-isolate rate limiter (`userRateLimit`) applied to `/v1/uploads/presign`, `/v1/posts` (`POST`), `/v1/social-accounts/connect/:platform`, `/v1/templates` (`POST`/`PATCH`), `/v1/ai/caption`, `/v1/bulk/*`, `/v1/media` (`DELETE`), and `/v1/admin/*`. Cross-isolate enforcement relies on Cloudflare WAF rules (not configured in repo).
- **Secrets**: `.dev.vars` (API local secrets) is gitignored; frontend `.env.*` files contain only `PUBLIC_*` variables.
