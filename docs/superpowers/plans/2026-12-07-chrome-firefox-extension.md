# Jadwaloka Chrome & Firefox Browser Extension Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a cross-browser (Chrome & Firefox MV3) Buffer-style browser extension (`apps/extension`) that lets Jadwaloka users quick-share articles, curate images, and manage their team’s scheduled content queue via an In-Page Floating Modal (with Popup fallback).

**Architecture:** A single WXT + Preact + TypeScript workspace (`apps/extension`) compiles both Chrome MV3 (`service_worker`) and Firefox MV3 (`background.scripts`) targets while reusing `@jadwaloka/shared`. The background script owns Supabase JWT auth, `X-Workspace-Id` state, context menus, on-demand `activeTab` + `scripting.executeScript` injection, and all `apps/api` network calls; the UI renders `<ExtensionApp />` inside a Shadow DOM floating modal (or Popup fallback on restricted pages), with Google OAuth routed through an `apps/app` `/extension-auth` handoff page.

**Tech Stack:** WXT, Preact, TypeScript, `@jadwaloka/shared`, `@supabase/supabase-js`, Hono (`apps/api`), Bun (`bun test`, Turbo).

**Spec:** `docs/superpowers/specs/2026-12-07-chrome-firefox-extension-design.md`

## Global Constraints

- **Scope:** Only `Publish Now` (`publishNow: true`) and `Schedule` (`scheduledAt`) are supported; drafts are out of scope.
- **Platform Support:** Only `facebook`, `threads`, `instagram`, and `pinterest` are selectable in v1; video-only `youtube` and `tiktok` accounts must be shown disabled.
- **Permissions:** Do NOT request `<all_urls>` host permissions; use `activeTab`, `scripting`, `contextMenus`, and `storage`, plus `host_permissions` only for `apps/api` and `app.jadwaloka.id`.
- **Isolation & Security:** All API requests to `apps/api` must run in the extension background script (never from content scripts); UI must mount inside a Shadow DOM (`cssInjectionMode: 'ui'`); never bundle service-role keys.
- **Coding Style:** 2-space indentation, semicolons, single quotes, `camelCase` functions/vars, `PascalCase` components/types, `*.test.ts` beside code.

## Review Focus

1. **Restricted-URL & CSP Injection Failure:** Toolbar click or shortcut on `chrome://`, `about:`, `moz-extension://`, store domains, or strict-CSP pages must fall back cleanly to the Popup instead of throwing an unhandled rejection (tested in Task 6).
2. **Untrusted `/extension-auth` Handoff Spoofing:** An arbitrary tab or script posting a `JADWALOKA_EXTENSION_AUTH` message without a matching one-time `state` nonce must be rejected by the extension background/bridge (tested in Task 2 & Task 6).
3. **Hotlink-Protected or Unreachable Image Import:** When `POST /v1/uploads/from-url` fails (4xx/5xx or network error), the composer must preserve the user's caption and let them retry, swap, or remove the image without losing their post (tested in Task 4 & Task 7).
4. **Cross-Platform Validation Conflicts:** Selecting `instagram` without an image, or `pinterest` without `boardId`/`link`, or exceeding `threads` 500-char limit when `facebook` + `threads` are both selected must block submission with an inline message before hitting the API (tested in Task 7).
5. **Expired Session / Missing Workspace Header:** A `401` or `403` from `apps/api` when switching workspaces or submitting a post must surface a clear re-auth or workspace-refresh error rather than silently failing (tested in Task 4).

---

### Task 1: Allow Extension Origins in API CORS (`apps/api`)

**Files:**
- Modify: `apps/api/src/index.ts:29-63`
- Test: `apps/api/src/routes/extension-cors.test.ts`

**Interfaces:**
- Consumes: `globalCorsMiddleware` in `apps/api/src/index.ts`
- Produces: CORS headers allowing `chrome-extension://*` and `moz-extension://*` origins on `/v1/*` routes.

- [ ] **Step 1: Write the failing test**

