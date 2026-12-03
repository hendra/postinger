# Task 3: Social Publishing Design

**Date:** 2026-12-03

**Parent design:** `docs/superpowers/specs/2026-12-03-monorepo-architecture-design.md`

## Intent & Why

Task 3 turns the authenticated API into a working scheduler: users connect YouTube, Instagram, Facebook, and TikTok accounts, compose one post per target platform, and the cron Worker publishes due posts with retries, token refresh, media cleanup, and admin visibility.

The Phase 1 product is a Bahasa Indonesia, free-tier social scheduling SaaS. A user connects at most one account per platform, schedules at most 15 posts per month, uploads one image (≤ 10 MB) or one video (≤ 50 MB), and expects the post to publish even if a platform token expires or an API call fails temporarily.

## Goals

- OAuth connect/callback for `youtube`, `instagram`, `facebook`, and `tiktok`, with encrypted token storage and server-side quota enforcement.
- Correct Meta account selection when one Facebook login exposes several Pages or Instagram accounts.
- Per-target publishing with independent retries, exponential backoff, and stale-lease recovery.
- Platform-specific post options (YouTube title/privacy, TikTok privacy/toggles) without breaking the existing flat post API for Instagram/Facebook.
- Media lifecycle that cannot publish a missing upload and cannot delete media still needed by another post.
- Admin stats, user search, post inspection, manual retry, and email/publish logs.
- Everything stays inside Cloudflare Workers Free, Supabase Free, Brevo Free, and Tigris Free limits.

## Non-Goals (Phase 1)

- LinkedIn, X, Threads, or Pinterest connectors.
- Billing, plans, or paid quotas.
- Social analytics, engagement metrics, or AI captions.
- Per-target captions or per-target media. One caption and at most one media asset per post.
- Provider-side token revocation on disconnect (best-effort local revoke only).
- Multiple active accounts per platform.

## Anti-Goals

- Returning `encrypted_access_token` or `encrypted_refresh_token` to any client.
- Re-publishing targets that already succeeded when a sibling target retries.
- Publishing a post whose media object is missing or still uploading.
- Deleting a Tigris object that another post still references.
- Letting a crashed cron leave a target stuck in `processing` forever.
- Using the user-authenticated edge cache for per-user or admin responses.

## Constraints

- **Workers Free:** 10 ms CPU per request/invocation, 100,000 requests/day, 5 cron triggers, 15-minute wall time per cron invocation. Network I/O does not count as CPU.
- **Supabase Free:** PostgREST + RPC only; no Hyperdrive. Service role is used for cron, token, and admin operations.
- **Tigris Free:** 5 GB storage, 10k Class A + 100k Class B operations/month. Browser uploads go directly to Tigris via presigned PUT.
- **Brevo Free:** 300 transactional emails/day. Only signup/welcome, newsletter, and post-failure emails in Phase 1.
- **YouTube Data API:** default separate bucket of 100 `videos.insert` calls/day (plus 10k units/day for other calls). Public use requires Google OAuth verification and a YouTube API audit.
- **Meta:** app review is required for `instagram_content_publish` and Page publishing in production.
- **TikTok:** app audit is required for public posting; unaudited apps are limited to `SELF_ONLY`. `PULL_FROM_URL` requires the media domain to be verified.
- **Media:** one image (≤ 10 MB) or one video (≤ 50 MB) per post.
- **Language:** all user-facing copy, errors, and emails are Bahasa Indonesia.

## Approaches Considered

