# Carousel Support & Link Uploads Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add Instagram (2–10 items) and Pinterest (2–5 images) carousel support plus SSRF-safe URL media import across `packages/shared`, `apps/api` (uploads, post creation, publishers, CSV bulk, REST API, MCP), `apps/app` (Composer & BulkImport), and `apps/cli`.

**Architecture:** Expand `PLATFORM_RULES` and `CreatePostSchema`/`RestCreatePostSchema` in `packages/shared` (`mediaAssetIds` max 10, `FREE_TIER_QUOTAS.maxUploadsPending = 10`). Add `importWorkspaceMediaFromUrl` in `apps/api/src/services/media.ts` storing URL-imported assets in Tigris, update `post-creation.ts` and `cron/publisher.ts` to attach/resolve `mediaItems[]`, implement Instagram `CAROUSEL` and Pinterest `multiple_image_urls` publishers, and expose multi-media + URL import in Composer, CSV bulk, REST API, MCP, and CLI.

**Tech Stack:** TypeScript, Zod, Hono, Preact, Bun test (`bun:test`), Tigris S3 (`aws4fetch`), Vite.

**Spec:** `docs/superpowers/specs/2026-12-07-carousel-and-url-upload-design.md`

## Global Constraints
- `FREE_TIER_QUOTAS.maxUploadsPending = 10`.
- `mediaAssetIds` max `10` on post creation (`CreatePostSchema`, `RestCreatePostSchema`, MCP `create_draft`/`schedule_post`, CLI `posts create`); immutable on `PATCH`/update.
- Instagram carousel: `2–10` items (images and/or videos). Pinterest carousel: `2–5` images only (no videos). Other platforms: max 1 media item.
- Strict rejection: if any selected target platform cannot publish the exact media count/type, reject with `400`.
- URL imports must enforce `https://`, block private/loopback/link-local/metadata IPs (SSRF), enforce 15s timeout, 50 MB cap, and `ALLOWED_IMAGE_MIME_TYPES` / `ALLOWED_VIDEO_MIME_TYPES`.

## Review Focus
- Cross-platform carousel rejection: e.g. 6 images targeting `[instagram, pinterest]` or 2 images targeting `[instagram, tiktok]` must fail validation in `shared`, `post-creation.ts`, `bulk.ts`, and `Composer.tsx`.
- SSRF protection on `importWorkspaceMediaFromUrl`: `http://`, `localhost`, `127.0.0.1`, `169.254.169.254`, `10.x`, `192.168.x`, `[::1]` must be rejected before fetching.
- Atomic multi-asset attachment rollback in `post-creation.ts`: if attaching asset #2 fails, asset #1 and the post row must be rolled back.
- Instagram carousel video child polling: video children (`media_type=VIDEO`) must be polled via `pollContainer` before creating the parent `CAROUSEL` container.
- CSV backward compatibility: CSVs without `media_urls` must still pass `validateHeaders`, and `media_filename` + `media_urls` in the same row must merge in order.

---

### Task 1: Shared Carousel Rules, Quota & Schemas (`packages/shared`)
**Files:**
- Modify: `packages/shared/src/constants.ts`
- Modify: `packages/shared/src/platform-rules.ts`
- Modify: `packages/shared/src/schemas.ts`
- Test: `packages/shared/src/schemas.test.ts` (and/or `platform-rules.test.ts`)

- [ ] **Step 1:** Update `FREE_TIER_QUOTAS.maxUploadsPending` to `10` in `constants.ts` and add `carousel` rules + multi-media `mediaRequirementError` / `validateMediaMetadataList` in `platform-rules.ts`.
- [ ] **Step 2:** Update `CreatePostSchema`, `RestCreatePostSchema` (`mediaAssetIds.max(10)` + optional `mediaMetadataList`), and add `UploadFromUrlSchema` in `schemas.ts`.
- [ ] **Step 3:** Update/add unit tests in `packages/shared` and run `bun test` in `packages/shared`.

