# Design Document: Buffer-Style Platform Rules & App-Review Compliance

**Task ID:** `TASK-PLATFORM-RULES`  
**Status:** Draft (Awaiting Human Approval)  
**Selected Approach:** Approach 2 — Buffer-Style Per-Platform Overrides + Guardrails

---

## 1. Intent & Why

Postinger currently supports publishing to six platforms (`instagram`, `facebook`, `tiktok`, `youtube`, `threads`, `pinterest`), but validation is mostly one-size-fits-all:
- A single global `2,200`-character caption limit (`CAPTION_MAX_LENGTH`), which overflows **Threads** (`500` chars) and **Pinterest** (`500` chars).
- Basic MIME and file-size checks (`10 MB` image / `50 MB` video) with no aspect-ratio, resolution, or video-duration checks.
- Missing platform app-review requirements — most critically TikTok's UX & Content Posting API rules (`creator_info/query`, no pre-selected privacy default, commercial content disclosure, music-usage consent) and YouTube's `selfDeclaredMadeForKids` declaration.

**Why this matters:**
1. **Prevent failed publishes** by catching invalid captions, media dimensions/durations, and missing metadata before upload or scheduling.
2. **Pass platform app reviews** (TikTok, Meta/Instagram/Facebook/Threads, YouTube, Pinterest) by implementing every required disclosure, consent, and API constraint.
3. **Deliver a Buffer-style Composer experience** where users can write one base post and customize captions/options per platform without losing cross-posting convenience.

---

## 2. Goals, Non-Goals, & Anti-Goals

### Goals
- Centralize all 6 platforms' limits and rules in a single `PLATFORM_RULES` registry in `packages/shared`.
- Support **per-platform caption overrides** (`captionOverride`) and expanded `PlatformOptionsSchema` stored in `post_targets.platform_options` (no breaking DB schema migration).
- Validate **media metadata** (width, height, aspect ratio, video duration) client-side before upload and enforce platform rules consistently across Composer, `POST/PATCH /v1/posts`, Bulk CSV, MCP, and publishers.
- Implement **app-review compliance flows** for TikTok, Meta (Instagram/Facebook/Threads), YouTube, and Pinterest.

### Non-Goals
- Multi-media carousels, Instagram/Facebook Stories, or TikTok Photo Mode (Postinger remains `max(1)` media attachment per post).
- Changing `FREE_TIER_QUOTAS` (`10 MB` image / `50 MB` video) or `DAILY_PUBLISH_LIMITS`.
- Billing or paid-tier feature gating.

### Anti-Goals
- **Silently truncating captions** at publish time without user awareness (e.g., slicing a 2,200-char caption to 500 chars for Threads). If a target platform's resolved caption exceeds its limit, validation must fail loudly with a clear Indonesian error.
- **Pre-selecting TikTok privacy** (`PUBLIC_TO_EVERYONE` etc.) by default — TikTok app review explicitly forbids default privacy selection.
- **Duplicating platform limits** across frontend and backend; all constants and validators must live in `packages/shared`.

---

## 3. Constraints

- **Runtime & Stack:** Bun, TypeScript, Hono (`apps/api`), React + Vite (`apps/app`), Zod (`packages/shared`), Supabase Postgres (`packages/db`).
- **Database:** Reuse `post_targets.platform_options` (JSONB) for per-platform overrides (`captionOverride`, `altText`, compliance flags) so `posts.caption` remains the base caption and existing queries/migrations stay intact.
- **Localization:** All user-facing validation errors must be added to `MESSAGES_ID` in `packages/shared/src/constants.ts`.
- **Security:** Proxy all platform metadata queries (e.g., TikTok `creator_info/query`) server-side using encrypted workspace-scoped tokens; never expose OAuth tokens to the browser.

---

## 4. Approaches Considered

