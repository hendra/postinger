# Postinger App Redesign & Social Icons Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign `apps/app` with the clean operational SaaS shell and layout structure of the ServisAC reference—preserving Postinger's purple (`#6D5EFc`) accent—and add brand icons for all 6 supported social media platforms across all 8 app pages.

**Architecture:** Preact + custom CSS (`apps/app/src/styles.css`) + inline SVG components (`Icon.tsx`, new `SocialIcon.tsx`). `Layout.tsx` reads `/v1/me` from the shared SWR cache to populate the sidebar workspace/user blocks and desktop topbar without backend changes.

**Tech Stack:** Preact, TypeScript, wouter-preact, SWR, Vite, Bun test runner (`bun:test`).

**Spec:** [2026-12-08-app-redesign-design.md](file:///home/hendra/Documents/projects/personal/postinger/docs/superpowers/specs/2026-12-08-app-redesign-design.md)

## Global Constraints

- Primary brand accent MUST stay Postinger purple (`--primary: #6D5EFc`, `--primary-dark: #5A49EE`, `--primary-soft: #F2F0FF`).
- Canvas and structural tokens: `--bg: #F8FAFC`, `--card: #FFFFFF`, `--text: #0F172A`, `--muted: #64748B`, `--line: #E2E8F0`.
- No Tailwind or external icon/UI packages; use inline SVG components and `styles.css`.
- No backend API or `@postinger/shared` schema changes; preserve all existing routes, SWR keys, validation, and `PostActionControls` behavior.
- Preserve existing `Layout.test.ts` and `Icon.test.ts` contracts.
- Do not commit or push changes unless explicitly authorized by the user.

## Review Focus

- Missing or null `workspace` / `profile.full_name` in `/v1/me` must fall back cleanly (`'Workspace'`, `'Pengguna'`) without crashing `Layout.tsx`.
- Unknown or future `platform` string passed to `SocialIcon` must render a safe fallback glyph rather than throwing.
- Mobile viewports (`<= 900px`) must hide the desktop sidebar cleanly and keep the mobile topbar, bottom tabbar, and `Lainnya` sheet functional.
- `Dashboard.tsx` must keep `filter` query-param behavior and `PostActionControls` modals working when switching between KPIs and the 2-column queue/schedule view.
- `Composer.tsx` must keep all platform-specific options, TikTok creator-info checks, media upload/picker, and edit/withdraw flows intact.

---

### Task 1: Social Media Brand Icons & Extended UI Icons

**Files:**
- Create: `apps/app/src/components/SocialIcon.tsx`
- Create: `apps/app/src/components/SocialIcon.test.ts`
- Modify: `apps/app/src/components/icon-names.ts`
- Modify: `apps/app/src/components/Icon.tsx`
- Modify: `apps/app/src/components/navigation.ts`
- Test: `apps/app/src/components/Icon.test.ts`, `apps/app/src/components/Layout.test.ts`

**Interfaces:**
- Produces `SOCIAL_PLATFORMS` and `PLATFORM_META: Record<Platform, { label: string; color: string; bg: string }>` and `SocialIcon({ platform, size, variant, label }: SocialIconProps)` in `apps/app/src/components/SocialIcon.tsx`.
- Produces extended `ICON_NAMES` including `'upload' | 'clock' | 'alert' | 'chevron-left' | 'chevron-right' | 'external-link' | 'sparkles'` in `apps/app/src/components/icon-names.ts`.

- [ ] **Step 1: Write the failing test for `SocialIcon` and extended `ICON_NAMES`**

Create `apps/app/src/components/SocialIcon.test.ts`:
```ts
import { describe, expect, it } from 'bun:test';
import { PLATFORM_META, SOCIAL_PLATFORMS } from './SocialIcon';

describe('social platform icon metadata', () => {
  it('covers all six supported platforms with labels and colors', () => {
    expect(SOCIAL_PLATFORMS).toEqual([
      'youtube', 'instagram', 'facebook', 'tiktok', 'threads', 'pinterest',
    ]);
    for (const platform of SOCIAL_PLATFORMS) {
      expect(PLATFORM_META[platform].label.length).toBeGreaterThan(0);
      expect(PLATFORM_META[platform].color).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(PLATFORM_META[platform].bg).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  });
});
```
And add an assertion in `apps/app/src/components/Icon.test.ts` checking `'upload'`, `'clock'`, `'alert'`, `'chevron-left'`, `'chevron-right'`, `'external-link'`, `'sparkles'` are in `ICON_NAMES`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test apps/app/src/components/SocialIcon.test.ts apps/app/src/components/Icon.test.ts`
Expected: FAIL (`Cannot find module './SocialIcon'` and missing icon names).

- [ ] **Step 3: Implement `SocialIcon.tsx`, update `icon-names.ts`, `Icon.tsx`, and `navigation.ts`**

- Create `apps/app/src/components/SocialIcon.tsx` exporting `SOCIAL_PLATFORMS`, `PLATFORM_META`, and `SocialIcon({ platform, size = 16, variant = 'plain', label })` with crisp 24x24 SVG brand paths for all 6 platforms and a safe fallback circle for unexpected values.
- Add `'upload'`, `'clock'`, `'alert'`, `'chevron-left'`, `'chevron-right'`, `'external-link'`, `'sparkles'` to `apps/app/src/components/icon-names.ts` and their SVG paths to `apps/app/src/components/Icon.tsx`.
- Update `Impor CSV` in `apps/app/src/components/navigation.ts` (`publishingNav` and `mobileMoreNav`) to use `icon: 'upload'`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `bun test apps/app/src/components/SocialIcon.test.ts apps/app/src/components/Icon.test.ts apps/app/src/components/Layout.test.ts`
Expected: PASS (all assertions green).

---

### Task 2: Design System Tokens & Operational Shell (`styles.css`, `Layout.tsx`)

**Files:**
- Modify: `apps/app/src/styles.css`
- Modify: `apps/app/src/components/Layout.tsx`
- Modify: `apps/app/src/components/Layout.test.ts`

**Interfaces:**
- Consumes `MeResponse` via `useSWR('/v1/me', ...)` in `Layout.tsx`.
- Produces CSS classes in `styles.css`: `.topbar`, `.sidebar-workspace`, `.sidebar-user`, `.kpi-grid`, `.kpi-card`, `.ops-grid`, `.empty-panel`, `.platform-chip`, `.social-badge`, `.status-pill` alongside preserved existing form/modal/calendar classes.

- [ ] **Step 1: Add unit test for workspace/user fallback formatting in `Layout.test.ts`**

Add a pure helper `formatShellIdentity(me?: MeResponse)` in `Layout.tsx` (or `navigation.ts`) and test that missing `me` / `workspace` / `full_name` returns `{ workspaceName: 'Workspace', roleLabel: 'Member', timezone: 'Asia/Jakarta', userName: 'Pengguna', userEmail: '' }`.

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test apps/app/src/components/Layout.test.ts`
Expected: FAIL (`formatShellIdentity` not exported).

- [ ] **Step 3: Update `styles.css` tokens & shell/component classes, and redesign `Layout.tsx`**

- Update `:root` in `apps/app/src/styles.css` to `--bg: #F8FAFC`, `--card: #FFFFFF`, `--text: #0F172A`, `--muted: #64748B`, `--line: #E2E8F0`, `--line-strong: #CBD5E1`, `--primary: #6D5EFc`, `--primary-dark: #5A49EE`, `--primary-soft: #F2F0FF`, `--primary-border: #DDD8FF`, and add `tabular-nums` utility rules plus `.topbar`, `.sidebar-workspace`, `.sidebar-user`, `.kpi-grid`, `.kpi-card`, `.ops-grid`, `.empty-panel`, `.social-badge`, `.platform-chip`.
- Update `apps/app/src/components/Layout.tsx` to:
  - Export `formatShellIdentity(me?: MeResponse)`.
  - Render the desktop sidebar with brand (`Postinger.id`), `WORKSPACE AKTIF` card (workspace name, role pill, `+ Baru` link to `/composer`), grouped nav (`Workspace`, `Publikasi`, `Akun`), and bottom user profile (`userName`, `userEmail`, `Keluar`).
  - Render the desktop `.topbar` above `<main class="main">` showing `workspaceName`, subtitle `Social Workspace · ${timezone}`, role pill, offline indicator (when offline), and compact `Buat post` primary link.
  - Keep mobile topbar, bottom tabbar, and `Lainnya` sheet intact.

- [ ] **Step 4: Run tests to verify they pass**

Run: `bun test apps/app/src/components/Layout.test.ts`
Expected: PASS.

---

### Task 3: Dashboard Queue Redesign (`Dashboard.tsx`)

**Files:**
- Modify: `apps/app/src/pages/Dashboard.tsx`
- Modify: `apps/app/src/styles.css` (any queue-row refinements)

**Interfaces:**
- Consumes `SocialIcon` from `../components/SocialIcon`, `Icon` from `../components/Icon`, and `PostActionButtons` / `PostActionModals` / `usePostActionState` from `../components/PostActionControls`.

- [ ] **Step 1: Replace the 8-box stat strip in `Dashboard.tsx` with a 4-card KPI grid**

Render 4 `.kpi-card` tiles:
1. `Terjadwal` (`summary.scheduled + summary.processing`, icon `calendar`, subtext `Menunggu waktu terbit`)
2. `Terbit` (`summary.published`, icon `check`, subtext `Berhasil dipublikasikan`)
3. `Perlu Tindakan` (`summary.failed + summary.pending_approval`, icon `alert`, subtext `Gagal atau butuh persetujuan`)
4. `Total Dimuat` (`summary.total`, icon `analytics`, subtext `${summary.draft} draf tersimpan`)

- [ ] **Step 2: Restructure the main queue area into a 2-column `.ops-grid`**

- Left panel (`Daftar Antrian`): Filter pills (`QUEUE_FILTERS`) with counts, refresh button, and clean hairline-separated post rows displaying `SocialIcon` platform chips, caption preview, timestamp, `POST_STATUS` badge, expandable target details (`SocialIcon` + account name + target status + metrics), and `PostActionButtons`.
- Right panel (`Jadwal Mendatang`): Filter `summarySource` for `scheduled` posts with `scheduled_at`, sort ascending, show up to 4 upcoming items (time, caption preview, `SocialIcon` chips, edit/view link) or a `.empty-panel` (`Belum ada jadwal mendatang` + `Buat postingan` link).

- [ ] **Step 3: Verify typecheck**

Run: `bun run typecheck -w @postinger/app`
Expected: Exit code 0.

---

### Task 4: Accounts & Composer Polish (`Accounts.tsx`, `Composer.tsx`)

**Files:**
- Modify: `apps/app/src/pages/Accounts.tsx`
- Modify: `apps/app/src/pages/Composer.tsx`
- Modify: `apps/app/src/styles.css`

**Interfaces:**
- Consumes `SocialIcon` and `PLATFORM_META` in both `Accounts.tsx` and `Composer.tsx`.

- [ ] **Step 1: Redesign `Accounts.tsx` with `SocialIcon` platform cards and clean quota/list panels**

- Render workspace account quota card with clean progress bar and plan label.
- Render 3-column (2-col tablet, 1-col mobile) platform connection grid where each card displays `<SocialIcon platform={p.id} size={20} variant="badge" />`, platform label, hint, and `Hubungkan` button.
- Render connected accounts list with `SocialIcon` + avatar + account name + status pill + daily publish meter + `Cabut` button and revoke modal.

- [ ] **Step 2: Polish `Composer.tsx` with `SocialIcon` on account selectors and platform option headers**

- Add `<SocialIcon platform={a.platform} size={16} />` inside each connected account target `.choice` card.
- Add `<SocialIcon platform={platform} size={16} />` to each platform-specific options section header (YouTube, Instagram, Facebook, TikTok, Threads, Pinterest).
- Ensure sectioned card spacing, segmented controls, and form footer match the `#E2E8F0` / `#F8FAFC` / `#6D5EFc` tokens without altering any validation, media upload, or submit/schedule/approval logic.

- [ ] **Step 3: Verify typecheck**

Run: `bun run typecheck -w @postinger/app`
Expected: Exit code 0.

---

### Task 5: Calendar & Analytics Polish (`Calendar.tsx`, `Analytics.tsx`)

**Files:**
- Modify: `apps/app/src/pages/Calendar.tsx`
- Modify: `apps/app/src/pages/Analytics.tsx`
- Modify: `apps/app/src/styles.css`

**Interfaces:**
- Consumes `SocialIcon` and `Icon` in both `Calendar.tsx` and `Analytics.tsx`.

- [ ] **Step 1: Polish `Calendar.tsx`**

- Align header & toolbar (Month/Week segmented control, prev/next chevron icons, `Hari ini`, timezone pill).
- Render `<SocialIcon platform={t.platform} size={12} />` micro-badges inside calendar event pills and inside the selected-post detail panel & unscheduled drafts panel.
- Use `.empty-panel` dashed empty state when unscheduled drafts/pending list is empty.

- [ ] **Step 2: Polish `Analytics.tsx`**

- Align the 8 metrics into a clean 4-column `.kpi-grid` using `.kpi-card` anatomy.
- Add `<SocialIcon platform={row.platform as Platform} size={16} variant="badge" />` to the `Performa per platform` table rows and `Post dengan performa terbaik` items.
- Use `.empty-panel` when `publishedTargets === 0`.

- [ ] **Step 3: Verify typecheck**

Run: `bun run typecheck -w @postinger/app`
Expected: Exit code 0.

---

### Task 6: Media, BulkImport & Settings Polish + Full Verification

**Files:**
- Modify: `apps/app/src/pages/Media.tsx`
- Modify: `apps/app/src/pages/BulkImport.tsx`
- Modify: `apps/app/src/pages/Settings.tsx`
- Modify: `apps/app/src/styles.css`

- [ ] **Step 1: Polish `Media.tsx`, `BulkImport.tsx`, and `Settings.tsx`**

- `Media.tsx`: Crisp `.card` media tiles with clean 16:10 preview frame, file-type & status pills, `.empty-panel` when no media exists.
- `BulkImport.tsx`: Clean 2-step cards (template download + CSV upload/paste; dry-run 3-card `.kpi-grid` + validation table with status pills).
- `Settings.tsx`: Clean 2-column grid for Profile/Timezone & Plan/Usage, plus AI Studio & Saved Templates cards matching the unified tokens.

- [ ] **Step 2: Run full `@postinger/app` tests, monorepo typecheck, and production build**

Run:
```bash
bun run test -w @postinger/app
bun run typecheck
bun run build -w @postinger/app
```
Expected: All tests pass, `typecheck` exits 0, and `vite build` succeeds cleanly.
