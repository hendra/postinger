# Subscription Plans Design (Free, Standard, Pro)

**Date:** 2026-12-07
**Status:** Approved
**Approach:** Approach A (Plan Engine + 14-Day Trial + Admin/Manual Activation) + Monthly Pool Model for API Requests

---

## 1. Intent & Why

Postinger currently operates with a single hardcoded MVP free tier (`FREE_TIER_QUOTAS`), no team-seat or API-key caps, per-platform account limits instead of total workspace limits, and "Segera hadir" placeholders on the marketing website.

To support real customer acquisition and monetization in Indonesia, Postinger needs three clear workspace-scoped subscription plans—**Free**, **Standard**, and **Pro**—with a **14-day free trial** on Standard and Pro, full server-side quota enforcement, usage visibility in the dashboard, admin plan management, and updated pricing pages on the marketing website.

---

## 2. Plan Matrix

All limits are scoped **per workspace** (`workspaces` table).

| Feature / Quota | Free | Standard | Pro |
|---|---|---|---|
| **Price (IDR / month)** | Rp 0 | Rp 199.000 | Rp 399.000 |
| **14-Day Free Trial** | N/A | Yes (once per workspace) | Yes (once per workspace) |
| **Team Users (Seats)** | 1 (owner only, no team) | 3 | 5 |
| **Social Media Accounts** | 5 total | 10 total | 20 total |
| **Posts / Day (Scheduled + Instant)** | 15 / day | Unlimited | Unlimited |
| **Analytics** | Included | Included | Included |
| **API Keys (`workspace_agent_tokens`)** | 5 active keys | 5 active keys | 5 active keys |
| **API Requests / Social Media / Month** | 1,000 | 3,000 | 10,000 |

### Monthly API Quota Pool Formula
Because many REST API (`/v1/api/*`) and MCP (`/v1/mcp`) endpoints are workspace-scoped rather than targeting a single `social_account_id`, monthly API requests use a **workspace pool**:

```text
monthlyLimit = plan.apiRequestsPerAccountPerMonth * max(1, activeConnectedSocialAccounts)
```

- `activeConnectedSocialAccounts` counts `social_accounts` in the workspace with `status IN ('connected', 'expired', 'error')` (same set counted against the social account cap, with a minimum multiplier of `1` so a brand-new workspace with 0 connected accounts can still call setup/read endpoints).
- Usage is shared across all active API keys in the workspace for the current UTC calendar month (`YYYY-MM`).

---

## 3. Goals, Non-Goals & Anti-Goals

### Goals
- Define a single source of truth for plans and quotas in `@postinger/shared`.
- Persist workspace plan state, 14-day trial state, and trial history in PostgreSQL (`packages/db`).
- Enforce all plan limits server-side across Web App API, REST API (`/v1/api/*`), MCP (`/v1/mcp`), and Bulk Import.
- Provide a self-serve 14-day trial activation flow for Standard and Pro (1 trial per plan per workspace).
- Surface current plan, trial countdown, usage meters, and upgrade CTAs in `apps/app`.
- Enable admins to view workspaces and assign/update plans and expiration dates in `apps/admin`.
- Update `apps/website` (`Pricing.astro`, `harga.astro`, `site.ts`) with live plan details and comparison table.

### Non-Goals (Out of Scope for v1)
- Payment gateway integration (Midtrans, Xendit, Stripe), automated checkout, or recurring invoicing.
- Automatic deletion or disconnection of existing social accounts/members on downgrade. (On downgrade or trial expiry, existing resources remain intact, but adding new ones above the lower cap is blocked until usage is within limits.)

### Anti-Goals
- Client-side-only quota checks that can be bypassed via REST API, MCP, or Bulk CSV import.
- Allowing a workspace to repeatedly trigger 14-day trials for the same plan.
- Breaking existing platform-safety publish limits in `cron/publisher.ts`.

---

## 4. Approaches Considered