### Task 2: SSRF-Safe URL Media Import (`apps/api`)
**Files:**
- Modify: `apps/api/src/lib/tigris.ts` (add `putTigrisObject`)
- Modify: `apps/api/src/services/media.ts` (add `importWorkspaceMediaFromUrl`, `isSafePublicHttpsUrl`)
- Modify: `apps/api/src/routes/uploads.ts` (`POST /v1/uploads/from-url`)
- Modify: `apps/api/src/routes/api-v1.ts` (`POST /api/v1/media/from-url`)
- Test: `apps/api/src/routes/uploads.test.ts`, `apps/api/src/routes/api-v1.test.ts`

- [ ] **Step 1:** Add `putTigrisObject` in `tigris.ts` and `importWorkspaceMediaFromUrl` (with SSRF IP/hostname checks, timeout, size/MIME checks, optional `skipPendingQuota` for bulk import) in `media.ts`.
- [ ] **Step 2:** Expose `POST /v1/uploads/from-url` and `POST /api/v1/media/from-url`.
- [ ] **Step 3:** Add tests for valid import, SSRF blocks, invalid MIME, oversized body, and quota enforcement.

### Task 3: Multi-Media Post Creation & Instagram/Pinterest Carousel Publishers (`apps/api`)
**Files:**
- Modify: `apps/api/src/lib/post-creation.ts`
- Modify: `apps/api/src/publishers/types.ts`
- Modify: `apps/api/src/cron/publisher.ts`
- Modify: `apps/api/src/publishers/instagram.ts`
- Modify: `apps/api/src/publishers/pinterest.ts`
- Test: `apps/api/src/routes/posts.test.ts`, `apps/api/src/publishers/publishers.test.ts`

- [ ] **Step 1:** Update `post-creation.ts` to validate, Tigris-check, and atomically attach all `uniqueMediaIds` (with rollback on failure) and enforce multi-media `mediaRequirementError` + `validateMediaMetadataList`.
- [ ] **Step 2:** Update `PublishInput` (`mediaItems`) and `cron/publisher.ts` to resolve presigned URLs for all `post.media_asset_ids`.
- [ ] **Step 3:** Implement `CAROUSEL` container publishing in `instagram.ts` and `multiple_image_urls` in `pinterest.ts`.
- [ ] **Step 4:** Add unit tests for IG carousel, Pinterest carousel, and multi-asset post creation.

### Task 4: CSV Bulk Import, MCP & CLI (`apps/api`, `apps/cli`)
**Files:**
- Modify: `apps/api/src/lib/csv.ts`
- Modify: `apps/api/src/routes/bulk.ts`
- Modify: `apps/api/src/routes/mcp.ts`
- Modify: `apps/cli/src/commands/posts.ts`
- Modify: `apps/cli/src/commands/media.ts`
- Modify: `apps/cli/src/client.ts`
- Test: `apps/api/src/routes/bulk.test.ts`, `apps/api/src/routes/mcp.test.ts`, `apps/cli/src/commands/posts.test.ts`, `apps/cli/src/commands/media.test.ts`

- [ ] **Step 1:** Update `csv.ts` & `bulk.ts` for `;`/`|` multi-file `media_filename`, optional `media_urls`, dry-run syntax/count validation, and commit-time URL import + attachment.
- [ ] **Step 2:** Update `mcp.ts` (`maxItems: 10` on `create_draft`/`schedule_post` + `media_import_url` tool).
- [ ] **Step 3:** Update `apps/cli` (`--media` repeatable up to 10 + `media import-url <url>`).
- [ ] **Step 4:** Add/update tests in `bulk.test.ts`, `mcp.test.ts`, `posts.test.ts`, `media.test.ts`.

### Task 5: Composer & BulkImport UI (`apps/app`) + Full Verification
**Files:**
- Modify: `apps/app/src/pages/Composer.tsx`
- Modify: `apps/app/src/pages/BulkImport.tsx`
- Modify: `apps/app/src/styles.css`

- [ ] **Step 1:** Upgrade `Composer.tsx` media section to a multi-slide carousel tray (multi-file upload, link/URL import via `POST /v1/uploads/from-url`, library multi-pick, slide reorder left/right, remove, live per-platform carousel compatibility feedback).
- [ ] **Step 2:** Update `BulkImport.tsx` helper text/preview for multi-media CSVs.
- [ ] **Step 3:** Run `bun run test`, `bunx turbo run typecheck build --filter=@jadwaloka/shared --filter=@jadwaloka/app --filter=@jadwaloka/api`, and CLI tests.
