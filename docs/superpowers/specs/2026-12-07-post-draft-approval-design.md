# Post Draft & Team Approval Design

**Date:** 2026-12-07
**Status:** Ready for Approval
**Workspaces:** `packages/db`, `packages/shared`, `apps/api`, `apps/app`, `apps/admin`, `apps/cli`, `apps/extension` (Chrome & Firefox, currently in `.worktrees/chrome-firefox-extension`)

---

## 1. Intent & Why

Postinger users and teams need a real **Post Draft** and **Team Approval** workflow across every surface—not the current `+365 days` scheduled placeholder workaround.

Specifically, this serves two core workflows:
1. **Rough, half-written ideas:** Capture a caption (or partial media/targets) as a `draft` without being forced to pick target social accounts, media, platform options, or a publish date upfront.
2. **Complete posts waiting for scheduling or approval:** Workspace `member`s can polish a post and submit it for review (`pending_approval`), while workspace `owner`s and `admin`s can approve it (scheduling or publishing it) or reject it back to `draft` with feedback.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **True `draft` and `pending_approval` statuses** in `public.posts` with nullable `scheduled_at` and optional `post_targets` while in `draft`.
- **Role-based approval gate:**
  - `owner` and `admin` can create/edit drafts, schedule or publish directly, and **approve** or **reject** `pending_approval` posts.
  - `member` can create/edit/delete `draft`s and **submit** complete drafts for approval (`pending_approval`), but cannot directly transition a post to `scheduled` or `processing` (publish now) without approval.
- **Full-platform parity:** Support drafts and approval across `apps/app`, `apps/admin`, REST API (`/v1/api/*`), MCP (`/mcp`), CLI (`apps/cli`), CSV bulk upload (`/v1/bulk/*`), and the Chrome & Firefox extensions (`apps/extension`).
- **Backward compatibility:** Existing `create_scheduled_post_placeholder` MCP tool remains functional for agents that rely on it, while `create_draft` and `POST /v1/api/posts` (without `scheduledAt` / `publishNow`) create true `status = 'draft'` posts.

### Non-Goals
- **Multi-step / multi-approver chains:** A single `owner` or `admin` approval transitions `pending_approval` → `scheduled` (or immediate `processing`).
- **Threaded comment history on posts:** Rejection uses a single `rejection_reason` text field + reviewer metadata (`reviewed_by`, `reviewed_at`) on `posts`, not a full comment thread table.
- **Auto-saving keystroke-by-keystroke in the database:** `apps/app` and `apps/extension` save drafts on explicit user action ("Save as Draft").

### Anti-Goals
- **Cron publisher accidentally publishing drafts:** `claim_due_posts` / `claim_due_post_targets` must never pick up `draft` or `pending_approval` posts, even if `scheduled_at` is set in the past.
- **Role bypass via API/MCP/CLI/CSV:** A `member` must never be able to schedule or publish directly by calling `POST /v1/posts`, `PATCH /v1/posts/:id`, `POST /v1/bulk/import`, REST `/v1/api/posts`, or MCP `schedule_post`.
- **Orphaned or prematurely GC'd draft media:** Media assets attached to a `draft` must stay `status = 'attached'` so background cleanup does not delete them while the draft is being worked on.

---

## 3. Constraints

- **Database:** Forward-only migrations in `packages/db/supabase/migrations/` validated by `bun run validate:migrations`.
- **Existing Schema (`0001_init.sql`):** `posts.scheduled_at` is currently `timestamptz not null`, and `posts.status` is constrained to `('scheduled', 'processing', 'published', 'partial_failed', 'failed', 'cancelled')`.
- **Agent Tokens (`agent_tokens`):** REST `/v1/api/*` and MCP `/mcp` authenticate via workspace-scoped `agent_tokens` (or OAuth tokens) that resolve a `user` and `workspace`. Role checks for `approve`/`reject`/direct `schedule` must resolve the acting user's `workspace_members.role` (and `adminRoutes` continue to use `profiles.role = 'admin'`).
- **Browser Extension:** `apps/extension` currently lives in worktree `.worktrees/chrome-firefox-extension` (`feat/chrome-firefox-extension`). Extension updates apply there (or immediately after it merges to `main`).

---

## 4. Approaches Considered

