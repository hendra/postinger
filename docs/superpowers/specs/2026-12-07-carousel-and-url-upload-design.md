# Design Doc: Instagram & Pinterest Carousel Support + Link Uploads

**Date:** 2026-12-07
**Status:** Draft (awaiting review & approval)
**Scope:** Full project (`packages/shared`, `apps/api`, `apps/app`, `apps/cli`)

---

## 1. Intent & Why
Postinger currently limits posts to a single media attachment (`mediaAssetIds` max 1) and only supports local file uploads. Social media workflows—especially on Instagram and Pinterest—heavily rely on multi-slide carousels and importing assets from external links. Adding strict platform-rule-enforced carousel support plus URL-based media import across the Composer, CSV bulk import, REST API, MCP, and CLI brings Postinger to parity with modern scheduling tools like Buffer.

## 2. Goals, Non-Goals, Anti-Goals
- **Goals:**
  - Support **Instagram Carousels** (2–10 items, images and/or videos; JPEG + 0.8–1.91 aspect ratio rules enforced) and **Pinterest Carousel Pins** (2–5 images only; no videos).
  - Strictly reject any post (in UI, API, REST API, CSV, MCP, CLI) if **any** selected target platform cannot publish that exact carousel count or media mix.
  - Allow users to **import media from public `https://` links** (`POST /v1/uploads/from-url` and `POST /api/v1/media/from-url`) into Tigris + `media_assets` with SSRF protection, MIME validation, and size limits.
  - Update **Composer**, **CSV Bulk Import**, **REST API (`/api/v1`)**, **MCP**, and **CLI** to support multi-media carousels and link imports consistently.
- **Non-Goals:**
  - Carousel publishing for Facebook, Threads, TikTok, or YouTube (they remain single-media platforms in Phase 1).
  - Per-platform media subsetting (e.g., sending 6 images to IG and slicing to 5 for Pinterest).
  - Database schema migration (`posts.media_asset_ids` is already `uuid[]`).
- **Anti-Goals:**
  - Fetching arbitrary internal/private/loopback URLs (SSRF).
  - Passing raw external URLs directly to social publishers without storing them in Tigris (prevents hotlink blocks and expired links on scheduled posts).
  - Weakening existing single-media, TikTok creator-info, or tenant-isolation checks.

## 3. Approaches Considered
1. **Unified Multi-Media Pipeline (`mediaAssetIds` up to 10 + `mediaItems` in `PublishInput`) (Chosen):** Expand `mediaAssetIds` to `max(10)` in shared schemas, validate every item against `PLATFORM_RULES`, attach all items atomically in `post-creation.ts`, pass `mediaItems` to publishers, and store URL-imported media as standard `media_assets` in Tigris. Zero DB migration, backward-compatible with single-media posts.
2. **Separate `postType: 'single' | 'carousel'` Mode:** Duplicates upload/attachment/validation paths and forces users to toggle modes before adding a second slide. Rejected.

## 4. Detailed Architecture & Design

### 4.1 Shared Rules & Schemas (`packages/shared`)
- **`packages/shared/src/platform-rules.ts`:**
  - Extend `PlatformRuleSpec` with optional `carousel?: { minItems: number; maxItems: number; allowVideo: boolean; allowMixed: boolean }`:
    - `instagram`: `{ minItems: 2, maxItems: 10, allowVideo: true, allowMixed: true }`
    - `pinterest`: `{ minItems: 2, maxItems: 5, allowVideo: false, allowMixed: false }`
    - `facebook`, `threads`, `tiktok`, `youtube`: `carousel: undefined` (single media max 1).
  - Update `mediaRequirementError(platforms, mediaContentTypes: string[] | string | null)`:
    - Preserve backward compatibility when a single `string | null` is passed.
    - When `mediaContentTypes.length > 1`:
      - Reject any platform without `carousel` support (e.g., YouTube, TikTok, Facebook, Threads) with a clear Bahasa Indonesia message.
      - Enforce `minItems` / `maxItems` per platform (e.g., Pinterest max 5).
      - Enforce `allowVideo: false` (Pinterest carousel rejects videos).
  - Add `validateMediaMetadataList(platforms, items: MediaMetadata[])` to validate each item's size, MIME, dimensions, aspect ratio, and duration against `PLATFORM_RULES`.
