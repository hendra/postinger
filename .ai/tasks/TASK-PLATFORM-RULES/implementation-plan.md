# Platform Rules & App-Review Compliance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Note: Per `AGENTS.md`, do not `git commit` or `git push` without explicit human authorization.

**Goal:** Enforce authentic, Buffer-style platform rules across Instagram, Facebook, TikTok, YouTube, Threads, and Pinterest in Jadwaloka to prevent failed publishes and pass platform app reviews.

**Architecture:** Centralize all six platforms' limits and validation helpers in `packages/shared/src/platform-rules.ts` and `packages/shared/src/schemas.ts`. Store per-platform `captionOverride` and compliance fields (`altText`, `replyControl`, `topicTag`, `selfDeclaredMadeForKids`, TikTok commercial disclosure & music consent) in `post_targets.platform_options` (zero DB migration). Enforce the same rules in `apps/api` (`createScheduledPost`, `bulk.ts`, `social-accounts.ts`, `publishers/*.ts`) and `apps/app` (browser media inspector, `composer-validation.ts`, and Buffer-style per-platform tabs in `Composer.tsx`).

**Tech Stack:** Bun, TypeScript, Zod, Hono (`apps/api`), React + Vite (`apps/app`), Supabase Postgres (`packages/db`).

**Spec:** [.ai/tasks/TASK-PLATFORM-RULES/design.md](file:///home/hendra/Documents/projects/personal/jadwaloka/.ai/tasks/TASK-PLATFORM-RULES/design.md)

## Global Constraints

- Bun is the standard runtime (`bun test`, `bun run typecheck`, `bun run build`).
- All limits, schemas, and Indonesian user-facing messages (`MESSAGES_ID`) live in `packages/shared`.
- Never silently truncate captions at publish time; fail deterministically if resolved caption exceeds platform limit.
- Never pre-select TikTok `privacyLevel` by default; `creator_info/query` must fail-closed in Composer.
- Keep `max(1)` media asset per post and existing `FREE_TIER_QUOTAS` (`10 MB` image / `50 MB` video, with Instagram image capped at `8 MB` JPEG).
- No DB schema migrations; per-platform overrides live in `post_targets.platform_options`.

## Review Focus

- **Cross-posting with `captionOverride`:** A 1,500-char base caption targeting Instagram + Threads must fail if Threads has no `captionOverride <= 500`, and pass when Threads has a valid `captionOverride`.
- **TikTok `branded_content` + `SELF_ONLY` conflict:** Selecting `SELF_ONLY` privacy while `commercialContent` includes `branded_content` (`branded_content` or `both`) must be rejected by both `TikTokOptionsSchema` and `composer-validation.ts`.
- **Instagram non-JPEG or `> 8 MB` image:** A `9 MB` PNG/WebP image passes global `FREE_TIER_QUOTAS` (`10 MB`) for Facebook/Threads/Pinterest, but must be rejected when Instagram is selected.
- **Threads `topicTag` invalid characters:** A `topicTag` containing `.` or `&` or exceeding 50 chars must be rejected before API publish.
- **YouTube `selfDeclaredMadeForKids` backward compatibility:** Existing Bulk CSV / MCP payloads omitting `selfDeclaredMadeForKids` default to `false` in `YouTubeOptionsSchema`, while Composer renders an explicit toggle.

---

### Task 1: Shared `PLATFORM_RULES` Registry & Validators

**Files:**
- Create: `packages/shared/src/platform-rules.ts`
- Modify: `packages/shared/src/constants.ts:51-110`
- Modify: `packages/shared/src/index.ts:1-4`
- Test: `packages/shared/src/platform-rules.test.ts`

**Interfaces:**
- Consumes: `Phase1Platform`, `MESSAGES_ID`, `ALLOWED_IMAGE_MIME_TYPES`, `ALLOWED_VIDEO_MIME_TYPES` from `packages/shared/src/constants.ts`
- Produces:
  - `PLATFORM_RULES: Record<Phase1Platform, PlatformRuleSpec>`
  - `MediaMetadata` (`{ width?: number; height?: number; durationSeconds?: number; contentType: string; sizeBytes: number }`)
  - `resolvePlatformCaption(baseCaption: string, platformOptions?: { captionOverride?: string }): string`
  - `countHashtags(text: string): number`
  - `validatePlatformCaption(platform: Phase1Platform, resolvedCaption: string): string | null`
  - `validateMediaMetadata(platforms: readonly Phase1Platform[], meta: MediaMetadata | null): string | null`

- [ ] **Step 1: Write failing tests in `packages/shared/src/platform-rules.test.ts`**

Test cases to include:
- `resolvePlatformCaption('base', { captionOverride: '  short  ' }) === 'short'` and falls back to `'base'`.
- `validatePlatformCaption('threads', 'a'.repeat(501))` returns `MESSAGES_ID.THREADS_CAPTION_TOO_LONG`; `500` returns `null`.
- `validatePlatformCaption('pinterest', 'a'.repeat(501))` returns `MESSAGES_ID.PINTEREST_DESCRIPTION_TOO_LONG`.
- `validatePlatformCaption('instagram', Array.from({ length: 31 }, (_, i) => '#tag' + i).join(' '))` returns `MESSAGES_ID.INSTAGRAM_HASHTAG_LIMIT`.
- `validateMediaMetadata(['instagram'], { contentType: 'image/png', sizeBytes: 1000, width: 1080, height: 1080 })` returns `MESSAGES_ID.INSTAGRAM_IMAGE_JPEG_ONLY`.
- `validateMediaMetadata(['instagram'], { contentType: 'image/jpeg', sizeBytes: 9 * 1024 * 1024, width: 1080, height: 1080 })` returns `MESSAGES_ID.INSTAGRAM_IMAGE_TOO_LARGE`.
- `validateMediaMetadata(['instagram'], { contentType: 'image/jpeg', sizeBytes: 1000, width: 1000, height: 2000 })` (0.5 aspect ratio < 0.8) returns `MESSAGES_ID.INSTAGRAM_ASPECT_RATIO_INVALID`.
- `validateMediaMetadata(['tiktok'], { contentType: 'video/mp4', sizeBytes: 1000, width: 320, height: 640, durationSeconds: 10 })` returns `MESSAGES_ID.TIKTOK_RESOLUTION_TOO_LOW`.
- `validateMediaMetadata(['threads'], { contentType: 'video/mp4', sizeBytes: 1000, width: 720, height: 1280, durationSeconds: 301 })` returns `MESSAGES_ID.THREADS_VIDEO_TOO_LONG`.
- `validateMediaMetadata(['pinterest'], { contentType: 'video/mp4', sizeBytes: 1000, width: 720, height: 1280, durationSeconds: 3 })` returns `MESSAGES_ID.PINTEREST_VIDEO_DURATION_INVALID`.

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test packages/shared/src/platform-rules.test.ts`
Expected: FAIL (module `platform-rules.ts` not found).

- [ ] **Step 3: Add new Indonesian error messages to `MESSAGES_ID` in `packages/shared/src/constants.ts`**

Add keys: `INSTAGRAM_IMAGE_JPEG_ONLY`, `INSTAGRAM_IMAGE_TOO_LARGE`, `INSTAGRAM_ASPECT_RATIO_INVALID`, `INSTAGRAM_IMAGE_MIN_WIDTH`, `INSTAGRAM_VIDEO_DURATION_INVALID`, `INSTAGRAM_HASHTAG_LIMIT`, `FACEBOOK_VIDEO_TOO_LONG`, `TIKTOK_CAPTION_TOO_LONG`, `TIKTOK_RESOLUTION_TOO_LOW`, `TIKTOK_VIDEO_DURATION_INVALID`, `TIKTOK_BRANDED_SELF_ONLY_CONFLICT`, `TIKTOK_MUSIC_CONSENT_REQUIRED`, `YOUTUBE_VIDEO_DURATION_INVALID`, `YOUTUBE_TAGS_TOO_LONG`, `THREADS_CAPTION_TOO_LONG`, `THREADS_IMAGE_TOO_LARGE`, `THREADS_IMAGE_MIN_WIDTH`, `THREADS_ASPECT_RATIO_INVALID`, `THREADS_VIDEO_TOO_LONG`, `THREADS_TOPIC_TAG_INVALID`, `PINTEREST_DESCRIPTION_TOO_LONG`, `PINTEREST_IMAGE_MIN_SIZE`, `PINTEREST_VIDEO_DURATION_INVALID`, `PINTEREST_ALT_TEXT_TOO_LONG`, `ALT_TEXT_TOO_LONG`.

- [ ] **Step 4: Implement `packages/shared/src/platform-rules.ts` and export from `packages/shared/src/index.ts`**

Define `PLATFORM_RULES` with exact bounds from `design.md` Section 5, plus `resolvePlatformCaption`, `countHashtags`, `validatePlatformCaption`, and `validateMediaMetadata`. Skip dimension/duration checks cleanly if `width`/`height`/`durationSeconds` are `undefined` (for backward compatibility with API callers that don't supply `mediaMetadata`), while always enforcing MIME/size rules.

- [ ] **Step 5: Run tests and typecheck**

Run: `bun test packages/shared/src/platform-rules.test.ts && bun run --filter @jadwaloka/shared typecheck`
Expected: PASS.

---

### Task 2: Shared `PlatformOptionsSchema`, `CreatePostSchema`, and `UpdatePostSchema`

**Files:**
- Modify: `packages/shared/src/schemas.ts:75-274`
- Test: `packages/shared/src/schemas.test.ts`

**Interfaces:**
- Consumes: `PLATFORM_RULES`, `validatePlatformCaption`, `resolvePlatformCaption`, `MediaMetadata` from `packages/shared/src/platform-rules.ts`
- Produces:
  - Updated `YouTubeOptionsSchema`, `TikTokOptionsSchema`, `ThreadsOptionsSchema`, `PinterestOptionsSchema`, `InstagramOptionsSchema`, `FacebookOptionsSchema`
  - `MediaMetadataSchema` (`{ width?: number; height?: number; durationSeconds?: number }`) on `CreatePostSchema` and `UpdatePostSchema`
  - `validatePlatformOptionsForPost(caption: string, platforms: readonly Phase1Platform[], platformOptions?: PlatformOptions): string | null`

- [ ] **Step 1: Write failing tests in `packages/shared/src/schemas.test.ts`**

Test cases:
- `TikTokOptionsSchema`: rejects `privacyLevel: 'SELF_ONLY'` with `commercialContent: 'branded_content'` or `'both'`; rejects `musicConsent: false`; accepts valid options with `musicConsent: true` and `captionOverride`.
- `ThreadsOptionsSchema`: rejects `topicTag: 'tech.news'` (contains `.`) and `topicTag: 'a&b'` (contains `&`); rejects `captionOverride` > 500 chars; accepts `replyControl: 'accounts_you_follow'`, `altText`, `topicTag: 'AI Tools'`.
- `YouTubeOptionsSchema`: defaults `selfDeclaredMadeForKids` to `false`; accepts `tags: ['tech', 'coding']`; rejects `tags` whose joined length > 500 chars.
- `PinterestOptionsSchema`: rejects `captionOverride` > 500 chars and `altText` > 500 chars.
- `validatePlatformOptionsForPost`: fails when `caption` is 600 chars, `platforms` includes `'threads'`, and `platformOptions.threads?.captionOverride` is missing; passes when `captionOverride` is 450 chars.

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test packages/shared/src/schemas.test.ts`
Expected: FAIL on new schema validations.

- [ ] **Step 3: Update `packages/shared/src/schemas.ts`**

Add `captionOverride` to all six platform option schemas, add `altText` (Instagram/Threads/Pinterest), `replyControl` & `topicTag` (Threads), `selfDeclaredMadeForKids` & `tags` (YouTube), `commercialContent` & `musicConsent` (TikTok, with `.superRefine` blocking `SELF_ONLY` + `branded_content`/`both`), `MediaMetadataSchema` on `CreatePostSchema`/`UpdatePostSchema`, and `validatePlatformOptionsForPost`.

- [ ] **Step 4: Run tests and typecheck**

Run: `bun test packages/shared/ && bun run --filter @jadwaloka/shared typecheck`
Expected: PASS.

---

### Task 3: Server-Side Enforcement & TikTok `creator-info` Endpoint

**Files:**
- Modify: `apps/api/src/lib/post-creation.ts`
- Modify: `apps/api/src/routes/posts.ts:96-195`
- Modify: `apps/api/src/routes/bulk.ts`
- Modify: `apps/api/src/routes/social-accounts.ts:290-330`
- Test: `apps/api/src/routes/posts.test.ts`
- Test: `apps/api/src/routes/social-accounts.test.ts`

**Interfaces:**
- Consumes: `validatePlatformOptionsForPost`, `validateMediaMetadata`, `resolvePlatformCaption` from `@jadwaloka/shared`
- Produces:
  - `GET /v1/social-accounts/:id/tiktok-creator-info` returning `{ creatorNickname, privacyLevelOptions, commentDisabled, duetDisabled, stitchDisabled, maxVideoPostDurationSec }`
  - `createScheduledPost` enforcing `validatePlatformOptionsForPost` and `validateMediaMetadata` (when `mediaMetadata` provided)

- [ ] **Step 1: Write failing tests**

- In `apps/api/src/routes/social-accounts.test.ts`: test `GET /v1/social-accounts/:id/tiktok-creator-info` mocks `https://open.tiktokapis.com/v2/post/publish/creator_info/query/`, returns parsed fields, returns 400 if account is not TikTok, returns 502 if TikTok API fails.
- In `apps/api/src/routes/posts.test.ts`: test `POST /v1/posts` rejects a 600-char caption targeting `threads` without `captionOverride`, accepts it with `platformOptions.threads.captionOverride`, and rejects `mediaMetadata` violating Instagram aspect ratio (`0.5`).

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test apps/api/src/routes/posts.test.ts apps/api/src/routes/social-accounts.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement endpoint and validation wiring**

- Add `GET /:id/tiktok-creator-info` in `apps/api/src/routes/social-accounts.ts` (mirrors `/:id/pinterest-boards` auth/workspace/token decryption pattern).
- Wire `validatePlatformOptionsForPost` and `validateMediaMetadata` into `apps/api/src/lib/post-creation.ts` and `PATCH /v1/posts/:id` in `apps/api/src/routes/posts.ts`.
- Wire `validatePlatformOptionsForPost` into `apps/api/src/routes/bulk.ts` for target platforms.

- [ ] **Step 4: Run API tests and typecheck**

Run: `bun test apps/api/src/routes/posts.test.ts apps/api/src/routes/social-accounts.test.ts apps/api/src/routes/bulk.test.ts && bun run --filter @jadwaloka/api typecheck`
Expected: PASS.

---

### Task 4: Publisher Compliance & Resolved Caption Support

**Files:**
- Modify: `apps/api/src/publishers/instagram.ts:18-48`
- Modify: `apps/api/src/publishers/facebook.ts:6-32`
- Modify: `apps/api/src/publishers/tiktok.ts:4-43`
- Modify: `apps/api/src/publishers/youtube.ts:4-58`
- Modify: `apps/api/src/publishers/threads.ts:42-71`
- Modify: `apps/api/src/publishers/pinterest.ts:51-73`
- Test: `apps/api/src/publishers/publishers.test.ts`

**Interfaces:**
- Consumes: `resolvePlatformCaption` from `@jadwaloka/shared`

- [ ] **Step 1: Write failing tests in `apps/api/src/publishers/publishers.test.ts`**

Test cases:
- All 6 publishers use `captionOverride` when present in `input.options`.
- `instagramPublisher`: sends `alt_text` param when `options.altText` is set on image posts.
- `tiktokPublisher`: sends `brand_organic_toggle` / `brand_content_toggle` in `post_info` based on `options.commercialContent` (`your_brand` -> `brand_organic_toggle: true`, `branded_content` -> `brand_content_toggle: true`, `both` -> both `true`), and does NOT forward `captionOverride` / `musicConsent` / `commercialContent` raw keys to TikTok `post_info`.
- `youtubePublisher`: sends `status.selfDeclaredMadeForKids` and `snippet.tags` when provided.
- `threadsPublisher`: sends `reply_control`, `alt_text`, and `topic_tag` params when provided.
- `pinterestPublisher`: sends `alt_text` in `/v5/pins` body when provided.

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test apps/api/src/publishers/publishers.test.ts`
Expected: FAIL.

- [ ] **Step 3: Update all 6 publishers**

Use `resolvePlatformCaption(input.caption, input.options)` in each publisher, map the platform-specific compliance fields cleanly, and avoid spreading unknown keys into TikTok `post_info`.

- [ ] **Step 4: Run publisher tests and typecheck**

Run: `bun test apps/api/src/publishers/publishers.test.ts && bun run --filter @jadwaloka/api typecheck`
Expected: PASS.

---

### Task 5: Client Media Metadata Inspector & `composer-validation.ts`

**Files:**
- Create: `apps/app/src/lib/media-metadata.ts`
- Modify: `apps/app/src/lib/composer-validation.ts:13-115`
- Test: `apps/app/src/lib/composer-validation.test.ts`

**Interfaces:**
- Consumes: `validatePlatformCaption`, `validateMediaMetadata`, `resolvePlatformCaption`, `validateMediaSelection` from `@jadwaloka/shared`
- Produces:
  - `readBrowserMediaMetadata(file: File): Promise<{ width?: number; height?: number; durationSeconds?: number }>`
  - Extended `ComposerValidationInput` supporting `mediaMetadata`, `platformCaptions` (`Partial<Record<Phase1Platform, string>>`), `tiktokCreatorInfo`, `tiktokCommercialContent`, `tiktokMusicConsent`, `youtubeMadeForKids`, `threadsReplyControl`, `threadsTopicTag`, `altTexts`

- [ ] **Step 1: Write failing tests in `apps/app/src/lib/composer-validation.test.ts`**

Test cases:
- Base caption 600 chars + `threads` selected without override -> `errors.caption` or `errors.threads` set; with `platformCaptions.threads = 'ok'` -> valid.
- `instagram` selected + `mediaMetadata` aspect ratio `0.5` -> `errors.media` set.
- `tiktok` selected + `tiktokMusicConsent: false` -> `errors.tiktokMusicConsent` set.
- `tiktok` selected + `tiktokPrivacy: 'SELF_ONLY'` + `tiktokCommercialContent: 'branded_content'` -> `errors.tiktokPrivacy` set.
- `tiktok` selected + `mediaMetadata.durationSeconds: 120` when `tiktokCreatorInfo.maxVideoPostDurationSec: 60` -> `errors.media` set.

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test apps/app/src/lib/composer-validation.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `readBrowserMediaMetadata` and update `composer-validation.ts`**

Use `URL.createObjectURL` + `Image` (`naturalWidth`, `naturalHeight`) for images and `<video>` (`videoWidth`, `videoHeight`, `duration`) for videos with `URL.revokeObjectURL` cleanup in `finally`. Wire `validatePlatformCaption` and `validateMediaMetadata` into `validateComposerInput`.

- [ ] **Step 4: Run tests and typecheck**

Run: `bun test apps/app/src/lib/composer-validation.test.ts && bun run --filter @jadwaloka/app typecheck`
Expected: PASS.

---

### Task 6: Buffer-Style Per-Platform Tabs & App-Review Compliance UI in `Composer.tsx`

**Files:**
- Modify: `apps/app/src/lib/api.ts` (add `getTikTokCreatorInfo`)
- Modify: `apps/app/src/lib/types.ts` (add `TikTokCreatorInfo`, `PlatformOptions` updates)
- Modify: `apps/app/src/pages/Composer.tsx`

**Interfaces:**
- Consumes: `PLATFORM_RULES`, `resolvePlatformCaption`, `countHashtags` from `@jadwaloka/shared`; `readBrowserMediaMetadata` and `validateComposerInput` from `apps/app/src/lib/`

- [ ] **Step 1: Add `getTikTokCreatorInfo` to `apps/app/src/lib/api.ts` and types to `apps/app/src/lib/types.ts`**

Fetch `GET /v1/social-accounts/:id/tiktok-creator-info` when a TikTok account is selected in Composer.

- [ ] **Step 2: Add pre-flight media metadata reading on file selection in `Composer.tsx`**

Call `readBrowserMediaMetadata(file)` when a file is chosen, store `{ width, height, durationSeconds }` in state, display a compact media badge (`1080×1920 · 0:24`), and pass `mediaMetadata` in `POST /v1/posts`.

- [ ] **Step 3: Build Buffer-style per-platform tabs & compliance controls in `Composer.tsx`**

- Render **"Base Post"** + one tab per selected platform (`Instagram`, `Facebook`, `TikTok`, `YouTube`, `Threads`, `Pinterest`) with live char counter (`N / max`) and warning badge if base caption exceeds that platform's limit.
- Each platform tab offers **"Customize caption for [Platform]"** (`captionOverride`) plus its specific fields:
  - **TikTok:** Creator nickname banner, privacy dropdown populated from `creatorInfo.privacyLevelOptions` (no default pre-selected), disabled interaction checkboxes if creator disabled them, commercial content disclosure (`None` / `Your Brand` / `Branded Content` / `Both`), and mandatory music-usage consent checkbox. Fail-closed with retry button if `creatorInfo` fails to load.
  - **YouTube:** Title (`1–100`), Description (`<= 5,000`), Privacy, **Made for Kids** explicit toggle (`selfDeclaredMadeForKids`), Tags input, and Shorts guidance badge when vertical `<= 180s`.
  - **Instagram:** Hashtag counter (`N / 30`), `Alt Text` input for images.
  - **Threads:** `500`-char counter, `Reply Control` select, `Topic Tag` input, `Alt Text` input.
  - **Pinterest:** `500`-char description counter, `Board` select, `Destination Link` (`https://`), `Title`, `Alt Text` input.

- [ ] **Step 4: Run full workspace verification**

Run: `bun run typecheck && bun test`
Expected: All typechecks and tests pass across `packages/shared`, `apps/api`, and `apps/app`.