Create `apps/api/src/routes/extension-cors.test.ts`:
```ts
import { describe, expect, it } from 'bun:test';
import app from '../index';

describe('extension CORS origins', () => {
  it('allows chrome-extension:// and moz-extension:// origins on /v1/health', async () => {
    for (const origin of [
      'chrome-extension://abcdefghijklmnopabcdefghijklmnop',
      'moz-extension://12345678-1234-1234-1234-1234567890ab',
    ]) {
      const res = await app.request('/v1/health', {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Authorization, Content-Type, X-Workspace-Id',
        },
      });
      expect(res.status).toBe(204);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe(origin);
      expect(res.headers.get('Access-Control-Allow-Headers')).toContain('X-Workspace-Id');
    }
  });

  it('rejects untrusted https origins', async () => {
    const res = await app.request('/v1/health', {
      method: 'GET',
      headers: { Origin: 'https://evil.example.com' },
    });
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test apps/api/src/routes/extension-cors.test.ts`
Expected: FAIL because `Access-Control-Allow-Origin` is empty/null for extension origins and `X-Workspace-Id` is not in `allowHeaders`.

- [ ] **Step 3: Update `globalCorsMiddleware` in `apps/api/src/index.ts`**

Add `/^(chrome|moz)-extension:\/\/[a-z0-9-]+$/i.test(origin)` to `globalCorsMiddleware` `origin` callback and add `'X-Workspace-Id'` to `allowHeaders` in `apps/api/src/index.ts:47-74`.

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test apps/api/src/routes/extension-cors.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/index.ts apps/api/src/routes/extension-cors.test.ts
git commit -m "feat(api): allow chrome and firefox extension origins in CORS"
```

---

### Task 2: Web App `/extension-auth` Google OAuth Handoff (`apps/app`)

**Files:**
- Create: `apps/app/src/lib/extension-auth.ts`
- Create: `apps/app/src/lib/extension-auth.test.ts`
- Create: `apps/app/src/pages/ExtensionAuth.tsx`
- Modify: `apps/app/src/app.tsx:1-44`

**Interfaces:**
- Consumes: `supabase` from `apps/app/src/lib/supabase.ts`
- Produces: `buildExtensionAuthPayload(params: { state: string; accessToken: string; refreshToken: string })` and `/extension-auth` route posting `JADWALOKA_EXTENSION_AUTH` to `window.postMessage` with `window.location.origin`.

- [ ] **Step 1: Write the failing test**

Create `apps/app/src/lib/extension-auth.test.ts`:
```ts
import { describe, expect, it } from 'bun:test';
import {
  buildExtensionAuthPayload,
  parseExtensionAuthState,
} from './extension-auth';

