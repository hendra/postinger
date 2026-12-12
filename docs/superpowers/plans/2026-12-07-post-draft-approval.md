# Post Draft & Team Approval Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a real `draft` and `pending_approval` post lifecycle with role-based team approval across `packages/db`, `packages/shared`, `apps/api` (App, REST API v1, MCP, CSV Bulk, Admin), `apps/app`, `apps/admin`, `apps/cli`, and `apps/extension` (Chrome & Firefox).

**Architecture:** Extend `public.posts` in-place (Approach A) by adding `'draft'` and `'pending_approval'` to `posts.status`, making `scheduled_at` nullable for non-scheduled states, and storing `platform_options` + approval metadata (`submitted_by`, `submitted_at`, `reviewed_by`, `reviewed_at`, `rejection_reason`) on `posts`. Centralize state transitions and `member` vs `owner`/`admin` permission checks in `apps/api/src/services/posts.ts` and `apps/api/src/lib/post-creation.ts`, then expose them across REST, MCP, CSV bulk, Admin, CLI, Web App, and Browser Extension.

**Tech Stack:** Bun + Turbo monorepo, TypeScript, Zod, Supabase Postgres (forward-only SQL migrations), Hono (Cloudflare Workers), Preact + Vite, WXT (Chrome/Firefox MV3 extension), Vitest.

