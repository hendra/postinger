# Jadwaloka Admin Redesign — Triage-First Command Console

**Date:** 2026-12-07  
**Status:** Draft (Pending Approval)  
**Scope:** Frontend-only redesign of `apps/admin` (`@jadwaloka/admin`) on top of existing `/v1/admin/*` API endpoints.

---

## 1. Intent & Why

`@jadwaloka/admin` is the internal operational console for Jadwaloka. Today, [AdminDashboard.tsx](file:///home/hendra/Documents/projects/personal/jadwaloka/apps/admin/src/pages/AdminDashboard.tsx) packs everything into a single 470-line file, places a static "Limit Paket Gratis" reference table above the fold, hides useful backend signals (such as `/v1/admin/publisher-status`, platform filtering, and social account names), and relies on plain text instead of scannable icons.

The redesign optimizes the console for **under-10-second daily triage**:
1. **Check publisher worker health** at a glance.
2. **Spot and retry failed posts** with minimal clicks.
3. **Look up users** and jump directly to their posts.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Fast-loading & lightweight:** Keep the existing Preact + `swr` + `wouter-preact` stack with **zero** new npm icon dependencies—use a dedicated inline SVG icon module (`src/components/Icons.tsx`).
- **Triage-first hierarchy:** Surface live publisher worker health in the top bar, make the failed-post KPI actionable, and move static free-tier limits into a secondary modal/drawer.
- **Full use of existing `/v1/admin/*` API:**
  - `/v1/admin/publisher-status` for live worker health, pending due count, and failed target count.
  - `/v1/admin/posts` `status`, `platform`, and `userId` query parameters + `social_accounts` (`account_name`, `avatar_url`).
  - `/v1/admin/stats`, `/v1/admin/users`, `/v1/admin/logs`, and `POST /v1/admin/posts/:id/retry`.
- **Clean, modern, accessible UI:** Crisp hairline borders, tabular numerals, clear keyboard focus, `prefers-reduced-motion` support, and Indonesian (`id`) copy in active voice.

### Non-Goals
- No backend API changes (`apps/api/src/routes/admin.ts` remains untouched).
- No new admin write actions (e.g., editing user roles, editing free-tier limits, deleting posts).
- No heavy UI component libraries or CSS-in-JS runtime.

### Anti-Goals
- **No decorative clutter:** Do not add fake charts, gradient washes, or all-caps eyebrow labels above every heading.
- **No giant monolithic component:** Do not keep all tabs, helpers, and SVG markup inside a single `AdminDashboard.tsx` file.

---

## 3. Approaches Considered

1. **Approach A — Triage-First Command Console (Selected):** Compact sticky topbar with live publisher health pill, 5-card KPI strip, tabbed workspace (`Postingan`, `Pengguna`, `Log`), inline SVG social/UI icons, and an `Info Limit` modal. Best balance of 10-second triage speed, mobile responsiveness, and minimal bundle size.
2. **Approach B — Sidebar + Slide-Over Inspector:** Left navigation rail with a right-side slide-over drawer for inspecting posts/logs. Rejected because it adds an extra click to read target errors and complicates narrow-screen layouts.
3. **Approach C — Streamlined Single-Page Refresh:** Minor CSS/icon refresh on the current single-file layout. Rejected because it leaves the static limits table and cramped filter controls in place.

---

## 4. Visual & Design Token System

Defined in `apps/admin/src/styles.css` using CSS custom properties:

- **Color Palette:**
  - `--bg`: `#F7F7F5` (clean neutral stone canvas)
  - `--surface`: `#FFFFFF` (cards, topbar, tables)
  - `--surface-subtle`: `#FAFAFC` (table headers, hover states, JSON preview)
  - `--ink`: `#14141B` (primary text)
  - `--muted`: `#5E5E6E` (secondary text, table headers)
  - `--line`: `#E5E5EA` (1px hairline borders; replace heavy blurred shadows with crisp borders + subtle `0 1px 2px rgba(20,20,27,0.04)`)
  - `--primary`: `#6D4AFF` (hover `#5B38E8`, soft tint `#F3F0FF`, border `#D9CEFF`)
  - **Semantic Status:**
    - Success: `--ok: #059669`, `--ok-bg: #ECFDF5`, `--ok-border: #C7EBD9`
    - Warning/Pending: `--warn: #B45309`, `--warn-bg: #FFFBEB`, `--warn-border: #F5E1A4`
    - Danger/Failed: `--err: #DC2626`, `--err-bg: #FEF2F2`, `--err-border: #F5CACA`
- **Typography:**
  - `Inter, system-ui, -apple-system, sans-serif` with `font-variant-numeric: tabular-nums` on KPI values, timestamps, and attempt counters.
  - `ui-monospace, SFMono-Regular, Menlo, monospace` strictly for short IDs and JSON payloads.
  - Sentence-case labels (no all-caps eyebrow clutter).

---

## 5. Information Architecture & Components

Split `apps/admin/src/` into focused modules:

- `src/components/Icons.tsx` — Lightweight, tree-shakable inline SVG icons (`16px`–`20px`, `aria-hidden="true"`):
  - **Social platforms:** `YouTubeIcon`, `InstagramIcon`, `FacebookIcon`, `TikTokIcon` (with subtle brand-colored badge/icon support).
  - **UI & Actions:** `ActivityIcon`, `AlertTriangleIcon`, `CheckCircleIcon`, `ClockIcon`, `RefreshIcon`, `SearchIcon`, `UsersIcon`, `FileTextIcon`, `TerminalIcon`, `InfoIcon`, `LogOutIcon`, `EyeIcon`, `EyeOffIcon`, `XIcon`, `ExternalFilterIcon`.
- `src/components/Topbar.tsx`:
  - Brand mark (`Jadwaloka` + `Admin` pill).
  - **Publisher Health Pill** (powered by `useSWR('/v1/admin/publisher-status', ..., { refreshInterval: 30000 })`):
    - Shows worker status (`Sehat` / `Ada target gagal` / `Antrean tertunda` / `Memuat...`) + last publish timestamp + failed/pending counts + manual refresh icon button.
    - Clicking the failed count jumps straight to `Postingan` filtered to `failed` (or `partial_failed`).
  - `Info Limit` button (opens `LimitsModal`) + `Keluar` button with `LogOutIcon`.
- `src/components/LimitsModal.tsx`:
  - Accessible modal/dialog (`role="dialog"`, `aria-modal="true"`, Escape & backdrop close) displaying the static "Limit Paket Gratis" table with platform icons.
- `src/components/PostsPanel.tsx`:
  - **Quick Status Filter Chips:** `Semua`, `Gagal` (`failed`), `Sebagian gagal` (`partial_failed`), `Terjadwal` (`scheduled`), `Diproses` (`processing`), `Terbit` (`published`), `Dibatalkan` (`cancelled`).
  - **Platform Filter Pills:** `Semua`, `YouTube`, `Instagram`, `Facebook`, `TikTok` (with platform SVG icons), wired to `/v1/admin/posts?platform=...`.
  - **Active User Filter Chip:** When navigated from `UsersPanel`, shows `User: <shortId or email>` with an `X` button to clear `userId` filter.
  - **Post Rows:**
    - Schedule time (`fmt`) + short post ID.
    - Caption preview (expandable inline `<details>` for > 90 chars).
    - Post status badge with icon.
    - Targets list: platform icon + `social_accounts.account_name` (fallback `platform_account_id`) + target status badge + attempts count + clear inline error box when `last_error` exists.
    - Action: `Retry gagal` button (with `RefreshIcon` / loading state) for `failed` and `partial_failed` posts.
- `src/components/UsersPanel.tsx`:
  - Debounced search (`300ms`) with `SearchIcon` and clear button.
  - User table: Name, Email, Role badge (`Admin` / `User`), Created date, and **"Lihat post"** button that switches to `Postingan` tab filtered by that user's `id`.
- `src/components/LogsPanel.tsx`:
  - Segmented toggle (`Publish logs` | `Email logs`) + manual refresh button.
  - Clean metadata badges (using platform icons when `platform` is present) + expandable redacted JSON payload (`redactSensitive` preserved).
- `src/pages/SignIn.tsx` & `src/components/ProtectedRoute.tsx`:
  - Updated to share the same clean token system, inline icons (email, lock, password visibility toggle), and crisp error/loading states.

---

## 6. Verification Plan

After implementation:
1. Run `bun run typecheck -w @jadwaloka/admin` (or `bun run typecheck`).
2. Run `bun run build -w @jadwaloka/admin` to verify production bundle builds cleanly.
3. Inspect rendered UI in browser or verify all interactive states (SignIn, Publisher Health Pill, KPI quick-jump, Posts status + platform + userId filters, Retry action, Users search + "Lihat post", Logs toggle + redacted JSON, LimitsModal, mobile responsive layout).