### Activation / Billing
- **Approach A (Selected): Plan Engine + 14-Day Trial + Admin/Manual Activation.** Build the full plan schema, quota enforcement, self-serve 14-day trial, usage dashboard, admin plan switcher, and live website pricing. Paid upgrades after trial route to manual invoice / WhatsApp / admin activation, with clean extension points for a payment gateway later.
- **Approach B (Rejected for v1): Full Payment Gateway Integration.** Adds checkout sessions, webhook verification, payment state machines, and invoice UI, delaying launch and requiring merchant credentials.

### Monthly API Request Accounting
- **Pool Model (Selected):** `planLimitPerAccount * max(1, activeAccounts)` shared across workspace API keys. Works uniformly for both account-specific and workspace-wide API/MCP endpoints.
- **Per-Account Model (Rejected):** Only counts requests tied to a `social_account_id`, leaving workspace-wide endpoints (`GET /v1/api/posts`, `GET /v1/api/accounts`, etc.) either uncounted or under a separate inconsistent cap.

---

## 5. Architecture & Technical Design

### 5.1 Shared Package (`packages/shared`)
- Add `src/plans.ts` (re-exported from `src/index.ts`):
  - `PLAN_IDS = ['free', 'standard', 'pro'] as const` and `type PlanId`.
  - `PLAN_STATUSES = ['active', 'trialing', 'expired'] as const` and `type PlanStatus`.
  - `PLAN_DEFINITIONS: Record<PlanId, PlanDefinition>` containing `id`, `name`, `priceIdr`, `trialDays` (`0 | 14`), `maxUsers` (`1 | 3 | 5`), `maxSocialAccounts` (`5 | 10 | 20`), `maxPostsPerDay` (`15 | null`), `analyticsEnabled` (`true`), `maxApiKeys` (`5`), `apiRequestsPerAccountPerMonth` (`1000 | 3000 | 10000`).
  - Helpers: `getPlanDefinition(planId)`, `computeMonthlyApiLimit(planId, activeAccountCount)`, and `resolveEffectivePlan({ plan, plan_status, trial_ends_at, plan_expires_at })`.
- Update `MESSAGES_ID` in `src/constants.ts` with Indonesian error messages for seat limits, social account limits, daily post limits, API key limits, monthly API quota exceeded, and trial eligibility.
- Keep `FREE_TIER_QUOTAS` media size/pending-upload constants intact (updating or deprecating `maxAccountsPerPlatform` cleanly without breaking media upload validation).

### 5.2 Database & Migrations (`packages/db`)
Create forward-only migration `0018_subscription_plans.sql`:
1. **`workspaces` columns:**
   - `plan text not null default 'free' check (plan in ('free', 'standard', 'pro'))`
   - `plan_status text not null default 'active' check (plan_status in ('active', 'trialing', 'expired'))`
   - `trial_started_at timestamptz`
   - `trial_ends_at timestamptz`
   - `plan_expires_at timestamptz`
   - `trial_used_plans text[] not null default '{}'`
