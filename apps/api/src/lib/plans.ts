import {
  DEFAULT_TIMEZONE,
  MESSAGES_ID,
  computeMonthlyApiLimit,
  getPlanDefinition,
  normalizePlanId,
  resolveEffectivePlan,
  type PlanDefinition,
  type PlanId,
  type PlanStatus,
} from '@jadwaloka/shared';
import type { WorkspaceContext } from '../types';

export type PlanDbClient = {
  from: (table: string) => any;
  rpc?: (...args: any[]) => any;
};

export interface RawWorkspacePlanRow {
  plan?: string | null;
  plan_status?: string | null;
  trial_started_at?: string | null;
  trial_ends_at?: string | null;
  plan_expires_at?: string | null;
  trial_used_plans?: unknown;
}

export interface ResolvedWorkspacePlanFields {
  plan: PlanId;
  rawPlan: PlanId;
  planStatus: PlanStatus;
  trialEndsAt: string | null;
  planExpiresAt: string | null;
  trialUsedPlans: PlanId[];
}

export interface WorkspacePlanSummary {
  id: PlanId;
  rawPlan: PlanId;
  status: PlanStatus;
  trialEndsAt: string | null;
  planExpiresAt: string | null;
  trialUsedPlans: PlanId[];
  limits: PlanDefinition;
}

export interface WorkspaceUsageSummary {
  workspaceId: string;
  plan: PlanId;
  rawPlan: PlanId;
  planStatus: PlanStatus;
  isExpired: boolean;
  trialStartedAt: string | null;
  trialEndsAt: string | null;
  planExpiresAt: string | null;
  trialUsedPlans: PlanId[];
  limits: PlanDefinition;
  usage: {
    users: number;
    socialAccounts: number;
    socialAccountsPerPlatform: Record<string, number>;
    workspaces: number;
    postsToday: number;
    postsTodayDate: string;
    publicationsThisMonth: number;
    activeScheduledPublications: number;
    timezone: string;
    apiKeys: number;
    aiCreditsUsedThisMonth: number;
    storageBytesUsed: number;
    apiRequestsThisMonth: number;
    apiRequestsLimit: number;
    month: string;
  };
}

export class WorkspaceNotFoundError extends Error {
  constructor(message = 'Workspace not found') {
    super(message);
    this.name = 'WorkspaceNotFoundError';
  }
}

export function isPlanId(value: unknown): value is PlanId {
  return value === 'free' || value === 'plus' || value === 'pro' || value === 'standard';
}

export function normalizeTrialUsedPlans(raw: unknown): PlanId[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<PlanId>();
  for (const item of raw) {
    if (item === 'free' || item === 'plus' || item === 'pro' || item === 'standard') {
      seen.add(normalizePlanId(item));
    }
  }
  return Array.from(seen);
}

/**
 * Resolves effective plan context fields from a workspace DB row,
 * defaulting missing fields gracefully to 'free' / 'active'.
 */
export function resolveWorkspacePlanFields(
  row?: RawWorkspacePlanRow | null,
  now: Date = new Date()
): ResolvedWorkspacePlanFields {
  const rawPlan: PlanId = normalizePlanId(row?.plan);
  const effective = resolveEffectivePlan(row ?? {}, now);

  return {
    plan: effective.planId,
    rawPlan,
    planStatus: effective.effectiveStatus,
    trialEndsAt: row?.trial_ends_at ?? null,
    planExpiresAt: row?.plan_expires_at ?? null,
    trialUsedPlans: normalizeTrialUsedPlans(row?.trial_used_plans),
  };
}

export function getWorkspacePlan(workspace?: Pick<WorkspaceContext, 'plan'> | null): PlanId {
  return workspace?.plan ? normalizePlanId(workspace.plan) : 'free';
}

export function buildWorkspacePlanSummary(workspace: WorkspaceContext): WorkspacePlanSummary {
  const id = getWorkspacePlan(workspace);
  return {
    id,
    rawPlan: workspace.rawPlan ? normalizePlanId(workspace.rawPlan) : id,
    status: workspace.planStatus ?? 'active',
    trialEndsAt: workspace.trialEndsAt ?? null,
    planExpiresAt: workspace.planExpiresAt ?? null,
    trialUsedPlans: workspace.trialUsedPlans ?? [],
    limits: getPlanDefinition(id),
  };
}

export function resolveSafeTimezone(timezone?: string | null): string {
  const candidate = timezone?.trim();
  if (!candidate) return DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: candidate });
    return candidate;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

export function formatDateInTimezone(date: Date, timezone?: string | null): string {
  const tz = resolveSafeTimezone(timezone);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = parts.find((p) => p.type === 'year')?.value ?? String(date.getUTCFullYear());
  const month = parts.find((p) => p.type === 'month')?.value ?? String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = parts.find((p) => p.type === 'day')?.value ?? String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function zonedLocalToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timeZone: string
): number {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const tzOffsetMs = (utcMs: number): number => {
    const parts = fmt.formatToParts(new Date(utcMs));
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
    return asUtc - utcMs;
  };
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  const off1 = tzOffsetMs(guess);
  const guess2 = guess - off1;
  const off2 = tzOffsetMs(guess2);
  if (off1 === off2) return guess2;
  return guess - off2;
}

export function getMonthWindowInTimezone(now: Date = new Date(), timezone?: string | null): {
  monthKey: string;
  monthStart: string;
  monthEnd: string;
} {
  const tz = resolveSafeTimezone(timezone);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(now);
  const year = Number(parts.find((p) => p.type === 'year')?.value ?? String(now.getUTCFullYear()));
  const month = Number(parts.find((p) => p.type === 'month')?.value ?? String(now.getUTCMonth() + 1).padStart(2, '0'));
  const monthKey = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const monthStart = new Date(zonedLocalToUtcMs(year, month, 1, 0, 0, 0, tz)).toISOString();
  const monthEnd = new Date(zonedLocalToUtcMs(nextYear, nextMonth, 1, 0, 0, 0, tz)).toISOString();
  return { monthKey, monthStart, monthEnd };
}

export async function resolveBillingQuotaTimezone(
  db: PlanDbClient,
  billingAccountId: string | null | undefined,
  fallbackTimezone?: string | null
): Promise<string> {
  const fallback = resolveSafeTimezone(fallbackTimezone ?? DEFAULT_TIMEZONE);
  if (!billingAccountId || typeof db?.from !== 'function') return fallback;
  try {
    const res = await db
      .from('billing_accounts')
      .select('quota_timezone')
      .eq('id', billingAccountId)
      .maybeSingle();
    const tz = (res?.data as any)?.quota_timezone;
    if (typeof tz === 'string' && tz.trim()) return resolveSafeTimezone(tz);
  } catch {
    // Column may not exist in older environments.
  }
  return fallback;
}

/**
 * Resolves the YYYY-MM-DD usage date in the given workspace timezone
 * (falling back to Asia/Jakarta) from `scheduledAtIso` or `now()` for instant posts.
 */
export function resolveWorkspaceUsageDate(
  scheduledAtIso: string | null | undefined,
  timezone?: string | null
): string {
  const parsedMs = scheduledAtIso ? Date.parse(scheduledAtIso) : Number.NaN;
  const date = Number.isFinite(parsedMs) ? new Date(parsedMs) : new Date();
  return formatDateInTimezone(date, timezone);
}

