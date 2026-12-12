# Jadwaloka Chrome & Firefox Browser Extension Design

**Date:** 2026-12-07
**Status:** Ready for Approval
**Workspaces:** `apps/extension` (`@jadwaloka/extension`), `apps/app` (auth handoff route), `apps/api` (CORS update)

---

## 1. Intent & Why

Jadwaloka users want a fast, Buffer-style browser extension for Chrome and Firefox so they can capture and publish content while browsing—without switching tabs to `app.jadwaloka.id`.

Specifically, it serves three daily workflows for Jadwaloka users:
1. **Quick-sharing articles they read:** One click (or shortcut) captures the page title, URL, Open Graph metadata, and any highlighted quote into a ready-to-post composer.
2. **Curating visual inspiration/images:** Right-clicking any image on a webpage (or picking from images on the page) attaches it directly to a post.
3. **Managing a team’s content queue:** Switching between team workspaces, picking target social accounts, scheduling or publishing immediately, and reviewing/rescheduling/cancelling upcoming scheduled posts.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Cross-browser parity:** Single codebase targeting both **Chrome (MV3)** and **Firefox (MV3)**.
- **Publish Now & Schedule:** Support immediate publishing (`publishNow: true`) and scheduled publishing (`scheduledAt`) using Jadwaloka’s existing pipeline.
- **In-Page Floating Modal:** Classic Buffer-style overlay rendered inside a **Shadow DOM** so users can keep the page visible, highlight text, or pick images without losing their draft.
- **Popup Fallback:** Automatically fall back to a standard extension popup on browser-restricted pages (`chrome://`, `about:`, `addons.mozilla.org`, `chromewebstore.google.com`, or strict CSP failures).
- **Team Queue Management:** Workspace switcher (`X-Workspace-Id`), multi-account selection, and a **Queue** tab to view, reschedule, and cancel `scheduled` posts.
- **Monorepo Reuse:** Reuse `@jadwaloka/shared` (Zod schemas, platform character/media rules, constants) and Jadwaloka’s existing `/v1/*` API endpoints.

### Non-Goals
- **Drafts:** Explicitly deferred. Only `Publish Now` and `Schedule` are in scope.
- **Connecting new social accounts:** Users connect/manage OAuth social accounts in `app.jadwaloka.id`; the extension links out if a workspace has no connected accounts.
- **Bulk CSV, AI captioning, or Analytics:** Out of scope for v1.

### Anti-Goals
- **CSS leakage:** Host-page styles must never break the modal, and modal styles must never affect the host page.
- **CORS/CSP breakage:** Content scripts must never make direct cross-origin API calls to `apps/api`; all API requests run through the extension background script.
- **Single-workspace lock-in:** Do not use single-workspace `agent_tokens` or `/oauth/*` tokens for v1, as they prevent switching between team workspaces.
- **Secret exposure:** Never bundle Supabase service keys or private credentials in the extension.

---

## 3. Constraints

- **Monorepo:** Bun + Turbo monorepo. Extension lives in `apps/extension` (`@jadwaloka/extension`).
- **UI & Shared Stack:** Preact + TypeScript + `@jadwaloka/shared` (matching `apps/app`).
- **Existing API Auth:** `apps/api` authenticates users via Supabase JWT (`Authorization: Bearer <jwt>`) and scopes workspace calls via `X-Workspace-Id`.
- **Browser MV3 Differences:** Chrome MV3 uses `background.service_worker`; Firefox MV3 uses `background.scripts` and requires `browser_specific_settings.gecko.id`.
- **API CORS:** `apps/api/src/index.ts` (`globalCorsMiddleware`) currently rejects `chrome-extension://` and `moz-extension://` origins and must be updated to allow them for Bearer-authenticated `/v1/*` routes.

---

## 4. Approaches Considered

| Approach | Summary | Trade-offs | Decision |
|---|---|---|---|
| **1. WXT + Preact (`apps/extension`)** | Vite-based WebExtension framework (`wxt`) with Preact, file-based entrypoints, `createShadowRootUi`, and built-in Chrome/Firefox MV3 + zip packaging. | Adds `wxt` dependency, but eliminates custom MV3 dual-manifest glue, Shadow DOM boilerplate, and HMR setup. | **Selected** |
| **2. Pure Vite + Preact** | Custom Vite multi-entry config + `webextension-polyfill` + custom manifest generator script. | Zero new framework deps, but requires maintaining custom dual-browser MV3 build, HMR, and Shadow DOM mounting. | Not selected |
| **3. Separate Chrome/Firefox apps or `iframe`** | Separate codebases or embedding `app.jadwaloka.id` in an `iframe`. | Doubles maintenance; `iframe` is blocked by `X-Frame-Options`/CSP and cannot cleanly extract page DOM/images. | Dropped |

