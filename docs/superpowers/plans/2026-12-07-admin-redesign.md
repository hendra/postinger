# Postinger Admin Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign `@postinger/admin` into a fast-loading, icon-rich, triage-first command console on top of existing `/v1/admin/*` endpoints.

**Architecture:** Split the monolithic `AdminDashboard.tsx` into focused Preact components (`Topbar`, `LimitsModal`, `PostsPanel`, `UsersPanel`, `LogsPanel`, `Icons`), extract pure formatting/status/query helpers into `src/lib/admin-helpers.ts` with `bun test` coverage, and upgrade `src/styles.css` with crisp hairline-border design tokens. All data flows through existing `api()` + `swr` calls with zero new npm dependencies.

**Tech Stack:** Preact 10, `swr`, `wouter-preact`, TypeScript 5.6, Vite 6, `bun test`, inline SVG icons.

**Spec:** [docs/superpowers/specs/2026-12-07-admin-redesign-design.md](file:///home/hendra/Documents/projects/personal/postinger/docs/superpowers/specs/2026-12-07-admin-redesign-design.md)

## Global Constraints

- Frontend-only: do not modify `apps/api/src/routes/admin.ts` or add backend endpoints.
- Zero new npm icon/UI dependencies: all icons must be lightweight inline SVGs in `apps/admin/src/components/Icons.tsx`.
- Language & copy: Indonesian (`id`), sentence-case labels, active voice (no all-caps eyebrow labels).
- Accessibility: visible `:focus-visible`, `aria-hidden="true"` on decorative icons, `role="dialog"` + `aria-modal="true"` + Escape close on modals, `prefers-reduced-motion` preserved.
- Security: preserve `redactSensitive` on log payloads so tokens/secrets are masked as `[disembunyikan]`.

## Review Focus

- `derivePublisherHealth` when `lastPublishLog` is `null` or `publisher-status` request fails: must degrade gracefully to loading/unknown state without crashing `Topbar`.
- `buildPostsQuery` with combinations of `status`, `platform`, and `userId`: must omit empty params and properly `encodeURIComponent` values.
- `PostsPanel` target rendering when `social_accounts` is `null` or missing `account_name`: must fall back cleanly to `platform_account_id` or platform label.
- `LogsPanel` `redactSensitive` on nested objects/arrays containing `token`, `secret`, `authorization`, `password`, `refresh`: must redact recursively at any depth.
- `LimitsModal` keyboard & backdrop dismissal: pressing `Escape` or clicking backdrop must close the modal and restore focus cleanly.

---

### Task 1: Pure Admin Helpers & Unit Tests

**Files:**
- Create: `apps/admin/src/lib/admin-helpers.ts`
- Create: `apps/admin/src/lib/admin-helpers.test.ts`

**Interfaces:**
- Produces:
  - `Stats`, `AdminUser`, `PostTarget`, `AdminPost`, `AdminLog`, `PublisherStatusResponse`, `PublisherHealth` types
  - `POST_STATUS_OPTIONS`, `POST_STATUS_LABELS`, `TARGET_STATUS_LABELS`, `PLATFORM_LABELS`, `FREE_TIER_LIMITS`
  - `fmt(iso?: string | null): string`
  - `shortId(value?: string | null): string`
  - `statusTone(status: string): 'ok' | 'err' | 'warn' | 'muted'`
  - `statusLabel(status: string, kind?: 'post' | 'target' | 'generic'): string`
  - `redactSensitive(value: unknown): unknown`
  - `logSummary(log: AdminLog): Array<[string, string]>`
  - `derivePublisherHealth(data?: PublisherStatusResponse | null, isLoading?: boolean, hasError?: boolean): PublisherHealth`
  - `buildPostsQuery(opts: { limit?: number; status?: string; platform?: string; userId?: string }): string`

- [ ] **Step 1: Write the failing tests in `apps/admin/src/lib/admin-helpers.test.ts`**

```ts
import { describe, expect, test } from 'bun:test';
import {
  buildPostsQuery,
  derivePublisherHealth,
  redactSensitive,
  statusLabel,
  statusTone,
} from './admin-helpers';

describe('admin-helpers', () => {
  test('buildPostsQuery builds clean query strings', () => {
    expect(buildPostsQuery({})).toBe('/v1/admin/posts?limit=50');
    expect(buildPostsQuery({ limit: 25, status: 'failed', platform: 'instagram', userId: 'u-123' }))
      .toBe('/v1/admin/posts?limit=25&status=failed&platform=instagram&userId=u-123');
  });

  test('derivePublisherHealth classifies healthy, failed, pending, and error states', () => {
    expect(derivePublisherHealth(null, true, false).tone).toBe('muted');
    expect(derivePublisherHealth(null, false, true).tone).toBe('err');
    expect(derivePublisherHealth({ lastPublishLog: null, failedTargets: 2, pendingDueTargets: 0, checkedAt: '2026-12-07T06:00:00Z' }))
      .toMatchObject({ tone: 'err', failedTargets: 2 });
    expect(derivePublisherHealth({ lastPublishLog: null, failedTargets: 0, pendingDueTargets: 3, checkedAt: '2026-12-07T06:00:00Z' }))
      .toMatchObject({ tone: 'warn', pendingDueTargets: 3 });
    expect(derivePublisherHealth({ lastPublishLog: { id: '1', created_at: '2026-12-07T06:00:00Z', status: 'success' }, failedTargets: 0, pendingDueTargets: 0, checkedAt: '2026-12-07T06:00:00Z' }))
      .toMatchObject({ tone: 'ok', label: 'Publisher sehat' });
  });

  test('redactSensitive masks nested sensitive keys recursively', () => {
    const out = redactSensitive({ access_token: 'abc', nested: [{ refreshToken: 'xyz', ok: 1 }] }) as any;
    expect(out.access_token).toBe('[disembunyikan]');
    expect(out.nested[0].refreshToken).toBe('[disembunyikan]');
    expect(out.nested[0].ok).toBe(1);
  });

  test('statusTone and statusLabel map known statuses', () => {
    expect(statusTone('published')).toBe('ok');
    expect(statusTone('partial_failed')).toBe('err');
    expect(statusLabel('failed', 'post')).toBe('Gagal');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test apps/admin/src/lib/admin-helpers.test.ts`
Expected: FAIL because `./admin-helpers` does not exist yet.

- [ ] **Step 3: Implement `apps/admin/src/lib/admin-helpers.ts`**

Move and type the existing helpers (`fmt`, `shortId`, `statusTone`, `statusLabel`, `redactSensitive`, `logSummary`, `POST_STATUS_OPTIONS`, `PLATFORM_LABELS`) from `AdminDashboard.tsx`, add `FREE_TIER_LIMITS` constant, `buildPostsQuery`, and `derivePublisherHealth` (`err` if `hasError` or `failedTargets > 0`, `warn` if `pendingDueTargets > 0`, `ok` if `data` present, `muted` if loading/empty).

- [ ] **Step 4: Run test and typecheck to verify pass**

Run: `bun test apps/admin/src/lib/admin-helpers.test.ts && bun run typecheck -w @postinger/admin`
Expected: PASS (4 tests pass, 0 TypeScript errors).

---

### Task 2: Design Tokens & CSS System

**Files:**
- Modify: `apps/admin/src/styles.css`

**Interfaces:**
- Produces: CSS classes & custom properties used by all components (`--bg: #F7F7F5`, `--surface: #FFFFFF`, `--ink: #14141B`, `--muted: #5E5E6E`, `--line: #E5E5EA`, `--primary: #6D4AFF`, `.topbar`, `.health-pill`, `.kpi-grid`, `.kpi-card`, `.filter-bar`, `.chip`, `.platform-pill`, `.modal-backdrop`, `.modal-card`, `.target-card`, `.btn`, `.badge`).

- [ ] **Step 1: Update `apps/admin/src/styles.css`**

Replace the current styles with the spec's token system:
- `#F7F7F5` canvas, `#FFFFFF` surfaces with `1px solid #E5E5EA` hairline borders, `#6D4AFF` primary accent.
- Sticky `56px` `.topbar` with `.health-pill` (`.ok`, `.warn`, `.err`, `.muted` variants).
- 5-column responsive `.kpi-grid` (`repeat(5, minmax(0, 1fr))` -> `3` at `1024px` -> `2` at `640px`) with `font-variant-numeric: tabular-nums` and `.kpi-action` clickable state.
- `.filter-bar`, `.chip-group`, `.chip[aria-pressed="true"]`, `.platform-pill` with inline icon alignment.
- `.modal-backdrop` and `.modal-card` for `LimitsModal`.
- Preserve `.skip-link`, `:focus-visible`, `@media (prefers-reduced-motion: reduce)`, and responsive mobile rules.

- [ ] **Step 2: Verify build**

Run: `bun run build -w @postinger/admin`
Expected: `vite build` succeeds with 0 CSS/build errors.

---

### Task 3: Inline SVG Icon System

**Files:**
- Create: `apps/admin/src/components/Icons.tsx`

**Interfaces:**
- Produces:
  - `IconProps = { size?: number; className?: string }`
  - Social icons: `YouTubeIcon`, `InstagramIcon`, `FacebookIcon`, `TikTokIcon`, `PlatformIcon({ platform, size }: { platform: string; size?: number })`
  - UI icons: `ActivityIcon`, `AlertTriangleIcon`, `CheckCircleIcon`, `ClockIcon`, `RefreshIcon`, `SearchIcon`, `UsersIcon`, `FileTextIcon`, `TerminalIcon`, `InfoIcon`, `LogOutIcon`, `EyeIcon`, `EyeOffIcon`, `XIcon`, `ArrowUpRightIcon`, `MailIcon`, `LockIcon`

- [ ] **Step 1: Create `apps/admin/src/components/Icons.tsx`**

Implement crisp, minimal inline SVGs (`width={size}`, `height={size}`, `aria-hidden="true"`). `PlatformIcon` switches on `platform` (`youtube`, `instagram`, `facebook`, `tiktok`) and falls back to `ActivityIcon`.

- [ ] **Step 2: Verify typecheck**

Run: `bun run typecheck -w @postinger/admin`
Expected: 0 TypeScript errors.

---

### Task 4: Topbar & LimitsModal

**Files:**
- Create: `apps/admin/src/components/Topbar.tsx`
- Create: `apps/admin/src/components/LimitsModal.tsx`

**Interfaces:**
- Consumes: `derivePublisherHealth`, `fmt`, `FREE_TIER_LIMITS` from `../lib/admin-helpers`; `Icons` from `./Icons`.
- Produces:
  - `Topbar({ health, onRefreshHealth, isRefreshingHealth, onJumpFailed, onOpenLimits, onLogout }: TopbarProps)`
  - `LimitsModal({ open, onClose }: { open: boolean; onClose: () => void })`

- [ ] **Step 1: Create `apps/admin/src/components/Topbar.tsx`**

Render compact sticky topbar with:
- Brand mark (`Postinger` + `Admin` pill).
- Live Publisher Health Pill showing status dot/icon, label, last publish time (`fmt`), failed/pending counts, clickable shortcut to jump to failed posts when `failedTargets > 0`, and manual refresh button (`RefreshIcon`).
- `Info Limit` button (`InfoIcon`) and `Keluar` button (`LogOutIcon`).

- [ ] **Step 2: Create `apps/admin/src/components/LimitsModal.tsx`**

Render accessible modal (`role="dialog"`, `aria-modal="true"`, `aria-labelledby="limits-modal-title"`):
- Close on `Escape` keydown, backdrop click, or `XIcon` button.
- Render `FREE_TIER_LIMITS` table with `PlatformIcon` per row.

- [ ] **Step 3: Verify typecheck and build**

Run: `bun run typecheck -w @postinger/admin && bun run build -w @postinger/admin`
Expected: PASS with 0 errors.

---

### Task 5: Triage Panels (`PostsPanel`, `UsersPanel`, `LogsPanel`)

**Files:**
- Create: `apps/admin/src/components/PostsPanel.tsx`
- Create: `apps/admin/src/components/UsersPanel.tsx`
- Create: `apps/admin/src/components/LogsPanel.tsx`

**Interfaces:**
- Consumes: `admin-helpers.ts`, `Icons.tsx`, `api()` from `../lib/api`.
- Produces:
  - `PostsPanel({ status, onStatusChange, platform, onPlatformChange, userId, onClearUserFilter, onPostsMutated }: PostsPanelProps)`
  - `UsersPanel({ onInspectUserPosts }: { onInspectUserPosts: (userId: string) => void })`
  - `LogsPanel()`

- [ ] **Step 1: Create `apps/admin/src/components/PostsPanel.tsx`**

- Use `useSWR(buildPostsQuery({ limit: 50, status, platform, userId }), ...)`.
- Render status quick-filter chips (`POST_STATUS_OPTIONS`) and platform filter pills (`Semua`, `youtube`, `instagram`, `facebook`, `tiktok` with `PlatformIcon`).
- If `userId` is set, show active filter chip `User: <shortId(userId)>` with `XIcon` to clear.
- Render post rows: schedule time + short ID, expandable caption preview, status badge with icon, target items with `PlatformIcon` + `social_accounts?.account_name || social_accounts?.platform_account_id || PLATFORM_LABELS[t.platform]`, target status badge, attempts count, inline `last_error`, and `Retry gagal` button (`RefreshIcon`) for `failed` / `partial_failed` posts.

- [ ] **Step 2: Create `apps/admin/src/components/UsersPanel.tsx`**

- Debounced search (`300ms`) with `SearchIcon` and clear `XIcon` button.
- Render user table with Name, Email, Role badge (`Admin` / `User`), Created date, and `"Lihat post"` button (`ArrowUpRightIcon`) calling `onInspectUserPosts(u.id)`.

- [ ] **Step 3: Create `apps/admin/src/components/LogsPanel.tsx`**

- Segmented toggle (`Publish logs` | `Email logs`) + manual refresh button (`RefreshIcon`).
- Render log rows with timestamp, `logSummary` metadata pills (with `PlatformIcon` when `platform` exists), and expandable `<details>` showing `JSON.stringify(redactSensitive(l), null, 2)`.

- [ ] **Step 4: Verify typecheck**

Run: `bun run typecheck -w @postinger/admin`
Expected: PASS with 0 errors.

---

### Task 6: Compose `AdminDashboard`, Polish `SignIn` & `ProtectedRoute`, Final Verification

**Files:**
- Modify: `apps/admin/src/pages/AdminDashboard.tsx`
- Modify: `apps/admin/src/pages/SignIn.tsx`
- Modify: `apps/admin/src/components/ProtectedRoute.tsx`

**Interfaces:**
- Consumes: `Topbar`, `LimitsModal`, `PostsPanel`, `UsersPanel`, `LogsPanel`, `Icons`, `admin-helpers`.
- Produces: Complete redesigned `@postinger/admin` app.

- [ ] **Step 1: Rewrite `apps/admin/src/pages/AdminDashboard.tsx`**

Compose:
- `useSWR('/v1/admin/stats', ...)` and `useSWR('/v1/admin/publisher-status', ..., { refreshInterval: 30000 })`.
- `Topbar` + `LimitsModal` state.
- 5-card KPI strip (`Total pengguna`, `Terjadwal`, `Terbit`, `Gagal / parsial` clickable to jump to `posts` + `status=failed`, `Akun sosial`) with icons and tabular numerals.
- Tab bar (`Postingan` with live failed count badge, `Pengguna`, `Log`) with `FileTextIcon`, `UsersIcon`, `TerminalIcon`.
- Active panel (`PostsPanel`, `UsersPanel`, `LogsPanel`), wiring `onInspectUserPosts` to set `userId` and switch to `posts` tab.

- [ ] **Step 2: Polish `apps/admin/src/pages/SignIn.tsx` and `apps/admin/src/components/ProtectedRoute.tsx`**

Add `MailIcon`, `LockIcon`, `EyeIcon`/`EyeOffIcon` password visibility toggle in `SignIn.tsx`, and align `ProtectedRoute.tsx` with the updated design tokens.

- [ ] **Step 3: Run full verification**

Run: `bun test apps/admin/src/lib/admin-helpers.test.ts && bun run typecheck -w @postinger/admin && bun run build -w @postinger/admin`
Expected: All unit tests pass, `tsc --noEmit` passes with 0 errors, and `vite build` succeeds cleanly.