/**
 * Atomically reserves publication slots for a workspace/date on plans with a daily cap.
 * One reservation = one target-account publication (spec: publication per target).
 * Falls back gracefully when RPC is unavailable (test mocks / legacy envs).
 */
export async function reserveDailyPostSlot(
  db: PlanDbClient,
  params: {
    workspaceId: string;
    planId: PlanId;
    usageDate: string;
    amount?: number;
    billingAccountId?: string | null;
  }
): Promise<{ ok: true } | { ok: false; status: 429 | 500; message: string }> {
  const plan = getPlanDefinition(params.planId);
  const limit = plan.maxPublicationsPerDay ?? plan.maxPostsPerDay;
  const amount = Math.max(1, Math.floor(params.amount ?? 1));
  if (limit === null) {
    return { ok: true };
  }

  if (typeof db?.rpc !== 'function') {
    return { ok: true };
  }

  // Prefer billing-account scoped atomic RPCs (shared quota across workspaces).
  if (params.billingAccountId) {
    let billingRpcAvailable = false;
    if (amount !== 1) {
      const batch = await db.rpc('reserve_billing_daily_publications', {
        p_billing_account_id: params.billingAccountId,
        p_usage_date: params.usageDate,
        p_limit: limit,
        p_amount: amount,
      });
      if (batch && !batch.error) {
        const row = Array.isArray(batch.data) ? batch.data[0] : batch.data;
        if (row && row.allowed === false) {
          return { ok: false, status: 429, message: MESSAGES_ID.QUOTA_POSTS_DAILY_EXCEEDED };
        }
        return { ok: true };
      }
      // If batch RPC exists but failed unexpectedly, do not fall through to per-slot
      // blindly (could double-reserve). Only fall back when RPC is unavailable.
      billingRpcAvailable = !(batch && batch.error);
    }

    let reserved = 0;
    let sawBillingRpc = amount === 1 ? false : billingRpcAvailable;
    for (let i = 0; i < amount; i++) {
      const rpcResult = await db.rpc('reserve_billing_daily_publication', {
        p_billing_account_id: params.billingAccountId,
        p_usage_date: params.usageDate,
        p_limit: limit,
      });
      if (!rpcResult) break; // no rpc support
      const { data, error } = rpcResult;
      if (error) {
        // Roll back any slots reserved in this loop.
        for (let j = 0; j < reserved; j++) {
          await releaseDailyPostSlot(db, { workspaceId: params.workspaceId, usageDate: params.usageDate, amount: 1, billingAccountId: params.billingAccountId }).catch(() => {});
        }
        // If no slots were reserved yet, treat as unavailable RPC and fall back to legacy path.
        if (reserved === 0 && !sawBillingRpc) {
          break;
        }
        return { ok: false, status: 500, message: MESSAGES_ID.INTERNAL_ERROR };
      }
      sawBillingRpc = true;
      const row = Array.isArray(data) ? data[0] : data;
      if (row && row.allowed === false) {
        for (let j = 0; j < reserved; j++) {
          await releaseDailyPostSlot(db, { workspaceId: params.workspaceId, usageDate: params.usageDate, amount: 1, billingAccountId: params.billingAccountId }).catch(() => {});
        }
        return { ok: false, status: 429, message: MESSAGES_ID.QUOTA_POSTS_DAILY_EXCEEDED };
      }
      reserved++;
    }
    if (reserved === amount) return { ok: true };
    // Fall back to legacy workspace-scoped path only when billing RPCs were unavailable
    // and no billing slots were reserved.
    if (reserved > 0) {
      return { ok: false, status: 500, message: MESSAGES_ID.INTERNAL_ERROR };
    }
  }

  // Legacy workspace-scoped path (backward compat when billing account missing).
  // Prefer atomic N-slot RPC when available (migration 0023).
  if (amount !== 1) {
    const batch = await db.rpc('reserve_workspace_daily_publications', {
      p_workspace_id: params.workspaceId,
      p_usage_date: params.usageDate,
      p_limit: limit,
      p_amount: amount,
    });
    if (batch && !batch.error) {
      const row = Array.isArray(batch.data) ? batch.data[0] : batch.data;
      if (row && row.allowed === false) {
        return { ok: false, status: 429, message: MESSAGES_ID.QUOTA_POSTS_DAILY_EXCEEDED };
      }
      return { ok: true };
    }
    // Fall through to legacy per-slot path when batch RPC is unavailable.
  }

  // Reserve per publication (target). Legacy-compatible path.
  for (let i = 0; i < amount; i++) {
    const rpcResult = await db.rpc('reserve_workspace_daily_post', {
      p_workspace_id: params.workspaceId,
      p_usage_date: params.usageDate,
      p_limit: limit,
    });
    if (!rpcResult) return { ok: true };
    const { data, error } = rpcResult;
    if (error) {
      // Best-effort rollback of already reserved slots in this request.
      for (let j = 0; j < i; j++) {
        await releaseDailyPostSlot(db, { workspaceId: params.workspaceId, usageDate: params.usageDate, amount: 1 }).catch(() => {});
      }
      return { ok: false, status: 500, message: MESSAGES_ID.INTERNAL_ERROR };
    }
    const row = Array.isArray(data) ? data[0] : data;
    if (row && row.allowed === false) {
      for (let j = 0; j < i; j++) {
        await releaseDailyPostSlot(db, { workspaceId: params.workspaceId, usageDate: params.usageDate, amount: 1 }).catch(() => {});
      }
      return {
        ok: false,
        status: 429,
        message: MESSAGES_ID.QUOTA_POSTS_DAILY_EXCEEDED,
      };
    }
  }

  return { ok: true };
}

/**
 * Releases previously reserved daily publication slots for a workspace/date.
 */
export async function releaseDailyPostSlot(
  db: PlanDbClient,
  params: {
    workspaceId: string;
    usageDate: string;
    amount?: number;
    billingAccountId?: string | null;
  }
): Promise<void> {
  if (typeof db?.rpc !== 'function') {
    return;
  }

  const amount = Math.max(1, Math.floor(params.amount ?? 1));

  if (params.billingAccountId) {
    let billingRpcOk = false;
    if (amount !== 1) {
      try {
        const batch = await db.rpc('release_billing_daily_publications', {
          p_billing_account_id: params.billingAccountId,
          p_usage_date: params.usageDate,
          p_amount: amount,
        });
        if (batch && !batch.error) return;
        billingRpcOk = Boolean(batch && !batch.error);
      } catch {
        // fall through
      }
    }
    let releasedAny = false;
    let sawError = false;
    for (let i = 0; i < amount; i++) {
      try {
        const rpcResult = await db.rpc('release_billing_daily_publication', {
          p_billing_account_id: params.billingAccountId,
          p_usage_date: params.usageDate,
        });
        if (!rpcResult) { sawError = true; break; }
        if (rpcResult?.error) {
          sawError = true;
          console.error('releaseDailyPostSlot rpc failed:', rpcResult.error);
          break;
        }
        releasedAny = true;
      } catch (error) {
        sawError = true;
        console.error('releaseDailyPostSlot failed:', error);
        break;
      }
    }
    if (releasedAny && !sawError) return;
    // If billing RPCs unavailable and nothing was released, fall back to legacy path.
    if (!releasedAny) {
      // fall through to legacy
    } else {
      return; // partial release happened; avoid double-release
    }
  }

  if (amount !== 1) {
    try {
      const batch = await db.rpc('release_workspace_daily_publications', {
        p_workspace_id: params.workspaceId,
        p_usage_date: params.usageDate,
        p_amount: amount,
      });
      if (batch && !batch.error) return;
      // Fall back to legacy per-slot path when batch RPC is unavailable.
    } catch {
      // Fall back below.
    }
  }

  for (let i = 0; i < amount; i++) {
    try {
      const rpcResult = await db.rpc('release_workspace_daily_post', {
        p_workspace_id: params.workspaceId,
        p_usage_date: params.usageDate,
      });
      if (rpcResult?.error) {
        console.error('releaseDailyPostSlot rpc failed:', rpcResult.error);
      }
    } catch (error) {
      console.error('releaseDailyPostSlot failed:', error);
    }
  }
}