1. **Approach 1 — Strict Shared-Post Guardrails Only:** Enforce the strictest selected platform's limits on the shared caption/media (e.g. IG + Threads caps caption at 500 chars). Simple, but degrades cross-posting UX.
2. **Approach 2 — Buffer-Style Per-Platform Overrides + Guardrails *(Selected)*:** Central `PLATFORM_RULES` registry + per-platform `captionOverride` and platform-specific options in `platform_options` + tabbed Buffer-style Composer UI. Solves failed publishes, passes app reviews, and gives users clean per-network customization without DB migrations.
3. **Approach 3 — Full Multi-Format Expansion:** Approach 2 plus carousels/Stories/Photo Mode. Over-scoped; requires multi-asset Tigris storage and publisher rewrites.

---

## 5. Platform Rules Matrix (`PLATFORM_RULES`)

| Platform | Caption / Text Limit | Media Requirement | Image Rules | Video Rules | Required / Compliance Options |
|---|---|---|---|---|---|
| **Instagram** | `2,200` chars; max `30` hashtags | Image or Video required | **JPEG** (`<= 8 MB` IG API limit; reject WebP/PNG > 8 MB or non-JPEG to prevent Graph API rejection), aspect ratio `4:5` (`0.8`) to `1.91:1` (`1.91`), min width `320px` | MP4/MOV, `<= 50 MB`, Reels aspect ratio `9:16` recommended (`0.01:1`–`10:1` accepted by API), duration `3s`–`900s` (15m) | Optional `altText` (max `1,000` chars, images) |
| **Facebook** | `63,206` chars (base composer `2,200`; override up to `63,206`) | Text, Image, or Video | JPEG/PNG/WebP, `<= 10 MB` | MP4/MOV, `<= 50 MB`, duration `1s`–`14,400s` (4h) | `{}` (Page feed/photo/video) |
| **TikTok** | `2,200` chars | Video required | Not supported | MP4/MOV/WebM, `<= 50 MB`, min `360x360`, duration `3s` to `creator_info.max_video_post_duration_sec` (fallback `600s`) | **App Review:** `privacyLevel` (no default, must match `creator_info`), `disableComment/Duet/Stitch` (respecting creator flags), `commercialContent` (`none` \| `your_brand` \| `branded_content` \| `both`; `SELF_ONLY` blocked if `branded_content`), `musicConsent: true` |
| **YouTube** | Title `1–100` chars; Description `<= 5,000` chars | Video required | Not supported | MP4/MOV/WebM, `<= 50 MB`, duration `>= 1s` | `title`, `description` (defaults to resolved caption), `privacyStatus` (`public\|unlisted\|private`), `selfDeclaredMadeForKids` (boolean, explicit UI choice), optional `tags` (`<= 500` total chars) |
| **Threads** | **`500` chars** (strict API limit) | Text, Image, or Video | JPEG/PNG/WebP, `<= 10 MB` (Threads max 8 MB), aspect ratio `<= 10:1`, min width `320px` | MP4/MOV, `<= 50 MB`, duration `<= 300s` (5m) | Optional `replyControl` (`everyone\|accounts_you_follow\|mentioned_only`), `altText` (`<= 1,000` chars), `topicTag` (`1–50` chars, no `.` or `&`) |
| **Pinterest** | **`500` chars** description (strict API v5 limit); Title `<= 100` chars | Image or Video required | JPEG/PNG/WebP, `<= 10 MB`, min `100x100` | MP4/MOV/WebM, `<= 50 MB`, duration `4s`–`900s` (15m) | `boardId` required, `link` (`https://`) required, optional `title` (`<= 100` chars), optional `altText` (`<= 500` chars) |

---

## 6. Architecture & Data Flow

### 6.1 Shared Rules & Validation (`packages/shared`)
- Add `packages/shared/src/platform-rules.ts` exporting `PLATFORM_RULES` and pure helpers:
  - `resolvePlatformCaption(baseCaption, platform, platformOptions)` → returns `captionOverride?.trim() || baseCaption.trim()`.
  - `countHashtags(text)` → enforces Instagram's `<= 30` hashtag rule.
  - `validatePlatformCaption(platform, resolvedCaption)` → checks non-empty + platform `maxCaptionLength` + hashtag cap.
  - `validateMediaMetadata(platforms, mediaMeta)` → checks `width`, `height`, aspect ratio (`width / height`), and `durationSeconds` against every selected platform.
