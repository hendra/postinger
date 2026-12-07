import {
  DEFAULT_TIMEZONE,
  MESSAGES_ID,
  computeMonthlyApiLimit,
  getPlanDefinition,
  resolveEffectivePlan,
  type PlanDefinition,
  type PlanId,
  type PlanStatus,
} from '@postinger/shared';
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
    postsToday: number;
    postsTodayDate: string;
    timezone: string;
    apiKeys: number;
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
  return value === 'free' || value === 'standard' || value === 'pro';
}

export function normalizeTrialUsedPlans(raw: unknown): PlanId[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<PlanId>();
  for (const item of raw) {
    if (isPlanId(item)) seen.add(item);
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
  const rawPlan: PlanId = isPlanId(row?.plan) ? row.plan : 'free';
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
  return workspace?.plan && isPlanId(workspace.plan) ? workspace.plan : 'free';
}

export function buildWorkspacePlanSummary(workspace: WorkspaceContext): WorkspacePlanSummary {
  const id = getWorkspacePlan(workspace);
  return {
    id,
    rawPlan: workspace.rawPlan && isPlanId(workspace.rawPlan) ? workspace.rawPlan : id,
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
 * Atomically reserves 1 daily post slot for a workspace/date on plans with a daily cap
 * (`maxPostsPerDay !== null`). Bypasses reservation on unlimited plans (Standard/Pro).
 */
export async function reserveDailyPostSlot(
  db: PlanDbClient,
  params: {
    workspaceId: string;
    planId: PlanId;
    usageDate: string;
  }
): Promise<{ ok: true } | { ok: false; status: 429 | 500; message: string }> {
  const limit = getPlanDefinition(params.planId).maxPostsPerDay;
  if (limit === null) {
    return { ok: true };
  }

  if (typeof db?.rpc !== 'function') {
    return { ok: true };
  }

  const rpcResult = await db.rpc('reserve_workspace_daily_post', {
    p_workspace_id: params.workspaceId,
    p_usage_date: params.usageDate,
    p_limit: limit,
  });

  if (!rpcResult) {
    return { ok: true };
  }

  const { data, error } = rpcResult;
  if (error) {
    return { ok: false, status: 500, message: MESSAGES_ID.INTERNAL_ERROR };
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (row && row.allowed === false) {
    return {
      ok: false,
      status: 429,
      message: MESSAGES_ID.QUOTA_POSTS_DAILY_EXCEEDED,
    };
  }

  return { ok: true };
}

/**
 * Releases 1 previously reserved daily post slot for a workspace/date.
 */
export async function releaseDailyPostSlot(
  db: PlanDbClient,
  params: {
    workspaceId: string;
    usageDate: string;
  }
): Promise<void> {
  if (typeof db?.rpc !== 'function') {
    return;
  }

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
): Promise<{ planId: PlanId; timezone: string }> {
  const hasExplicitPlan = options?.planId !== undefined && isPlanId(options.planId);
  const hasExplicitTimezone = Boolean(options?.timezone?.trim());

  if (hasExplicitPlan && hasExplicitTimezone) {
    return {
      planId: options!.planId!,
      timezone: resolveSafeTimezone(options!.timezone),
    };
  }

  let planId: PlanId = hasExplicitPlan ? options!.planId! : 'free';
  let ownerUserId: string | null = null;

  if (typeof db?.from === 'function') {
    try {
      const wsRes = await db
        .from('workspaces')
        .select('id, owner_user_id, plan, plan_status, trial_started_at, trial_ends_at, plan_expires_at, trial_used_plans')
        .eq('id', workspaceId)
        .maybeSingle();
      const ws = wsRes?.data as (RawWorkspacePlanRow & { owner_user_id?: string | null }) | null | undefined;
      if (ws) {
        if (!hasExplicitPlan) {
          planId = resolveWorkspacePlanFields(ws, options?.now ?? new Date()).plan;
        }
        ownerUserId = typeof ws.owner_user_id === 'string' ? ws.owner_user_id : null;
      }
    } catch {
      // Fall back gracefully when test mocks do not stub workspaces.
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

  return { planId, timezone };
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
export async function listActiveSocialAccounts(
  db: PlanDbClient,
  workspaceId: string
): Promise<{ count: number; accounts: ActiveSocialAccountRow[] }> {
  const res = await db
    .from('social_accounts')
    .select('id, user_id, platform, platform_account_id, status', { count: 'exact' })
    .eq('workspace_id', workspaceId)
    .in('status', [...ACTIVE_SOCIAL_ACCOUNT_STATUSES]);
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
  workspaceId: string
): Promise<number> {
  const { count } = await listActiveSocialAccounts(db, workspaceId);
  return count;
}

/**
 * Loads a workspace's effective plan and limits by workspace ID.
 */
export async function loadWorkspacePlanLimits(
  db: PlanDbClient,
  workspaceId: string,
  now: Date = new Date()
): Promise<
  | { ok: true; limits: PlanDefinition; plan: PlanId }
  | { ok: false; status: 404 | 500; error: string }
> {
  const { data: ws, error } = await db
    .from('workspaces')
    .select('id, plan, plan_status, trial_started_at, trial_ends_at, plan_expires_at, trial_used_plans')
    .eq('id', workspaceId)
    .maybeSingle();
  if (error) {
    return { ok: false, status: 500, error: MESSAGES_ID.INTERNAL_ERROR };
  }
  if (!ws) {
    return { ok: false, status: 404, error: 'Workspace tidak ditemukan.' };
  }
  const { plan } = resolveWorkspacePlanFields(ws, now);
  return { ok: true, limits: getPlanDefinition(plan), plan };
}

/**
 * Counts active members in a workspace and returns both the count and user IDs when rows are available.
 */
export async function countActiveWorkspaceMembers(
  db: PlanDbClient,
  workspaceId: string
): Promise<{ count: number; userIds: string[] }> {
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
  now: Date = new Date()
): Promise<number> {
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
  now: Date = new Date()
): Promise<{ activeMembers: number; pendingInvites: number; total: number; activeUserIds: string[] }> {
  const [members, pendingInvites] = await Promise.all([
    countActiveWorkspaceMembers(db, workspaceId),
    countPendingWorkspaceInvites(db, workspaceId, now),
  ]);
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
  now: Date = new Date()
): Promise<number> {
  const res = await db
    .from('workspace_agent_tokens')
    .select('id, expires_at, revoked_at', { count: 'exact' })
    .eq('workspace_id', workspaceId)
    .is('revoked_at', null);
  if (res.error) throw res.error;
  const nowMs = now.getTime();
  return countQueryResult(
    res,
    (row) => !row?.revoked_at && (!row?.expires_at || Date.parse(row.expires_at) > nowMs)
  );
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
      'id, name, owner_user_id, plan, plan_status, trial_started_at, trial_ends_at, plan_expires_at, trial_used_plans'
    )
    .eq('id', workspaceId)
    .maybeSingle();

  if (wsError) throw wsError;
  if (!ws) throw new WorkspaceNotFoundError();

  const wsRow = ws as RawWorkspacePlanRow & { id: string; owner_user_id?: string | null };
  let ownerProfile: { timezone?: string | null; trial_used_plans?: unknown } | null = null;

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
  const todayDate = formatDateInTimezone(now, effectiveTimezone);
  const { monthKey, monthStart } = getUtcMonthWindow(now);
  const rateKey = `ws:${workspaceId}:month:${monthKey}`;

  const [seats, socialAccounts, dailyRes, apiKeys, monthlyRes] = await Promise.all([
    countWorkspaceSeats(db, workspaceId, now),
    countActiveSocialAccounts(db, workspaceId),
    db
      .from('workspace_daily_post_usage')
      .select('post_count')
      .eq('workspace_id', workspaceId)
      .eq('usage_date', todayDate)
      .maybeSingle(),
    countActiveApiKeys(db, workspaceId, now),
    db
      .from('api_rate_limits')
      .select('request_count')
      .eq('rate_key', rateKey)
      .eq('window_start', monthStart)
      .maybeSingle(),
  ]);

  if (dailyRes.error) throw dailyRes.error;
  if (monthlyRes.error) throw monthlyRes.error;

  const users = seats.total;

  const postsToday = Number((dailyRes.data as any)?.post_count ?? 0);

  const apiRequestsThisMonth = Number((monthlyRes.data as any)?.request_count ?? 0);

  const effective = resolveEffectivePlan(wsRow, now);
  const planFields = resolveWorkspacePlanFields(wsRow, now);
  const limits = getPlanDefinition(planFields.plan);
  const apiRequestsLimit = computeMonthlyApiLimit(planFields.plan, socialAccounts);

  const trialUsedPlans = Array.from(
    new Set([
      ...planFields.trialUsedPlans,
      ...normalizeTrialUsedPlans(ownerProfile?.trial_used_plans),
    ])
  );

  return {
    workspaceId,
    plan: planFields.plan,
    rawPlan: planFields.rawPlan,
    planStatus: planFields.planStatus,
    isExpired: effective.isExpired,
    trialStartedAt: wsRow.trial_started_at ?? null,
    trialEndsAt: planFields.trialEndsAt,
    planExpiresAt: planFields.planExpiresAt,
    trialUsedPlans,
    limits,
    usage: {
      users,
      socialAccounts,
      postsToday,
      postsTodayDate: todayDate,
      timezone: effectiveTimezone,
      apiKeys,
      apiRequestsThisMonth,
      apiRequestsLimit,
      month: monthKey,
    },
  };
}
