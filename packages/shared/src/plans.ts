export const PLAN_IDS = ['free', 'standard', 'pro'] as const;

export type PlanId = (typeof PLAN_IDS)[number];

export const PLAN_STATUSES = ['active', 'trialing', 'expired'] as const;

export type PlanStatus = (typeof PLAN_STATUSES)[number];

export interface PlanDefinition {
  id: PlanId;
  name: string;
  priceIdr: number;
  trialDays: number;
  maxUsers: number;
  maxSocialAccounts: number;
  maxPostsPerDay: number | null;
  analyticsEnabled: boolean;
  maxApiKeys: number;
  apiRequestsPerAccountPerMonth: number;
  maxOwnedWorkspaces: number | null;
}

export const PLAN_DEFINITIONS: Record<PlanId, PlanDefinition> = {
  free: {
    id: 'free',
    name: 'Free',
    priceIdr: 0,
    trialDays: 0,
    maxUsers: 1,
    maxSocialAccounts: 5,
    maxPostsPerDay: 15,
    analyticsEnabled: true,
    maxApiKeys: 5,
    apiRequestsPerAccountPerMonth: 1000,
    maxOwnedWorkspaces: 1,
  },
  standard: {
    id: 'standard',
    name: 'Standard',
    priceIdr: 199000,
    trialDays: 14,
    maxUsers: 3,
    maxSocialAccounts: 10,
    maxPostsPerDay: null,
    analyticsEnabled: true,
    maxApiKeys: 5,
    apiRequestsPerAccountPerMonth: 3000,
    maxOwnedWorkspaces: null,
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    priceIdr: 399000,
    trialDays: 14,
    maxUsers: 5,
    maxSocialAccounts: 20,
    maxPostsPerDay: null,
    analyticsEnabled: true,
    maxApiKeys: 5,
    apiRequestsPerAccountPerMonth: 10000,
    maxOwnedWorkspaces: null,
  },
} as const;

/** Returns the plan configuration for the given plan ID, defaulting to Free if unknown at runtime. */
export function getPlanDefinition(planId: PlanId): PlanDefinition {
  return PLAN_DEFINITIONS[planId] ?? PLAN_DEFINITIONS.free;
}

/**
 * Computes the workspace monthly API request pool.
 * Uses a minimum multiplier of 1 so brand-new workspaces with 0 connected accounts can still call API/MCP setup endpoints.
 */
export function computeMonthlyApiLimit(planId: PlanId, activeAccountCount: number): number {
  const plan = getPlanDefinition(planId);
  const multiplier = Number.isFinite(activeAccountCount)
    ? Math.max(1, Math.floor(activeAccountCount))
    : 1;
  return plan.apiRequestsPerAccountPerMonth * multiplier;
}

function isPlanId(value: string | null | undefined): value is PlanId {
  return value === 'free' || value === 'standard' || value === 'pro';
}

function isPlanStatus(value: string | null | undefined): value is PlanStatus {
  return value === 'active' || value === 'trialing' || value === 'expired';
}

function isTimestampExpired(isoTimestamp: string | null | undefined, nowMs: number): boolean {
  if (!isoTimestamp) return true;
  const parsed = Date.parse(isoTimestamp);
  return Number.isNaN(parsed) || parsed <= nowMs;
}

/**
 * Resolves the effective plan for a workspace, falling back to 'free' when a trial or paid plan has expired.
 */
export function resolveEffectivePlan(
  input: {
    plan?: string | null;
    plan_status?: string | null;
    trial_ends_at?: string | null;
    plan_expires_at?: string | null;
  },
  now: Date = new Date()
): { planId: PlanId; effectiveStatus: PlanStatus; isExpired: boolean } {
  if (!isPlanId(input.plan) || input.plan === 'free') {
    return { planId: 'free', effectiveStatus: 'active', isExpired: false };
  }

  const rawStatus: PlanStatus = isPlanStatus(input.plan_status) ? input.plan_status : 'active';
  const nowMs = now.getTime();

  if (rawStatus === 'expired') {
    return { planId: 'free', effectiveStatus: 'expired', isExpired: true };
  }

  if (rawStatus === 'trialing') {
    if (isTimestampExpired(input.trial_ends_at, nowMs)) {
      return { planId: 'free', effectiveStatus: 'expired', isExpired: true };
    }
    return { planId: input.plan, effectiveStatus: 'trialing', isExpired: false };
  }

  if (input.plan_expires_at != null && isTimestampExpired(input.plan_expires_at, nowMs)) {
    return { planId: 'free', effectiveStatus: 'expired', isExpired: true };
  }

  return { planId: input.plan, effectiveStatus: 'active', isExpired: false };
}