1. **Platform options keyed by platform (chosen).** `platformOptions: { youtube?: {...}, tiktok?: {...} }` with the API copying the relevant object onto each target's `platform_options`. Smallest API/composer change and sufficient because Phase 1 allows one account per platform. Per-target options were rejected as unnecessary flexibility for a case the quota forbids.
2. **Meta pending candidates + picker (chosen).** The callback stores every discovered Page/IG account as `pending`, the app shows a picker, and activation enforces the quota. Auto-picking the first candidate was rejected because it silently connects the wrong Page/IG account for multi-account users. Connecting all candidates was rejected because it breaks the 1-account quota.
3. **Per-target claim (chosen).** A `claim_due_targets` RPC claims individual targets, including retries and stale leases. Post-level retry claiming was rejected because it either re-publishes succeeded targets or requires a confusing post-level `retrying` state.
4. **Self-contained encrypted OAuth state (chosen).** State carries user, platform, expiry, and any PKCE verifier, encrypted with AES-GCM. A state table or cookie was rejected because the callback is cross-origin and the API is stateless.
5. **Connect returns a URL (chosen).** The authenticated endpoint returns `{ url }`; the browser navigates. A 302 from the authenticated endpoint was rejected because a browser navigation cannot send the Bearer header.
6. **Single-use media (chosen).** An asset is attached to one post, verified with a Tigris HEAD before attachment, and deleted when that post is published or cancelled. Failed/partial-failed media is retained for 7 days so admin retry can work. Reuse was rejected because cleanup would race with the other post.
7. **Stream YouTube media (chosen).** The Worker pipes the Tigris response body into YouTube's resumable upload, avoiding a 50 MB buffer. Buffering was rejected because of the Workers memory limit. YouTube does not support pull-from-URL, so the other platforms' URL-based approach does not apply.

## Data Model Changes

Migration `packages/db/supabase/migrations/0002_task3_social_publishing.sql`:

- `post_targets.platform_options jsonb not null default '{}'`
- `post_targets.locked_at timestamptz` — lease timestamp for stale-claim recovery.
- `social_accounts.status` gains `'pending'`; `social_accounts.pending_group_id uuid` groups candidates discovered in one OAuth callback.
- `media_assets.status` becomes `'pending' | 'attached' | 'deleted'`; `'uploaded'` is removed. An attached asset belongs to exactly one post.
- `media_assets.attached_post_id uuid references posts(id) on delete set null` — authoritative link for single-use attachment, cleanup, and admin retry. A partial unique index enforces one asset per post.
- `posts.finalized_at timestamptz` — set once when the post reaches a terminal state.
- `posts.failure_notified_at timestamptz` — set once after the failure email is sent.
- Extend the status check constraints for `social_accounts` and `media_assets`.
- Indexes:
  - `idx_social_accounts_pending_group` on `(pending_group_id)` where `status = 'pending'`.
  - `idx_social_accounts_user_status` on `(user_id, status, platform)`.
  - `idx_media_assets_status_created` on `(status, created_at)`.
  - `idx_media_assets_attached_post` on `(attached_post_id)` where `attached_post_id is not null`.
  - `idx_post_targets_claim` on `(status, next_retry_at, locked_at)`.

### `claim_due_targets(p_limit int)` RPC

Atomically claims up to `p_limit` targets (max 20):

- Target `status = 'pending'` and parent post `status in ('scheduled','processing')` and `scheduled_at <= now()` and `next_retry_at is null or next_retry_at <= now()`.
- Or target `status = 'processing'` and `locked_at < now() - interval '20 minutes'` (stale lease; above the 15-minute cron wall budget so a live upload is never re-claimed).
- Order by `coalesce(next_retry_at, scheduled_at), id`.
- `for update skip locked`.
- Set claimed targets to `processing`, `locked_at = now()`, `updated_at = now()`.
- Set parent posts from `scheduled` to `processing`, `locked_at = now()`.

Returns `setof post_targets`. The Worker then fetches the full target rows with embedded post and social account data in one PostgREST query.

### `finalize_post(p_post_id uuid)` RPC

Locks the post row `for update` and recomputes:

- Any target `pending` or `processing` ⇒ post stays `processing`.
- All targets `published` ⇒ `published`.
- Some `published` and the rest terminal ⇒ `partial_failed`.
- No targets or no `published` and all terminal ⇒ `failed`.
- Cancelled post ⇒ `cancelled` (unchanged).

When it transitions a post to a terminal state, it sets `finalized_at = now()` and returns `transitioned = true`; otherwise `transitioned = false`. The lock prevents two concurrently finishing targets from computing different final states.

