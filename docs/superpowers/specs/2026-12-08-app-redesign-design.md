# Postinger App Redesign & Social Icons — Design Specification

## 1. Intent & Why

Postinger's user dashboard (`apps/app`) currently feels visually dated: a dense 8-card stat strip on the queue page, a purple-tinted gradient background, no desktop workspace/user header bar, and text-only platform labels without social media brand icons.

This redesign brings the calm, high-clarity operational SaaS structure of the ServisAC reference into Postinger—using a crisp white sidebar, a desktop workspace topbar, a `#F8FAFC` canvas, `1px` bordered cards, clean tabular KPIs, and structured two-column operational views—while **keeping Postinger's signature purple (`#6D5EFc`)** as the primary brand accent and adding **crisp brand icons for all 6 supported social media platforms**.

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Unified SaaS Shell**: Upgrade `Layout.tsx` with a structured sidebar (brand, active workspace + role pill + quick `+ Baru`, grouped navigation, bottom user profile + sign-out) and a desktop top header bar (workspace name + timezone on left, role/online status on right).
- **Social Media Brand Icons**: Add a reusable `SocialIcon` component for `youtube`, `instagram`, `facebook`, `tiktok`, `threads`, and `pinterest`, integrated across `Accounts`, `Composer`, `Dashboard`, `Calendar`, and `Analytics`.
- **Cohesive 8-Page Polish**: Redesign `Dashboard`, `Composer`, `Calendar`, `Accounts`, `Analytics`, `Media`, `BulkImport`, and `Settings` using one consistent token and card system.
- **Responsive & Accessible**: Keep mobile bottom tabbar + overflow sheet working seamlessly, with keyboard focus rings and clean mobile stacking.

### Non-Goals
- No backend API, database, or `@postinger/shared` schema changes.
- No redesign of `apps/website`, `apps/admin`, or unauthenticated auth pages (`SignIn`, `SignUp`, `ForgotPassword`, etc.).
- No changes to existing business logic, SWR endpoints, validation rules, or `PostActionControls` workflows.

### Anti-Goals
- Do not pack 8 KPI boxes into a single row on `Dashboard`.
- Do not replace Postinger purple (`#6D5EFc`) with blue.
- Do not introduce Tailwind or external UI/icon libraries; stay within Preact + custom CSS + inline SVG components.
- Do not break existing `Layout.test.ts` or `Icon.test.ts` contracts.

## 3. Design System & Tokens

### Color Palette (Named Hex Values)
- `--bg: #F8FAFC` — Cool slate main canvas
- `--card: #FFFFFF` — Crisp elevated card & sidebar surface
- `--text: #0F172A` — Primary high-contrast slate ink
- `--muted: #64748B` — Secondary labels, subtitles, and metadata
- `--line: #E2E8F0` — Hairline `1px` structural borders
- `--primary: #6D5EFc` — Postinger purple primary accent (`--primary-dark: #5A49EE`, `--primary-soft: #F2F0FF`, `--primary-border: #DDD8FF`)

Semantic status pills use soft-tinted backgrounds with accessible dark text:
- `ok`: `#DCFCE7` / `#166534`
- `warn`: `#FEF3C7` / `#92400E`
- `err`: `#FEE2E2` / `#991B1B`
- `info`: `#EEF2FF` / `#4338CA`
- `muted`: `#F1F5F9` / `#475569`

### Typography
- **Font**: `Inter, ui-sans-serif, system-ui, -apple-system, sans-serif`
- **Numerals**: `font-variant-numeric: tabular-nums` on all KPI values, counters, and dates.
- **Scale**: `24px` page `h1` (`font-weight: 700`, `letter-spacing: -0.02em`), `16px` card `h2` (`font-weight: 600`), `14px` body, `12px` helper/caption.

### Layout Concept & Wireframe (Desktop)
```text
+----------------------+-------------------------------------------------------+
| Postinger.id         | Workspace Name                       [Role] [Buat +]  |
|                      | Social Workspace · Asia/Jakarta                       |
| WORKSPACE AKTIF      +-------------------------------------------------------+
| [Workspace]          | Antrian Posting                 [Impor CSV] [Buat +]  |
| [Role]       + Baru  | Pantau jadwal, tujuan platform, dan hasil publikasi.  |
|                      |                                                       |
| WORKSPACE            | +------------+ +------------+ +------------+ +------+ |
|  * Antrian           | | Terjadwal  | | Terbit     | | Perlu Aksi | | Total| |
|    Kalender          | | 4          | | 12         | | 1          | | 20   | |
|    Analitik          | +------------+ +------------+ +------------+ +------+ |
| PUBLIKASI            |                                                       |
|    Buat Post         | +----------------------------+ +--------------------+ |
|    Impor CSV         | | Daftar Antrian             | | Jadwal Mendatang   | |
|    Media             | | [Filter pills...]          | | (Next 4 scheduled  | |
|    Akun Sosial       | | [IG][YT] Caption... [Pill] | |  posts OR dashed   | |
| AKUN                 | | [TT] Caption...     [Pill] | |  empty state box)  | |
|    Pengaturan        | +----------------------------+ +--------------------+ |
|                      |                                                       |
| -------------------- |                                                       |
| User Name            |                                                       |
| user@email.com       |                                                       |
| [<- Keluar]          |                                                       |
+----------------------+-------------------------------------------------------+
```

### Design Principles
1. **Structural `1px` Borders Over Heavy Shadows**: Cards use `1px solid var(--line)` with `border-radius: 12px` and minimal shadow (`0 1px 2px rgba(15, 23, 42, 0.03)`).
2. **Purple With Discipline**: Reserve `--primary` for primary buttons, active sidebar items, active segmented controls, and focus states.
3. **Platform Clarity Everywhere**: Every reference to a social account or target displays its `SocialIcon` alongside the account/platform name.
4. **Actionable Empty States**: Empty panels use a clean dashed container (`1px dashed var(--line)`, centered circular icon, bold title, concise helper text, and optional CTA).

