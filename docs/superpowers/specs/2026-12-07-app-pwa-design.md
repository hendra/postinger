# `apps/app` PWA + Mobile App-Shell Design

**Date:** 2026-12-07  
**Status:** Draft (Pending User Approval)  
**Target Workspace:** `apps/app` (`@jadwaloka/app`, `https://app.jadwaloka.id`)

---

## 1. Intent & Why

Jadwaloka users (Indonesian creators, UMKM, and social media managers) frequently check their publishing queue (`Antrian`), review the `Kalender`, or create quick posts (`Buat Post`) from mobile devices on the go.

Today, `apps/app` is a desktop-first SPA:
- No web app manifest, PNG/maskable icons, Apple touch icon, or `theme-color` metadata.
- Below `900px`, the sidebar collapses into a horizontally scrolling top bar (`overflow-x: auto`) with no bottom navigation, safe-area inset handling, or standalone-mode ergonomics.
- No service worker, offline status feedback, update prompt, or mobile share integration.

Turning `apps/app` into a **security-safe Progressive Web App with a Mobile-First App Shell and Web Share Target** gives users an installable, app-like mobile workflow while keeping a single Preact + Vite codebase on Cloudflare Workers.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- **Installable PWA:** Valid `manifest.webmanifest`, full PNG + maskable icon suite (`192x192`, `512x512`, `maskable-512x512`, `apple-touch-icon-180x180`), `theme-color`, Apple web-app meta tags, and App Shortcuts (*Buat Post*, *Antrian*, *Kalender*).
- **Mobile App Shell (`<= 900px`):** Replace the horizontally scrolling top nav with a compact top app bar + fixed bottom tab bar (`Antrian`, `Kalender`, elevated `+ Buat` action, `Analitik`, `Lainnya` bottom sheet) with `env(safe-area-inset-*)` support.
- **Security-First Service Worker:** Precache hashed static assets and SPA shell; provide an offline fallback and a controlled update flow ("Perbarui sekarang" toast).
- **Web Share Target:** Allow users on supported devices (Android/Chrome, desktop PWAs) to share text, links, or media directly into Jadwaloka's `/composer`.
- **In-App PWA UX:** Subtle offline banner/pill when `navigator.onLine === false`, install prompt banner/button (captured `beforeinstallprompt` + iOS Safari install hint inside `Lainnya`), and non-disruptive SW update banner.

### Non-Goals
- Full offline post creation/sync queue or background video upload while the app is closed.
- Push notifications (Web Push / VAPID) in this phase.
- Native App Store / Play Store packaging (Capacitor) — can wrap this build later if needed.
- Modifying `apps/admin`, `apps/website`, `apps/api`, or `packages/db`.

### Anti-Goals (Failure Conditions)
- **Never cache authenticated API responses (`/v1/*`), Supabase auth endpoints, or OAuth/session routes (`/auth/callback`, `/oauth/authorize`, `/session-bridge`, `/signout`)** — prevents stale auth state and cross-tenant data leakage on shared devices.
- **Never auto-reload mid-compose** — Service Worker updates must wait for user confirmation (`SKIP_WAITING` on user click).
- **Never hide bottom content behind the mobile tab bar or iOS home indicator.**

---

## 3. Approaches Considered

1. **Mobile UX + Manifest Only (No Service Worker)**
   - *Pros:* Zero SW cache-invalidation risk.
   - *Cons:* No offline shell, no Web Share Target (`POST /share-target` requires a SW), and browsers won't treat it as a full installable PWA.
2. **Security-Safe PWA + Mobile App Shell (Selected)**
   - *Pros:* Full installability, native-feeling mobile bottom bar, Web Share Target into `/composer`, fast static-asset caching, and strict auth/API cache isolation using a lightweight custom SW + Vite build-time precache manifest plugin.
   - *Cons:* Browser-bound limits (no background 50 MB video uploads when tab is closed).
3. **Capacitor Native Wrapper**
   - *Pros:* App Store distribution and native share extensions on iOS.
   - *Cons:* High toolchain/review overhead; unnecessary before validating mobile PWA usage.

---

## 4. Technical & UX Design