---

## 5. Architecture & Design

### 5.1 Workspace Structure (`apps/extension`)
- Package name: `@jadwaloka/extension`
- Dependencies: `wxt`, `preact`, `@jadwaloka/shared`, `@supabase/supabase-js`.
- Environment variables (public only, matching `apps/app`):
  - `WXT_PUBLIC_API_URL` (e.g., `https://api.jadwaloka.id` / `http://localhost:8789`)
  - `WXT_PUBLIC_SUPABASE_URL`
  - `WXT_PUBLIC_SUPABASE_ANON_KEY`
  - `WXT_PUBLIC_APP_URL` (e.g., `https://app.jadwaloka.id`)

### 5.2 Authentication & Workspace Switching
- **Supabase Auth in Background Script:** Initialize `@supabase/supabase-js` in the background script with a custom storage adapter backed by `browser.storage.local` (`persistSession: true`, `autoRefreshToken: true`).
- **Sign-In Methods:**
  1. **Email & Password** form inside the extension (`supabase.auth.signInWithPassword`).
  2. **Google OAuth via `app.jadwaloka.id` Handoff:** Extension opens `https://app.jadwaloka.id/extension-auth` (a lightweight route in `apps/app` already allowlisted in Supabase Auth) in a new tab with a one-time `state` / extension callback parameter. Once the user signs in on `app.jadwaloka.id`, the handoff page posts/passes the Supabase session (`access_token` + `refresh_token`) back to the extension (via `browser.runtime.sendMessage` using `externally_connectable` on Chrome / an extension-matched content bridge or custom redirect hash on Firefox) and closes the tab.
- **Workspace State:**
  - Fetch workspaces via `GET /v1/workspaces`.
  - Persist `activeWorkspaceId` in `browser.storage.local` (defaulting to the first workspace).
  - Include `Authorization: Bearer <access_token>` and `X-Workspace-Id: <activeWorkspaceId>` on workspace-scoped API calls.

### 5.3 Triggers, On-Demand Injection & Fallback Behavior
- **No `<all_urls>` Host Permission *(Architect Call)*:** Use `activeTab` + `scripting.executeScript` to inject the content script on-demand only when the user invokes the extension (toolbar click, keyboard shortcut, or context menu), avoiding broad `<all_urls>` store permission warnings.
1. **Toolbar Icon (`action.onClicked`):** Injects the Shadow DOM modal script into the active tab (or toggles it if already mounted) and passes captured page context.
2. **Restricted-Page Fallback:** If the active tab URL is restricted (`chrome://`, `about:`, `edge://`, `moz-extension://`, Chrome Web Store / AMO) or `scripting.executeScript` fails (e.g., strict CSP), open the extension **Popup** (`entrypoints/popup/`) rendering the exact same Preact `<ExtensionApp />` component.
3. **Keyboard Shortcut:** `commands` entry (`Alt+Shift+P`) triggers the same toggle flow as the toolbar icon.
4. **Context Menus (`contextMenus`):**
   - `Share page with Jadwaloka` (page context) -> injects/opens modal with page title, URL, OG image.
   - `Share quote with Jadwaloka` (selection context) -> injects/opens modal with `"<selectionText>"` + page URL.
   - `Share image with Jadwaloka` (image context) -> injects/opens modal with `srcUrl` pre-attached + page URL.

### 5.4 Page Capture & Media Handling
- **Page Metadata Extraction (Content Script):**
  - Reads `document.title`, `location.href`, `window.getSelection()?.toString().trim()`.
  - Reads `og:title`, `og:description`, `og:image`, `twitter:image`.
  - Collects candidate `<img>` elements on the page (deduped by URL, filtered to `naturalWidth >= 200 && naturalHeight >= 200`, capped at e.g. 20) for the `[Swap]` image picker.
- **Image Attachment Flow:**
  - User sees the pre-selected image (right-clicked image, or `og:image` if present) and can click `[Swap]` to pick another page image or remove it.
  - On **Schedule** or **Publish Now**, if an external image URL is attached:
    1. Background script calls `POST /v1/uploads/from-url` (`{ url }`) to import the image into Jadwaloka’s media storage and obtain `mediaAssetId`.
    2. If `from-url` fails (e.g., hotlink-protected image that only loads in the user’s browser), surface a clear inline error with an option to post without the image or upload a local file via `POST /v1/uploads/presign`.

