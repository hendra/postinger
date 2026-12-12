# Subscription Plans Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement 3 workspace-scoped subscription plans (**Free**, **Standard**, **Pro**) with 14-day trials on Standard and Pro, full server-side quota enforcement, admin plan management, dashboard plan/usage UI, and updated marketing website pricing.

**Architecture:** Single source of truth in `@jadwaloka/shared` (`PLAN_DEFINITIONS`, `resolveEffectivePlan`, `computeMonthlyApiLimit`) backed by workspace plan columns and atomic PostgreSQL RPCs in `packages/db` (`0018_subscription_plans.sql`). `apps/api` enforces seats, workspace creation, total social accounts, daily posts (by target `scheduled_at` date or instant today in workspace timezone, releasing on cancel/reschedule), active API keys, and a workspace monthly API request pool (`perAccountLimit * max(1, activeAccounts)`). `apps/app`, `apps/admin`, and `apps/website` expose trial activation, usage meters, admin plan controls, and live pricing.

**Tech Stack:** TypeScript, Bun, Turborepo, Hono, Supabase (PostgreSQL + RPCs), Zod, Vitest, Preact, Astro, Tailwind CSS.

**Spec:** [2026-12-07-subscription-plans-design.md](file:///home/hendra/Documents/projects/personal/jadwaloka/docs/superpowers/specs/2026-12-07-subscription-plans-design.md)

## Global Constraints
- **Free:** Rp 0/bln, 1 user (no team), 5 social accounts total, 15 posts/day (scheduled + instant, by target `scheduled_at` date in workspace timezone), analytics included, 5 active API keys, 1,000 API requests/social media/month, max 1 owned workspace.
- **Standard:** Rp 199.000/bln, 14-day free trial, 3 users, 10 social accounts total, unlimited posts, analytics included, 5 active API keys, 3,000 API requests/social media/month.
- **Pro:** Rp 399.000/bln, 14-day free trial, 5 users, 20 social accounts total, unlimited posts, analytics included, 5 active API keys, 10,000 API requests/social media/month.
- **Manual Upgrade Contact:** `mailto:halo@jadwaloka.id` (with optional `PUBLIC_UPGRADE_WHATSAPP_URL` env support for adding WhatsApp later).
- **Backward Compatibility:** Preserve existing `FREE_TIER_QUOTAS` media size/pending-upload constants and `DAILY_PUBLISH_LIMITS` in `cron/publisher.ts`.

## Review Focus
- **Expired trial/plan fallback:** A workspace with `plan = 'pro'`, `plan_status = 'trialing'`, and `trial_ends_at` in the past must resolve to effective plan `'free'` everywhere (API, MCP, Cron/UI) without deleting existing accounts/members.
- **Rescheduling & cancelling posts on Free:** Moving a scheduled post from Day A to Day B must release Day A's slot and reserve Day B's slot; cancelling/deleting a scheduled post must release its slot; drafts must not consume a slot until scheduled/published.
- **Repeated trial abuse:** Starting a 14-day trial for `standard` or `pro` must fail if that plan is already in `workspaces.trial_used_plans` OR `profiles.trial_used_plans` for the workspace owner.
- **Zero connected accounts API pool:** A workspace with 0 active connected social accounts must get `1 * apiRequestsPerAccountPerMonth` (e.g., 1,000 on Free) rather than `0`, so setup/list calls are not deadlocked.
- **Reconnecting an expired social account:** OAuth callback reconnecting an *existing* `social_accounts` row at the workspace's account limit (e.g. 5/5 on Free) must succeed, while adding a *new* 6th account must be rejected.

---

### Task 1: Shared Plan Definitions & Messages (`@jadwaloka/shared`)

**Files:**
- Create: `packages/shared/src/plans.ts`
- Modify: `packages/shared/src/constants.ts`
- Modify: `packages/shared/src/index.ts`
- Test: `packages/shared/src/plans.test.ts`

**Interfaces:**
- Produces:
  - `PLAN_IDS`, `PlanId`, `PLAN_STATUSES`, `PlanStatus`, `PlanDefinition`, `PLAN_DEFINITIONS`
  - `getPlanDefinition(planId: PlanId): PlanDefinition`
  - `computeMonthlyApiLimit(planId: PlanId, activeAccountCount: number): number`
  - `resolveEffectivePlan(input: { plan?: string | null; plan_status?: string | null; trial_ends_at?: string | null; plan_expires_at?: string | null }, now?: Date): { planId: PlanId; effectiveStatus: PlanStatus; isExpired: boolean }`
  - `MESSAGES_ID` keys: `QUOTA_USERS_EXCEEDED`, `QUOTA_WORKSPACES_EXCEEDED`, `QUOTA_POSTS_DAILY_EXCEEDED`, `QUOTA_API_KEYS_EXCEEDED`, `QUOTA_API_MONTHLY_EXCEEDED`, `TRIAL_NOT_ELIGIBLE`, `TRIAL_ALREADY_ACTIVE`

- [ ] **Step 1: Write the failing test**

```ts
// packages/shared/src/plans.test.ts
import { describe, expect, it } from 'vitest';
import {
  PLAN_DEFINITIONS,
  computeMonthlyApiLimit,
  resolveEffectivePlan,
} from './plans';

describe('PLAN_DEFINITIONS & helpers', () => {
  it('defines exact quotas and pricing for free, standard, pro', () => {
    expect(PLAN_DEFINITIONS.free).toMatchObject({
      id: 'free',
      priceIdr: 0,
      trialDays: 0,
      maxUsers: 1,
      maxSocialAccounts: 5,
      maxPostsPerDay: 15,
      maxApiKeys: 5,
      apiRequestsPerAccountPerMonth: 1000,
      maxOwnedWorkspaces: 1,
    });
    expect(PLAN_DEFINITIONS.standard).toMatchObject({
      id: 'standard',
      priceIdr: 199000,
      trialDays: 14,
      maxUsers: 3,
      maxSocialAccounts: 10,
      maxPostsPerDay: null,
      maxApiKeys: 5,
      apiRequestsPerAccountPerMonth: 3000,
      maxOwnedWorkspaces: null,
    });
    expect(PLAN_DEFINITIONS.pro).toMatchObject({
      id: 'pro',
      priceIdr: 399000,
      trialDays: 14,
      maxUsers: 5,
      maxSocialAccounts: 20,
      maxPostsPerDay: null,
      maxApiKeys: 5,
      apiRequestsPerAccountPerMonth: 10000,
      maxOwnedWorkspaces: null,
    });
  });

  it('computes monthly API pool with minimum multiplier of 1', () => {
    expect(computeMonthlyApiLimit('free', 0)).toBe(1000);
    expect(computeMonthlyApiLimit('standard', 4)).toBe(12000);
    expect(computeMonthlyApiLimit('pro', 20)).toBe(200000);
  });

  it('falls back to free when trial or paid plan is expired', () => {
    const now = new Date('2026-12-10T00:00:00Z');
    expect(
      resolveEffectivePlan(
        { plan: 'pro', plan_status: 'trialing', trial_ends_at: '2026-12-09T00:00:00Z' },
        now
      )
    ).toEqual({ planId: 'free', effectiveStatus: 'expired', isExpired: true });

    expect(
      resolveEffectivePlan(
        { plan: 'standard', plan_status: 'active', plan_expires_at: '2026-12-01T00:00:00Z' },
        now
      )
    ).toEqual({ planId: 'free', effectiveStatus: 'expired', isExpired: true });

    expect(
      resolveEffectivePlan(
        { plan: 'pro', plan_status: 'trialing', trial_ends_at: '2026-12-20T00:00:00Z' },
        now
      )
    ).toEqual({ planId: 'pro', effectiveStatus: 'trialing', isExpired: false });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun run test -w @jadwaloka/shared`
Expected: FAIL with module `./plans` not found.

- [ ] **Step 3: Implement `packages/shared/src/plans.ts`, export from `packages/shared/src/index.ts`, and add `MESSAGES_ID` keys in `packages/shared/src/constants.ts`**

Create `packages/shared/src/plans.ts` with `PLAN_IDS`, `PLAN_STATUSES`, `PlanDefinition`, `PLAN_DEFINITIONS`, `getPlanDefinition`, `computeMonthlyApiLimit`, and `resolveEffectivePlan`. Update `MESSAGES_ID` in `constants.ts` (and update `QUOTA_ACCOUNTS_EXCEEDED` copy to reflect workspace social account limit rather than hardcoded "3 akun per platform").

- [ ] **Step 4: Run test to verify it passes**

Run: `bun run test -w @jadwaloka/shared && bun run typecheck -w @jadwaloka/shared`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src/plans.ts packages/shared/src/plans.test.ts packages/shared/src/constants.ts packages/shared/src/index.ts
git commit -m "feat(shared): add free, standard, and pro subscription plan definitions"
```

---

### Task 2: Database Migration & Types (`@jadwaloka/db`)

**Files:**
- Create: `packages/db/supabase/migrations/0018_subscription_plans.sql`
- Modify: `packages/db/src/types.ts`

**Interfaces:**
- Produces SQL schema & RPCs:
  - `workspaces`: `plan`, `plan_status`, `trial_started_at`, `trial_ends_at`, `plan_expires_at`, `trial_used_plans`
  - `profiles`: `trial_used_plans`
  - `workspace_daily_post_usage (workspace_id uuid, usage_date date, post_count integer)`
  - `reserve_workspace_daily_post(p_workspace_id uuid, p_usage_date date, p_limit integer) returns table (allowed boolean, current_count integer)`
  - `release_workspace_daily_post(p_workspace_id uuid, p_usage_date date) returns integer`
  - `increment_monthly_api_quota(p_rate_key text, p_limit integer, p_month_start timestamptz, p_month_end timestamptz) returns table (allowed boolean, current_count integer, remaining integer, reset_at timestamptz)`

- [ ] **Step 1: Write `packages/db/supabase/migrations/0018_subscription_plans.sql`**

Forward-only migration adding `workspaces` and `profiles` columns, `workspace_daily_post_usage` table (RLS enabled, `service_role` only), `reserve_workspace_daily_post`, `release_workspace_daily_post`, and `increment_monthly_api_quota` (reusing `api_rate_limits` with `p_month_start` as `window_start`).

- [ ] **Step 2: Update `packages/db/src/types.ts`**

Add the new columns to `workspaces.Row/Insert/Update`, `profiles.Row/Insert/Update`, and the 3 RPC signatures in `Database['public']['Functions']`.

- [ ] **Step 3: Validate migrations and typecheck**

Run: `bun run validate:migrations && bun run typecheck -w @jadwaloka/db`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add packages/db/supabase/migrations/0018_subscription_plans.sql packages/db/src/types.ts
git commit -m "feat(db): add subscription plan columns and atomic quota RPCs"
```

---

### Task 3: Workspace Plan Resolution, Usage & Trial Endpoints (`apps/api`)

**Files:**
- Create: `apps/api/src/lib/plans.ts`
- Modify: `apps/api/src/types.ts`
- Modify: `apps/api/src/lib/workspace.ts`
- Modify: `apps/api/src/middleware/agent-token-auth.ts`
- Modify: `apps/api/src/routes/me.ts`
- Modify: `apps/api/src/routes/workspaces.ts`
- Test: `apps/api/src/lib/plans.test.ts`

**Interfaces:**
- Consumes: `resolveEffectivePlan`, `getPlanDefinition`, `computeMonthlyApiLimit` from `@jadwaloka/shared`
- Produces:
  - `WorkspaceContext` extended with `plan: PlanId`, `rawPlan: PlanId`, `planStatus: PlanStatus`, `trialEndsAt: string | null`, `planExpiresAt: string | null`, `trialUsedPlans: PlanId[]`
  - `getWorkspaceUsageSummary(db, workspaceId, ownerTimezone): Promise<WorkspaceUsageSummary>` in `apps/api/src/lib/plans.ts`
  - `GET /v1/workspaces/:id/usage`
  - `POST /v1/workspaces/:id/trial` (owner-only, `{ plan: 'standard' | 'pro' }`)

- [ ] **Step 1: Write the failing test**

Write `apps/api/src/lib/plans.test.ts` testing:
1. `GET /v1/workspaces/:id/usage` returns plan limits + current usage counts (`users`, `socialAccounts`, `postsToday`, `apiKeys`, `apiRequestsThisMonth`, `apiRequestsLimit`).
2. `POST /v1/workspaces/:id/trial` starts a 14-day trial for `standard` or `pro` for an eligible `free` workspace and records the plan in `workspaces.trial_used_plans` and `profiles.trial_used_plans`.
3. `POST /v1/workspaces/:id/trial` returns `409` if `trial_used_plans` (on workspace or owner profile) already includes the requested plan, or if workspace is already on an active/trialing paid plan.
4. Non-owner members receive `403` on `POST /v1/workspaces/:id/trial`.

- [ ] **Step 2: Run test to verify it fails**

Run: `bun run test -w @jadwaloka/api -- src/lib/plans.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `apps/api/src/lib/plans.ts`, update `WorkspaceContext` in `types.ts`, `workspace.ts`, `agent-token-auth.ts`, `me.ts`, and add `/:id/usage` + `/:id/trial` in `workspaces.ts`**

- [ ] **Step 4: Run test to verify it passes**

Run: `bun run test -w @jadwaloka/api -- src/lib/plans.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/lib/plans.ts apps/api/src/lib/plans.test.ts apps/api/src/types.ts apps/api/src/lib/workspace.ts apps/api/src/middleware/agent-token-auth.ts apps/api/src/routes/me.ts apps/api/src/routes/workspaces.ts
git commit -m "feat(api): add workspace plan resolution, usage summary, and 14-day trial endpoints"
```

---

### Task 4: Team Seats, Workspace Creation & API Key Count Enforcement (`apps/api`)

**Files:**
- Modify: `apps/api/src/routes/workspaces.ts`
- Test: `apps/api/src/routes/workspaces-plans.test.ts`

**Interfaces:**
- Consumes: `getPlanDefinition` from `@jadwaloka/shared`, `c.get('workspace')`
- Enforces:
  - `POST /v1/workspaces`: Free users (`maxOwnedWorkspaces === 1`) cannot create a 2nd owned workspace (`403`, `MESSAGES_ID.QUOTA_WORKSPACES_EXCEEDED`).
  - `POST /v1/workspaces/:id/invites` & `POST /v1/workspaces/invites/accept`: `activeMembers + pendingInvites < limits.maxUsers` (`1` on Free, `3` on Standard, `5` on Pro).
  - `POST /v1/workspaces/:id/tokens`: active non-revoked tokens `< limits.maxApiKeys` (`5` on all plans).

- [ ] **Step 1: Write the failing test**

Write `apps/api/src/routes/workspaces-plans.test.ts` covering:
- Free user blocked from creating a second workspace (`403`).
- Standard/Pro user allowed to create a second workspace (`201`).
- Free workspace blocked from inviting a member (`403`/`409`).
- Standard workspace allows up to 3 seats (owner + 2 active/pending) and blocks the 4th.
- Workspace blocked from creating a 6th active API key (`409`).

- [ ] **Step 2: Run test to verify it fails**

Run: `bun run test -w @jadwaloka/api -- src/routes/workspaces-plans.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement enforcement in `apps/api/src/routes/workspaces.ts`**

- [ ] **Step 4: Run test to verify it passes**

Run: `bun run test -w @jadwaloka/api -- src/routes/workspaces-plans.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/routes/workspaces.ts apps/api/src/routes/workspaces-plans.test.ts
git commit -m "feat(api): enforce workspace creation, team seat, and API key count limits"
```

---

### Task 5: Total Social Account Limit Enforcement (`apps/api`)

**Files:**
- Modify: `apps/api/src/routes/social-accounts.ts`
- Modify: `apps/api/src/routes/social-accounts.test.ts`

**Interfaces:**
- Consumes: `getPlanDefinition` from `@jadwaloka/shared`
- Enforces: Total workspace `social_accounts` with `status IN ('connected', 'expired', 'error')` across all platforms `< limits.maxSocialAccounts` (`5` Free, `10` Standard, `20` Pro). Reconnecting an existing account (`existing` row match on callback) is allowed even at capacity.

- [ ] **Step 1: Write the failing test**

Add tests in `apps/api/src/routes/social-accounts.test.ts` verifying:
- Free workspace can connect 5 accounts across platforms and is rejected (`409`) on the 6th.
- Standard workspace allows 10 total accounts and rejects the 11th.
- Pro workspace allows 20 total accounts and rejects the 21st.
- Reconnecting an existing expired account at 5/5 on Free succeeds.

- [ ] **Step 2: Run test to verify it fails**

Run: `bun run test -w @jadwaloka/api -- src/routes/social-accounts.test.ts`
Expected: FAIL.

- [ ] **Step 3: Update `apps/api/src/routes/social-accounts.ts` to check total workspace accounts against `getPlanDefinition(workspace.plan).maxSocialAccounts`**

- [ ] **Step 4: Run test to verify it passes**

Run: `bun run test -w @jadwaloka/api -- src/routes/social-accounts.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/routes/social-accounts.ts apps/api/src/routes/social-accounts.test.ts
git commit -m "feat(api): enforce total social account limits per subscription plan"
```

---

### Task 6: Daily Post Quota Enforcement & Slot Release (`apps/api`)

**Files:**
- Modify: `apps/api/src/lib/plans.ts` (add `resolveWorkspaceUsageDate`, `reserveDailyPostSlot`, `releaseDailyPostSlot`)
- Modify: `apps/api/src/lib/post-creation.ts`
- Modify: `apps/api/src/services/posts.ts`
- Modify: `apps/api/src/routes/posts.ts`
- Modify: `apps/api/src/routes/bulk.ts`
- Modify: `apps/api/src/routes/api-v1.ts`
- Modify: `apps/api/src/routes/mcp.ts`
- Test: `apps/api/src/routes/posts-daily-quota.test.ts`

**Interfaces:**
- Consumes: `reserve_workspace_daily_post`, `release_workspace_daily_post` RPCs; `getPlanDefinition(plan).maxPostsPerDay`
- Behavior:
  - `usage_date` is computed in the workspace timezone (`Asia/Jakarta` fallback) from `scheduled_at` (for scheduled posts) or `now()` (for instant posts).
  - Drafts (`createDraftPost`) do NOT reserve a slot.
  - Scheduling, instant publishing, approving a `pending_approval` post into `scheduled`, and bulk import scheduled rows reserve 1 slot on Free (`maxPostsPerDay = 15`) and bypass reservation on Standard/Pro (`null`).
  - Cancelling/deleting a `scheduled` post calls `releaseDailyPostSlot` for its `scheduled_at` date; rescheduling a `scheduled` post to a different date releases the old date and reserves the new date (if Free).

- [ ] **Step 1: Write the failing test**

Write `apps/api/src/routes/posts-daily-quota.test.ts` covering:
- Free workspace: 15th scheduled/instant post for a given date succeeds; 16th fails with `429` (`QUOTA_EXCEEDED`).
- Free workspace: creating a draft does NOT consume a slot.
- Free workspace: cancelling a scheduled post frees a slot so a new post for that date succeeds; rescheduling to another date moves the slot.
- Standard / Pro workspace: >15 posts/day succeeds without reservation cap.

- [ ] **Step 2: Run test to verify it fails**

Run: `bun run test -w @jadwaloka/api -- src/routes/posts-daily-quota.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement daily post reservation/release helpers in `apps/api/src/lib/plans.ts` and wire them into `post-creation.ts`, `services/posts.ts`, `routes/posts.ts`, `routes/bulk.ts`, `routes/api-v1.ts`, and `routes/mcp.ts`**

- [ ] **Step 4: Run test to verify it passes**

Run: `bun run test -w @jadwaloka/api -- src/routes/posts-daily-quota.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/lib/plans.ts apps/api/src/lib/post-creation.ts apps/api/src/services/posts.ts apps/api/src/routes/posts.ts apps/api/src/routes/bulk.ts apps/api/src/routes/api-v1.ts apps/api/src/routes/mcp.ts apps/api/src/routes/posts-daily-quota.test.ts
git commit -m "feat(api): enforce 15/day scheduled+instant post quota on free plan with slot release"
```

---

### Task 7: Monthly API Request Pool Enforcement (`apps/api`)

**Files:**
- Modify: `apps/api/src/middleware/key-rate-limit.ts`
- Test: `apps/api/src/middleware/key-rate-limit.test.ts`

**Interfaces:**
- Consumes: `computeMonthlyApiLimit`, `increment_monthly_api_quota` RPC, `c.get('workspace')`
- Behavior:
  - Runs the existing `120 req / 60s` per-token burst check first.
  - Then checks the workspace's monthly pool (`ws:<workspaceId>:month:<YYYY-MM>`) with `limit = computeMonthlyApiLimit(workspace.plan, activeAccountsCount)` and UTC month boundaries.
  - Sets `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` from the tighter/applicable limit and returns `429` (`RATE_LIMIT_EXCEEDED` Problem Details on `/v1/api/*`, JSON on `/v1/mcp`) when exceeded.

- [ ] **Step 1: Write the failing test**

Write `apps/api/src/middleware/key-rate-limit.test.ts` verifying:
- Free workspace with 0 accounts gets `1000` monthly limit; with 3 accounts gets `3000`.
- Standard with 4 accounts gets `12000`; Pro with 10 accounts gets `100000`.
- When `increment_monthly_api_quota` returns `allowed: false`, `/v1/api/*` returns `429` Problem Details and `/v1/mcp` returns `429` JSON.

- [ ] **Step 2: Run test to verify it fails**

Run: `bun run test -w @jadwaloka/api -- src/middleware/key-rate-limit.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement monthly pool enforcement in `apps/api/src/middleware/key-rate-limit.ts`**

- [ ] **Step 4: Run test to verify it passes**

Run: `bun run test -w @jadwaloka/api -- src/middleware/key-rate-limit.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/middleware/key-rate-limit.ts apps/api/src/middleware/key-rate-limit.test.ts
git commit -m "feat(api): enforce workspace monthly API request pool in keyRateLimitMiddleware"
```

---

### Task 8: Admin Plan Management API & UI (`apps/api` + `apps/admin`)

**Files:**
- Modify: `apps/api/src/routes/admin.ts`
- Modify: `apps/api/src/routes/admin.test.ts`
- Modify: `apps/admin/src/pages/AdminDashboard.tsx`

**Interfaces:**
- Produces:
  - `GET /v1/admin/workspaces` (search `q`, `plan`, `limit`, `offset`)
  - `PATCH /v1/admin/workspaces/:id/plan` (`{ plan: 'free' | 'standard' | 'pro', plan_status?: 'active' | 'trialing' | 'expired', plan_expires_at?: string | null, trial_ends_at?: string | null }`)
  - Updated `GET /v1/admin/stats` `limits` metadata including `plans: PLAN_DEFINITIONS`.

- [ ] **Step 1: Write the failing test**

Add tests in `apps/api/src/routes/admin.test.ts` for `GET /v1/admin/workspaces` and `PATCH /v1/admin/workspaces/:id/plan` (valid update, invalid plan `400`, non-admin `403`, missing workspace `404`).

- [ ] **Step 2: Run test to verify it fails**

Run: `bun run test -w @jadwaloka/api -- src/routes/admin.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement admin workspace/plan endpoints in `apps/api/src/routes/admin.ts` and add the Workspace Subscriptions management section in `apps/admin/src/pages/AdminDashboard.tsx`**

- [ ] **Step 4: Run test & typecheck/build**

Run: `bun run test -w @jadwaloka/api -- src/routes/admin.test.ts && bun run typecheck -w @jadwaloka/admin && bun run build -w @jadwaloka/admin`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/routes/admin.ts apps/api/src/routes/admin.test.ts apps/admin/src/pages/AdminDashboard.tsx
git commit -m "feat(admin): add workspace subscription management API and dashboard panel"
```

---

### Task 9: User Dashboard Plan, Trial & Usage UI (`apps/app`)

**Files:**
- Modify: `apps/app/src/lib/api.ts` (add `getWorkspaceUsage`, `startWorkspaceTrial`, `PLAN_DEFINITIONS` helpers)
- Modify: `apps/app/src/pages/Settings.tsx` (Plan & Usage card, 14-day trial buttons for Standard/Pro, `mailto:halo@jadwaloka.id` / optional `PUBLIC_UPGRADE_WHATSAPP_URL` upgrade CTA, seat & API key limit feedback)
- Modify: `apps/app/src/pages/Accounts.tsx` (show account usage `X / Y` and upgrade link when at cap)
- Modify: `apps/app/src/pages/Composer.tsx` (surface clear daily-post quota message & upgrade link on `429`)

- [ ] **Step 1: Add API client methods in `apps/app/src/lib/api.ts`**

- [ ] **Step 2: Implement Plan & Usage section in `apps/app/src/pages/Settings.tsx` and quota banners in `Accounts.tsx` and `Composer.tsx`**

- [ ] **Step 3: Verify typecheck and production build**

Run: `bun run typecheck -w @jadwaloka/app && bun run build -w @jadwaloka/app`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add apps/app/src/lib/api.ts apps/app/src/pages/Settings.tsx apps/app/src/pages/Accounts.tsx apps/app/src/pages/Composer.tsx
git commit -m "feat(app): add plan usage meters, 14-day trial activation, and quota prompts"
```

---

### Task 10: Marketing Website Pricing & Comparison Updates (`apps/website`)

**Files:**
- Modify: `apps/website/src/data/site.ts`
- Modify: `apps/website/src/components/Pricing.astro`
- Modify: `apps/website/src/pages/harga.astro`

**Interfaces:**
- Updates `plans` in `site.ts` to:
  - **Free** (`monthly: 0`): 1 user (tanpa tim), 5 akun sosial media, 15 post/hari (terjadwal & instan), analitik, 5 API key (1.000 request/akun/bulan).
  - **Standard** (`monthly: 199000`, `popular: true`, 14-day trial): 3 user, 10 akun sosial media, post tanpa batas, analitik, 5 API key (3.000 request/akun/bulan).
  - **Pro** (`monthly: 399000`, 14-day trial): 5 user, 20 akun sosial media, post tanpa batas, analitik, 5 API key (10.000 request/akun/bulan).
- Updates `Pricing.astro` and `harga.astro` comparison table to remove MVP "Segera hadir / belum ada pembayaran aktif" copy and link CTAs to `${appUrl}/signup` (or `mailto:halo@jadwaloka.id` for enterprise/upgrade inquiries).

- [ ] **Step 1: Update `apps/website/src/data/site.ts`, `apps/website/src/components/Pricing.astro`, and `apps/website/src/pages/harga.astro`**

- [ ] **Step 2: Verify build**

Run: `bun run build -w @jadwaloka/website`
Expected: PASS.

- [ ] **Step 3: Run full monorepo verification**

Run: `bun run validate:migrations && bun run test && bun run typecheck && bun run build`
Expected: All workspace tests, typechecks, and builds PASS.

- [ ] **Step 4: Commit**

```bash
git add apps/website/src/data/site.ts apps/website/src/components/Pricing.astro apps/website/src/pages/harga.astro
git commit -m "feat(website): update pricing cards and comparison table for free, standard, and pro plans"
```