2. **Daily workspace post quota table & atomic RPCs:**
   - Table `workspace_daily_post_usage (workspace_id uuid, usage_date date, post_count integer, primary key (workspace_id, usage_date))` with RLS enabled (service_role only).
   - `usage_date` is the target `scheduled_at` calendar date in the workspace timezone (or today's date in the workspace timezone for instant posts).
   - RPC `reserve_workspace_daily_post(p_workspace_id uuid, p_usage_date date, p_limit integer)` atomically increments `post_count` only when `post_count < p_limit` (or `p_limit is null`) and returns `allowed boolean, current_count integer`.
   - RPC `release_workspace_daily_post(p_workspace_id uuid, p_usage_date date)` atomically decrements `post_count` (`greatest(0, post_count - 1)`) when a scheduled post is cancelled, deleted, or rescheduled to a different date.
3. **Owner-level trial & workspace anti-abuse:**
   - Add `trial_used_plans text[] not null default '{}'` to `profiles` (in addition to `workspaces.trial_used_plans`) so an owner cannot bypass the 1-trial-per-plan limit across workspaces.
3. **Monthly workspace API request counter RPC:**
   - Reuse `api_rate_limits` (or add `increment_monthly_api_quota(p_rate_key text, p_limit integer, p_month_start timestamptz, p_month_end timestamptz)`) so calendar-month windows (`YYYY-MM-01T00:00:00Z` to next month) are exact and atomic.
4. Update `packages/db/src/types.ts` to reflect new `workspaces` columns and RPC signatures.

### 5.3 Effective Plan Resolution (`apps/api`)
In `apps/api/src/lib/workspace.ts` (and a new `apps/api/src/lib/plans.ts` helper):
- `resolveWorkspaceForUser` and `agentTokenAuthMiddleware` load `plan, plan_status, trial_started_at, trial_ends_at, plan_expires_at, trial_used_plans` on the workspace context.
- Effective plan rules:
  - If `plan === 'free'`, effective plan is `'free'`.
  - If `plan_status === 'trialing'` and `trial_ends_at <= now()`, effective plan is `'free'` (and `effectiveStatus = 'expired'`).
  - If `plan_status === 'active'` and `plan_expires_at !== null && plan_expires_at <= now()`, effective plan is `'free'` (and `effectiveStatus = 'expired'`).
  - Otherwise effective plan is `plan`.

### 5.4 Quota Enforcement Points (`apps/api`)
1. **Team Seats & Workspace Creation (`apps/api/src/routes/workspaces.ts`):**
   - On `POST /v1/workspaces`: Free users are limited to **1 owned workspace** (their personal workspace). Creating additional workspaces requires an active `standard` or `pro` plan (or trial).
   - On `POST /:id/invites` and `POST /invites/accept`: count active `workspace_members` + pending `workspace_invitations`. Reject with `403` / `409` if `>= limits.maxUsers`. (On `free`, `maxUsers = 1`, so inviting any member is blocked.)
2. **Social Media Accounts (`apps/api/src/routes/social-accounts.ts`):**
   - On `/connect/:platform` and `/callback/:platform` (when adding a new account, not reconnecting an existing account): count all workspace `social_accounts` with `status IN ('connected', 'expired', 'error')` across all platforms. Reject if `>= limits.maxSocialAccounts` (`5 / 10 / 20`).
3. **Daily Posts (`apps/api/src/lib/post-creation.ts`, `apps/api/src/services/posts.ts`):**
   - Applies to **scheduled** and **instant** posts (`createScheduledPost`, immediate publish, `approveWorkspacePost` when transitioning to `scheduled`/`published`, and bulk import scheduled/instant rows).
   - **Drafts (`createDraftPost`)** do not consume the daily post quota until they are scheduled or published.
   - Determine `usage_date` from `scheduled_at` (for scheduled posts) or `now()` (for instant posts) in the workspace owner's / acting user's configured timezone (`TIMEZONES`, default `Asia/Jakarta`).
   - If `limits.maxPostsPerDay !== null` (i.e. `15` on Free), call `reserve_workspace_daily_post`. If `!allowed`, return `429` (or `403` with `QUOTA_EXCEEDED` in `/v1/api/*`).
   - When a scheduled post is cancelled, deleted, or rescheduled to a different `usage_date`, call `release_workspace_daily_post` for the old `usage_date` (and reserve on the new `usage_date` when rescheduling).
   - Note: `cron/publisher.ts` continues to enforce `DAILY_PUBLISH_LIMITS` per social account as a platform-safety guardrail.
4. **API Keys (`apps/api/src/routes/workspaces.ts`):**
   - On `POST /:id/tokens`: count active `workspace_agent_tokens` (`revoked_at IS NULL` and not expired). Reject if `>= limits.maxApiKeys` (`5`).
5. **Monthly API Requests (`apps/api/src/middleware/key-rate-limit.ts`):**
   - Retain the short-window burst limit (`120 req / 60s` per token).
   - Add the workspace monthly pool check: fetch active connected account count (can be cached briefly or queried cleanly), compute `monthlyLimit = computeMonthlyApiLimit(effectivePlan, activeAccountCount)`, and call `increment_monthly_api_quota` for `ws:<workspaceId>:month:<YYYY-MM>`.
   - Set `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` headers and return `429` (`RATE_LIMIT_EXCEEDED` Problem Details on `/v1/api/*`, JSON on `/v1/mcp`) when exhausted.

### 5.5 Trial, Usage & Admin Endpoints (`apps/api`)
- `GET /v1/workspaces/:id/usage`: Returns effective plan, raw plan status, trial dates (`trial_started_at`, `trial_ends_at`, `trial_used_plans`), plan limits, and current usage (`users`, `socialAccounts`, `postsToday`, `apiKeys`, `apiRequestsThisMonth`, `apiRequestsLimit`).
- `POST /v1/workspaces/:id/trial`: Owner-only. Accepts `{ plan: 'standard' | 'pro' }`. Validates that workspace is not already on an active paid/trial plan and `plan` is not in `trial_used_plans`. Sets `plan`, `plan_status = 'trialing'`, `trial_started_at = now()`, `trial_ends_at = now() + 14 days`, and appends `plan` to `trial_used_plans`.
- `GET /v1/admin/workspaces` & `PATCH /v1/admin/workspaces/:id/plan`: Admin-only endpoints to list workspaces with owner/plan/usage summary and update `plan`, `plan_status`, `plan_expires_at`, or `trial_ends_at`.

### 5.6 Frontend Applications
- **User Dashboard (`apps/app`):**
  - Update `Settings.tsx` (or add a dedicated Plan & Usage section) to display:
    - Current plan badge, status (`Aktif`, `Uji Coba 14 Hari`, `Berakhir`), and expiry/trial countdown.
    - Usage progress bars for Seats, Social Accounts, Daily Posts, API Keys, and Monthly API Requests.
    - 1-click "Mulai Uji Coba 14 Hari" buttons for Standard & Pro (when eligible) and "Upgrade Paket" CTA (`mailto:halo@postinger.id?subject=Upgrade%20Postinger`, with optional `PUBLIC_UPGRADE_WHATSAPP_URL` support for adding WhatsApp later).
  - Surface clear quota-reached banners/prompts in `Accounts.tsx`, `Composer.tsx`, and `Settings.tsx` (Team & API Keys).
- **Admin Dashboard (`apps/admin`):**
  - Add a Workspaces / Subscriptions management panel in `AdminDashboard.tsx` to search workspaces, inspect plan/trial status, and assign/extend `free`, `standard`, or `pro`.
- **Marketing Website (`apps/website`):**
  - Update `src/data/site.ts` `plans` array:
    - **Free** (`Rp 0 / bulan`): 1 user (tanpa tim), 5 akun sosial media, 15 post/hari (terjadwal & instan), analitik, 5 API key (1.000 request/akun/bulan).
    - **Standard** (`Rp 199rb / bulan`, *Uji coba gratis 14 hari*, Paling Populer): 3 user, 10 akun sosial media, post tanpa batas, analitik, 5 API key (3.000 request/akun/bulan).
    - **Pro** (`Rp 399rb / bulan`, *Uji coba gratis 14 hari*): 5 user, 20 akun sosial media, post tanpa batas, analitik, 5 API key (10.000 request/akun/bulan).
  - Update `src/components/Pricing.astro` and `src/pages/harga.astro` to remove "Segera hadir / belum ada pembayaran aktif" MVP copy and render the 3-tier comparison table accurately.

---

## 6. Open Details Left to Implementation Planning
- Exact UI layout and component breakdown for `Settings.tsx` and `AdminDashboard.tsx`.
- Whether `GET /v1/me` also embeds `plan` / `limits` summary alongside `workspace` to avoid an extra round-trip on app boot.
- Exact test cases for Vitest (unit + route integration tests) and SQL migration validation.