/**
 * Resolves a workspace's effective plan ID and safe timezone (owner profile timezone with Asia/Jakarta fallback),
 * avoiding extra queries when callers already provide `planId` and/or `timezone`.
 */
export async function resolveWorkspacePlanAndTimezone(
  db: PlanDbClient,
  workspaceId: string,
  options?: {
    planId?: PlanId;
    timezone?: string | null;
    now?: Date;
  }
): Promise<{ planId: PlanId; timezone: string; billingAccountId: string | null; quotaTimezone: string }> {
  const hasExplicitPlan = options?.planId !== undefined && isPlanId(options.planId);
  const hasExplicitTimezone = Boolean(options?.timezone?.trim());

  let planId: PlanId = hasExplicitPlan ? options!.planId! : 'free';
  let ownerUserId: string | null = null;
  let billingAccountId: string | null = null;
  let workspacePlanRow: (RawWorkspacePlanRow & { owner_user_id?: string | null; billing_account_id?: string | null }) | null = null;

  if (typeof db?.from === 'function') {
    try {
      const wsRes = await db
        .from('workspaces')
        .select('id, owner_user_id, billing_account_id, plan, plan_status, trial_started_at, trial_ends_at, plan_expires_at, trial_used_plans')
        .eq('id', workspaceId)
        .maybeSingle();
      const ws = wsRes?.data as (RawWorkspacePlanRow & { owner_user_id?: string | null; billing_account_id?: string | null }) | null | undefined;
      if (ws) {
        workspacePlanRow = ws;
        ownerUserId = typeof ws.owner_user_id === 'string' ? ws.owner_user_id : null;
        billingAccountId = typeof ws.billing_account_id === 'string' ? ws.billing_account_id : null;
      }
    } catch {
      // Fall back gracefully when test mocks do not stub workspaces.
    }
  }

  if (!hasExplicitPlan) {
    let planResolved = false;
    if (billingAccountId && typeof db?.from === 'function') {
      try {
        const baRes = await db
          .from('billing_accounts')
          .select('id, plan, plan_status, trial_started_at, trial_ends_at, plan_expires_at, trial_used_plans')
          .eq('id', billingAccountId)
          .maybeSingle();
        if (baRes?.data) {
          planId = resolveWorkspacePlanFields(baRes.data as RawWorkspacePlanRow, options?.now ?? new Date()).plan;
          planResolved = true;
        }
      } catch {
        // fall back to workspace row
      }
    }
    if (!planResolved && workspacePlanRow) {
      planId = resolveWorkspacePlanFields(workspacePlanRow, options?.now ?? new Date()).plan;
    }
  }

  let timezone = hasExplicitTimezone ? resolveSafeTimezone(options!.timezone) : DEFAULT_TIMEZONE;
  if (!hasExplicitTimezone && ownerUserId && typeof db?.from === 'function') {
    try {
      const profRes = await db
        .from('profiles')
        .select('timezone')
        .eq('id', ownerUserId)
        .maybeSingle();
      if (profRes?.data?.timezone) {
        timezone = resolveSafeTimezone(profRes.data.timezone);
      }
    } catch {
      // Fall back to DEFAULT_TIMEZONE.
    }
  }

  const quotaTimezone = await resolveBillingQuotaTimezone(db, billingAccountId, timezone);
  return { planId, timezone, billingAccountId, quotaTimezone };
}

export function getUtcMonthWindow(now: Date = new Date()): {
  monthKey: string;
  monthStart: string;
  monthEnd: string;
} {
  const year = now.getUTCFullYear();
  const monthIndex = now.getUTCMonth();
  const monthStr = String(monthIndex + 1).padStart(2, '0');
  const monthStart = new Date(Date.UTC(year, monthIndex, 1, 0, 0, 0, 0)).toISOString();
  const monthEnd = new Date(Date.UTC(year, monthIndex + 1, 1, 0, 0, 0, 0)).toISOString();
  return {
    monthKey: `${year}-${monthStr}`,
    monthStart,
    monthEnd,
  };
}

function countQueryResult(
  result: { data?: unknown; count?: number | null },
  predicate?: (row: any) => boolean
): number {
  if (Array.isArray(result.data)) {
    return predicate ? result.data.filter(predicate).length : result.data.length;
  }
  if (typeof result.count === 'number') {
    return result.count;
  }
  return 0;
}

export const ACTIVE_SOCIAL_ACCOUNT_STATUSES = ['connected', 'expired', 'error'] as const;

export interface ActiveSocialAccountRow {
  id: string;
  user_id?: string | null;
  platform?: string | null;
  platform_account_id?: string | null;
  status?: string | null;
}

export function isActiveSocialAccountStatus(status: unknown): boolean {
  return status === undefined || status === null || status === 'connected' || status === 'expired' || status === 'error';
}

/**
 * Lists active (connected, expired, error) social accounts across all platforms in a workspace
 * along with the exact active count.
 */
async function resolveWorkspaceIdsForBillingAccount(db: PlanDbClient, billingAccountId: string): Promise<string[]> {
  const res = await db.from('workspaces').select('id').eq('billing_account_id', billingAccountId);
  if (res.error) throw res.error;
  return Array.isArray(res.data) ? res.data.map((r: any) => r?.id).filter((id: unknown): id is string => typeof id === 'string') : [];
}

export async function listActiveSocialAccounts(
  db: PlanDbClient,
  workspaceId: string,
  billingAccountId?: string | null
): Promise<{ count: number; accounts: ActiveSocialAccountRow[] }> {
  let q = db
    .from('social_accounts')
    .select('id, user_id, platform, platform_account_id, status, workspace_id', { count: 'exact' })
    .in('status', [...ACTIVE_SOCIAL_ACCOUNT_STATUSES]);
  if (billingAccountId) {
    const wsIds = await resolveWorkspaceIdsForBillingAccount(db, billingAccountId);
    if (wsIds.length === 0) return { count: 0, accounts: [] };
    q = q.in('workspace_id', wsIds);
  } else {
    q = q.eq('workspace_id', workspaceId);
  }
  const res = await q;
  if (res.error) throw res.error;
  const accounts = Array.isArray(res.data)
    ? (res.data as ActiveSocialAccountRow[]).filter((row) => isActiveSocialAccountStatus(row?.status))
    : [];
  const count = Array.isArray(res.data)
    ? accounts.length
    : typeof res.count === 'number'
      ? res.count
      : 0;
  return { count, accounts };
}