### 4.1 Design Tokens & Mobile App Shell (`apps/app/src/styles.css` & `Layout.tsx`)
- **Palette:** Grounded in existing Jadwaloka tokens:
  - `--primary: #6D5EFC`, `--primary-dark: #5A49EE`, `--bg: #F6F7FB`, `--card: #FFFFFF`, `--text: #1F1F2A`, `--muted: #6B6B80`, `--line: #E7E7EF`
  - Offline indicator: `--warn-bg: #FEF3C7`, `--warn-ink: #92400E`
- **Typography:** `Inter, ui-sans-serif, system-ui, -apple-system, sans-serif`. Bottom tab labels at `11px` sentence-case (`font-weight: 600`), never ALL-CAPS.
- **Desktop (`> 900px`):** Preserves the existing `252px` sticky sidebar and main layout. Shows a compact install/update notice if triggered.
- **Mobile (`<= 900px`):**
  - **Top App Bar (`56px + env(safe-area-inset-top)`):** Left: `Jadwaloka.id` brand mark; Right: offline status pill (only when offline) + quick install pill (only when `beforeinstallprompt` is available and not dismissed).
  - **Bottom Tab Bar (`64px + env(safe-area-inset-bottom)`):** 5 items:
    1. `Antrian` (`/`)
    2. `Kalender` (`/calendar`)
    3. `+ Buat` (`/composer`) — elevated circular/pill primary button (`#6D5EFC`), the single visual focal point.
    4. `Analitik` (`/analytics`)
    5. `Lainnya` — opens a slide-up bottom sheet containing `Impor CSV` (`/bulk`), `Media` (`/media`), `Akun Sosial` (`/accounts`), `Pengaturan` (`/settings`), `Pasang Aplikasi` (or iOS install tip), and `Keluar`.
  - **Main Content:** Bottom padding `calc(84px + env(safe-area-inset-bottom))` on mobile so lists, tables, and sticky composer actions stay clear of the tab bar.

### 4.2 Manifest, Icons & HTML Meta (`apps/app/public/` & `apps/app/index.html`)
- `public/manifest.webmanifest` (served with `application/manifest+json`):
  - `name`: `"Jadwaloka — Social Media Studio"`
  - `short_name`: `"Jadwaloka"`
  - `lang`: `"id"`, `start_url`: `"/"`, `scope`: `"/"`, `display`: `"standalone"`
  - `background_color`: `"#F6F7FB"`, `theme_color`: `"#6D5EFC"`
  - `icons`: `192x192` (any), `512x512` (any), `512x512` (maskable) generated cleanly from the `#7C5CFF` lightning mark.
  - `shortcuts`: *Buat Post* (`/composer`), *Antrian* (`/`), *Kalender* (`/calendar`).
  - `share_target`:
    - `action`: `"/share-target"`
    - `method`: `"POST"`
    - `enctype`: `"multipart/form-data"`
    - `params`: `title`, `text`, `url`, and `files` (`name: "media"`, `accept: ["image/jpeg", "image/png", "image/webp", "video/mp4", "video/quicktime", "video/webm"]`).
- `index.html`: Add `<link rel="manifest" href="/manifest.webmanifest" />`, `<meta name="theme-color" content="#6D5EFC" />`, `<meta name="apple-mobile-web-app-capable" content="yes" />`, `<meta name="apple-mobile-web-app-status-bar-style" content="default" />`, `<meta name="apple-mobile-web-app-title" content="Jadwaloka" />`, `<link rel="apple-touch-icon" href="/icons/apple-touch-icon-180.png" />`, and `viewport-fit=cover` in the viewport meta tag.

