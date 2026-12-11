import { describe, expect, it } from 'bun:test';
import { MESSAGES_ID } from './constants';
import {
  PLAN_DEFINITIONS,
  PLAN_IDS,
  PLAN_STATUSES,
  computeMonthlyApiLimit,
  getPlanDefinition,
  normalizePlanId,
  resolveEffectivePlan,
} from './plans';

describe('PLAN_DEFINITIONS & helpers', () => {
  it('defines plan IDs and statuses', () => {
    expect(PLAN_IDS).toEqual(['free', 'plus', 'pro']);
    expect(PLAN_STATUSES).toEqual(['active', 'trialing', 'expired']);
  });

  it('defines exact quotas and pricing for free, plus, pro (spec)', () => {
    expect(PLAN_DEFINITIONS.free).toMatchObject({
      id: 'free',
      name: 'Free',
      priceIdrMonthly: 0,
      priceIdrYearly: 0,
      trialDays: 0,
      maxUsers: 1,
      maxSocialAccounts: 5,
      maxSocialAccountsPerPlatform: 3,
      maxWorkspaces: 1,
      maxPublicationsPerMonth: 100,
      maxActiveScheduledPublications: 30,
      maxAiCreditsPerMonth: 30,
      maxApiKeys: 5,
      apiRequestsPerMonth: 5000,
      apiRequestsPerAccountPerMonth: 1000,
      maxPublicationsPerDay: 10,
      maxStorageBytes: 500 * 1024 * 1024,
      analyticsEnabled: true,
      analyticsHistoryDays: 30,
      analyticsSyncHours: 24,
    });

    expect(PLAN_DEFINITIONS.plus).toMatchObject({
      id: 'plus',
      name: 'Plus',
      priceIdrMonthly: 149000,
      priceIdrYearly: 1490000,
      trialDays: 14,
      maxUsers: 3,
      maxSocialAccounts: 10,
      maxSocialAccountsPerPlatform: 5,
      maxWorkspaces: 3,
      maxPublicationsPerMonth: 3000,
      maxActiveScheduledPublications: 300,
      maxAiCreditsPerMonth: 300,
      maxApiKeys: 5,
      apiRequestsPerMonth: 30000,
      apiRequestsPerAccountPerMonth: 3000,
      maxPublicationsPerDay: 100,
      maxStorageBytes: 5 * 1024 * 1024 * 1024,
      analyticsEnabled: true,
      analyticsHistoryDays: 180,
      analyticsSyncHours: 6,
    });

    expect(PLAN_DEFINITIONS.pro).toMatchObject({
      id: 'pro',
      name: 'Pro',
      priceIdrMonthly: 299000,
      priceIdrYearly: 2990000,
      trialDays: 14,
      maxUsers: 10,
      maxSocialAccounts: 25,
      maxSocialAccountsPerPlatform: 10,
      maxWorkspaces: 10,
      maxPublicationsPerMonth: 9000,
      maxActiveScheduledPublications: 1000,
      maxAiCreditsPerMonth: 1000,
      maxApiKeys: 10,
      apiRequestsPerMonth: 100000,
      apiRequestsPerAccountPerMonth: 10000,
      maxPublicationsPerDay: 300,
      maxStorageBytes: 20 * 1024 * 1024 * 1024,
      analyticsEnabled: true,
      analyticsHistoryDays: 365,
      analyticsSyncHours: 3,
    });
  });

  it('normalizes legacy standard to plus', () => {
    expect(normalizePlanId('standard')).toBe('plus');
    expect(normalizePlanId('plus')).toBe('plus');
    expect(getPlanDefinition('standard' as any).id).toBe('plus');
  });

  it('returns plan definition via getPlanDefinition', () => {
    expect(getPlanDefinition('free')).toBe(PLAN_DEFINITIONS.free);
    expect(getPlanDefinition('plus')).toBe(PLAN_DEFINITIONS.plus);
    expect(getPlanDefinition('pro')).toBe(PLAN_DEFINITIONS.pro);
  });

  it('computes monthly API pool as fixed per-plan quota (spec)', () => {
    expect(computeMonthlyApiLimit('free', 0)).toBe(5000);
    expect(computeMonthlyApiLimit('free', 99)).toBe(5000);
    expect(computeMonthlyApiLimit('plus', 4)).toBe(30000);
    expect(computeMonthlyApiLimit('pro', 20)).toBe(100000);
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
        { plan: 'plus', plan_status: 'active', plan_expires_at: '2026-12-01T00:00:00Z' },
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

  it('handles active, boundary, missing, and invalid plan fields safely', () => {
    const now = new Date('2026-12-10T00:00:00Z');

    expect(resolveEffectivePlan({}, now)).toEqual({
      planId: 'free',
      effectiveStatus: 'active',
      isExpired: false,
    });

    expect(resolveEffectivePlan({ plan: 'enterprise', plan_status: 'active' }, now)).toEqual({
      planId: 'free',
      effectiveStatus: 'active',
      isExpired: false,
    });

    expect(
      resolveEffectivePlan(
        { plan: 'plus', plan_status: 'trialing', trial_ends_at: '2026-12-10T00:00:00Z' },
        now
      )
    ).toEqual({ planId: 'free', effectiveStatus: 'expired', isExpired: true });

    expect(
      resolveEffectivePlan(
        { plan: 'pro', plan_status: 'active', plan_expires_at: '2026-12-10T00:00:00Z' },
        now
      )
    ).toEqual({ planId: 'free', effectiveStatus: 'expired', isExpired: true });

    // Legacy "standard" is normalized to plus.
    expect(
      resolveEffectivePlan(
        {
          plan: 'standard',
          plan_status: 'active',
          trial_ends_at: '2026-12-01T00:00:00Z',
          plan_expires_at: null,
        },
        now
      )
    ).toEqual({ planId: 'plus', effectiveStatus: 'active', isExpired: false });

    expect(
      resolveEffectivePlan(
        { plan: 'pro', plan_status: 'active', plan_expires_at: '2027-01-01T00:00:00Z' },
        now
      )
    ).toEqual({ planId: 'pro', effectiveStatus: 'active', isExpired: false });

    expect(
      resolveEffectivePlan({ plan: 'plus', plan_status: 'expired' }, now)
    ).toEqual({ planId: 'free', effectiveStatus: 'expired', isExpired: true });

    expect(
      resolveEffectivePlan({ plan: 'pro', plan_status: 'trialing', trial_ends_at: null }, now)
    ).toEqual({ planId: 'free', effectiveStatus: 'expired', isExpired: true });

    expect(
      resolveEffectivePlan(
        { plan: 'pro', plan_status: 'trialing', trial_ends_at: 'not-a-date' },
        now
      )
    ).toEqual({ planId: 'free', effectiveStatus: 'expired', isExpired: true });
  });

  it('exposes Indonesian quota and trial error messages in MESSAGES_ID', () => {
    expect(typeof MESSAGES_ID.QUOTA_ACCOUNTS_EXCEEDED).toBe('string');
    expect(MESSAGES_ID.QUOTA_ACCOUNTS_EXCEEDED).not.toContain('3 akun per platform');
    expect(typeof MESSAGES_ID.QUOTA_USERS_EXCEEDED).toBe('string');
    expect(typeof MESSAGES_ID.QUOTA_WORKSPACES_EXCEEDED).toBe('string');
    expect(typeof MESSAGES_ID.QUOTA_POSTS_DAILY_EXCEEDED).toBe('string');
    expect(typeof MESSAGES_ID.QUOTA_POSTS_MONTHLY_EXCEEDED).toBe('string');
    expect(typeof MESSAGES_ID.QUOTA_STORAGE_EXCEEDED).toBe('string');
    expect(typeof MESSAGES_ID.QUOTA_AI_CREDITS_EXCEEDED).toBe('string');
    expect(typeof MESSAGES_ID.QUOTA_API_KEYS_EXCEEDED).toBe('string');
    expect(typeof MESSAGES_ID.QUOTA_API_MONTHLY_EXCEEDED).toBe('string');
    expect(MESSAGES_ID.TRIAL_NOT_ELIGIBLE).toContain('Uji coba');
    expect(MESSAGES_ID.TRIAL_ALREADY_ACTIVE).toContain('aktif');
  });
});