- **`packages/shared/src/constants.ts` & `packages/shared/src/schemas.ts`:**
  - Raise `FREE_TIER_QUOTAS.maxUploadsPending` from `5` to `10` so a full 10-slide Instagram carousel can be staged before creating a post.
  - Update `CreatePostSchema` and `RestCreatePostSchema`:
    - `mediaAssetIds`: `z.array(z.string().uuid(...)).max(10).optional().default([])`
    - Optional `mediaMetadataList`: `z.array(MediaMetadataSchema).max(10).optional()` (keeping `mediaMetadata` for single-item callers).
  - Keep `mediaAssetIds` immutable on `PATCH` / update endpoints (`UpdatePostSchema`, `RestUpdatePostSchema` remain caption/schedule/options only — builder-check call).
  - Add `UploadFromUrlSchema`: `{ url: z.string().trim().url().max(2048) }` requiring `https:`.

### 4.2 URL / Link Media Import (`apps/api`)
- **`apps/api/src/services/media.ts` & `apps/api/src/routes/uploads.ts` & `apps/api/src/routes/api-v1.ts`:**
  - Add `importWorkspaceMediaFromUrl({ db, env, workspaceId, userId, url })`:
    1. Validate URL is `https://` and hostname does not resolve to private/loopback/link-local/metadata IP ranges (SSRF guard).
    2. Check workspace pending media quota (`FREE_TIER_QUOTAS.maxPendingUploads` or workspace limit, matching `presignWorkspaceUpload`).
    3. Fetch with timeout (15s), `redirect: 'error'` (or re-validated redirect), and stream-capped size limit (`50 MB` max).
    4. Validate response `Content-Type` against `ALLOWED_IMAGE_MIME_TYPES` / `ALLOWED_VIDEO_MIME_TYPES` and enforce `validateMediaFile` size bounds.
    5. Upload buffer to Tigris via `AwsClient` (`PUT` with `Content-Type`) and insert `media_assets` row (`status: 'pending'`).
    6. Return `{ asset, publicUrl }` (201).
  - Expose `POST /v1/uploads/from-url` (session auth) and `POST /api/v1/media/from-url` (API key auth).

### 4.3 Post Creation, Publishing & Publishers (`apps/api`)
- **`apps/api/src/lib/post-creation.ts`:**
  - Fetch all `uniqueMediaIds` from `media_assets` (preserving order), verify workspace ownership, `status === 'pending'`, and Tigris object existence for every item.
  - Run `mediaRequirementError(platforms, contentTypes)` and `validateMediaMetadataList(platforms, metadataList)`.
  - Atomically mark all `uniqueMediaIds` as `status: 'attached'`, `attached_post_id: post.id` (rolling back if any fail).
- **`apps/api/src/publishers/types.ts` & `apps/api/src/cron/publisher.ts`:**
  - Add `mediaItems: Array<{ url: string; contentType: string; sizeBytes: number }>` to `PublishInput` (keeping `media: mediaItems[0] ?? null` for backward compatibility).
  - In `publisher.ts`, generate presigned GET URLs for all `post.media_asset_ids` in order and pass both `media` and `mediaItems`.
- **`apps/api/src/publishers/instagram.ts`:**
  - When `input.mediaItems.length > 1`:
    1. Validate 2–10 items.
    2. For each item, `POST /{igUserId}/media` with `is_carousel_item=true` and `image_url` (or `media_type=VIDEO` + `video_url`).
    3. Poll any video child containers via `pollContainer` until `FINISHED`.
    4. Create parent container `POST /{igUserId}/media` with `media_type=CAROUSEL`, `children=id1,id2,...`, `caption`.
    5. Publish via `POST /{igUserId}/media_publish` (polling parent if needed).