describe('extension-auth helpers', () => {
  it('validates non-empty alphanumeric/hyphen state parameter', () => {
    expect(parseExtensionAuthState('?ext_state=abc-123_XYZ')).toBe('abc-123_XYZ');
    expect(parseExtensionAuthState('?ext_state=')).toBeNull();
    expect(parseExtensionAuthState('')).toBeNull();
    expect(parseExtensionAuthState('?ext_state=<script>')).toBeNull();
  });

  it('builds typed handoff payload', () => {
    expect(
      buildExtensionAuthPayload({
        state: 'state-1',
        accessToken: 'at-1',
        refreshToken: 'rt-1',
      })
    ).toEqual({
      type: 'JADWALOKA_EXTENSION_AUTH',
      state: 'state-1',
      accessToken: 'at-1',
      refreshToken: 'rt-1',
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test apps/app/src/lib/extension-auth.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `extension-auth.ts`, `ExtensionAuth.tsx`, and route in `app.tsx`**

- `apps/app/src/lib/extension-auth.ts`: Export `ExtensionAuthPayload`, `parseExtensionAuthState(search: string): string | null` (regex `/^[a-zA-Z0-9_-]{8,128}$/` or `>= 1` safe chars matching tests), and `buildExtensionAuthPayload(...)`.
- `apps/app/src/pages/ExtensionAuth.tsx`: Reads `ext_state` from `window.location.search` (persisted in `sessionStorage` across Google OAuth redirect). If no active Supabase session, renders a "Sign in with Google to connect Jadwaloka Extension" button calling `supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin + '/extension-auth' } })`. Once session exists and `ext_state` is valid, emits `window.postMessage(buildExtensionAuthPayload(...), window.location.origin)` and displays "Extension connected! You can close this tab."
- `apps/app/src/app.tsx`: Add `<Route path="/extension-auth" component={ExtensionAuth} />`.

- [ ] **Step 4: Run tests & typecheck**

Run: `bun test apps/app/src/lib/extension-auth.test.ts && bun run typecheck -w @jadwaloka/app`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/app/src/lib/extension-auth.ts apps/app/src/lib/extension-auth.test.ts apps/app/src/pages/ExtensionAuth.tsx apps/app/src/app.tsx
git commit -m "feat(app): add /extension-auth Google OAuth handoff page"
```

---

### Task 3: Scaffold `apps/extension` with WXT + Preact for Chrome & Firefox

**Files:**
- Create: `apps/extension/package.json`
- Create: `apps/extension/tsconfig.json`
- Create: `apps/extension/wxt.config.ts`
- Create: `apps/extension/public/icon/16.png`, `32.png`, `48.png`, `128.png` (or SVG/PNG icons)
- Create: `apps/extension/entrypoints/background.ts` (minimal stub)
- Create: `apps/extension/entrypoints/popup/index.html` & `entrypoints/popup/main.tsx` (minimal stub)

**Interfaces:**
- Consumes: `@jadwaloka/shared`, `wxt`, `preact`, `@preact/preset-vite`
- Produces: Working `bun run build` (Chrome MV3) and `bun run build:firefox` (Firefox MV3) in `apps/extension`.

- [ ] **Step 1: Install WXT & scaffold `apps/extension` config**

Create `apps/extension/package.json` (`@jadwaloka/extension`) with scripts:
- `"dev": "wxt"`
- `"dev:firefox": "wxt -b firefox"`
- `"build": "wxt build"`
- `"build:firefox": "wxt build -b firefox"`
- `"zip": "wxt zip && wxt zip -b firefox"`
- `"typecheck": "wxt prepare && tsc --noEmit"`
- `"test": "bun test"`

Create `apps/extension/wxt.config.ts`:
- Configure `@preact/preset-vite` in `vite` hook.
- Configure `manifest`:
  - `name: 'Jadwaloka'`
  - `permissions: ['activeTab', 'contextMenus', 'storage', 'scripting']`
  - `host_permissions` for `https://api.jadwaloka.id/*`, `https://app.jadwaloka.id/*`, and `http://localhost/*` (or env-driven).
  - `action: {}` (no default popup so `action.onClicked` fires; popup is opened programmatically via `browser.action.setPopup` / `openPopup` or fallback).
  - `commands`: `toggle-composer` with `suggested_key: { default: 'Alt+Shift+P' }`.
  - `browser_specific_settings: { gecko: { id: 'extension@jadwaloka.id', strict_min_version: '121.0' } }` (Firefox MV3).

Run `bun install` from repo root.

- [ ] **Step 2: Verify Chrome & Firefox builds and typecheck**

Run: `bun run typecheck -w @jadwaloka/extension && bun run build -w @jadwaloka/extension && bun run build:firefox -w @jadwaloka/extension`
Expected: Builds `.output/chrome-mv3` and `.output/firefox-mv3` with 0 errors.

- [ ] **Step 3: Commit**

```bash
git add apps/extension/ bun.lock
git commit -m "chore(extension): scaffold WXT + Preact workspace for Chrome and Firefox"
```

---

### Task 4: Background Auth, Workspace State & API Client (`apps/extension/src/lib/`)

**Files:**
- Create: `apps/extension/src/lib/storage.ts`
- Create: `apps/extension/src/lib/api-client.ts`
- Create: `apps/extension/src/lib/api-client.test.ts`
- Create: `apps/extension/src/lib/messages.ts`

**Interfaces:**
- Consumes: `CreatePostInput` from `@jadwaloka/shared`, `@supabase/supabase-js`
- Produces:
  - `ExtensionApiClient` (`listWorkspaces`, `listAccounts`, `listPinterestBoards`, `listScheduledPosts`, `importMediaFromUrl`, `createPost`, `reschedulePost`, `cancelPost`)
  - `ExtensionMessage` union type for UI <-> Background RPC.

- [ ] **Step 1: Write the failing test**

Create `apps/extension/src/lib/api-client.test.ts`:
```ts
import { describe, expect, it } from 'bun:test';
import { createApiClient } from './api-client';

describe('ExtensionApiClient', () => {
  it('sends Bearer token and X-Workspace-Id on workspace-scoped calls', async () => {
    const calls: Array<{ url: string; headers: Headers }> = [];
    const client = createApiClient({
      baseUrl: 'https://api.jadwaloka.id',
      getAccessToken: async () => 'jwt-123',
      getWorkspaceId: async () => 'ws-456',
      fetchImpl: async (input, init) => {
        calls.push({ url: String(input), headers: new Headers(init?.headers) });
        return new Response(JSON.stringify({ accounts: [] }), { status: 200 });
      },
    });

    await client.listAccounts();
    expect(calls[0]?.url).toBe('https://api.jadwaloka.id/v1/social-accounts?status=connected');
    expect(calls[0]?.headers.get('Authorization')).toBe('Bearer jwt-123');
    expect(calls[0]?.headers.get('X-Workspace-Id')).toBe('ws-456');
  });

  it('throws structured ApiError on 401 and media import failure', async () => {
    const client = createApiClient({
      baseUrl: 'https://api.jadwaloka.id',
      getAccessToken: async () => 'expired',
      getWorkspaceId: async () => 'ws-456',
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: 'Sesi berakhir' }), { status: 401 }),
    });

    await expect(client.importMediaFromUrl('https://img.test/a.jpg')).rejects.toMatchObject({
      status: 401,
      message: 'Sesi berakhir',
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test apps/extension/src/lib/api-client.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `storage.ts`, `api-client.ts`, and `messages.ts`**

- `storage.ts`: Export `createExtensionStorageAdapter(storageArea)` implementing Supabase's `SupportedStorage` (`getItem`, `setItem`, `removeItem`) plus `getActiveWorkspaceId()` / `setActiveWorkspaceId(id)`.
- `api-client.ts`: Export `ApiError` (`status`, `message`) and `createApiClient(deps)` wrapping `fetch` with `Authorization` + `X-Workspace-Id` headers and typed methods for all endpoints in Spec §5.2–5.5.
- `messages.ts`: Export `ExtensionMessage` union (`GET_STATE`, `SIGN_IN_EMAIL`, `START_GOOGLE_AUTH`, `SIGN_OUT`, `SWITCH_WORKSPACE`, `GET_PINTEREST_BOARDS`, `IMPORT_MEDIA_URL`, `SUBMIT_POST`, `RESCHEDULE_POST`, `CANCEL_POST`, `OPEN_MODAL_WITH_CONTEXT`).

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test apps/extension/src/lib/api-client.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/extension/src/lib/
git commit -m "feat(extension): add background auth storage, message protocol, and API client"
```

---

### Task 5: Page Capture & Media Extraction (`apps/extension/src/lib/page-capture.ts`)

**Files:**
- Create: `apps/extension/src/lib/page-capture.ts`
- Create: `apps/extension/src/lib/page-capture.test.ts`

**Interfaces:**
- Consumes: DOM `Document`
- Produces: `CapturedPageContext` (`{ title, url, selectedText, ogImage, candidateImages }`), `extractPageContext(doc, url, selectionText?)`, `buildInitialCaption(ctx)`.

- [ ] **Step 1: Write the failing test**

Create `apps/extension/src/lib/page-capture.test.ts`:
```ts
import { describe, expect, it } from 'bun:test';
import { buildInitialCaption, filterCandidateImages } from './page-capture';

describe('page-capture', () => {
  it('builds caption from quote + url or title + url', () => {
    expect(
      buildInitialCaption({
        title: 'Great Article',
        url: 'https://example.com/post',
        selectedText: 'Key insight here',
        ogImage: null,
        candidateImages: [],
      })
    ).toBe('"Key insight here"\n\nhttps://example.com/post');

    expect(
      buildInitialCaption({
        title: 'Great Article',
        url: 'https://example.com/post',
        selectedText: '',
        ogImage: null,
        candidateImages: [],
      })
    ).toBe('Great Article\n\nhttps://example.com/post');
  });

  it('dedupes and filters small/invalid candidate images', () => {
    const result = filterCandidateImages([
      { src: 'https://a.com/1.jpg', width: 800, height: 600 },
      { src: 'https://a.com/1.jpg', width: 800, height: 600 },
      { src: 'https://a.com/icon.png', width: 32, height: 32 },
      { src: 'data:image/png;base64,abc', width: 500, height: 500 },
    ]);
    expect(result).toEqual(['https://a.com/1.jpg']);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test apps/extension/src/lib/page-capture.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `apps/extension/src/lib/page-capture.ts`**

Implement `CapturedPageContext`, `filterCandidateImages(items, limit = 20)` (keeps `https://` / `http://` URLs with `width >= 200 && height >= 200`, deduped), `extractPageContext(doc, url, selectionText?)`, and `buildInitialCaption(ctx)`.

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test apps/extension/src/lib/page-capture.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/extension/src/lib/page-capture.ts apps/extension/src/lib/page-capture.test.ts
git commit -m "feat(extension): add page metadata and image extraction helpers"
```

---

### Task 6: Background Orchestrator — Context Menus, On-Demand Injection & Auth Bridge (`apps/extension/entrypoints/background.ts`)

**Files:**
- Create: `apps/extension/src/lib/injection.ts`
- Create: `apps/extension/src/lib/injection.test.ts`
- Modify: `apps/extension/entrypoints/background.ts`
- Create: `apps/extension/entrypoints/auth-bridge.content.ts` (matches `https://app.jadwaloka.id/extension-auth*` and `http://localhost:*/extension-auth*` only)

**Interfaces:**
- Consumes: `storage.ts`, `api-client.ts`, `messages.ts`
- Produces: `isRestrictedUrl(url: string): boolean`, background message handler, context menus, and verified `/extension-auth` state handoff.

- [ ] **Step 1: Write the failing test**

Create `apps/extension/src/lib/injection.test.ts`:
```ts
import { describe, expect, it } from 'bun:test';
import { isRestrictedUrl, verifyAuthHandoff } from './injection';

describe('injection & auth handoff guards', () => {
  it('identifies restricted browser and store URLs', () => {
    expect(isRestrictedUrl('chrome://settings')).toBe(true);
    expect(isRestrictedUrl('about:debugging')).toBe(true);
    expect(isRestrictedUrl('https://chromewebstore.google.com/detail/abc')).toBe(true);
    expect(isRestrictedUrl('https://addons.mozilla.org/en-US/firefox/')).toBe(true);
    expect(isRestrictedUrl('https://news.ycombinator.com/')).toBe(false);
  });

  it('rejects auth handoff when state nonce does not match', () => {
    expect(
      verifyAuthHandoff('expected-state', {
        type: 'JADWALOKA_EXTENSION_AUTH',
        state: 'wrong-state',
        accessToken: 'at',
        refreshToken: 'rt',
      })
    ).toBe(false);

    expect(
      verifyAuthHandoff('expected-state', {
        type: 'JADWALOKA_EXTENSION_AUTH',
        state: 'expected-state',
        accessToken: 'at',
        refreshToken: 'rt',
      })
    ).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test apps/extension/src/lib/injection.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `injection.ts`, `auth-bridge.content.ts`, and `background.ts`**

- `injection.ts`: Export `isRestrictedUrl(url)` and `verifyAuthHandoff(expectedState, payload)`.
- `auth-bridge.content.ts`: Content script scoped strictly to `*/extension-auth*` on `app.jadwaloka.id` / `localhost` that listens for `window.postMessage` (`event.origin === window.location.origin` and `data?.type === 'JADWALOKA_EXTENSION_AUTH'`) and forwards to `browser.runtime.sendMessage`.
- `background.ts`:
  - Registers 3 context menus (`share-page`, `share-quote`, `share-image`).
  - On `action.onClicked`, `commands.onCommand`, or `contextMenus.onClicked`: checks `isRestrictedUrl(tab.url)`. If restricted or `scripting.executeScript` throws, sets/opens popup fallback; otherwise injects `modal.js` (WXT unlisted script) and sends `OPEN_MODAL_WITH_CONTEXT`.
  - Handles `START_GOOGLE_AUTH` by generating a crypto `ext_state`, storing it in memory/session storage, and opening `https://app.jadwaloka.id/extension-auth?ext_state=...`; verifies `ext_state` via `verifyAuthHandoff` before calling `supabase.auth.setSession({ access_token, refresh_token })`.

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test apps/extension/src/lib/injection.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/extension/src/lib/injection.ts apps/extension/src/lib/injection.test.ts apps/extension/entrypoints/background.ts apps/extension/entrypoints/auth-bridge.content.ts
git commit -m "feat(extension): implement background orchestrator, context menus, and auth handoff"
```

---

### Task 7: Composer Validation, Platform Rules & Schedule Presets (`apps/extension/src/lib/composer.ts`)

**Files:**
- Create: `apps/extension/src/lib/composer.ts`
- Create: `apps/extension/src/lib/composer.test.ts`

**Interfaces:**
- Consumes: `PLATFORM_RULES`, `Phase1Platform` from `@jadwaloka/shared`
- Produces: `isPlatformSupportedInExtension(platform)`, `getTightestCaptionLimit(platforms)`, `validateExtensionPost(input)`, `getSchedulePresets(now?: Date)`.

- [ ] **Step 1: Write the failing test**

Create `apps/extension/src/lib/composer.test.ts`:
```ts
import { describe, expect, it } from 'bun:test';
import {
  getSchedulePresets,
  getTightestCaptionLimit,
  isPlatformSupportedInExtension,
  validateExtensionPost,
} from './composer';

describe('extension composer rules', () => {
  it('marks youtube and tiktok as unsupported in v1', () => {
    expect(isPlatformSupportedInExtension('facebook')).toBe(true);
    expect(isPlatformSupportedInExtension('threads')).toBe(true);
    expect(isPlatformSupportedInExtension('instagram')).toBe(true);
    expect(isPlatformSupportedInExtension('pinterest')).toBe(true);
    expect(isPlatformSupportedInExtension('youtube')).toBe(false);
    expect(isPlatformSupportedInExtension('tiktok')).toBe(false);
  });

  it('computes tightest caption limit across selected platforms', () => {
    expect(getTightestCaptionLimit(['facebook', 'threads'])).toBe(500);
  });

  it('requires image for instagram and boardId+link for pinterest', () => {
    const igError = validateExtensionPost({
      caption: 'Hello world',
      platforms: ['instagram'],
      hasImage: false,
      pinterestBoardId: '',
      pinterestLink: '',
    });
    expect(igError).toContain('Instagram');

    const pinError = validateExtensionPost({
      caption: 'Cool pin',
      platforms: ['pinterest'],
      hasImage: true,
      pinterestBoardId: '',
      pinterestLink: 'https://example.com',
    });
    expect(pinError).toContain('board');
  });

  it('builds 1-hour and tomorrow-9am presets', () => {
    const base = new Date('2026-12-07T10:00:00.000Z');
    const presets = getSchedulePresets(base);
    expect(presets.length).toBeGreaterThanOrEqual(2);
    expect(new Date(presets[0]!.iso).getTime()).toBeGreaterThan(base.getTime());
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test apps/extension/src/lib/composer.test.ts`
Expected: FAIL with module not found.

- [ ] **Step 3: Implement `apps/extension/src/lib/composer.ts`**

Implement the 4 exported functions using `PLATFORM_RULES` from `@jadwaloka/shared` (`threads` = 500, `pinterest` = 500, `instagram` = 2200, `facebook` = 63206).

- [ ] **Step 4: Run test to verify it passes**

Run: `bun test apps/extension/src/lib/composer.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/extension/src/lib/composer.ts apps/extension/src/lib/composer.test.ts
git commit -m "feat(extension): add platform validation and schedule preset helpers"
```

---

### Task 8: Preact UI (`<ExtensionApp />`), Shadow DOM Modal & Popup Fallback

**Files:**
- Create: `apps/extension/src/components/ExtensionApp.tsx`
- Create: `apps/extension/src/components/AuthView.tsx`
- Create: `apps/extension/src/components/ComposeView.tsx`
- Create: `apps/extension/src/components/QueueView.tsx`
- Create: `apps/extension/src/styles/extension.css`
- Create: `apps/extension/entrypoints/modal.ts` (unlisted script injected by `background.ts`, uses `createShadowRootUi` with `cssInjectionMode: 'ui'`)
- Modify: `apps/extension/entrypoints/popup/main.tsx`

**Interfaces:**
- Consumes: `ExtensionMessage` (`messages.ts`), `extractPageContext` (`page-capture.ts`), `validateExtensionPost` / `getSchedulePresets` (`composer.ts`)
- Produces: Complete Chrome & Firefox MV3 extension UI in both Shadow DOM floating modal and Popup fallback.

- [ ] **Step 1: Implement `extension.css` and Preact UI components**

- `extension.css`: Scoped styles matching `apps/app` (`#5b4ce6` primary, clean white card, `#e5e7eb` borders, 420px floating modal layout).
- `AuthView.tsx`: Email/password form + "Continue with Google" button triggering `START_GOOGLE_AUTH`.
- `ComposeView.tsx`:
  - Workspace selector in header, `[Compose | Queue]` tabs, Close button (`Esc` / `×`).
  - Account pills (active workspace `connected` accounts; `youtube`/`tiktok` shown disabled with tooltip).
  - Caption textarea + live tightest-limit char counter.
  - Image preview + `[Swap]` cycling/grid over `candidateImages` + `[Remove]`.
  - Conditional Pinterest `boardId` dropdown (lazy-loaded via `GET_PINTEREST_BOARDS`) + `link` input when Pinterest is selected; Instagram image hint.
  - Schedule preset selector (`In 1 hour`, `Tomorrow 9:00 AM`, `Custom`) + `Schedule` & `Publish Now` buttons.
  - On submit with external image URL: calls `IMPORT_MEDIA_URL` first, then `SUBMIT_POST`; preserves caption and shows inline error if image import fails.
- `QueueView.tsx`: Lists `scheduled` posts, supports inline Reschedule (`RESCHEDULE_POST`) and Cancel (`CANCEL_POST`).
- `entrypoints/modal.ts`: Uses WXT `createShadowRootUi` to mount `<ExtensionApp />` in a fixed top-right Shadow DOM overlay (`z-index: 2147483647`), extracting `extractPageContext(document, location.href)` on open.
- `entrypoints/popup/main.tsx`: Renders `<ExtensionApp />` directly for restricted-page fallback.

- [ ] **Step 2: Run full verification across extension, api, and app**

Run:
```bash
bun test apps/extension/ apps/api/src/routes/extension-cors.test.ts apps/app/src/lib/extension-auth.test.ts
bun run typecheck -w @jadwaloka/extension -w @jadwaloka/api -w @jadwaloka/app
bun run build -w @jadwaloka/extension
bun run build:firefox -w @jadwaloka/extension
```
Expected: All unit tests pass, typecheck passes with 0 errors, both Chrome MV3 and Firefox MV3 bundles build cleanly.

- [ ] **Step 3: Commit**

```bash
git add apps/extension/
git commit -m "feat(extension): implement Shadow DOM modal, popup fallback, compose and queue UI"
```
