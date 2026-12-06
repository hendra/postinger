# Postinger Business Rules

All limits, schemas, and Indonesian user-facing messages are centralized in `packages/shared/src/constants.ts` and `packages/shared/src/schemas.ts` unless noted otherwise.

## Supported Platforms (`PHASE1_PLATFORMS`)
- `youtube`, `instagram`, `facebook`, `tiktok`, `threads`, `pinterest`.

## Free-Tier Quotas & Daily Publish Limits
- **Active social accounts per platform**: Max `3` (`FREE_TIER_QUOTAS.maxAccountsPerPlatform`), counting statuses `connected`, `expired`, `error`. Enforced at API level (`/v1/social-accounts/connect/:platform`, `/callback/:platform`, `/:id/activate`) and atomically in Postgres (`enforce_one_active_social_account` trigger raising SQLSTATE `PT409`).
- **Monthly scheduled posts**: Unlimited (`FREE_TIER_QUOTAS.maxScheduledPostsPerMonth = null`; `0007_free_plan_limits.sql` dropped the earlier 15/month trigger).
- **Pending (unattached) uploads**: Max `5` per workspace (`FREE_TIER_QUOTAS.maxUploadsPending`).
- **File size & MIME types**:
  - Images (`image/jpeg`, `image/png`, `image/webp`): Max `10 MB` (`10485760` bytes).
  - Videos (`video/mp4`, `video/quicktime`, `video/webm`): Max `50 MB` (`52428800` bytes).
- **Daily publish limits per connected account (UTC day)** (`DAILY_PUBLISH_LIMITS`):
  - `youtube`: `2`
  - `instagram`: `5`
  - `facebook`: `5`
  - `tiktok`: `3`
  - `threads`: `5`
  - `pinterest`: `5`
  - Enforced atomically during publishing via `reserve_daily_publish_slot` / `finalize_daily_publish_slot` / `release_daily_publish_slot`. Exceeded slots defer the target to `nextUtcMidnight()`.

## Post & Media Validation Rules
- **Caption**: Required after `.trim()`, max `2200` characters (`CAPTION_MAX_LENGTH`).
- **Media attachment**: Max `1` media asset per post (`CreatePostSchema.mediaAssetIds.max(1)`), must belong to the active workspace, have `status = 'pending'`, and exist in Tigris (`headTigrisObject`).
- **Platform/media compatibility matrix** (`mediaRequirementError` in `packages/shared/src/schemas.ts`):
  - `facebook`: Text, image, or video allowed.
  - `threads`: Text, image, or video allowed.
  - `instagram`: Image or video required.
  - `pinterest`: Image or video required.
  - `tiktok`: Video required (images rejected).
  - `youtube`: Video required (images rejected; `videos.insert` only).
- **Platform-specific options** (`PlatformOptionsSchema` & `apps/api/src/routes/posts.ts`):
  - `youtube`: `title` required (1–100 chars), `description` optional (max 5000 chars), `privacyStatus` in `public | unlisted | private` (default `private`).
  - `tiktok`: `privacyLevel` required (`PUBLIC_TO_EVERYONE | MUTUAL_FOLLOW_FRIENDS | FOLLOWER_OF_CREATOR | SELF_ONLY`), `disableComment`/`disableDuet`/`disableStitch` booleans (default `false`).
  - `pinterest`: `boardId` required, `link` required and must be a valid `https://` URL, `title` optional (max 100 chars).
  - `threads`, `instagram`, `facebook`: `{}` (no extra options).

## Scheduling, Immediate Publish, & Cancellation
- **Client composer lead time**: `SCHEDULE_LEAD_MINUTES = 5` (`apps/app/src/lib/timezone.ts`) when not publishing immediately.
- **Supported timezones**: `Asia/Jakarta` (WIB, `+07:00`, default), `Asia/Makassar` (WITA, `+08:00`), `Asia/Jayapura` (WIT, `+09:00`).
- **Immediate publish (`publishNow: true`)**: Stores post with `status: 'scheduled'` and `scheduled_at = now()`, then dispatches `runScheduledPublisher` via `executionCtx.waitUntil`. Response `dispatch` is `'immediate'` or `'fallback'` (if no execution context).
- **Editing (`PATCH /v1/posts/:id`)**: Allowed only when `status === 'scheduled'`.
- **Cancelling (`DELETE /v1/posts/:id`)**: Rejected with `409` if `status === 'published'`, `status === 'cancelled'`, or `status === 'processing'` with any target in `processing`. Otherwise sets post `status = 'cancelled'` and cancels non-published targets only.

## Bulk CSV Import (`apps/api/src/routes/bulk.ts`)
- Max `20` data rows per CSV (`MAX_BULK_CSV_ROWS = 20`) and max `256 KB` payload.
- Required headers: `caption`, `scheduled_at`, `timezone`, `target_accounts`, `media_filename`, `youtube_title`, `youtube_privacy`, `tiktok_privacy`.
- Idempotent per `(workspace_id, idempotency_key)` (`bulk_imports_workspace_idem_unique`).
- `scheduled_at` must not be more than 60 seconds in the past; `media_filename` matches `pending` assets in the workspace library.

## Caption Templates & AI Drafts
- **Caption templates (`caption_templates`)**: `title` (1–120 chars), `caption` (1–2200 chars), optional `hashtags` (max 500 chars).
- **AI caption (`POST /v1/ai/caption`)**: Requires `GROQ_API_KEY` (returns `503` if unconfigured); `topic` (3–500 chars), `language` (`id | en`), `tone` (`santai | profesional | promosi | informatif`), max 4 platforms, `outputSize` (`short | medium | long`). Always returns a draft (`meta.draft = true`) capped at `2200` chars.

## Workspaces & MCP Server
- Every user gets a personal workspace on signup (`handle_new_user` trigger). Roles: `owner`, `admin`, `member`.
- Invitations are token-based (7-day expiry, email must match accepting user's email; **TODO**: no email delivery flow implemented yet for invitations).
- **MCP (`POST /v1/mcp`)**: Supports 6 tools (`list_social_accounts`, `list_posts`, `get_content_calendar`, `generate_caption`, `create_draft`, `schedule_post`) with scopes `read`, `draft`, `schedule`.
  - No direct `publish_now`, no delete operations, no OAuth credential management, and no member/token management via MCP.
  - **Note**: `create_draft` currently persists a `scheduled` post 1 year in the future as a draft placeholder because `posts.status` has no `'draft'` enum value.
- **Billing / Paid Plans**: Not implemented (`TODO`; `apps/website/src/data/site.ts` lists Pro/Business as coming soon).