/**
 * Counts active (connected, expired, error) social accounts across all platforms in a workspace.
 */
export async function countActiveSocialAccounts(
  db: PlanDbClient,
  workspaceId: string,
  billingAccountId?: string | null
): Promise<number> {
  const { count } = await listActiveSocialAccounts(db, workspaceId, billingAccountId);
  return count;
}

/**
 * Computes which active social accounts are still publishable under the
 * billing account's current total and per-platform entitlements (D2/D13).
 * Keeps existing connections (ordered oldest-first) and returns the allowed
 * set so accounts exceeding a downgraded entitlement cannot publish.
 * Returns null when the data is unavailable (callers may proceed best-effort).
 */
export async function getBillingPublishableAccountIds(
  db: PlanDbClient,
  workspaceId: string
): Promise<Set<string> | null> {
  try {
    const wsRes = await db
      .from('workspaces')
      .select('id, billing_account_id, plan, plan_status, trial_ends_at, plan_expires_at, trial_used_plans')
      .eq('id', workspaceId)
      .maybeSingle();
    const ws = wsRes?.data as (RawWorkspacePlanRow & { billing_account_id?: string | null }) | null | undefined;
    if (!ws) return null;

    const billingAccountId = ws.billing_account_id ?? null;
    let planRow: RawWorkspacePlanRow = ws;
    if (billingAccountId) {
      const baRes = await db
        .from('billing_accounts')
        .select('id, plan, plan_status, trial_ends_at, plan_expires_at, trial_used_plans')
        .eq('id', billingAccountId)
        .maybeSingle();
      if (baRes?.data) planRow = baRes.data as RawWorkspacePlanRow;
    }
    const limits = getPlanDefinition(resolveWorkspacePlanFields(planRow).plan);

    let q = db
      .from('social_accounts')
      .select('id, platform, created_at')
      .in('status', [...ACTIVE_SOCIAL_ACCOUNT_STATUSES]);
    if (billingAccountId) {
      const wsIds = await resolveWorkspaceIdsForBillingAccount(db, billingAccountId);
      if (wsIds.length === 0) return new Set();
      q = q.in('workspace_id', wsIds);
    } else {
      q = q.eq('workspace_id', workspaceId);
    }
    const res = await q;
    if (res?.error || !Array.isArray(res?.data)) return null;

    const rows = (res.data as Array<{ id: string; platform?: string | null; created_at?: string | null }>)
      .filter((row) => typeof row?.id === 'string' && isActiveSocialAccountStatus((row as any)?.status))
      .sort((a, b) => {
        const at = a.created_at ? Date.parse(a.created_at) : 0;
        const bt = b.created_at ? Date.parse(b.created_at) : 0;
        return at - bt;
      });

    const allowed = new Set<string>();
    const perPlatform = new Map<string, number>();
    for (const row of rows) {
      if (allowed.size >= limits.maxSocialAccounts) break;
      const platform = String(row.platform ?? '');
      const used = perPlatform.get(platform) ?? 0;
      if (used >= limits.maxSocialAccountsPerPlatform) continue;
      perPlatform.set(platform, used + 1);
      allowed.add(row.id);
    }
    return allowed;
  } catch {
    return null;
  }
}

/**
 * Loads a workspace's effective plan and limits by workspace ID.
 */
export async function loadWorkspacePlanLimits(
  db: PlanDbClient,
  workspaceId: string,
  now: Date = new Date()
): Promise<
  | { ok: true; limits: PlanDefinition; plan: PlanId; billingAccountId: string | null }
  | { ok: false; status: 404 | 500; error: string }
> {
  const { data: ws, error } = await db
    .from('workspaces')
    .select('id, billing_account_id, plan, plan_status, trial_started_at, trial_ends_at, plan_expires_at, trial_used_plans')
    .eq('id', workspaceId)
    .maybeSingle();
  if (error) {
    return { ok: false, status: 500, error: MESSAGES_ID.INTERNAL_ERROR };
  }
  if (!ws) {
    return { ok: false, status: 404, error: 'Workspace tidak ditemukan.' };
  }

  const billingAccountId = (ws as any).billing_account_id ?? null;
  if (billingAccountId) {
    const { data: ba } = await db
      .from('billing_accounts')
      .select('id, plan, plan_status, trial_started_at, trial_ends_at, plan_expires_at, trial_used_plans')
      .eq('id', billingAccountId)
      .maybeSingle();
    if (ba) {
      const { plan } = resolveWorkspacePlanFields(ba as any, now);
      return { ok: true, limits: getPlanDefinition(plan), plan, billingAccountId };
    }
  }

  const { plan } = resolveWorkspacePlanFields(ws, now);
  return { ok: true, limits: getPlanDefinition(plan), plan, billingAccountId };
}

/**
 * Counts active members in a workspace and returns both the count and user IDs when rows are available.
 */
export async function countActiveWorkspaceMembers(
  db: PlanDbClient,
  workspaceId: string,
  billingAccountId?: string | null
): Promise<{ count: number; userIds: string[] }> {
  if (billingAccountId) {
    const wsIds = await resolveWorkspaceIdsForBillingAccount(db, billingAccountId);
    if (wsIds.length === 0) return { count: 0, userIds: [] };
    const res = await db
      .from('workspace_members')
      .select('user_id')
      .in('workspace_id', wsIds)
      .eq('status', 'active');
    if (res.error) throw res.error;
    const userIds = Array.isArray(res.data)
      ? Array.from(new Set(res.data.map((row: any) => row?.user_id).filter((id: unknown): id is string => typeof id === 'string'))) as string[]
      : [];
    return { count: userIds.length, userIds };
  }
  const res = await db
    .from('workspace_members')
    .select('user_id', { count: 'exact' })
    .eq('workspace_id', workspaceId)
    .eq('status', 'active');
  if (res.error) throw res.error;
  const userIds = Array.isArray(res.data)
    ? res.data.map((row: any) => row?.user_id).filter((id: unknown): id is string => typeof id === 'string')
    : [];
  return {
    count: countQueryResult(res),
    userIds,
  };
}

/**
 * Counts non-expired pending invitations in a workspace.
 */