| Approach | Summary | Trade-offs | Decision |
|---|---|---|---|
| **A. Unified `posts` table (`status = 'draft' | 'pending_approval'`, nullable `scheduled_at`)** | Add `'draft'` and `'pending_approval'` to `posts.status`, make `scheduled_at` nullable, add review metadata columns (`rejection_reason`, `submitted_by`, `submitted_at`, `reviewed_by`, `reviewed_at`). | Requires updating cursor pagination (`COALESCE(scheduled_at, updated_at)`), cron/RPC filters, and `PostStatus` across workspaces. Keeps one stable `post.id` and reuses `post_targets` & `media_assets` lifecycle. | **Selected** |
| **B. Separate `post_drafts` table** | Store drafts in a new table with JSONB payload and insert into `posts` on schedule/publish. | Avoids altering `posts.scheduled_at NOT NULL`, but duplicates CRUD, media-asset GC tracking, Admin queries, REST/MCP/CLI endpoints, and changes `post.id` on promotion. | Not selected |

---

## 5. Architecture & Design

### 5.1 Database & RLS (`packages/db`)

New migration `0017_post_drafts_and_approval.sql`:
1. **Alter `public.posts`:**
   - Drop and recreate `posts_status_check` to allow:
     `'draft'`, `'pending_approval'`, `'scheduled'`, `'processing'`, `'published'`, `'partial_failed'`, `'failed'`, `'cancelled'`.
   - `ALTER COLUMN scheduled_at DROP NOT NULL;`
   - Add check constraint: `status NOT IN ('scheduled', 'processing') OR scheduled_at IS NOT NULL` (so scheduled/processing posts always have a timestamp, while `draft` and `pending_approval` may have `scheduled_at = NULL`).
   - Add approval/review & draft metadata columns:
     - `platform_options jsonb not null default '{}'::jsonb` *(stores platform options on drafts even before `post_targets` exist; synced to `post_targets.platform_options` when targets are attached)*
     - `submitted_by uuid references public.profiles(id) on delete set null`
     - `submitted_at timestamptz`
     - `reviewed_by uuid references public.profiles(id) on delete set null`
     - `reviewed_at timestamptz`
     - `rejection_reason text`
2. **Indexes:**
   - Index on `posts (workspace_id, status, coalesce(scheduled_at, updated_at) desc, id desc)` for fast Drafts/Approvals listing and cursor pagination.
3. **RPCs:**
   - Update `get_admin_stats()` to include `draft_posts` and `pending_approval_posts` counts.
   - Verify `claim_due_posts` / `claim_due_post_targets` strictly filter `p.status = 'scheduled'` (already true, add SQL test coverage).
4. **RLS & Types:**
   - Update `packages/db/src/types.ts` (`PostStatus`, `AdminStats`, `posts` Row/Insert/Update types).
   - Add SQL tests verifying `draft` creation with `scheduled_at = NULL`, `pending_approval` constraints, and workspace isolation.

### 5.2 Shared Schemas & Rules (`packages/shared`)

