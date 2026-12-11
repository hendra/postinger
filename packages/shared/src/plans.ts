export const PLAN_IDS = ['free', 'plus', 'pro'] as const;

export type PlanId = (typeof PLAN_IDS)[number];

/** Legacy alias accepted from existing DB rows/code paths; normalized to `plus`. */
export type LegacyPlanId = PlanId | 'standard';

export const PLAN_STATUSES = ['active', 'trialing', 'expired'] as const;

export type PlanStatus = (typeof PLAN_STATUSES)[number];

export interface PlanDefinition {
  id: PlanId;
  name: string;
  /** Display name in product UI (Indonesian market). */
  displayName: string;
  priceIdrMonthly: number;
  priceIdrYearly: number;
  /** Promotional monthly price (IDR). Null when no active promo is configured. */
  promoPriceIdrMonthly: number | null;
  trialDays: number;
  maxUsers: number;
  maxSocialAccounts: number;
  /** Per-platform connected-account cap, applied across the whole billing account. */
  maxSocialAccountsPerPlatform: number;
  maxWorkspaces: number | null;
  maxPublicationsPerDay: number | null;
  maxPublicationsPerMonth: number | null;
  maxActiveScheduledPublications: number | null;
  maxAiCreditsPerMonth: number;
  maxApiKeys: number;
  apiRequestsPerMonth: number;
  maxStorageBytes: number;
  analyticsEnabled: boolean;
  analyticsHistoryDays: number;
  analyticsSyncHours: number;
  /** Back-compat fields used by existing code paths; keep in sync with spec values. */
  maxPostsPerDay: number | null;
  maxOwnedWorkspaces: number | null;
  apiRequestsPerAccountPerMonth: number;
}

const MB = 1024 * 1024;
const GB = 1024 * MB;

export const PLAN_DEFINITIONS: Record<PlanId, PlanDefinition> = {
  free: {
    id: 'free',
    name: 'Free',
    displayName: 'Free',
    priceIdrMonthly: 0,
    priceIdrYearly: 0,
    promoPriceIdrMonthly: null,
    trialDays: 0,
    maxUsers: 1,
    maxSocialAccounts: 5,
    maxSocialAccountsPerPlatform: 3,
    maxWorkspaces: 1,
    maxPublicationsPerDay: 10,
    maxPublicationsPerMonth: 100,
    maxActiveScheduledPublications: 30,
    maxAiCreditsPerMonth: 30,
    maxApiKeys: 5,
    apiRequestsPerMonth: 5000,
    maxStorageBytes: 500 * MB,
    analyticsEnabled: true,
    analyticsHistoryDays: 30,
    analyticsSyncHours: 24,
    maxPostsPerDay: 10,
    maxOwnedWorkspaces: 1,
    apiRequestsPerAccountPerMonth: 1000,
  },
  plus: {
    id: 'plus',
    name: 'Plus',
    displayName: 'Plus',
    priceIdrMonthly: 149000,
    priceIdrYearly: 1490000,
    promoPriceIdrMonthly: null,
    trialDays: 14,
    maxUsers: 3,
    maxSocialAccounts: 10,
    maxSocialAccountsPerPlatform: 5,
    maxWorkspaces: 3,
    maxPublicationsPerDay: 100,
    maxPublicationsPerMonth: 3000,
    maxActiveScheduledPublications: 300,
    maxAiCreditsPerMonth: 300,
    maxApiKeys: 5,
    apiRequestsPerMonth: 30000,
    maxStorageBytes: 5 * GB,
    analyticsEnabled: true,
    analyticsHistoryDays: 180,
    analyticsSyncHours: 6,
    maxPostsPerDay: 100,
    maxOwnedWorkspaces: 3,
    apiRequestsPerAccountPerMonth: 3000,
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    displayName: 'Pro',
    priceIdrMonthly: 299000,
    priceIdrYearly: 2990000,
    promoPriceIdrMonthly: null,
    trialDays: 14,
    maxUsers: 10,
    maxSocialAccounts: 25,
    maxSocialAccountsPerPlatform: 10,
    maxWorkspaces: 10,
    maxPublicationsPerDay: 300,
    maxPublicationsPerMonth: 9000,
    maxActiveScheduledPublications: 1000,
    maxAiCreditsPerMonth: 1000,
    maxApiKeys: 10,
    apiRequestsPerMonth: 100000,
    maxStorageBytes: 20 * GB,
    analyticsEnabled: true,
    analyticsHistoryDays: 365,
    analyticsSyncHours: 3,
    maxPostsPerDay: 300,
    maxOwnedWorkspaces: 10,
    apiRequestsPerAccountPerMonth: 10000,
  },
} as const;

export function normalizePlanId(value: string | null | undefined): PlanId {
  if (value === 'plus' || value === 'standard') return 'plus';
  if (value === 'pro') return 'pro';
  return 'free';
}

/** Returns the plan configuration for the given plan ID, defaulting to Free if unknown at runtime. */
export function getPlanDefinition(planId: PlanId | LegacyPlanId): PlanDefinition {
  return PLAN_DEFINITIONS[normalizePlanId(planId)] ?? PLAN_DEFINITIONS.free;
}

/**
 * Computes the workspace monthly API request pool.
 * Spec: fixed monthly API requests per plan (shared across workspace credentials).
 * `activeAccountCount` is accepted for backward-compatible call sites and ignored.
 */
export function computeMonthlyApiLimit(planId: PlanId | LegacyPlanId, _activeAccountCount?: number): number {
  const plan = getPlanDefinition(planId);
  return plan.apiRequestsPerMonth;
}

export function isPlanId(value: string | null | undefined): value is PlanId {
  return value === 'free' || value === 'plus' || value === 'pro';
}

export function isLegacyPlanId(value: string | null | undefined): value is LegacyPlanId {
  return value === 'free' || value === 'plus' || value === 'pro' || value === 'standard';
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
 * Accepts legacy `standard` values and normalizes to `plus`.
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
  const normalized = normalizePlanId(input.plan);
  if (!isLegacyPlanId(input.plan) || normalized === 'free') {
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
    return { planId: normalized, effectiveStatus: 'trialing', isExpired: false };
  }

  if (input.plan_expires_at != null && isTimestampExpired(input.plan_expires_at, nowMs)) {
    return { planId: 'free', effectiveStatus: 'expired', isExpired: true };
  }

  return { planId: normalized, effectiveStatus: 'active', isExpired: false };
}
