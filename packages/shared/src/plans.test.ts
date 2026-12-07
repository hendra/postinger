import { describe, expect, it } from 'bun:test';
import { MESSAGES_ID } from './constants';
import {
  PLAN_DEFINITIONS,
  PLAN_IDS,
  PLAN_STATUSES,
  computeMonthlyApiLimit,
  getPlanDefinition,
  resolveEffectivePlan,
} from './plans';

describe('PLAN_DEFINITIONS & helpers', () => {
  it('defines plan IDs and statuses', () => {
    expect(PLAN_IDS).toEqual(['free', 'standard', 'pro']);
    expect(PLAN_STATUSES).toEqual(['active', 'trialing', 'expired']);
  });

  it('defines exact quotas and pricing for free, standard, pro', () => {
    expect(PLAN_DEFINITIONS.free).toMatchObject({
      id: 'free',
      priceIdr: 0,
      trialDays: 0,
      maxUsers: 1,
      maxSocialAccounts: 5,
      maxPostsPerDay: 15,
      analyticsEnabled: true,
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
      analyticsEnabled: true,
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
      analyticsEnabled: true,
      maxApiKeys: 5,
      apiRequestsPerAccountPerMonth: 10000,
      maxOwnedWorkspaces: null,
    });
  });

  it('returns plan definition via getPlanDefinition', () => {
    expect(getPlanDefinition('free')).toBe(PLAN_DEFINITIONS.free);
    expect(getPlanDefinition('standard')).toBe(PLAN_DEFINITIONS.standard);
    expect(getPlanDefinition('pro')).toBe(PLAN_DEFINITIONS.pro);
  });

  it('computes monthly API pool with minimum multiplier of 1', () => {
    expect(computeMonthlyApiLimit('free', 0)).toBe(1000);
    expect(computeMonthlyApiLimit('free', -3)).toBe(1000);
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

  it('handles active, boundary, missing, and invalid plan fields safely', () => {
    const now = new Date('2026-12-10T00:00:00Z');

    // Empty / default -> free active
    expect(resolveEffectivePlan({}, now)).toEqual({
      planId: 'free',
      effectiveStatus: 'active',
      isExpired: false,
    });

    // Unknown plan -> free active
    expect(resolveEffectivePlan({ plan: 'enterprise', plan_status: 'active' }, now)).toEqual({
      planId: 'free',
      effectiveStatus: 'active',
      isExpired: false,
    });

    // Exact boundary (<= now) is treated as expired
    expect(
      resolveEffectivePlan(
        { plan: 'standard', plan_status: 'trialing', trial_ends_at: '2026-12-10T00:00:00Z' },
        now
      )
    ).toEqual({ planId: 'free', effectiveStatus: 'expired', isExpired: true });

    expect(
      resolveEffectivePlan(
        { plan: 'pro', plan_status: 'active', plan_expires_at: '2026-12-10T00:00:00Z' },
        now
      )
    ).toEqual({ planId: 'free', effectiveStatus: 'expired', isExpired: true });

    // Active paid plan with null expiry stays active even if historical trial_ends_at is in the past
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
    ).toEqual({ planId: 'standard', effectiveStatus: 'active', isExpired: false });

    // Active paid plan with future expiry stays active
    expect(
      resolveEffectivePlan(
        { plan: 'pro', plan_status: 'active', plan_expires_at: '2027-01-01T00:00:00Z' },
        now
      )
    ).toEqual({ planId: 'pro', effectiveStatus: 'active', isExpired: false });

    // Explicit expired status on paid plan falls back to free
    expect(
      resolveEffectivePlan({ plan: 'standard', plan_status: 'expired' }, now)
    ).toEqual({ planId: 'free', effectiveStatus: 'expired', isExpired: true });

    // Trialing with missing or invalid trial_ends_at fails closed to expired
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
    expect(typeof MESSAGES_ID.QUOTA_API_KEYS_EXCEEDED).toBe('string');
    expect(typeof MESSAGES_ID.QUOTA_API_MONTHLY_EXCEEDED).toBe('string');
    expect(typeof MESSAGES_ID.TRIAL_NOT_ELIGIBLE).toBe('string');
    expect(typeof MESSAGES_ID.TRIAL_ALREADY_ACTIVE).toBe('string');
  });
});