export async function countPendingWorkspaceInvites(
  db: PlanDbClient,
  workspaceId: string,
  now: Date = new Date(),
  billingAccountId?: string | null,
  activeUserIds: string[] = []
): Promise<number> {
  if (billingAccountId) {
    const wsIds = await resolveWorkspaceIdsForBillingAccount(db, billingAccountId);
    if (wsIds.length === 0) return 0;
    const res = await db
      .from('workspace_invitations')
      .select('id, email, status, expires_at')
      .in('workspace_id', wsIds)
      .eq('status', 'pending');
    if (res.error) throw res.error;
    const nowMs = now.getTime();
    const rows = Array.isArray(res.data) ? res.data : [];
    // Exclude invites for emails that already belong to active members in billing account.
    let activeEmails = new Set<string>();
    if (activeUserIds.length > 0) {
      const prof = await db.from('profiles').select('id, email').in('id', activeUserIds);
      if (!prof.error && Array.isArray(prof.data)) {
        activeEmails = new Set(prof.data.map((p: any) => String(p.email ?? '').toLowerCase()).filter(Boolean));
      }
    }
    const pendingEmails = new Set<string>();
    for (const row of rows as any[]) {
      const statusOk = (row?.status === undefined || row?.status === 'pending');
      const notExpired = (!row?.expires_at || Date.parse(row.expires_at) > nowMs);
      const email = String(row?.email ?? '').toLowerCase();
      if (!statusOk || !notExpired || !email) continue;
      if (activeEmails.has(email)) continue;
      pendingEmails.add(email);
    }
    return pendingEmails.size;
  }

  const res = await db
    .from('workspace_invitations')
    .select('id, status, expires_at', { count: 'exact' })
    .eq('workspace_id', workspaceId)
    .eq('status', 'pending');
  if (res.error) throw res.error;
  const nowMs = now.getTime();
  return countQueryResult(
    res,
    (row) =>
      (row?.status === undefined || row?.status === 'pending') &&
      (!row?.expires_at || Date.parse(row.expires_at) > nowMs)
  );
}

/**
 * Counts occupied team seats in a workspace (active members + non-expired pending invitations).
 */
export async function countWorkspaceSeats(
  db: PlanDbClient,
  workspaceId: string,
  now: Date = new Date(),
  billingAccountId?: string | null
): Promise<{ activeMembers: number; pendingInvites: number; total: number; activeUserIds: string[] }> {
  const members = await countActiveWorkspaceMembers(db, workspaceId, billingAccountId);
  const pendingInvites = await countPendingWorkspaceInvites(db, workspaceId, now, billingAccountId, members.userIds);
  return {
    activeMembers: members.count,
    pendingInvites,
    total: members.count + pendingInvites,
    activeUserIds: members.userIds,
  };
}

/**
 * Counts non-revoked, non-expired workspace agent API keys.
 */
export async function countActiveApiKeys(
  db: PlanDbClient,
  workspaceId: string,
  now: Date = new Date(),
  billingAccountId?: string | null
): Promise<number> {
  let q = db
    .from('workspace_agent_tokens')
    .select('id, expires_at, revoked_at, workspace_id', { count: 'exact' })
    .is('revoked_at', null);
  if (billingAccountId) {
    const wsIds = await resolveWorkspaceIdsForBillingAccount(db, billingAccountId);
    if (wsIds.length === 0) return 0;
    q = q.in('workspace_id', wsIds);
  } else {
    q = q.eq('workspace_id', workspaceId);
  }
  const res = await q;
  if (res.error) throw res.error;
  const nowMs = now.getTime();
  return countQueryResult(
    res,
    (row) => !row?.revoked_at && (!row?.expires_at || Date.parse(row.expires_at) > nowMs)
  );
}

export async function countActiveScheduledPublications(
  db: PlanDbClient,
  workspaceId: string,
  billingAccountId?: string | null
): Promise<number> {
  // Active scheduled publications = pending/processing targets whose post is scheduled/processing.
  let q = db
    .from('post_targets')
    .select('id, status, posts!inner(id, status), workspaces!inner(billing_account_id)', { count: 'exact' })
    .in('status', ['pending', 'processing'])
    .in('posts.status', ['scheduled', 'processing']);
  if (billingAccountId) {
    q = q.eq('workspaces.billing_account_id', billingAccountId);
  } else {
    q = q.eq('workspace_id', workspaceId);
  }
  const res = await q;
  if (res.error) {
    // Fallback for mock clients without join support.
    if (billingAccountId) {
      // Try to resolve workspace IDs for billing account.
      const wsRes = await db.from('workspaces').select('id').eq('billing_account_id', billingAccountId);
      const wsIds = Array.isArray(wsRes.data) ? wsRes.data.map((r: any) => r.id).filter(Boolean) : [];
      if (wsIds.length === 0) return 0;
      const fallback = await db
        .from('post_targets')
        .select('id, status', { count: 'exact' })
        .in('workspace_id', wsIds)
        .in('status', ['pending', 'processing']);
      if (fallback.error) throw fallback.error;
      return countQueryResult(fallback);
    }
    const fallback = await db
      .from('post_targets')
      .select('id, status', { count: 'exact' })
      .eq('workspace_id', workspaceId)
      .in('status', ['pending', 'processing']);
    if (fallback.error) throw fallback.error;
    return countQueryResult(fallback);
  }
  return countQueryResult(res);
}

export async function countPublicationsThisMonth(
  db: PlanDbClient,
  workspaceId: string,
  now: Date = new Date(),
  billingAccountId?: string | null,
  timezone?: string | null
): Promise<number> {
  const { monthStart, monthEnd } = getMonthWindowInTimezone(now, timezone);
  // Count only publication targets attached to posts that are actually scheduled/publishing/published/failed.
  // Excludes draft/pending_approval targets so draft work does not consume monthly publication quota.
  let q = db
    .from('post_targets')
    .select('id, created_at, posts!inner(id, status), workspaces!inner(billing_account_id)', { count: 'exact' })
    .gte('created_at', monthStart)
    .lt('created_at', monthEnd)
    .in('status', ['pending', 'processing', 'published'])
    .in('posts.status', ['scheduled', 'processing', 'published', 'partial_failed', 'failed']);
  if (billingAccountId) {
    q = q.eq('workspaces.billing_account_id', billingAccountId);
  } else {
    q = q.eq('workspace_id', workspaceId);
  }
  const res = await q;
  if (res.error) {
    if (billingAccountId) {
      const wsRes = await db.from('workspaces').select('id').eq('billing_account_id', billingAccountId);
      const wsIds = Array.isArray(wsRes.data) ? wsRes.data.map((r: any) => r.id).filter(Boolean) : [];
      if (wsIds.length === 0) return 0;
      const fallback = await db
        .from('post_targets')
        .select('id, created_at', { count: 'exact' })
        .in('workspace_id', wsIds)
        .gte('created_at', monthStart)
        .lt('created_at', monthEnd)
        .in('status', ['pending', 'processing', 'published']);
      if (fallback.error) throw fallback.error;
      return countQueryResult(fallback);
    }
    const fallback = await db
      .from('post_targets')
      .select('id, created_at', { count: 'exact' })
      .eq('workspace_id', workspaceId)
      .gte('created_at', monthStart)
      .lt('created_at', monthEnd)
      .in('status', ['pending', 'processing', 'published']);
    if (fallback.error) throw fallback.error;
    return countQueryResult(fallback);
  }
  return countQueryResult(res);
}