**Spec:** [docs/superpowers/specs/2026-12-07-post-draft-approval-design.md](file:///home/hendra/Documents/projects/personal/jadwaloka/docs/superpowers/specs/2026-12-07-post-draft-approval-design.md)

## Global Constraints

- Forward-only SQL migrations in `packages/db/supabase/migrations/` passing `bun run validate:migrations`.
- `posts.status` allows: `'draft' | 'pending_approval' | 'scheduled' | 'processing' | 'published' | 'partial_failed' | 'failed' | 'cancelled'`.
- `posts.scheduled_at` is nullable only when `status NOT IN ('scheduled', 'processing')`.
- `owner`/`admin` can manage any workspace draft/scheduled post, approve/reject `pending_approval`, and schedule/publish directly.
- `member` can create/edit/submit/withdraw/delete **only their own** `draft`/`pending_approval` posts (`post.user_id === user.id`), cannot edit `pending_approval` in-place, and is blocked (`403`) from scheduling, publishing, or editing/cancelling `scheduled` posts.
- Cron publisher (`claim_due_posts` / `claim_due_post_targets`) must never claim `draft` or `pending_approval` posts.
- `DELETE` on `draft` or `pending_approval` hard-deletes the row and reverts unreferenced `attached` `media_assets` back to `status = 'pending'`.

## Review Focus

1. **Cross-member `403` isolation:** A `member` attempting to `PATCH`, `POST .../submit`, `POST .../withdraw`, or `DELETE` another user's `draft` or `pending_approval` post must receive `403`, never `200` or `404` leak.
2. **Stale `scheduled_at` on approval:** Approving a `pending_approval` post whose existing `scheduled_at` is now in the past (without `publishNow: true` or a new future `scheduledAt`) must fail with `400 INVALID_SCHEDULED_AT`, never silently publish immediately.
3. **Media asset reuse vs. double-attachment:** Hard-deleting a `draft` must only revert `media_assets` to `pending` when no other post references that asset ID, and must never delete Tigris objects of active scheduled posts.
4. **Null `scheduled_at` cursor pagination:** `GET /v1/posts?status=draft` and `GET /v1/api/posts?status=draft,pending_approval` with `limit=1` and `cursor` must paginate deterministically via `COALESCE(scheduled_at, updated_at)` without dropping or duplicating rows where `scheduled_at IS NULL`.
5. **Agent token role resolution:** Calling REST `/v1/api/posts` or MCP `schedule_post` / `approve_post` with an `agent_token` belonging to a workspace `member` must enforce `403` even if the token carries `schedule` or `publish` scopes.

---

### Task 1: Database Migration, Types, and SQL Tests

**Files:**
- Create: `packages/db/supabase/migrations/0017_post_drafts_and_approval.sql`
- Modify: `packages/db/src/types.ts:9-49`
- Create: `packages/db/supabase/tests/0017_post_drafts_and_approval.sql`

**Interfaces:**
- Produces: SQL schema `posts.status` (`'draft'`, `'pending_approval'`), nullable `posts.scheduled_at`, `posts.platform_options`, `posts.submitted_by`, `posts.submitted_at`, `posts.reviewed_by`, `posts.reviewed_at`, `posts.rejection_reason`, updated `get_admin_stats()`, and TypeScript `PostStatus` / `AdminStats` in `@jadwaloka/db`.

- [ ] **Step 1: Write the SQL test file**
  Create `packages/db/supabase/tests/0017_post_drafts_and_approval.sql` asserting:
  - Inserting a `draft` post with `scheduled_at = NULL` and `platform_options = '{"youtube":{"title":"Idea"}}'` succeeds.
  - Inserting a `scheduled` post with `scheduled_at = NULL` fails the check constraint.
  - `claim_due_posts` / `claim_due_post_targets` ignores `draft` and `pending_approval` rows even when `scheduled_at <= now()`.

- [ ] **Step 2: Write migration `0017_post_drafts_and_approval.sql`**
  - Drop existing `posts_status_check` and add `posts_status_check` with `'draft'`, `'pending_approval'`, `'scheduled'`, `'processing'`, `'published'`, `'partial_failed'`, `'failed'`, `'cancelled'`.
  - `ALTER TABLE public.posts ALTER COLUMN scheduled_at DROP NOT NULL;`
  - Add constraint `posts_scheduled_at_required_for_active` (`status NOT IN ('scheduled', 'processing') OR scheduled_at IS NOT NULL`).
  - Add columns `platform_options jsonb not null default '{}'::jsonb`, `submitted_by uuid references public.profiles(id) on delete set null`, `submitted_at timestamptz`, `reviewed_by uuid references public.profiles(id) on delete set null`, `reviewed_at timestamptz`, `rejection_reason text`.
  - Add index `posts_workspace_status_sort_idx` on `(workspace_id, status, coalesce(scheduled_at, updated_at) desc, id desc)`.
  - Update `get_admin_stats()` to include `draft_posts` and `pending_approval_posts`.

- [ ] **Step 3: Update `packages/db/src/types.ts`**
  - Add `'draft' | 'pending_approval'` to `PostStatus`.
  - Add `draft_posts: number` and `pending_approval_posts: number` to `AdminStats`.
  - Update `posts` `Row` / `Insert` / `Update` (`scheduled_at: string | null`, `platform_options: Record<string, unknown>`, `submitted_by`, `submitted_at`, `reviewed_by`, `reviewed_at`, `rejection_reason`).

- [ ] **Step 4: Validate migrations and typecheck**
  Run: `bun run validate:migrations && bun run typecheck -w @jadwaloka/db`
  Expected: PASS with 0 errors.

- [ ] **Step 5: Commit**
  ```bash
  git add packages/db/
  git commit -m "feat(db): add draft and pending_approval post schema"
  ```

---

### Task 2: Shared Schemas, Status Constants, and Messages

**Files:**
- Modify: `packages/shared/src/constants.ts`
- Modify: `packages/shared/src/schemas.ts`
- Test: `packages/shared/src/schemas.test.ts`

**Interfaces:**
- Consumes: `PostStatus` semantics from Task 1.
- Produces: `POST_STATUSES`, `CreateDraftSchema`, `UpdateDraftSchema`, `SubmitForApprovalSchema`, `ApprovePostSchema`, `RejectPostSchema`, updated `RestCreatePostSchema`, `RestUpdatePostSchema`, and `MESSAGES_ID` keys (`DRAFT_SAVED`, `SUBMITTED_FOR_APPROVAL`, `POST_APPROVED`, `POST_REJECTED`, `APPROVAL_REQUIRED`, `DRAFT_EMPTY`).

- [ ] **Step 1: Write failing tests in `packages/shared/src/schemas.test.ts`**
  - `CreateDraftSchema` accepts caption-only (`targetAccountIds: []`, no `scheduledAt`), media-only (`caption: ''`, `mediaAssetIds: [uuid]`), and `platformOptions` with 0 targets; rejects completely empty `{ caption: '', mediaAssetIds: [] }`.
  - `ApprovePostSchema` accepts `{ scheduledAt }`, `{ publishNow: true }`, or `{}`; rejects `{ publishNow: true, scheduledAt: '...' }` if mutually exclusive or invalid ISO.
  - `RejectPostSchema` accepts `{ reason: 'Fix typo' }` and `{}`; rejects `reason` > 500 chars.

- [ ] **Step 2: Run test to verify it fails**
  Run: `bun run test -w @jadwaloka/shared`
  Expected: FAIL (`CreateDraftSchema` not exported).

- [ ] **Step 3: Implement constants, messages, and schemas in `packages/shared`**
  Add `POST_STATUSES`, `MESSAGES_ID` entries, and Zod schemas in `packages/shared/src/schemas.ts`. Update `RestCreatePostSchema` and `RestUpdatePostSchema` to allow `targetAccountIds` to be optional/empty when creating/updating a draft and allow `platformOptions` / `mediaAssetIds` / `targetAccountIds` on `RestUpdatePostSchema`.

- [ ] **Step 4: Run tests and typecheck**
  Run: `bun run test -w @jadwaloka/shared && bun run typecheck -w @jadwaloka/shared`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add packages/shared/
  git commit -m "feat(shared): add draft and approval schemas and constants"
  ```

---

### Task 3: Draft & Approval Core Service (`apps/api`)

**Files:**
- Modify: `apps/api/src/lib/post-creation.ts`
- Modify: `apps/api/src/services/posts.ts`
- Test: `apps/api/src/services/posts.test.ts` (create if absent)

**Interfaces:**
- Consumes: `CreateDraftSchema`, `UpdateDraftSchema`, `SubmitForApprovalSchema`, `ApprovePostSchema`, `RejectPostSchema` from `@jadwaloka/shared`; `hasWorkspaceRole` from `../lib/workspace`.
- Produces:
  - `createDraftPost(params)` in `apps/api/src/lib/post-creation.ts`
  - `listWorkspacePosts`, `updateWorkspacePost`, `submitWorkspacePost`, `withdrawWorkspacePost`, `approveWorkspacePost`, `rejectWorkspacePost`, `deleteOrCancelWorkspacePost` in `apps/api/src/services/posts.ts`

- [ ] **Step 1: Write failing unit tests for service layer**
  Cover:
  - Creating a `draft` with 0 targets & `scheduledAt = null` + `platformOptions` stored on `posts`.
  - `member` editing/submitting/withdrawing/deleting own `draft` succeeds; doing so on another user's `draft` returns `403`.
  - `member` trying to edit `pending_approval` returns `403`/`409`; `owner`/`admin` editing `pending_approval` succeeds.
  - `member` trying to `approve`, `reject`, or edit/cancel `scheduled` post returns `403`.
  - `approveWorkspacePost` rejects past `scheduledAt` with `400` unless `publishNow: true`; valid future `scheduledAt` transitions to `scheduled`.
  - `deleteOrCancelWorkspacePost` hard-deletes `draft`/`pending_approval` and reverts unreferenced `attached` `media_assets` to `pending`.
  - `listWorkspacePosts` cursor pagination with `scheduled_at = NULL` drafts.

- [ ] **Step 2: Run tests to verify they fail**
  Run: `bun run test -w @jadwaloka/api -- src/services/posts.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `createDraftPost` and `services/posts.ts` transitions**
  - Extract shared target/media/platform validation helper in `post-creation.ts` so `createScheduledPost`, `submitWorkspacePost`, and `approveWorkspacePost` share one validation path.
  - Update `listWorkspacePosts` to accept `draft` and `pending_approval` in `VALID_POST_STATUSES` and paginate via `COALESCE(scheduled_at, updated_at)` (or `updated_at` fallback when `scheduled_at` is null).
  - Implement ownership + `hasWorkspaceRole(role, ['owner', 'admin'])` checks in all mutation functions.

- [ ] **Step 4: Run tests and verify pass**
  Run: `bun run test -w @jadwaloka/api -- src/services/posts.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add apps/api/src/lib/post-creation.ts apps/api/src/services/posts.ts apps/api/src/services/posts.test.ts
  git commit -m "feat(api): implement draft and team approval post services"
  ```

---

### Task 4: App Post Routes (`apps/api/src/routes/posts.ts`)

**Files:**
- Modify: `apps/api/src/routes/posts.ts`
- Test: `apps/api/src/routes/posts.test.ts`

**Interfaces:**
- Consumes: Task 3 service functions and `c.get('workspace').role`, `c.get('user').id`.
- Produces: `POST /v1/posts` (draft or scheduled, role-gated), `PATCH /v1/posts/:id`, `POST /v1/posts/:id/submit`, `POST /v1/posts/:id/withdraw`, `POST /v1/posts/:id/approve`, `POST /v1/posts/:id/reject`, `DELETE /v1/posts/:id`.

- [ ] **Step 1: Write failing route tests in `apps/api/src/routes/posts.test.ts`**
  - `POST /v1/posts` with `saveAsDraft: true` (or `status: 'draft'`) creates `draft` for `member` and `owner`.
  - `POST /v1/posts` with `scheduledAt` or `publishNow: true` returns `403` for `member`, `201` for `owner`/`admin`.
  - `POST /v1/posts/:id/submit`, `/withdraw`, `/approve`, `/reject`, and `DELETE /v1/posts/:id` enforce role & ownership rules.

- [ ] **Step 2: Run tests to verify failure**
  Run: `bun run test -w @jadwaloka/api -- src/routes/posts.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Update `apps/api/src/routes/posts.ts`**
  Wire `saveAsDraft` / `status: 'draft'`, role gate on direct schedule/publish, and add `/submit`, `/withdraw`, `/approve`, `/reject` handlers.

- [ ] **Step 4: Run tests to verify pass**
  Run: `bun run test -w @jadwaloka/api -- src/routes/posts.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add apps/api/src/routes/posts.ts apps/api/src/routes/posts.test.ts
  git commit -m "feat(api): add draft and approval endpoints to /v1/posts"
  ```

---

### Task 5: Public REST API v1 (`apps/api/src/routes/api-v1.ts`)

**Files:**
- Modify: `apps/api/src/routes/api-v1.ts`
- Test: `apps/api/src/routes/api-v1.test.ts`

**Interfaces:**
- Consumes: Task 3 services; `agentToken` scopes (`draft`, `schedule`, `publish`) + acting user's `workspace_members.role`.
- Produces: Real `draft` creation on `POST /v1/api/posts` (when `scheduledAt` omitted and `publishNow` false), `PATCH /v1/api/posts/:id` draft editing, and `/submit`, `/withdraw`, `/approve`, `/reject` endpoints with RFC 9457 `problem+json` errors.

- [ ] **Step 1: Write failing tests in `apps/api/src/routes/api-v1.test.ts`**
  - `POST /v1/api/posts` without `scheduledAt` creates `status: 'draft'` (`scheduled_at: null`, 0 targets allowed).
  - `POST /v1/api/posts` with `scheduledAt` using a `member`'s token (even with `schedule` scope) returns `403`.
  - `POST /v1/api/posts/:id/submit`, `/withdraw`, `/approve`, `/reject` enforce scopes + workspace role.

- [ ] **Step 2: Run tests to verify failure**
  Run: `bun run test -w @jadwaloka/api -- src/routes/api-v1.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Update `apps/api/src/routes/api-v1.ts`**
  Replace the `+365d` placeholder in `POST /v1/api/posts` with `createDraftPost`, enforce workspace role on schedule/publish/approve/reject, and add `/submit`, `/withdraw`, `/approve`, `/reject` routes.

- [ ] **Step 4: Run tests to verify pass**
  Run: `bun run test -w @jadwaloka/api -- src/routes/api-v1.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add apps/api/src/routes/api-v1.ts apps/api/src/routes/api-v1.test.ts
  git commit -m "feat(api): support real drafts and approval in /v1/api/posts"
  ```

---

### Task 6: MCP Server Tools (`apps/api/src/routes/mcp.ts`)

**Files:**
- Modify: `apps/api/src/routes/mcp.ts`
- Test: `apps/api/src/routes/mcp.test.ts`

**Interfaces:**
- Consumes: Task 3 services.
- Produces: Updated `list_posts`, `create_draft` (un-deprecated, real `draft` with optional `targetAccountIds`/`scheduledAt`), `schedule_post` (works on `draft` + enforces `owner`/`admin`), and new tools `submit_post_for_approval`, `withdraw_post_approval`, `approve_post`, `reject_post` (keeping `create_scheduled_post_placeholder` for backward compatibility).

- [ ] **Step 1: Write failing tests in `apps/api/src/routes/mcp.test.ts`**
  - `tools/list` includes `submit_post_for_approval`, `withdraw_post_approval`, `approve_post`, `reject_post`, and `create_draft` without `[DEPRECATED]`.
  - `create_draft` with `{ caption: 'Rough idea' }` (no `targetAccountIds`) returns `status: 'draft'`.
  - `approve_post` / `reject_post` / `schedule_post` reject `member` tokens with JSON-RPC error.

- [ ] **Step 2: Run tests to verify failure**
  Run: `bun run test -w @jadwaloka/api -- src/routes/mcp.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Update `apps/api/src/routes/mcp.ts`**
  Update tool definitions and handlers to call Task 3 services and enforce workspace roles.

- [ ] **Step 4: Run tests to verify pass**
  Run: `bun run test -w @jadwaloka/api -- src/routes/mcp.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add apps/api/src/routes/mcp.ts apps/api/src/routes/mcp.test.ts
  git commit -m "feat(mcp): add real draft and approval MCP tools"
  ```

---

### Task 7: CSV Bulk Upload (`apps/api/src/routes/bulk.ts` & `apps/app`)

**Files:**
- Modify: `apps/api/src/routes/bulk.ts`
- Modify: `apps/app/src/lib/bulk-csv.ts`
- Modify: `apps/app/src/pages/BulkImport.tsx`
- Test: `apps/api/src/routes/bulk.test.ts`, `apps/app/src/lib/bulk-csv.test.ts`

**Interfaces:**
- Consumes: `createDraftPost` and `createScheduledPost` from Task 3.
- Produces: Optional `status` column (`draft` | `pending_approval` | `scheduled`) in CSV template, dry-run, and import; optional `scheduled_at`/`timezone`/`target_accounts` for `draft` rows; `member` blocked from importing `scheduled` rows (`403` / row error).

- [ ] **Step 1: Write failing tests in `bulk.test.ts` and `bulk-csv.test.ts`**
  - CSV with `status=draft` (or blank `scheduled_at`) and empty `target_accounts` validates as `valid` in dry-run and inserts `status: 'draft'` on import.
  - `member` importing `status=scheduled` fails with `403` / validation error; `member` importing `status=draft` or `pending_approval` succeeds.

- [ ] **Step 2: Run tests to verify failure**
  Run: `bun run test -w @jadwaloka/api -- src/routes/bulk.test.ts && bun run test -w @jadwaloka/app -- src/lib/bulk-csv.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Update `bulk.ts`, `bulk-csv.ts`, and `BulkImport.tsx`**
  Support optional `status` column in header/template/dry-run/import, relax required fields for `draft`, and show `status` badge in `BulkImport.tsx` preview table.

- [ ] **Step 4: Run tests to verify pass**
  Run: `bun run test -w @jadwaloka/api -- src/routes/bulk.test.ts && bun run test -w @jadwaloka/app -- src/lib/bulk-csv.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add apps/api/src/routes/bulk.ts apps/api/src/routes/bulk.test.ts apps/app/src/lib/bulk-csv.ts apps/app/src/lib/bulk-csv.test.ts apps/app/src/pages/BulkImport.tsx
  git commit -m "feat(bulk): support draft and pending_approval rows in CSV import"
  ```

---

### Task 8: Admin API & Dashboard (`apps/api/src/routes/admin.ts` & `apps/admin`)

**Files:**
- Modify: `apps/api/src/routes/admin.ts:14-22`
- Modify: `apps/admin/src/pages/AdminDashboard.tsx`
- Test: `apps/api/src/routes/admin.test.ts`

**Interfaces:**
- Consumes: `get_admin_stats()` (`draft_posts`, `pending_approval_posts`) and `admin_list_post_ids` from Task 1.
- Produces: Admin `/v1/admin/posts?status=draft|pending_approval` support, KPI cards, filter options, and status badges in `AdminDashboard.tsx`.

- [ ] **Step 1: Write failing test in `apps/api/src/routes/admin.test.ts`**
  Assert `GET /v1/admin/posts?status=draft` and `?status=pending_approval` return `200` and `GET /v1/admin/stats` returns `draft_posts` and `pending_approval_posts`.

- [ ] **Step 2: Run test to verify failure**
  Run: `bun run test -w @jadwaloka/api -- src/routes/admin.test.ts`
  Expected: FAIL (400 on invalid status enum).

- [ ] **Step 3: Update `admin.ts` and `AdminDashboard.tsx`**
  Add `'draft'` and `'pending_approval'` to `POST_STATUSES` in `admin.ts`; add Drafts & Pending Approval KPI cards, filter `<option>`s, and status badge styles in `AdminDashboard.tsx`.

- [ ] **Step 4: Run tests and typecheck**
  Run: `bun run test -w @jadwaloka/api -- src/routes/admin.test.ts && bun run typecheck -w @jadwaloka/admin`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add apps/api/src/routes/admin.ts apps/api/src/routes/admin.test.ts apps/admin/src/pages/AdminDashboard.tsx
  git commit -m "feat(admin): add draft and pending_approval visibility"
  ```

---

### Task 9: CLI (`apps/cli`)

**Files:**
- Modify: `apps/cli/src/client.ts`
- Modify: `apps/cli/src/commands/posts.ts`
- Test: `apps/cli/src/commands/posts.test.ts`, `apps/cli/src/client.test.ts`

**Interfaces:**
- Consumes: Task 5 `/v1/api/posts` endpoints.
- Produces: `posts create --draft` (no `--targets` required), `posts list --status draft,pending_approval`, `posts submit <id>`, `posts withdraw <id>`, `posts approve <id> [--schedule <iso> | --now]`, `posts reject <id> [--reason <text>]`.

- [ ] **Step 1: Write failing tests in `apps/cli/src/commands/posts.test.ts`**
  Cover `create --draft` without `--targets`, `submit`, `withdraw`, `approve`, `reject`, and `list` formatting when `scheduled_at` is `null`.

- [ ] **Step 2: Run tests to verify failure**
  Run: `bun run test -w @jadwaloka/cli`
  Expected: FAIL.

- [ ] **Step 3: Update `apps/cli/src/client.ts` and `apps/cli/src/commands/posts.ts`**
  Add client methods (`submitPost`, `withdrawPost`, `approvePost`, `rejectPost`), relax `--targets` when `--draft` is passed, and add the new subcommands + help text.

- [ ] **Step 4: Run tests and typecheck**
  Run: `bun run test -w @jadwaloka/cli && bun run typecheck -w @jadwaloka/cli`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add apps/cli/
  git commit -m "feat(cli): add real draft and team approval commands"
  ```

---

### Task 10: User Dashboard App (`apps/app`)

**Files:**
- Modify: `apps/app/src/lib/types.ts`
- Modify: `apps/app/src/lib/api.ts`
- Modify: `apps/app/src/pages/Composer.tsx`
- Modify: `apps/app/src/pages/Dashboard.tsx`
- Modify: `apps/app/src/pages/Calendar.tsx`
- Modify: `apps/app/src/styles.css`

**Interfaces:**
- Consumes: Task 4 `/v1/posts` endpoints and current workspace role from app context.
- Produces: Role-aware Composer actions ("Save as Draft", "Submit for Approval", "Schedule", "Publish Now"), rejection banner when editing a rejected draft, and "Drafts" / "Needs Approval" views in Dashboard & Calendar with Edit, Submit, Withdraw, Approve, Reject (with reason modal), and Delete actions.

- [ ] **Step 1: Update `apps/app/src/lib/types.ts` and `apps/app/src/lib/api.ts`**
  Add `draft` / `pending_approval` to `PostStatus`, review metadata fields on `PostItem`, and API helpers (`submitPost`, `withdrawPost`, `approvePost`, `rejectPost`).

- [ ] **Step 2: Update `Composer.tsx`**
  - Enable **"Save as Draft"** whenever caption or media is non-empty (no accounts/schedule required).
  - Show **"Submit for Approval"** for `member`s (and optionally for `owner`/`admin`), and hide/disable direct **"Schedule"** / **"Publish Now"** for `member`s.
  - Render `rejection_reason` alert banner when editing a rejected draft.

- [ ] **Step 3: Update `Dashboard.tsx` and `Calendar.tsx`**
  - Add **Drafts** and **Needs Approval** filter tabs in `Dashboard.tsx` (and unscheduled drafts drawer/section in `Calendar.tsx`).
  - Add inline action buttons per role: Edit, Submit, Withdraw, Approve (schedule or publish now), Reject (with reason prompt), Delete.

- [ ] **Step 4: Typecheck and build `apps/app`**
  Run: `bun run typecheck -w @jadwaloka/app && bun run build -w @jadwaloka/app`
  Expected: PASS.

- [ ] **Step 5: Commit**
  ```bash
  git add apps/app/
  git commit -m "feat(app): add drafts and team approval UI"
  ```

---

### Task 11: Chrome & Firefox Browser Extension (`apps/extension`)

> **Note:** `apps/extension` is being built on `feat/chrome-firefox-extension` (`.worktrees/chrome-firefox-extension`). Execute this task in `apps/extension` once `feat/chrome-firefox-extension` is merged (or in that worktree).

**Files:**
- Modify: `apps/extension/src/entrypoints/background.ts` (and/or API client module)
- Modify: `apps/extension/src/components/ComposerModal.tsx` (floating & popup composer)
- Modify: `apps/extension/src/components/QueueTab.tsx`

**Interfaces:**
- Consumes: Task 4 `/v1/posts` endpoints via background script (`Authorization: Bearer <jwt>` + `X-Workspace-Id`).
- Produces: **"Save Draft"** and **"Submit for Approval"** buttons in extension composer, plus `Drafts` and `Approvals` tabs in extension Queue view with Load-into-Composer, Submit, Approve/Reject (`owner`/`admin`), and Delete actions.

- [ ] **Step 1: Add background message handlers for draft/approval API calls**
  Add handlers for `CREATE_DRAFT`, `SUBMIT_POST`, `WITHDRAW_POST`, `APPROVE_POST`, `REJECT_POST`, and `LIST_POSTS` with `status=draft,pending_approval`.

- [ ] **Step 2: Update extension Composer UI**
  Add **"Save Draft"** (enabled with caption/URL/image, no account or schedule required) and role-aware **"Submit for Approval"** vs **"Schedule"** / **"Publish Now"**.

- [ ] **Step 3: Update extension Queue tab**
  Add `Scheduled` | `Drafts` | `Approvals` sub-tabs so users can resume drafts in the composer or approve/reject pending posts.

- [ ] **Step 4: Test & build extension for Chrome and Firefox**
  Run: `bun run typecheck -w @jadwaloka/extension && bun run test -w @jadwaloka/extension && bun run build -w @jadwaloka/extension`
  Expected: PASS for both Chrome MV3 and Firefox MV3 bundles.

- [ ] **Step 5: Commit**
  ```bash
  git add apps/extension/
  git commit -m "feat(extension): add draft and team approval support for Chrome and Firefox"
  ```

---

## Final Verification (After All Tasks)

- [ ] Run full monorepo checks:
  ```bash
  bun run validate:migrations
  bun run test
  bun run typecheck
  bun run build
  ```