### 5.5 UI Design (Shadow DOM Floating Modal & Popup)
- **Shadow DOM Isolation:** Mounted via WXT `createShadowRootUi` (`cssInjectionMode: 'ui'`) as a fixed top-right floating card (`width: 420px`, `max-height: 85vh`, draggable or cleanly positioned with backdrop-optional non-blocking feel) so the user can still scroll/read the page behind it.
- **Visual Language:** Matches `apps/app` (`#5b4ce6` primary purple, clean white cards, subtle `#e5e7eb` borders, accessible focus rings).
- **Header:** Jadwaloka mark, Workspace selector dropdown, `[Compose | Queue]` segmented tabs, Close (`×` / `Esc`).
- **Compose Tab:**
  - **Target Accounts & Platform Scope:** Horizontal wrapping pills from `GET /v1/social-accounts?status=connected`:
    - **Supported in v1:** `facebook`, `threads`, `instagram`, and `pinterest`.
    - **Video-only platforms (`youtube`, `tiktok`):** Shown disabled/greyed with a `"Video posts are only supported in app.jadwaloka.id"` tooltip (or filtered into a collapsed note) so users know why they aren't selectable.
  - **Caption Editor:** Pre-filled with quote/title + URL; live character counter using `@jadwaloka/shared` `platform-rules.ts` (showing the tightest limit among selected accounts, e.g., `500` for Threads) and inline validation errors before submit.
  - **Platform-Specific Options (`platformOptions`):**
    - **Pinterest:** When a Pinterest account is selected, fetch boards via `GET /v1/social-accounts/:id/pinterest-boards` and render a compact **Board** selector (`platformOptions.pinterest.boardId`) plus a **Destination Link** input (`platformOptions.pinterest.link`) pre-filled with the captured page URL.
    - **Instagram:** Enforce image requirement (disable submit with a clear inline hint if no image is attached) and validate/convert non-JPEG images or warn on unsupported aspect ratios (`0.8`–`1.91`) per `platform-rules.ts`.
  - **Media Preview:** Thumbnail of attached image + `[Swap]` / `[Remove]` controls (or `[+ Add image from page]` if none attached).
  - **Footer Actions:**
    - Schedule selector with quick presets (`In 1 hour`, `Tomorrow 9:00 AM`, `Custom date & time` in local timezone) + **`Schedule`** button.
    - **`Publish Now`** button (`publishNow: true`).
    - Success toast with link to view in `app.jadwaloka.id` or switch to the **Queue** tab.
- **Queue Tab:**
  - Fetches `GET /v1/posts?status=scheduled&limit=20` for the active workspace.
  - Displays each scheduled post’s caption preview, target account badges, and scheduled timestamp.
  - Inline actions: **Reschedule** (`PATCH /v1/posts/:id` with new `scheduledAt`) and **Cancel** (`DELETE /v1/posts/:id` with confirmation).

### 5.6 Backend & Web App Changes (`apps/api`, `apps/app`)
- **`apps/api/src/index.ts`:** Update `globalCorsMiddleware` to allow `chrome-extension://*` and `moz-extension://*` origins. (Safe because `/v1/*` routes use Bearer JWT auth, not cookies.)
- **`apps/app`:** Add `/extension-auth` route to handle Google OAuth login and pass the Supabase session (`access_token` + `refresh_token`) back to the extension tab/bridge, then close.

---

## 6. What’s Left to the Builder

- Configure `wxt.config.ts` with Chrome MV3 and Firefox MV3 (`browser_specific_settings.gecko`) permissions (`activeTab`, `contextMenus`, `storage`, `scripting`) and `host_permissions` for `apps/api` and `app.jadwaloka.id` (for the auth handoff bridge).
- Implement the background message router (`extension <-> background <-> apps/api`) so all network calls and auth token refreshes happen in one place.
- Build the shared `<ExtensionApp />` Preact UI used by both the Shadow DOM modal and the Popup fallback.
- Add extension icon assets (`16`, `32`, `48`, `128`) and unit tests for page capture, validation, and background API client.
- Wire `apps/extension` scripts (`dev`, `build`, `build:firefox`, `typecheck`, `test`) into `package.json` / `turbo.json`.