export async function reservePublicationQuotaSlots(
  db: PlanDbClient,
  params: {
    workspaceId: string;
    planId: PlanId;
    publicationCount: number;
    now?: Date;
    billingAccountId?: string | null;
    reservationKeyPrefix: string;
    timezone?: string | null;
  }
): Promise<{ ok: true; reserved: Array<{ kind: 'monthly_publications' | 'active_scheduled_publications'; key: string }> } | { ok: false; status: 429 | 500; message: string; code?: 'QUOTA_EXCEEDED' }> {
  const plan = getPlanDefinition(params.planId);
  const amount = Math.max(0, Math.floor(params.publicationCount));
  if (amount === 0) return { ok: true, reserved: [] };
  const now = params.now ?? new Date();
  const reserved: Array<{ kind: 'monthly_publications' | 'active_scheduled_publications'; key: string }> = [];

  if (params.billingAccountId && typeof db?.rpc === 'function') {
    if (plan.maxActiveScheduledPublications !== null) {
      const key = `${params.reservationKeyPrefix}:active_scheduled`;
      try {
        const res = await db.rpc('reserve_billing_quota_slots', {
          p_billing_account_id: params.billingAccountId,
          p_quota_kind: 'active_scheduled_publications',
          p_period_key: 'active',
          p_limit: plan.maxActiveScheduledPublications,
          p_amount: amount,
          p_reservation_key: key,
          p_count_mode: 'reserved',
        });
        if (res?.error) throw res.error;
        const row = Array.isArray(res?.data) ? res.data[0] : res?.data;
        if (!row) throw new Error('empty quota reserve result');
        if (row.allowed === false) {
          for (const r of reserved) await db.rpc('release_billing_quota_slots', { p_reservation_key: r.key }).catch(() => {});
          return { ok: false, status: 429, message: MESSAGES_ID.QUOTA_SCHEDULED_ACTIVE_EXCEEDED, code: 'QUOTA_EXCEEDED' };
        }
        reserved.push({ kind: 'active_scheduled_publications', key });
      } catch (error) {
        console.error('reservePublicationQuotaSlots active-scheduled failed:', error);
        for (const r of reserved) await db.rpc('release_billing_quota_slots', { p_reservation_key: r.key }).catch(() => {});
        return { ok: false, status: 500, message: MESSAGES_ID.INTERNAL_ERROR };
      }
    }

    if (plan.maxPublicationsPerMonth !== null) {
      const { monthKey } = getMonthWindowInTimezone(now, params.timezone);
      const key = `${params.reservationKeyPrefix}:monthly:${monthKey}`;
      try {
        const res = await db.rpc('reserve_billing_quota_slots', {
          p_billing_account_id: params.billingAccountId,
          p_quota_kind: 'monthly_publications',
          p_period_key: monthKey,
          p_limit: plan.maxPublicationsPerMonth,
          p_amount: amount,
          p_reservation_key: key,
          p_count_mode: 'consumed_or_reserved',
        });
        if (res?.error) throw res.error;
        const row = Array.isArray(res?.data) ? res.data[0] : res?.data;
        if (!row) throw new Error('empty quota reserve result');
        if (row.allowed === false) {
          for (const r of reserved) await db.rpc('release_billing_quota_slots', { p_reservation_key: r.key }).catch(() => {});
          return { ok: false, status: 429, message: MESSAGES_ID.QUOTA_POSTS_MONTHLY_EXCEEDED, code: 'QUOTA_EXCEEDED' };
        }
        reserved.push({ kind: 'monthly_publications', key });
      } catch (error) {
        console.error('reservePublicationQuotaSlots monthly failed:', error);
        for (const r of reserved) await db.rpc('release_billing_quota_slots', { p_reservation_key: r.key }).catch(() => {});
        return { ok: false, status: 500, message: MESSAGES_ID.INTERNAL_ERROR };
      }
    }

    return { ok: true, reserved };
  }

  // Fallback: legacy atomic check (no durable reservation idempotency).
  const check = await checkPublicationScheduleQuotas(db, params);
  if (!check.ok) return check;
  return { ok: true, reserved: [] };
}

export async function releasePublicationQuotaSlots(
  db: PlanDbClient,
  reservationKeys: Array<string | { key: string }>
): Promise<void> {
  if (typeof db?.rpc !== 'function') return;
  for (const item of reservationKeys) {
    const key = typeof item === 'string' ? item : item.key;
    if (!key) continue;
    try {
      await db.rpc('release_billing_quota_slots', { p_reservation_key: key });
    } catch (error) {
      console.error('releasePublicationQuotaSlots failed:', error);
    }
  }
}

export async function checkPublicationScheduleQuotas(
  db: PlanDbClient,
  params: {
    workspaceId: string;
    planId: PlanId;
    publicationCount: number;
    now?: Date;
    billingAccountId?: string | null;
    timezone?: string | null;
  }
): Promise<{ ok: true } | { ok: false; status: 429 | 500; message: string; code?: 'QUOTA_EXCEEDED' }> {
  const plan = getPlanDefinition(params.planId);
  const amount = Math.max(0, Math.floor(params.publicationCount));
  if (amount === 0) return { ok: true };
  const now = params.now ?? new Date();

  // Prefer atomic billing-account RPC (shared quota, advisory-locked count).
  if (params.billingAccountId && typeof db?.rpc === 'function') {
    if (plan.maxActiveScheduledPublications !== null) {
      try {
        const res = await db.rpc('check_billing_publication_quota', {
          p_billing_account_id: params.billingAccountId,
          p_quota_kind: 'active_scheduled_publications',
          p_limit: plan.maxActiveScheduledPublications,
          p_amount: amount,
          p_month_start: null,
          p_month_end: null,
        });
        if (res?.error) throw res.error;
        const row = Array.isArray(res?.data) ? res.data[0] : res?.data;
        if (row && row.allowed === false) {
          return { ok: false, status: 429, message: MESSAGES_ID.QUOTA_SCHEDULED_ACTIVE_EXCEEDED, code: 'QUOTA_EXCEEDED' };
        }
        if (!row) throw new Error('empty quota check result');
      } catch (error) {
        console.error('checkPublicationScheduleQuotas active-scheduled atomic check failed:', error);
        return { ok: false, status: 500, message: MESSAGES_ID.INTERNAL_ERROR };
      }
    }

    if (plan.maxPublicationsPerMonth !== null) {
      try {
        const { monthKey, monthStart, monthEnd } = getMonthWindowInTimezone(now, params.timezone);
        const res = await db.rpc('check_billing_publication_quota', {
          p_billing_account_id: params.billingAccountId,
          p_quota_kind: 'monthly_publications',
          p_limit: plan.maxPublicationsPerMonth,
          p_amount: amount,
          p_month_start: monthStart,
          p_month_end: monthEnd,
          p_period_key: monthKey,
        });
        if (res?.error) throw res.error;
        const row = Array.isArray(res?.data) ? res.data[0] : res?.data;
        if (row && row.allowed === false) {
          return { ok: false, status: 429, message: MESSAGES_ID.QUOTA_POSTS_MONTHLY_EXCEEDED, code: 'QUOTA_EXCEEDED' };
        }
        if (!row) throw new Error('empty quota check result');
      } catch (error) {
        console.error('checkPublicationScheduleQuotas monthly atomic check failed:', error);
        return { ok: false, status: 500, message: MESSAGES_ID.INTERNAL_ERROR };
      }
    }

    return { ok: true };
  }

  // Legacy workspace-scoped count-based checks (fallback).
  if (plan.maxActiveScheduledPublications !== null) {
    try {
      const activeScheduled = await countActiveScheduledPublications(db, params.workspaceId);
      if (activeScheduled + amount > plan.maxActiveScheduledPublications) {
        return { ok: false, status: 429, message: MESSAGES_ID.QUOTA_SCHEDULED_ACTIVE_EXCEEDED, code: 'QUOTA_EXCEEDED' };
      }
    } catch (error) {
      console.error('checkPublicationScheduleQuotas active-scheduled check failed:', error);
      return { ok: false, status: 500, message: MESSAGES_ID.INTERNAL_ERROR };
    }
  }

  if (plan.maxPublicationsPerMonth !== null) {
    try {
      const monthlyPublications = await countPublicationsThisMonth(db, params.workspaceId, now);
      if (monthlyPublications + amount > plan.maxPublicationsPerMonth) {
        return { ok: false, status: 429, message: MESSAGES_ID.QUOTA_POSTS_MONTHLY_EXCEEDED, code: 'QUOTA_EXCEEDED' };
      }
    } catch (error) {
      console.error('checkPublicationScheduleQuotas monthly check failed:', error);
      return { ok: false, status: 500, message: MESSAGES_ID.INTERNAL_ERROR };
    }
  }

  return { ok: true };
}

