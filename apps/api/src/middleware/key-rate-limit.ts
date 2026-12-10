import type { Context, MiddlewareHandler } from 'hono';
import { MESSAGES_ID, computeMonthlyApiLimit } from '@postinger/shared';
import type { AppEnv } from '../types';
import { countActiveSocialAccounts, getUtcMonthWindow, getWorkspacePlan } from '../lib/plans';
import { problemResponse } from '../lib/problem-details';

export interface KeyRateLimitOptions {
  limit?: number;
  windowSeconds?: number;
}

function rateLimitExceededResponse(
  c: Context<AppEnv>,
  apiDetail: string,
  mcpError: string
): Response {
  if (c.req.path.startsWith('/v1/api')) {
    return problemResponse(c, {
      status: 429,
      code: 'RATE_LIMIT_EXCEEDED',
      title: 'Rate Limit Exceeded',
      detail: apiDetail,
    });
  }

  return c.json({ error: mcpError }, 429);
}

function quotaUnavailableResponse(c: Context<AppEnv>): Response {
  if (c.req.path.startsWith('/v1/api')) {
    return problemResponse(c, { status: 503, code: 'INTERNAL_ERROR', title: 'Service Unavailable', detail: MESSAGES_ID.INTERNAL_ERROR });
  }
  return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 503);
}

/**
 * Shared per-agent-token fixed-window burst rate limiter (`increment_api_rate_limit`)
 * plus workspace-wide monthly API request pool enforcement (`increment_monthly_api_quota`)
 * across `/v1/api/*` and `/v1/mcp`.
 */
export function keyRateLimitMiddleware(
  opts?: KeyRateLimitOptions
): MiddlewareHandler<AppEnv> {
  const limit = opts?.limit ?? 120;
  const windowSeconds = opts?.windowSeconds ?? 60;

  return async (c, next) => {
    const token = c.get('agentToken');
    const supabaseAdmin = c.get('supabaseAdmin');

    if (!token || !supabaseAdmin || typeof supabaseAdmin.rpc !== 'function') {
      await next();
      return;
    }

    const burstResult = await supabaseAdmin.rpc('increment_api_rate_limit', {
      p_rate_key: `token:${token.id}`,
      p_limit: limit,
      p_window_seconds: windowSeconds,
    });

    let burstRemaining: number | null = null;

    if (burstResult && !burstResult.error) {
      const row = Array.isArray(burstResult.data) ? burstResult.data[0] : burstResult.data;
      if (row) {
        const resetMs = new Date(row.reset_at).getTime();
        const resetUnixSeconds = Number.isFinite(resetMs)
          ? Math.ceil(resetMs / 1000)
          : Math.ceil(Date.now() / 1000) + windowSeconds;
        burstRemaining = Math.max(0, Number(row.remaining ?? 0));

        c.header('X-RateLimit-Limit', String(limit));
        c.header('X-RateLimit-Remaining', String(burstRemaining));
        c.header('X-RateLimit-Reset', String(resetUnixSeconds));

        if (!row.allowed) {
          const retryAfter = Number.isFinite(resetMs)
            ? Math.max(1, Math.ceil((resetMs - Date.now()) / 1000))
            : windowSeconds;
          c.header('Retry-After', String(retryAfter));

          return rateLimitExceededResponse(
            c,
            'Too many requests. Please retry after the rate limit window resets.',
            'Too many requests'
          );
        }
      }
    }

    const workspace = c.get('workspace');
    if (!workspace || typeof supabaseAdmin.from !== 'function') {
      await next();
      return;
    }

    let activeAccountsCount: number;
    try {
      activeAccountsCount = await countActiveSocialAccounts(supabaseAdmin, workspace.id, (workspace as any).billingAccountId ?? null);
    } catch {
      return quotaUnavailableResponse(c);
    }

    const planId = getWorkspacePlan(workspace);
    const monthlyLimit = computeMonthlyApiLimit(planId, activeAccountsCount);
    const { monthKey, monthStart, monthEnd } = getUtcMonthWindow();

    const billingAccountId = (workspace as any).billingAccountId as string | null | undefined;
    const quotaKey = billingAccountId
      ? `billing:${billingAccountId}:month:${monthKey}`
      : `ws:${workspace.id}:month:${monthKey}`;

    let effectiveMonthlyLimit = monthlyLimit;
    if (billingAccountId) {
      // Migration-window safety: include legacy per-workspace counters from the same month.
      // Legacy keys are no longer incremented after deploy, so this sum is stable.
      try {
        const wsRes = await supabaseAdmin.from('workspaces').select('id').eq('billing_account_id', billingAccountId);
        const wsIds = Array.isArray(wsRes.data) ? wsRes.data.map((r: any) => r.id).filter(Boolean) : [];
        if (wsIds.length > 0) {
          const legacyKeys = wsIds.map((id: string) => `ws:${id}:month:${monthKey}`);
          const legacyRes = await supabaseAdmin
            .from('api_rate_limits')
            .select('request_count')
            .in('rate_key', legacyKeys)
            .eq('window_start', monthStart);
          if (legacyRes.error) return quotaUnavailableResponse(c);
          const legacySum = Array.isArray(legacyRes.data)
            ? legacyRes.data.reduce((sum: number, row: any) => sum + Number(row?.request_count ?? 0), 0)
            : 0;
          effectiveMonthlyLimit = Math.max(0, monthlyLimit - legacySum);
        }
      } catch {
        return quotaUnavailableResponse(c);
      }
    }

    const monthlyResult = await supabaseAdmin.rpc('increment_monthly_api_quota', {
      p_rate_key: quotaKey,
      p_limit: effectiveMonthlyLimit,
      p_month_start: monthStart,
      p_month_end: monthEnd,
    });

    if (!monthlyResult || monthlyResult.error) {
      return quotaUnavailableResponse(c);
    }

    const monthlyRow = Array.isArray(monthlyResult.data)
      ? monthlyResult.data[0]
      : monthlyResult.data;
    if (!monthlyRow) {
      return quotaUnavailableResponse(c);
    }

    const monthlyRemaining = Math.max(0, Number(monthlyRow.remaining ?? 0));
    const parsedResetMs = new Date(monthlyRow.reset_at ?? monthEnd).getTime();
    const fallbackResetMs = new Date(monthEnd).getTime();
    const monthlyResetMs = Number.isFinite(parsedResetMs) ? parsedResetMs : fallbackResetMs;
    const monthlyResetUnixSeconds = Math.ceil(monthlyResetMs / 1000);

    if (!monthlyRow.allowed || burstRemaining === null || monthlyRemaining < burstRemaining) {
      c.header('X-RateLimit-Limit', String(monthlyLimit));
      c.header('X-RateLimit-Remaining', String(monthlyRemaining));
      c.header('X-RateLimit-Reset', String(monthlyResetUnixSeconds));
    }

    if (!monthlyRow.allowed) {
      const retryAfter = Math.max(1, Math.ceil((monthlyResetMs - Date.now()) / 1000));
      c.header('Retry-After', String(retryAfter));

      return rateLimitExceededResponse(
        c,
        MESSAGES_ID.QUOTA_API_MONTHLY_EXCEEDED,
        MESSAGES_ID.QUOTA_API_MONTHLY_EXCEEDED
      );
    }

    await next();
  };
}