Crash safety is not left to the caller:

- The cron reconciles any `processing` post whose targets are all terminal by calling `finalize_post` again. A crash after the last target update and before finalization therefore resolves on the next tick.
- Media cleanup and failure email are separate idempotent sweeps, not side effects of `finalize_post`. A crash after finalization still gets cleaned up and notified.

### Cleanup and notification sweeps

The cron runs these every tick, independent of the publisher result:

- Terminal posts (`published`, `partial_failed`, `failed`, `cancelled`) with `media_assets.status = 'attached'`:
  - `published` / `cancelled` ⇒ delete the Tigris object and set `deleted`.
  - `failed` / `partial_failed` ⇒ retain for 7 days from `finalized_at`, then delete. This keeps admin retry viable; retry after expiry returns `409` with a "media sudah dihapus" message.
- `failed` / `partial_failed` posts with `failure_notified_at is null` ⇒ send one `post_failed` email, then set `failure_notified_at = now()`. If Brevo fails, leave it null and retry next tick.
- `pending` social accounts and `pending` media assets older than 24 hours ⇒ delete.

This makes cleanup and email exactly-once through the `finalized_at` / `failure_notified_at` markers, and eventually-consistent even if a Worker invocation dies mid-step.

## API Contract

### Create post

`POST /v1/posts` keeps the flat target list and adds platform-keyed options:

```ts
{
  caption: string,
  scheduledAt: string, // ISO 8601 with offset
  targetAccountIds: string[], // unique, at least 1
  mediaAssetIds?: string[], // max 1
  platformOptions?: {
    youtube?: {
      title: string, // 1-100
      description?: string, // max 5000, defaults to caption
      privacyStatus: 'public' | 'unlisted' | 'private' // defaults to 'private'
    },
    tiktok?: {
      privacyLevel:
        | 'PUBLIC_TO_EVERYONE'
        | 'MUTUAL_FOLLOW_FRIENDS'
        | 'FOLLOWER_OF_CREATOR'
        | 'SELF_ONLY',
      disableComment?: boolean, // default false
      disableDuet?: boolean, // default false
      disableStitch?: boolean // default false
    }
  }
}
```

Validation:

- Every `targetAccountId` belongs to the user and is `connected`.
- `platformOptions` may only contain platforms present in the target list.
- A YouTube target requires `platformOptions.youtube.title`.
- A TikTok target requires `platformOptions.tiktok.privacyLevel`.
- The API copies `platformOptions[platform]` onto each `post_targets.platform_options`; Instagram/Facebook store `{}`.
- Media rules:
  - YouTube and TikTok require exactly one video (`video/mp4`, `video/quicktime`, `video/webm`).
  - Instagram requires exactly one image or video.
  - Facebook allows zero or one image/video.
  - Mixed targets must satisfy every target; any YouTube/TikTok target therefore forces a video.
- The media asset must be owned by the user, have `status = 'pending'`, and exist in Tigris (HEAD before attach).
- Attachment is an atomic conditional claim: `update media_assets set status = 'attached', attached_post_id = ? where id = ? and user_id = ? and status = 'pending' returning id`. Two concurrent creates cannot attach the same asset; the loser gets `409` with a Bahasa message.
- If the post or target insert fails, the asset returns to `pending` and `attached_post_id = null`.

`PATCH /v1/posts/:id` keeps its current scope: caption and `scheduledAt` only, while `status = 'scheduled'`. Targets and options are immutable; changing them means cancelling and recreating the post.

### Cancel / delete post

`DELETE /v1/posts/:id` is allowed for:

- `scheduled`
- `failed` and `partial_failed`
- `processing` only when no target is currently `processing` (all remaining targets are `pending`, `failed`, or `published`)

It is rejected with `409` for `published`, and for `processing` while any target is in flight. The provider call cannot be aborted, and deleting media mid-publish would break it.

Effect:

- Post becomes `cancelled`; `finalized_at` is set if not already set.
- Non-published targets become `cancelled`.
- Already-`published` targets stay `published` for history (relevant for `partial_failed`).
- Media cleanup is handled by the cron sweep, not by `waitUntil`; a failed best-effort delete cannot leak the object.

### Social accounts

- `GET /v1/social-accounts` returns active accounts (`connected`, `expired`, `error`) with safe fields only. `?status=pending&group=<uuid>` returns pending candidates for the picker.
- `GET /v1/social-accounts/connect/:platform` requires auth, rejects an existing active account for that platform with `409` and `QUOTA_ACCOUNTS_EXCEEDED`, and returns `{ url }`. The browser navigates to `url`.
- `GET /v1/social-accounts/callback/:platform` is public. It validates encrypted state, exchanges the code, discovers candidates, and either activates a single candidate or stores pending candidates and redirects to the app.
- `POST /v1/social-accounts/:id/activate` requires auth, verifies the pending candidate belongs to the user, enforces the quota, sets it to `connected`, clears `pending_group_id`, and deletes the other pending candidates in the same group.
- `DELETE /v1/social-accounts/:id` soft-revokes: if the account has any `pending` or `processing` post targets, return `409` with a Bahasa message; otherwise set `status = 'revoked'`, clear encrypted tokens and expiry, and keep the row for history. Revoked accounts do not count against the quota and can be reconnected by the same `(user, platform, platform_account_id)` upsert.

Quota counts `connected`, `expired`, and `error` accounts. `pending` and `revoked` do not count.

### Admin

All admin routes require `adminMiddleware`.

- `GET /v1/admin/stats` → existing `get_admin_stats` RPC.
- `GET /v1/admin/users?q=&limit=&offset=` → profiles, safe fields.
- `GET /v1/admin/posts?status=&platform=&userId=&limit=&offset=` → posts with embedded targets and safe account metadata.
- `POST /v1/admin/posts/:id/retry` → only for `failed` or `partial_failed` posts whose media still exists; resets `failed` targets to `pending`, `attempts = 0`, `next_retry_at = now()`, `locked_at = null`, sets the post to `processing`, returns the number reset. If the 7-day retention window has passed and media was deleted, return `409` with a Bahasa message.
- `GET /v1/admin/logs?type=email|publish&limit=50` → recent `email_logs` or `publish_logs`.

## OAuth

### State

- JSON payload: `{ purpose: 'oauth_state', userId, platform, exp, nonce, codeVerifier? }`.
- Encrypted with the existing AES-GCM helper using `TOKEN_ENCRYPTION_KEY`, then base64url-encoded.
- TTL: 10 minutes.
- The callback decrypts, checks `purpose`, `platform`, and `exp`. No state table and no cookie.

### Connect URLs

- **Google/YouTube:** `https://accounts.google.com/o/oauth2/v2/auth` with `scope=https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly`, `access_type=offline`, `prompt=consent`, `response_type=code`.
- **Meta (Facebook and Instagram):** `https://www.facebook.com/v21.0/dialog/oauth` with `scope=pages_show_list,pages_manage_posts,pages_read_engagement,instagram_basic,instagram_content_publish`.
- **TikTok:** `https://www.tiktok.com/v2/auth/authorize/` with `scope=user.info.basic,video.publish,video.upload`, `response_type=code`, and PKCE S256. The verifier travels inside the encrypted state.

Redirect URI is derived from the request origin: `${origin}/v1/social-accounts/callback/${platform}`.

### Callback discovery

- **YouTube:** exchange at `https://oauth2.googleapis.com/token`; fetch `youtube/v3/channels?part=snippet&mine=true`. One candidate: channel ID, title, thumbnail, access token, refresh token, expiry.
- **Meta:** exchange the code, upgrade to a long-lived user token with `grant_type=fb_exchange_token`, then `GET /me/accounts?fields=id,name,access_token,picture,instagram_business_account{id,username,profile_picture_url}`.
  - `facebook` candidates are Pages; the stored token is the Page token.
  - `instagram` candidates are Pages with `instagram_business_account`; `platform_account_id` is the IG user ID and the stored token is the Page token.
  - Page tokens from a long-lived user token are treated as long-lived; `token_expires_at` is null.