export async function countOwnedWorkspaces(db: PlanDbClient, ownerUserId: string): Promise<number> {
  const res = await db
    .from('workspaces')
    .select('id', { count: 'exact' })
    .eq('owner_user_id', ownerUserId);
  if (res.error) throw res.error;
  if (typeof res.count === 'number') return res.count;
  if (Array.isArray(res.data)) return res.data.length;
  return res.data ? 1 : 0;
}

export async function getStorageBytesUsed(db: PlanDbClient, workspaceId: string, billingAccountId?: string | null): Promise<number> {
  // Best-effort sum based on stored media sizes; excludes deleted rows.
  let q = db
    .from('media_assets')
    .select('size_bytes, status, workspace_id')
    .neq('status', 'deleted');
  if (billingAccountId) {
    const wsIds = await resolveWorkspaceIdsForBillingAccount(db, billingAccountId);
    if (wsIds.length === 0) return 0;
    q = q.in('workspace_id', wsIds);
  } else {
    q = q.eq('workspace_id', workspaceId);
  }
  const res = await q;
  if (res.error) throw res.error;
  const rows = Array.isArray(res.data) ? res.data : [];
  let total = 0;
  for (const row of rows as any[]) {
    const n = Number(row?.size_bytes ?? 0);
    if (Number.isFinite(n) && n > 0) total += n;
  }
  return total;
}

export async function getAiCreditsUsedThisMonth(
  db: PlanDbClient,
  workspaceId: string,
  now: Date = new Date(),
  timezone?: string | null
): Promise<number> {
  const { monthKey } = getMonthWindowInTimezone(now, timezone);
  try {
    const wsRes = await db
      .from('workspaces')
      .select('id, billing_account_id')
      .eq('id', workspaceId)
      .maybeSingle();
    const billingAccountId = (wsRes?.data as any)?.billing_account_id ?? null;
    if (!billingAccountId) return 0;
    const usedRes = await db
      .from('billing_ai_credit_reservations')
      .select('amount, status')
      .eq('billing_account_id', billingAccountId)
      .eq('period_key', monthKey)
      .eq('status', 'consumed');
    if (usedRes?.error || !Array.isArray(usedRes?.data)) return 0;
    return usedRes.data.reduce((sum: number, row: any) => sum + Number(row?.amount ?? 0), 0);
  } catch {
    return 0;
  }
}

export interface AiCreditReservation {
  reservationKey: string;
  billingAccountId: string;
  periodKey: string;
}

/**
 * Atomically reserves one monthly AI credit for the billing account before a
 * provider call (D9). Shared across workspaces; unused credits do not roll over.
 */
export async function reserveAiCredit(
  db: PlanDbClient,
  params: {
    billingAccountId: string | null | undefined;
    planId: PlanId;
    idempotencyKey?: string | null;
    now?: Date;
    timezone?: string | null;
  }
): Promise<{ ok: true; reservation: AiCreditReservation | null } | { ok: false; status: 429 | 500; message: string }> {
  if (!params.billingAccountId) {
    // Legacy workspace without a billing account (pre-0024) cannot be metered
    // safely; permit the call but record no usage until it is linked.
    return { ok: true, reservation: null };
  }
  const plan = getPlanDefinition(params.planId);
  const { monthKey } = getMonthWindowInTimezone(params.now ?? new Date(), params.timezone);
  const reservationKey = params.idempotencyKey?.trim()
    ? `ai:${params.billingAccountId}:${monthKey}:${params.idempotencyKey.trim()}`
    : `ai:${params.billingAccountId}:${monthKey}:${crypto.randomUUID()}`;

  if (typeof db?.rpc !== 'function') {
    return { ok: true, reservation: null };
  }

  try {
    const res = await db.rpc('reserve_billing_ai_credits', {
      p_billing_account_id: params.billingAccountId,
      p_period_key: monthKey,
      p_limit: plan.maxAiCreditsPerMonth,
      p_amount: 1,
      p_reservation_key: reservationKey,
    });
    if (res?.error) throw res.error;
    const row = Array.isArray(res?.data) ? res.data[0] : res?.data;
    if (!row) throw new Error('empty ai credit reservation result');
    if (row.allowed === false) {
      return { ok: false, status: 429, message: MESSAGES_ID.QUOTA_AI_CREDITS_EXCEEDED };
    }
    return { ok: true, reservation: { reservationKey, billingAccountId: params.billingAccountId, periodKey: monthKey } };
  } catch (error) {
    console.error('reserveAiCredit failed:', error);
    return { ok: false, status: 500, message: MESSAGES_ID.INTERNAL_ERROR };
  }
}

/** Finalizes an AI credit reservation as consumed (success) or released (failure). */
export async function finalizeAiCredit(
  db: PlanDbClient,
  reservation: AiCreditReservation | null,
  outcome: 'consumed' | 'released'
): Promise<void> {
  if (!reservation || typeof db?.rpc !== 'function') return;
  try {
    await db.rpc('finalize_billing_ai_credits', {
      p_reservation_key: reservation.reservationKey,
      p_outcome: outcome,
    });
  } catch (error) {
    console.error('finalizeAiCredit failed:', error);
  }
}

/**
 * Fetches current plan status, limits, and resource usage for a workspace.
 */