## 4. Approaches Considered

- **Approach A — Full Shell, Social Icons & All 8 App Pages (Selected)**: Redesign the shell, CSS tokens, `SocialIcon` system, and all 8 pages (`Dashboard`, `Composer`, `Calendar`, `Accounts`, `Analytics`, `Media`, `BulkImport`, `Settings`) in one cohesive pass. Chosen because all 8 pages share `styles.css` and leaving half on old styling would feel fragmented.
- **Approach B — Shell, Icons & Core 3 Pages First**: Redesign only `Dashboard`, `Composer`, and `Accounts`, leaving secondary pages on older layouts. Rejected to avoid mixed visual eras.

## 5. Component & Page Specifications

### 5.1 Shell & Navigation (`Layout.tsx`, `navigation.ts`)
- Fetch `/v1/me` via SWR (`useSWR('/v1/me', ...)`) inside `Layout` (shared SWR cache with pages, zero duplicate network calls) to populate:
  - Sidebar `WORKSPACE AKTIF` card: `workspace.name` (fallback `'Workspace'`), `workspace.role` pill (`Owner` / `Admin` / `Member`), and `+ Baru` link to `/composer`.
  - Sidebar footer: `profile.full_name || 'Pengguna'` and `profile.email`, plus `Keluar` button.
  - Desktop topbar (`56px` min-height, white surface, `border-bottom: 1px solid var(--line)`): left shows `workspace.name` + subtitle (`Social Workspace · ${profile.timezone || 'Asia/Jakarta'}`); right shows online/offline badge (if offline), role pill, and compact `Buat post` link.
- Keep `workspaceNav`, `publishingNav`, `mobilePrimaryNav`, `mobileMoreNav` exports and hrefs intact for `Layout.test.ts`. Update `Impor CSV` icon from `'media'` to a distinct `'upload'` icon.

### 5.2 Icons (`Icon.tsx`, `icon-names.ts`, `SocialIcon.tsx`)
- Keep all 12 existing `ICON_NAMES` intact so `Icon.test.ts` passes, and add UI utility icons: `'upload'`, `'clock'`, `'alert'`, `'chevron-left'`, `'chevron-right'`, `'external-link'`, `'sparkles'`.
- Create `apps/app/src/components/SocialIcon.tsx`:
  - Supports `Platform` (`'youtube' | 'instagram' | 'facebook' | 'tiktok' | 'threads' | 'pinterest'`).
  - Crisp 24x24 SVG brand marks with subtle platform brand color or monochrome inheritance, plus optional `badge` wrapper (soft tinted square/circle for cards & lists).

### 5.3 Pages
1. **`Dashboard.tsx` (Antrian Posting)**:
   - Replace 8-box strip with 4 KPI cards (`Terjadwal`, `Terbit`, `Perlu Tindakan`, `Total Dimuat`), each with top label + right icon, large tabular number, and 1-line helper text.
   - Two-column main grid (`1.45fr` / `1fr` on desktop):
     - Left card: Filter pills + clean hairline-separated queue rows with `SocialIcon` platform chips, caption preview, timestamp, status badge, expandable target breakdown, and `PostActionButtons`.
     - Right card: `Jadwal Mendatang` showing up to 4 upcoming scheduled posts (time, caption preview, `SocialIcon` chips) or a dashed empty state (`Belum ada jadwal mendatang`).
2. **`Accounts.tsx` (Akun Sosial)**:
   - Workspace account quota card with clean progress bar.
   - 3-column (responsive) platform connection grid where each platform card features a prominent `SocialIcon` badge, platform name, hint, and `Hubungkan` button.
   - Connected accounts list with `SocialIcon` + avatar, status pill, daily publish counter, and revoke confirmation modal.
3. **`Composer.tsx` (Buat Post)**:
   - Clean sectioned card layout with `SocialIcon` on every account target selector, platform-specific option headers, and media preview tiles. Preserve all validation, TikTok creator info, AI/template picker, best-time suggestions, and approval/edit flows.
4. **`Calendar.tsx` (Kalender)**:
   - Header with Month/Week segmented toggle, prev/next/today controls, and timezone pill.
   - 7-column calendar grid with `1px` borders, `SocialIcon` micro-badges on scheduled post pills, and a clean right/bottom `Draf & Belum Terjadwal` panel with dashed empty state.
5. **`Analytics.tsx` (Analitik)**:
   - 4-column KPI grid (matching `Dashboard` card anatomy) for the 8 metrics.
   - `Performa per platform` table with `SocialIcon` in the platform column.
   - `Post dengan performa terbaik` list with `SocialIcon` + metrics, and dashed empty state.
6. **`Media.tsx` (Media)**:
   - Responsive media card grid with clean 16:10 preview frame, file type & status pills, delete action for unused assets, and dashed empty state.
7. **`BulkImport.tsx` (Impor CSV)**:
   - Clean 2-step flow cards (Template + Upload/Paste CSV; Dry-run summary KPIs + validation table with status pills), preserving all CSV parsing & SHA-256 deduplication logic.
8. **`Settings.tsx` (Pengaturan)**:
   - Clean 2-column grid for Profile/Timezone & Plan/Usage, plus AI Template Studio & Saved Templates cards using unified input/button/badge tokens.

## 6. Verification Plan
- `bun run test -w @postinger/app` (including `Layout.test.ts`, `Icon.test.ts`, and new `SocialIcon.test.ts`).
- `bun run typecheck` across the monorepo.
- `bun run build -w @postinger/app` (and `bun run build` if appropriate).