### 4.3 Service Worker & Build Integration
- **Zero-bloat Vite plugin** (`apps/app/src/pwa/vite-pwa-plugin.ts`): At `closeBundle` / `generateBundle`, scans emitted `dist/` static assets (`assets/*`, `index.html`, `offline.html`, `favicon.svg`, `icons/*`) and writes `dist/sw.js` with an injected `PRECACHE_URLS` list and build `CACHE_VERSION`. In `vite dev`, serves a minimal pass-through `sw.js` or skips registration cleanly.
- **Caching Strategy (`sw.js`):**
  - **Never Intercept / Network-Only:**
    - Any cross-origin request (e.g., Supabase, R2 presigned upload URLs, external CDNs).
    - Same-origin `/v1/*` API calls.
    - Auth/OAuth routes: `/auth/callback`, `/oauth/authorize`, `/session-bridge`, `/signout`.
    - Non-`GET` requests, **except** `POST /share-target`.
  - **Static Assets (`/assets/*`, `/icons/*`, `/favicon.svg`):** Cache-First (content-hashed by Vite).
  - **Navigation (`request.mode === 'navigate'`):** Network-First; if offline, serve cached `/index.html` (SPA shell) or `/offline.html` if not cached.
  - **Cache Cleanup:** On `activate`, delete old `jadwaloka-shell-*` caches.
  - **Update Control:** Only call `self.skipWaiting()` when receiving `{ type: 'SKIP_WAITING' }` from the UI.

### 4.4 Web Share Target Flow (`/share-target` → `/composer?shared=1`)
1. User shares text/URL/media from another app to Jadwaloka.
2. Browser sends `POST /share-target` (`multipart/form-data`).
3. `sw.js` intercepts `POST /share-target`:
   - Reads `formData`: `title`, `text`, `url`, and first file from `media` (if present and matches `MEDIA_ACCEPT`).
   - Saves payload into IndexedDB (`jadwaloka-pwa` store `share-target`, key `'pending'`, with `createdAt` timestamp).
   - Responds with `Response.redirect('/composer?shared=1', 303)`.
4. `Composer.tsx` checks `?shared=1` on mount:
   - Reads & immediately deletes `'pending'` from IndexedDB (so refreshes don't re-populate).
   - Joins non-empty `title`, `text`, `url` into `caption` (capped at `CAPTION_MAX_LENGTH`) and sets `file` if a valid media file was included, triggering existing `validateMediaFile` / `readBrowserMediaMetadata` checks.
   - If the user is unauthenticated, `ProtectedRoute` redirects to `/signin`; IndexedDB retains `'pending'` (with a 15-minute TTL) until they land on `/composer`.

### 4.5 PWA Lifecycle UI (`apps/app/src/pwa/`)
- `usePwaState` hook / module:
  - Tracks `isOnline` (`online` / `offline` events).
  - Captures `beforeinstallprompt` (persisting dismissal in `localStorage` for 7 days) and detects `display-mode: standalone` / iOS Safari.
  - Registers `/sw.js` in production, detects `updatefound` + `state === 'installed'` when `navigator.serviceWorker.controller` exists, and exposes `applyUpdate()` (posts `SKIP_WAITING` and reloads on `controllerchange`).
- **UI Surfaces:**
  - **Offline Pill/Banner:** Non-blocking amber notice ("Mode offline — perubahan & publikasi butuh koneksi internet").
  - **Update Toast:** Clean bottom-right/top-center bar ("Versi baru Jadwaloka tersedia" + `Perbarui` button).
  - **Install Entry:** Available in mobile `Lainnya` sheet and desktop sidebar footer when installable (plus concise iOS "Tap Bagikan → Tambah ke Layar Utama" hint on iOS Safari when not standalone).

---

## 5. Verification Plan
- **Unit Tests (`bun --cwd apps/app test`):**
  - Service worker route classification helper (ensuring `/v1/*`, `/auth/callback`, `/oauth/authorize`, `/session-bridge`, `/signout`, and cross-origin URLs are strictly network-only).
  - Share-target payload formatting & TTL expiration helper.
  - Navigation & icon tests updated for mobile bottom nav / `Lainnya` drawer.
- **Typecheck & Build:** `bun run typecheck` and `bun run build` (verifying `dist/sw.js`, `dist/manifest.webmanifest`, `dist/offline.html`, and icons are emitted cleanly).
- **Browser / Visual Check:** Inspect rendered mobile (`390x844`) and desktop (`1280x800`) layouts, manifest validity, and SW registration in headless browser / Playwright if available.

---

## 6. Left to the Builder
- Exact SVG-to-PNG icon generation script or pre-rendered PNG asset creation in `apps/app/public/icons/`.
- Exact CSS animation timing for the mobile `Lainnya` bottom sheet (respecting `prefers-reduced-motion`).