export async function getWorkspaceUsageSummary(
  db: PlanDbClient,
  workspaceId: string,
  ownerTimezone?: string | null,
  now: Date = new Date()
): Promise<WorkspaceUsageSummary> {
  const { data: ws, error: wsError } = await db
    .from('workspaces')
    .select(
      'id, name, owner_user_id, billing_account_id, plan, plan_status, trial_started_at, trial_ends_at, plan_expires_at, trial_used_plans'
    )
    .eq('id', workspaceId)
    .maybeSingle();

  if (wsError) throw wsError;
  if (!ws) throw new WorkspaceNotFoundError();

  const wsRow = ws as RawWorkspacePlanRow & { id: string; owner_user_id?: string | null; billing_account_id?: string | null };
  const billingAccountId = (wsRow as any).billing_account_id ?? null;
  let ownerProfile: { timezone?: string | null; trial_used_plans?: unknown } | null = null;
  let billingAccountRow: (RawWorkspacePlanRow & { id?: string; owner_user_id?: string | null }) | null = null;

  if (billingAccountId) {
    const { data: ba } = await db
      .from('billing_accounts')
      .select('id, owner_user_id, plan, plan_status, trial_started_at, trial_ends_at, plan_expires_at, trial_used_plans')
      .eq('id', billingAccountId)
      .maybeSingle();
    billingAccountRow = (ba as any) ?? null;
  }

  if (wsRow.owner_user_id) {
    const { data: profileData, error: profileError } = await db
      .from('profiles')
      .select('id, timezone, trial_used_plans')
      .eq('id', wsRow.owner_user_id)
      .maybeSingle();
    if (profileError) throw profileError;
    ownerProfile = (profileData as any) ?? null;
  }

  const effectiveTimezone = resolveSafeTimezone(ownerTimezone ?? ownerProfile?.timezone ?? DEFAULT_TIMEZONE);
  const quotaTimezone = await resolveBillingQuotaTimezone(db, billingAccountId, effectiveTimezone);
  const todayDate = formatDateInTimezone(now, quotaTimezone);
  const { monthKey: quotaMonthKey } = getMonthWindowInTimezone(now, quotaTimezone);
  const { monthKey: apiMonthKey, monthStart: apiMonthStart } = getUtcMonthWindow(now);

  // Shared quota scope: billing account when available.
  const quotaWorkspaceIds = billingAccountId ? await resolveWorkspaceIdsForBillingAccount(db, billingAccountId) : [workspaceId];

  const [seats, socialAccounts, dailyRes, apiKeys, workspacesOwned, publicationsThisMonth, activeScheduledPublications, storageBytesUsed, aiCreditsUsedThisMonth] = await Promise.all([
    countWorkspaceSeats(db, workspaceId, now, billingAccountId),
    listActiveSocialAccounts(db, workspaceId, billingAccountId).then((r) => ({ count: r.count, accounts: r.accounts })),
    billingAccountId
      ? db
          .from('billing_daily_publication_usage')
          .select('publication_count')
          .eq('billing_account_id', billingAccountId)
          .eq('usage_date', todayDate)
          .maybeSingle()
      : db
          .from('workspace_daily_post_usage')
          .select('post_count')
          .eq('workspace_id', workspaceId)
          .eq('usage_date', todayDate)
          .maybeSingle(),
    countActiveApiKeys(db, workspaceId, now, billingAccountId),
    wsRow.owner_user_id ? countOwnedWorkspaces(db, wsRow.owner_user_id) : Promise.resolve(1),
    countPublicationsThisMonth(db, workspaceId, now, billingAccountId, quotaTimezone).catch(() => 0),
    countActiveScheduledPublications(db, workspaceId, billingAccountId).catch(() => 0),
    getStorageBytesUsed(db, workspaceId, billingAccountId).catch(() => 0),
    getAiCreditsUsedThisMonth(db, workspaceId, now, quotaTimezone).catch(() => 0),
  ]);

  if (dailyRes.error) throw dailyRes.error;

  const users = seats.total;
  const postsToday = Number((dailyRes.data as any)?.publication_count ?? (dailyRes.data as any)?.post_count ?? 0);

  // API monthly requests: sum across billing-account workspaces (legacy keys) and/or billing key.
  let apiRequestsThisMonth = 0;
  if (billingAccountId) {
    const billingRateKey = `billing:${billingAccountId}:month:${apiMonthKey}`;
    const billingRes = await db
      .from('api_rate_limits')
      .select('request_count')
      .eq('rate_key', billingRateKey)
      .eq('window_start', apiMonthStart)
      .maybeSingle();
    if (!billingRes.error) {
      apiRequestsThisMonth = Number((billingRes.data as any)?.request_count ?? 0);
    }
    // Add legacy per-workspace counters for in-flight month compatibility (best effort).
    if (quotaWorkspaceIds.length > 0) {
      const keys = quotaWorkspaceIds.map((id) => `ws:${id}:month:${apiMonthKey}`);
      const legacyRes = await db
        .from('api_rate_limits')
        .select('rate_key, request_count')
        .in('rate_key', keys)
        .eq('window_start', apiMonthStart);
      if (!legacyRes.error && Array.isArray(legacyRes.data)) {
        apiRequestsThisMonth += legacyRes.data.reduce((sum: number, row: any) => sum + Number(row?.request_count ?? 0), 0);
      }
    }
  } else {
    const rateKey = `ws:${workspaceId}:month:${apiMonthKey}`;
    const monthlyRes = await db
      .from('api_rate_limits')
      .select('request_count')
      .eq('rate_key', rateKey)
      .eq('window_start', apiMonthStart)
      .maybeSingle();
    if (monthlyRes.error) throw monthlyRes.error;
    apiRequestsThisMonth = Number((monthlyRes.data as any)?.request_count ?? 0);
  }

  const planSource = (billingAccountRow ?? wsRow) as RawWorkspacePlanRow;
  const effective = resolveEffectivePlan(planSource, now);
  const planFields = resolveWorkspacePlanFields(planSource, now);
  const limits = getPlanDefinition(planFields.plan);
  const apiRequestsLimit = computeMonthlyApiLimit(planFields.plan, socialAccounts.count);

  const socialAccountsPerPlatform: Record<string, number> = {};
  for (const account of socialAccounts.accounts) {
    const platform = String((account as any).platform ?? '');
    if (!platform) continue;
    socialAccountsPerPlatform[platform] = (socialAccountsPerPlatform[platform] ?? 0) + 1;
  }

  const trialUsedPlans = Array.from(
    new Set([
      ...planFields.trialUsedPlans,
      ...normalizeTrialUsedPlans((billingAccountRow as any)?.trial_used_plans),
      ...normalizeTrialUsedPlans(ownerProfile?.trial_used_plans),
    ])
  );

  return {
    workspaceId,
    plan: planFields.plan,
    rawPlan: planFields.rawPlan,
    planStatus: planFields.planStatus,
    isExpired: effective.isExpired,
    trialStartedAt: (billingAccountRow as any)?.trial_started_at ?? wsRow.trial_started_at ?? null,
    trialEndsAt: planFields.trialEndsAt,
    planExpiresAt: planFields.planExpiresAt,
    trialUsedPlans,
    limits,
    usage: {
      users,
      socialAccounts: socialAccounts.count,
      socialAccountsPerPlatform,
      workspaces: workspacesOwned,
      postsToday,
      postsTodayDate: todayDate,
      publicationsThisMonth,
      activeScheduledPublications,
      timezone: quotaTimezone,
      apiKeys,
      aiCreditsUsedThisMonth,
      storageBytesUsed,
      apiRequestsThisMonth,
      apiRequestsLimit,
      month: quotaMonthKey,
    },
  };
}