- Update `PlatformOptionsSchema` in `packages/shared/src/schemas.ts`:
  - Allow optional `captionOverride` (trimmed string, validated per platform's max length) on all 6 platform option schemas.
  - Add platform-specific fields (`altText`, `replyControl`, `topicTag`, `selfDeclaredMadeForKids`, `tags`, TikTok `commercialContent` & `musicConsent`).
- Accept optional `mediaMetadata?: { width?: number; height?: number; durationSeconds?: number }` on `CreatePostSchema` and `PatchPostSchema` (populated by Composer from browser `Image` / `<video>` metadata before presign/submit).

### 6.2 TikTok Creator Info Endpoint (`apps/api`)
- Add `GET /v1/social-accounts/:id/tiktok-creator-info` (auth + workspace-scoped):
  - Calls `POST https://open.tiktokapis.com/v2/post/publish/creator_info/query/` with the account's decrypted access token.
  - Returns `creatorNickname`, `privacyLevelOptions`, `commentDisabled`, `duetDisabled`, `stitchDisabled`, `maxVideoPostDurationSec`.
  - Composer fetches this when a TikTok account is selected, disables unsupported interaction toggles, enforces `maxVideoPostDurationSec`, and requires explicit privacy + commercial-content + music-consent selection. If `creator_info/query` fails, Composer blocks TikTok submission and shows a retry action (fail-closed).

### 6.3 Buffer-Style Composer UX (`apps/app`)
- **Base Post View:** Single caption editor + media uploader + schedule picker.
- **Per-Platform Tabs:** Rendered below/beside the editor for each selected platform (`Instagram`, `Facebook`, `TikTok`, `YouTube`, `Threads`, `Pinterest`), showing:
  - Live character counter against that platform's limit (e.g., `412 / 500` for Threads/Pinterest).
  - Visual badge if the base caption exceeds the platform's limit, with a one-click **"Customize for [Platform]"** toggle that unlocks `captionOverride`.
  - Platform-specific fields & compliance checkboxes (e.g. TikTok commercial disclosure + music consent; YouTube `Made for Kids` + `Shorts` indicator; Pinterest `altText`).
- **Pre-Flight Media Inspector:** Reads `naturalWidth`/`naturalHeight` for images and `videoWidth`/`videoHeight`/`duration` for videos in-browser on file selection, blocking incompatible media immediately with exact Indonesian guidance.

### 6.4 Publishers (`apps/api/src/publishers/*.ts`)
- Resolve caption via `resolvePlatformCaption(input.caption, platform, input.options)`.
- Pass new compliance fields to platform APIs:
  - **TikTok:** `brand_organic_toggle`, `brand_content_toggle` in `post_info`.
  - **YouTube:** `status.selfDeclaredMadeForKids`, `snippet.tags`.
  - **Threads:** `reply_control`, `alt_text`, `topic_tag`.
  - **Pinterest:** `alt_text`.
  - **Instagram:** `alt_text` (for images).

### 6.5 Bulk CSV & MCP Compatibility
- **Bulk CSV (`apps/api/src/routes/bulk.ts`):** Continues using `caption` as base caption; validates resolved caption against each target platform's limit so Threads/Pinterest rows > 500 chars fail validation cleanly at import time. YouTube `selfDeclaredMadeForKids` defaults to `false` for schema backward compatibility while Composer renders an explicit toggle.
- **MCP (`apps/api/src/routes/mcp.ts`):** `create_draft` and `schedule_post` validate against `validatePlatformCaption` and `PlatformOptionsSchema`.

---

## 7. What's Left to the Builder (OpenCode)

- Exact UI layout/styling of the Buffer-style platform tabs and TikTok compliance panel in `apps/app/src/pages/Composer.tsx`.
- Unit and route tests in `packages/shared`, `apps/app`, and `apps/api` covering all 6 platforms' boundary conditions, per-platform caption overrides, and TikTok `creator_info` mocking.
- Deciding whether to cache `creator_info` briefly in-memory/per-session in the Composer UI.