- Update `PostStatus` / `POST_STATUSES` constant to include `'draft'` and `'pending_approval'`.
- **Draft Creation / Update Schemas (`CreateDraftSchema`, `UpdateDraftSchema`):**
  - `caption`: `string().trim().max(CAPTION_MAX_LENGTH).optional().default('')` (at least one of `caption` or `mediaAssetIds.length > 0` required on `draft` so completely empty rows aren't saved).
  - `scheduledAt`: optional `string().datetime({ offset: true }).nullable()`.
  - `targetAccountIds`: optional `uuid[]` (0 or more allowed in `draft`).
  - `mediaAssetIds`: optional `uuid[]` (max `MAX_CAROUSEL_ITEMS`).
  - `platformOptions`: optional `PlatformOptionsSchema`.
- **Approval Schemas:**
  - `SubmitForApprovalSchema`: optional `scheduledAt` (if not already set on draft, or updating it before review).
  - `ApprovePostSchema`: `{ scheduledAt?: string, publishNow?: boolean }` (if `publishNow` is true, sets `scheduledAt = now()` and dispatches immediately; otherwise requires `scheduledAt` either in request or already on the post).
  - `RejectPostSchema`: `{ reason?: string }` (max 500 chars).
- **Unified `CreatePostSchema` / `RestCreatePostSchema`:**
  - Support `status?: 'draft' | 'pending_approval' | 'scheduled'` (or `saveAsDraft?: boolean` / omitted `scheduledAt`).
- Add `MESSAGES_ID` entries for draft saved, submitted for approval, approved, rejected, and approval permission denied (`403`).

### 5.3 Post Lifecycle & Permission Matrix (`apps/api`)

#### State Transitions & Ownership Rules
- `-> draft`: Any workspace member (`owner`, `admin`, `member`). Relaxed validation (no required targets/media/schedule; if `targetAccountIds` or `mediaAssetIds` are provided, verify workspace ownership and attach media; `platformOptions` are persisted on `posts.platform_options` and synced to any `post_targets`).
- `draft` editing (`PATCH`): `owner`/`admin` can edit any workspace `draft`; `member` can edit **only their own** `draft` (`post.user_id === user.id`, `403` otherwise).
- `draft -> pending_approval` (`submit`): `owner`/`admin` (any draft) or `member` (own draft only). **Strict validation gate:** runs full `targetAccountIds` (>=1 connected account), `mediaAssetIds` (media requirements + Tigris existence), `platformOptions` (YouTube title, TikTok creator constraints, Pinterest board/link), and caption length checks. `scheduledAt` is optional at submit time (approver can set it on approve). Sets `submitted_by`, `submitted_at`, clears `rejection_reason`.
- `pending_approval` editing (`PATCH`) & withdrawal (`withdraw`): `owner`/`admin` can edit `pending_approval` posts in-place; `member`s cannot edit while `pending_approval` (`403`/`409`), though the author (`post.user_id === user.id`) can **withdraw** (`POST .../withdraw`) back to `draft` to make edits.
- `pending_approval -> scheduled` (or immediate `processing`) (`approve`): `owner` or `admin` only (`403` for `member`). If `publishNow` is `true`, sets `scheduled_at = now()` and dispatches immediately; otherwise requires a valid future `scheduledAt` (from request or already on the post — rejects with `400 INVALID_SCHEDULED_AT` if missing or in the past). Re-validates media/account state, sets `reviewed_by`, `reviewed_at`, transitions `status = 'scheduled'`.
- `pending_approval -> draft` (`reject`): `owner` or `admin` only (`403` for `member`). Sets `reviewed_by`, `reviewed_at`, `rejection_reason`.
- `draft -> scheduled` (or immediate `processing`): `owner` or `admin` only (`403` for `member`). Runs full strict validation + transitions to `scheduled`.
- `scheduled` editing/cancelling (`PATCH` / `DELETE`): `owner` or `admin` only (`403` for `member`, preventing post-approval tampering).
- `draft | pending_approval -> deleted` (`DELETE`): `owner`/`admin` (any) or `member` (own draft/pending only). **Hard-deletes** the `posts` row (cascading `post_targets`) so discarded drafts don't clutter `cancelled` history, and reverts any `attached` `media_assets` (not referenced by another post) back to `status = 'pending'` (`attached_post_id = null`) so users can reuse their uploaded media.

#### Pagination & Filtering (`apps/api/src/services/posts.ts`)
- `listWorkspacePosts`:
  - `VALID_POST_STATUSES` includes `'draft'` and `'pending_approval'` (max statuses length updated from 6 to 8).
  - Ordering & cursor pagination: use `COALESCE(scheduled_at, updated_at)` (or sort by `updated_at desc` when filtering exclusively for `draft`/`pending_approval` where `scheduled_at` may be null) so `NULL` `scheduled_at` rows never break cursor encoding/decoding.

### 5.4 Endpoints Across Surfaces

1. **App API (`apps/api/src/routes/posts.ts`):**
   - `GET /v1/posts?status=draft,pending_approval`
   - `POST /v1/posts` (supports `status: 'draft'` / `saveAsDraft: true`; rejects `member` trying to create `scheduled` or `publishNow: true` with `403`)
   - `PATCH /v1/posts/:id` (edit draft fields including `caption`, `targetAccountIds`, `mediaAssetIds`, `platformOptions`, `scheduledAt`)
   - `POST /v1/posts/:id/submit` (transitions `draft` → `pending_approval`)
   - `POST /v1/posts/:id/withdraw` (author or `owner`/`admin`; transitions `pending_approval` → `draft`)
   - `POST /v1/posts/:id/approve` (`owner`/`admin` only; transitions `pending_approval` → `scheduled` / immediate publish)
   - `POST /v1/posts/:id/reject` (`owner`/`admin` only; transitions `pending_approval` → `draft` with `reason`)
   - `DELETE /v1/posts/:id` (deletes/cancels `draft` or `pending_approval` and detaches media)

2. **REST API (`apps/api/src/routes/api-v1.ts`):**
   - `POST /v1/api/posts`: When `scheduledAt` is omitted and `publishNow` is `false` (requires `draft` scope), create a **real** `status = 'draft'` post (`scheduled_at = null`) instead of the `+365d` placeholder. If `scheduledAt` or `publishNow` is provided, enforce workspace `owner`/`admin` role (`403` for `member`).
   - `PATCH /v1/api/posts/:id`: Support editing `draft` posts with `draft` scope (including `targetAccountIds`, `mediaAssetIds`, `platformOptions`, `scheduledAt`).
   - `POST /v1/api/posts/:id/submit` (requires `draft` scope)
   - `POST /v1/api/posts/:id/withdraw` (requires `draft` scope; author or `owner`/`admin`)
   - `POST /v1/api/posts/:id/approve` (requires `schedule` or `publish` scope + `owner`/`admin` role)
   - `POST /v1/api/posts/:id/reject` (requires `schedule` scope + `owner`/`admin` role)

3. **MCP (`apps/api/src/routes/mcp.ts`):**
   - `list_posts`: Update `status` description & validation to include `draft` and `pending_approval`.
   - `create_draft`: Remove `[DEPRECATED]` tag; allow optional `targetAccountIds` (0+), `mediaAssetIds`, `scheduledAt`, `platformOptions`; creates a real `status = 'draft'` post.
   - `create_scheduled_post_placeholder`: Keep for backward compatibility (requires `owner`/`admin` if creating `scheduled`).
   - Add MCP tools: `submit_post_for_approval`, `withdraw_post_approval`, `approve_post`, `reject_post` (with matching scopes & workspace role enforcement).
   - `schedule_post`: Allow promoting a `draft` to `scheduled` (enforcing `owner`/`admin` role and full validation).

4. **CSV Bulk Upload (`apps/api/src/routes/bulk.ts` & `apps/app/src/pages/BulkImport.tsx`):**
   - Add optional `status` column (`draft` | `scheduled`, default `scheduled` when `scheduled_at` is present; if `status` is `draft` or `scheduled_at` is blank, treat row as `draft`).
   - For `draft` rows: `scheduled_at`, `timezone`, and `target_accounts` are optional; `youtube_title`, `tiktok_privacy`, etc. are only required if the corresponding platform is in `target_accounts` (or deferred until submit/schedule).
   - Role enforcement: `member` users can bulk-import `draft` (or `pending_approval`) rows; importing `scheduled` rows requires `owner`/`admin` (`403` / row validation error for `member`).
   - Update CSV template download and dry-run preview table in `BulkImport.tsx` to display row `status` (`draft` vs `scheduled`).

5. **Admin (`apps/api/src/routes/admin.ts` & `apps/admin/src/pages/AdminDashboard.tsx`):**
   - Extend `POST_STATUSES` in `admin.ts` with `'draft'` and `'pending_approval'`.
   - Add `Drafts` and `Pending Approval` KPI cards & status filter options in `AdminDashboard.tsx` with distinct status badges.

6. **CLI (`apps/cli/src/commands/posts.ts` & `apps/cli/src/client.ts`):**
   - `postinger posts create --draft` creates a real `status = 'draft'` post (allowing `--targets` and `--media` to be omitted!).
   - `postinger posts list --status draft,pending_approval` handles nullable `scheduled_at` cleanly (`-` in table output).
   - Add subcommands:
     - `postinger posts submit <id>`
     - `postinger posts withdraw <id>`
     - `postinger posts approve <id> [--schedule <iso> | --now]`
     - `postinger posts reject <id> [--reason <text>]`
   - Update `postinger posts publish <id>` and `update <id>` for `draft` and `pending_approval` posts.

7. **User Dashboard (`apps/app`):**
   - **Composer (`Composer.tsx`):**
     - Show role-aware primary/secondary actions:
       - All roles: **"Save as Draft"** (always enabled when caption or media is present, even without accounts/schedule).
       - `member`: **"Submit for Approval"** (validates targets/media/platform options).
       - `owner` / `admin`: **"Schedule"** / **"Publish Now"**.
     - Display `rejection_reason` banner when editing a rejected draft.
   - **Drafts & Approvals Queue (`Dashboard.tsx` / `Calendar.tsx`):**
     - Add dedicated **"Drafts"** and **"Needs Approval"** tabs/filters alongside Scheduled/Published/Failed.
     - Cards show draft completeness indicators (e.g. "No accounts selected", "Unscheduled"), `rejection_reason` if rejected, and quick actions: **Edit**, **Submit for Approval**, **Approve & Schedule / Publish** (`owner`/`admin`), **Reject with Note** (`owner`/`admin`), **Delete**.

8. **Chrome & Firefox Extension (`apps/extension` in `.worktrees/chrome-firefox-extension`):**
   - **Composer (Floating Modal & Popup):** Add **"Save Draft"** button (enabled with just caption/page link/image, no account or schedule required) and **"Submit for Approval"** for `member`s.
   - **Queue Tab:** Add filter tabs (`Scheduled` | `Drafts` | `Approvals`) so users can view drafts, open a draft back into the extension composer to finish it, submit for approval, or approve/reject (`owner`/`admin`).

---

## 6. Left to the Builder / Implementation Plan

- Exact SQL migration ordering and `validate:migrations` verification.
- Exact UI component layout/styling details within `apps/app`, `apps/admin`, and `apps/extension` CSS tokens.
- Comprehensive Vitest unit/route tests for every role-permission boundary (`member` vs `owner`/`admin`), draft partial validation, approval/rejection transitions, CSV draft dry-run/import, MCP tools, CLI commands, and extension background message handlers.
