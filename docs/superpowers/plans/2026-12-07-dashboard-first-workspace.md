# Dashboard-First Workspace Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Redesign the existing Jadwaloka dashboard into a cohesive, icon-supported, responsive workspace while preserving all current behavior and data flows.

**Architecture:** Extend the existing Preact app shell and global stylesheet. Add a small local icon component and use existing page markup/state wherever possible; pages will receive targeted presentation changes instead of a new UI framework or data layer.

**Tech Stack:** Preact, TypeScript, wouter-preact, SWR, plain CSS, existing app scripts.

**Spec:** `docs/superpowers/specs/2026-12-07-dashboard-first-workspace-design.md`

## Global Constraints

- No API, database, OAuth, publishing, scheduling, or authorization changes.
- No new icon, chart, font, or UI-library dependency.
- Preserve Indonesian product copy and current behavior.
- Preserve existing uncommitted and unrelated files in the worktree.
- Maintain keyboard focus visibility and responsive mobile usability.

## Review Focus

- Active navigation on the root route and nested/redirected routes must remain obvious and keyboard reachable; verify with typecheck/build and manual route inspection.
- Narrow viewport navigation must remain usable without horizontal page overflow; verify with the app build and responsive browser inspection if available.
- Icon-only controls must have accessible names and decorative icons must not create duplicate screen-reader labels; verify through markup inspection and build.
- Loading, error, empty, and success states must retain their current semantics and actions; verify focused page review and existing tests.
- Existing composer, OAuth, queue cancellation, and account revoke actions must remain behaviorally unchanged; verify focused typecheck/build plus diff inspection.

### Task 1: Add the local visual primitives

**Files:**
- Create: `apps/app/src/components/Icon.tsx`
- Modify: `apps/app/src/styles.css`

**Interfaces:**
- Produces `Icon({ name, size?, strokeWidth?, label? }: { name: IconName; size?: number; strokeWidth?: number; label?: string })` for use by layout and page components.

- [ ] **Step 1: Implement the typed inline SVG icon map**

  Add only the icons needed by the shell and dashboard surfaces (brand/overview, calendar, analytics, composer, media, accounts, settings, logout, menu/close, plus/status). Render decorative icons with `aria-hidden="true"`; render labeled icons with an SVG title/accessible label.

- [ ] **Step 2: Establish the visual tokens and shared primitives**

  Refine the existing CSS variables, surface/card/button/input/focus styles, app-shell layout, responsive breakpoints, nav grouping, icon alignment, and utility classes without removing selectors still used by the existing pages.

- [ ] **Step 3: Run the app typecheck**

  Run `bun run typecheck -w @jadwaloka/app` (or the package's equivalent script after confirming it in `apps/app/package.json`). Expected: pass with no new diagnostics.

### Task 2: Redesign the application shell and navigation

**Files:**
- Modify: `apps/app/src/components/Layout.tsx`
- Modify: `apps/app/src/styles.css`

**Interfaces:**
- Consumes: `Icon` from `../components/Icon`.
- Produces: the same `Layout({ children }: { children: ComponentChildren })` contract and the same route links/logout behavior.

- [ ] **Step 1: Update navigation metadata and structure**

  Add icon names and semantic groups to the existing nav entries, keeping the exact route destinations. Keep “Buat Post” visually primary and keep logout as a labeled action.

- [ ] **Step 2: Implement the responsive shell presentation**

  Apply the new desktop sidebar, compact account/context area, active states, and narrow-screen top/scrollable navigation. Ensure every link retains `aria-current` on the active route and the brand remains visible.

- [ ] **Step 3: Verify route and accessibility markup**

  Inspect the rendered JSX for one accessible name per control, then run `bun run build -w @jadwaloka/app`. Expected: pass and all existing routes compile.

### Task 3: Refresh the primary queue dashboard

**Files:**
- Modify: `apps/app/src/pages/Dashboard.tsx`
- Modify: `apps/app/src/styles.css`

**Interfaces:**
- Consumes: existing queue helpers, SWR resources, `Icon`, and existing `Layout` contract.
- Produces: unchanged queue filtering, cancellation, expansion, retry, and link behavior.

- [ ] **Step 1: Recompose the overview header and summary**

  Keep the current data-backed summary values and filters, but present them as a clearer overview with a primary create action, secondary bulk-import action, concise status labels, and icon-supported metrics where useful.

- [ ] **Step 2: Improve queue cards and states**

  Preserve all existing status/target details and cancel behavior while improving hierarchy for schedule, caption, platform chips, media indicator, detail disclosure, and actions. Keep error, loading, empty, and filtered-empty states explicit and actionable.

- [ ] **Step 3: Verify the queue behavior**

  Run the existing app tests that cover queue helpers and `bun run typecheck -w @jadwaloka/app`. Expected: all relevant tests pass and no type errors are introduced.

### Task 4: Apply the visual system to the remaining dashboard pages

**Files:**
- Modify: `apps/app/src/pages/Calendar.tsx`
- Modify: `apps/app/src/pages/Analytics.tsx`
- Modify: `apps/app/src/pages/Composer.tsx`
- Modify: `apps/app/src/pages/Media.tsx`
- Modify: `apps/app/src/pages/Accounts.tsx`
- Modify: `apps/app/src/pages/Settings.tsx`
- Modify: `apps/app/src/styles.css`

**Interfaces:**
- Consumes: existing page state, API calls, form handlers, and shared `Icon`/CSS primitives.
- Produces: unchanged page-specific workflows and API payloads.

- [ ] **Step 1: Normalize page headers and primary actions**

  Give Calendar, Analytics, Media, Accounts, and Settings the same header rhythm and action treatment; add icons/platform marks where they improve recognition without duplicating labels.

- [ ] **Step 2: Improve content density and responsive layouts**

  Refine calendar controls/grid, analytics filters/KPIs/tables, media cards, account connection cards, settings forms, and composer workspace using the shared surfaces and breakpoints. Keep complex forms readable and do not change validation or submission logic.

- [ ] **Step 3: Preserve all page states and interactions**

  Check that loading, errors, success notices, dialogs, form disclosures, file previews, account revoke, template editing, and platform-specific composer options remain represented and usable.

- [ ] **Step 4: Run focused app verification**

  Run the app's tests, typecheck, and build scripts from the package metadata. Expected: pass without changing API behavior.

### Task 5: Final verification and handoff

**Files:**
- Modify: `apps/app/src/components/Icon.tsx`
- Modify: `apps/app/src/components/Layout.tsx`
- Modify: `apps/app/src/pages/*.tsx` (only files changed by Task 4)
- Modify: `apps/app/src/styles.css`

- [ ] **Step 1: Inspect the final diff and worktree**

  Run `git diff --stat`, `git diff -- apps/app`, and `git status --short`. Confirm only the intended app files changed and unrelated untracked files remain untouched.

- [ ] **Step 2: Run the smallest sufficient full proof**

  Run `bun run test`, `bun run typecheck`, and `bun run build` from the repository root if package-level checks pass. Record any pre-existing or environment-specific failures accurately.

- [ ] **Step 3: Complete a responsive/accessibility review**

  Inspect desktop and narrow layouts, active navigation, keyboard focus, icon labels, and queue/form states. Fix only defects caused by this redesign, then repeat the relevant verification command.

- [ ] **Step 4: Report the result**

  Summarize files changed, preserved behavior, verification commands/results, and any unresolved limitations. Do not commit, push, or merge unless explicitly requested.