- **`apps/api/src/publishers/pinterest.ts`:**
  - When `input.mediaItems.length > 1`:
    1. Validate 2–5 items and all items are images (`!isVideo`).
    2. `POST /v5/pins` with `media_source: { source_type: 'multiple_image_urls', items: input.mediaItems.map((m) => ({ url: m.url })) }`, `board_id`, `link`, `description`, optional `title`/`alt_text`.

### 4.4 CSV Bulk Import (`apps/api` & `apps/app`)
- **`apps/api/src/routes/bulk.ts` & `apps/api/src/lib/csv.ts`:**
  - Support `;` or `|` separated values in `media_filename` (e.g. `slide1.jpg;slide2.jpg`) AND an **optional** `media_urls` column (e.g. `https://.../1.jpg;https://.../2.jpg`) — optional so existing CSVs without `media_urls` continue to work (builder-check call).
  - If both `media_filename` and `media_urls` are present on a row, merge them in order (`media_filename` items first, then `media_urls` items) and enforce `<= 10` items and carousel rules (builder-check call).
  - `/bulk/dry-run` performs fast URL syntax/SSRF-format checks and item-count / platform-carousel checks without external network fetches; `/bulk/import` imports `media_urls` via `importWorkspaceMediaFromUrl` (bypassing the pending-upload cap since each row attaches immediately), validates MIME/dimensions against `PLATFORM_RULES`, and attaches all resolved `mediaAssetIds` to the post.
  - Update `csvTemplate()` and `BulkImport.tsx` helper text.

### 4.5 MCP & CLI (`apps/api/src/routes/mcp.ts` & `apps/cli`)
- **`apps/api/src/routes/mcp.ts`:**
  - Update `mediaAssetIds` JSON schema `maxItems` from `1` to `10` on `create_draft` and `schedule_post`.
  - Add `media_import_url` MCP tool calling `importWorkspaceMediaFromUrl`.
- **`apps/cli`:**
  - `apps/cli/src/commands/posts.ts`: make `--media <id>` repeatable (`multiple: true` in `parseArgs`) supporting 1–10 IDs.
  - `apps/cli/src/commands/media.ts`: add `postinger media import-url <url>` subcommand calling `POST /api/v1/media/from-url`.

### 4.6 Composer UI (`apps/app/src/pages/Composer.tsx` & `styles.css`)
- Replace single-media state with an ordered `mediaSlides` array (up to 10 items: pending local files, imported URL assets, or library assets).
- Provide 3 clean entry points in the media area: **Unggah file** (multi-file), **Tambah dari tautan** (URL input + import), and **Pilih dari Pustaka Media** (multi-select).
- Render a responsive **carousel slide strip** with slide numbers (`1/4`), move left/right (`←` / `→`), remove (`×`), and live platform compatibility feedback (e.g. warning badge if Pinterest is selected with >5 slides or a video, or if TikTok/YouTube/FB/Threads is selected with >1 slide).

## 5. Verification Plan
- `packages/shared`: unit tests for carousel `PLATFORM_RULES`, `mediaRequirementError`, `validateMediaMetadataList`, `CreatePostSchema` (2–10 items).
- `apps/api`: unit/route tests for `POST /v1/uploads/from-url` (SSRF blocks, MIME/size checks, Tigris put), `post-creation.ts` multi-asset attachment & rollback, `instagram.ts` carousel container flow, `pinterest.ts` `multiple_image_urls` flow, `bulk.ts` multi-media CSV, `api-v1.ts`, and `mcp.ts`.
- `apps/cli`: unit tests for repeatable `--media` and `media import-url`.
- `apps/app`: `typecheck` and Vite production `build`.