- **TikTok:** exchange at `https://open.tiktokapis.com/v2/oauth/token/` with the PKCE verifier; fetch `https://open.tiktokapis.com/v2/user/info/?fields=open_id,union_id,avatar_url,display_name`.

Candidate storage:

- Encrypt access/refresh tokens before insert.
- Insert candidates as `social_accounts` with `status = 'pending'` and a fresh `pending_group_id`.
- Zero candidates → redirect `?error=no_accounts`.
- Exactly one candidate → activate immediately and redirect `?connected=<platform>`.
- More than one → redirect `?connect_group=<uuid>`; the app lists pending candidates and activates one.
- Provider denial or exchange failure → redirect `?error=<code>`, never a raw provider message.
- Error codes: `oauth_denied`, `oauth_state_invalid`, `oauth_exchange_failed`, `no_accounts`, `quota_exceeded`.

The app maps error codes to Bahasa Indonesia messages; no tokens or provider payloads appear in the redirect.

## Token Refresh

- Refresh lazily before publishing when `token_expires_at <= now() + 5 minutes`.
- **Google:** `grant_type=refresh_token` with the stored refresh token. Update access token and expiry.
- **TikTok:** `grant_type=refresh_token` with the stored refresh token. Update both tokens and expiry.
- **Meta:** Page tokens are long-lived; on a `190` OAuth error, mark the account `expired` and fail the target with a reconnect message. No refresh token.
- On `invalid_grant`/invalid token: set `social_accounts.status = 'expired'`, clear the access token, and fail the target as non-retryable. The failure email tells the user to reconnect.
- A refresh updates the account row before the publish call; concurrent refreshes for the same account are last-write-wins and harmless for Phase 1.

## Publishers

```ts
interface SocialPublisher {
  publish(input: PublishInput): Promise<{ externalPostId: string }>;
}
```

`PublishInput` carries the decrypted access token, account metadata, caption, media URL (when present), media content type/size, and the target's `platform_options`.

- **YouTube:** `POST https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status` with `snippet.title`, `snippet.description`, `status.privacyStatus`, then `PUT` the Tigris response body as a stream with the stored content length. Returns the video ID. A `403` with reason `quotaExceeded` is a deferral, not a failure.
- **Instagram:** create a media container at `POST /v21.0/{ig-user-id}/media` with `image_url` or `video_url`, `caption`, and `access_token`; poll `GET /{container-id}?fields=status_code` until `FINISHED`; publish with `POST /{ig-user-id}/media_publish`. Videos use `media_type=REELS`.
- **Facebook:** text-only → `POST /{page-id}/feed` with `message`; image → `POST /{page-id}/photos` with `url` and `message`; video → `POST /{page-id}/videos` with `file_url` and `description`.
- **TikTok:** `POST https://open.tiktokapis.com/v2/post/publish/video/init/` with `source_info.source = 'PULL_FROM_URL'`, the media URL, and `post_info` from `platform_options`; poll `POST /v2/post/publish/status/fetch/` until `PUBLISH_COMPLETE` or `FAILED`.

Error policy:

- Default: `400`/`401`/`403` are non-retryable; `429`, `5xx`, network errors, and timeouts are retryable. Respect `Retry-After` when present.
- Platform overrides beat the default:
  - Meta Graph error codes `4`, `17`, `32`, `613` are retryable even on HTTP `400`.
  - TikTok `rate_limit_exceeded` and `internal_error` are retryable.
  - YouTube `quotaExceeded` is a deferral, not a failure.
- YouTube `quotaExceeded` sets `next_retry_at` to the next midnight Pacific, keeps `attempts` unchanged, and logs the deferral.
- Every attempt writes a `publish_logs` row with `status`, `response_code`, `error_message`, and the attempt number.

## Cron Worker

`scheduled(event, env, ctx)` calls `runScheduledPublisher(env)`:

1. `claim_due_targets(20)`. If empty, skip provider publishing but still run the reconciliation and cleanup sweeps.
2. Fetch claimed targets with embedded post and account data in one query.
3. Publish with a concurrency limit of 4.
4. For each result:
   - Success: set target `published`, `published_at`, `external_post_id`, `attempts + 1`, `locked_at = null`; log success.
   - Retryable failure: set target `pending`, `attempts + 1`, `next_retry_at = now() + backoff`, `locked_at = null`; log failure. Backoff: 1 min, 5 min, 15 min.
   - Exhausted (`attempts >= 3`): set target `failed`, `last_error`, `locked_at = null`; log failure.
   - Non-retryable failure: set target `failed` immediately.
   - Quota deferral: set target `pending`, `next_retry_at = next quota reset`, `attempts` unchanged.
5. Call `finalize_post(post_id)` for each touched post.
6. Run the reconciliation and cleanup sweeps:
   - `processing` posts whose targets are all terminal → `finalize_post`.
   - Terminal posts with `attached` media → delete or retain per the 7-day failure policy.
   - `failed`/`partial_failed` posts with `failure_notified_at is null` → send one failure email.
   - `pending` social accounts and `pending` media assets older than 24 hours → delete.

The sweeps are idempotent and independent of the publisher result, so a crash after a target update, after finalization, or mid-cleanup resolves on the next tick.

## Security

- Tokens are encrypted at rest with AES-256-GCM and never selected into client responses.
- OAuth state is authenticated and expires in 10 minutes.
- The callback is public but only acts on a valid encrypted state.
- Admin routes require `role = 'admin'` server-side; RLS remains enabled.
- User/admin responses use `Cache-Control: private, no-store`; only `/v1/health` is cached.
- No provider error body is forwarded to the client; only stable error codes and Bahasa messages.

## Testing

- Shared schema tests: platform options, required YouTube title, required TikTok privacy, media/platform compatibility, mixed-target rejection.
- API tests: connect URL shape and quota rejection; callback state validation; Meta single vs multiple candidates; activation quota; safe social-account responses; disconnect blocked while targets are active; media HEAD failure; atomic single-use attach; cancel rules for `scheduled`/`failed`/`processing`/`published`.
- Publisher tests (mocked fetch): each platform success, retryable failure, non-retryable failure, Meta retryable 400 codes, TikTok retryable codes, YouTube quota deferral, token refresh success/failure.
- Cron tests: empty claim makes no provider calls but still runs sweeps; stale lease reclaim; retry backoff; finalization reconciliation after a simulated crash; failure email sent exactly once; media retention for failed posts and cleanup after 7 days; pending candidate/asset pruning.
- Admin tests: `403` for non-admin, stats, user search, post filters, retry resets only failed targets and rejects expired media.
- Typecheck and `wrangler deploy --dry-run` for `apps/api`.

## Verification (Left to Builder)

- Apply the migration to a Supabase test project and run the RPCs against real Postgres.
- Spike a 50 MB Tigris → Worker → YouTube resumable upload on the free plan; confirm wall time and memory stay within limits. If not, reduce the Phase 1 video cap or revisit the YouTube path before building the other publishers.
- Exercise OAuth with test apps for Google, Meta, and TikTok; confirm the exact scopes, redirect URIs, long-lived token behavior, and TikTok PKCE flow.
- Confirm the Meta app review, Google OAuth verification/YouTube audit, and TikTok app audit are complete or explicitly deferred before public launch.
- Confirm `media.postinger.id` is CNAMEd to Tigris and verified for TikTok `PULL_FROM_URL`.
- Confirm the YouTube daily upload bucket and quota-exceeded response shape with a real API key.

## What's Left to the Builder

- Exact SQL constraint-replacement syntax and migration ordering.
- Exact platform API versions, scopes, and payload field names.
- The Preact picker/composer screens and their Bahasa copy.
- The precise retry/backoff constants and timeout values.
- Provider app review submissions and domain verification.
