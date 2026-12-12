import { z } from 'zod';
import {
  ANALYTICS_SYNC_COOLDOWN_MS,
  AnalyticsRangeSchema,
  MESSAGES_ID,
  type Platform,
} from '@jadwaloka/shared';
import { syncWorkspaceAnalytics } from '../cron/analytics-sync';
import { decodeCursor, encodeCursor } from '../lib/pagination';
import type { ProblemCode } from '../lib/problem-details';
import type { Env } from '../types';

type DbClient = {
  from: (table: string) => any;
};

export type AnalyticsServiceError = {
  ok: false;
  status: number;
  code: ProblemCode;
  message: string;
};

const DEFAULT_PAGE_LIMIT = 20;
const MAX_PAGE_LIMIT = 50;

const VALID_PLATFORMS = new Set<Platform>([
  'youtube',
  'instagram',
  'facebook',
  'tiktok',
  'threads',
  'pinterest',
]);

const METRIC_KEYS = [
  'views',
  'impressions',
  'reach',
  'likes',
  'comments',
  'shares',
  'saves',
] as const;

const AnalyticsCursorSchema = z.object({
  fetched_at: z.string().datetime({ offset: true }),
  post_target_id: z.string().uuid(),
});

function validateAnalyticsFilters(params: {
  range?: string | null;
  platform?: string | null;
  accountId?: string | null;
}):
  | { ok: true; range: '7d' | '30d' | '90d'; from: Date; to: Date; platform?: Platform; accountId?: string }
  | AnalyticsServiceError {
  const rangeParsed = AnalyticsRangeSchema.safeParse(params.range ?? '30d');
  const platform = params.platform || undefined;
  const accountId = params.accountId || undefined;

  if (
    !rangeParsed.success ||
    (platform && !VALID_PLATFORMS.has(platform as Platform)) ||
    (accountId && !z.string().uuid().safeParse(accountId).success)
  ) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: MESSAGES_ID.INVALID_INPUT,
    };
  }

  const days = Number(rangeParsed.data.slice(0, -1));
  const to = new Date();
  const from = new Date(to.getTime() - days * 24 * 60 * 60 * 1000);

  return {
    ok: true,
    range: rangeParsed.data,
    from,
    to,
    platform: platform as Platform | undefined,
    accountId,
  };
}

export type GetWorkspaceAnalyticsOverviewResult =
  | {
      ok: true;
      data: {
        range: '7d' | '30d' | '90d';
        from: string;
        to: string;
        totals: {
          publishedPosts: number;
          publishedTargets: number;
          views: number | null;
          impressions: number | null;
          reach: number | null;
          likes: number | null;
          comments: number | null;
          shares: number | null;
          saves: number | null;
          lastSyncedAt: string | null;
        };
        byPlatform: Array<Record<string, number | string | null>>;
        topPosts: any[];
        syncHealth: { permissionRequired: number };
      };
    }
  | AnalyticsServiceError;

export async function getWorkspaceAnalyticsOverview(params: {
  db: DbClient;
  workspaceId: string;
  range?: string | null;
  platform?: string | null;
  accountId?: string | null;
}): Promise<GetWorkspaceAnalyticsOverviewResult> {
  const filters = validateAnalyticsFilters(params);
  if (!filters.ok) return filters;

  const { db, workspaceId } = params;
  let query = db
    .from('post_target_analytics')
    .select('*, posts(caption, scheduled_at), post_targets(platform, published_at)')
    .eq('workspace_id', workspaceId);

  if (filters.platform) query = query.eq('platform', filters.platform);
  if (filters.accountId) query = query.eq('social_account_id', filters.accountId);

  const { data, error } = await query;
  if (error) {
    return {
      ok: false,
      status: 500,
      code: 'INTERNAL_ERROR',
      message: MESSAGES_ID.INTERNAL_ERROR,
    };
  }

  const rows = ((data ?? []) as any[]).filter((row) => {
    const publishedAt = row.post_targets?.published_at;
    return (
      typeof publishedAt === 'string' &&
      new Date(publishedAt).getTime() >= filters.from.getTime()
    );
  });

  const totals = {
    publishedPosts: new Set(rows.map((row) => row.post_id)).size,
    publishedTargets: rows.length,
    views: null as number | null,
    impressions: null as number | null,
    reach: null as number | null,
    likes: null as number | null,
    comments: null as number | null,
    shares: null as number | null,
    saves: null as number | null,
    lastSyncedAt: null as string | null,
  };

  const byPlatform = new Map<string, Record<string, number | string | null>>();
  for (const row of rows) {
    const bucket = byPlatform.get(row.platform) ?? {
      platform: row.platform,
      publishedTargets: 0,
      views: null,
      impressions: null,
      reach: null,
      likes: null,
      comments: null,
      shares: null,
      saves: null,
    };
    bucket.publishedTargets = Number(bucket.publishedTargets) + 1;
    for (const key of METRIC_KEYS) {
      if (row[key] !== null && row[key] !== undefined) {
        totals[key] = (totals[key] ?? 0) + Number(row[key]);
        bucket[key] = Number(bucket[key] ?? 0) + Number(row[key]);
      }
    }
    if (row.fetched_at && (!totals.lastSyncedAt || row.fetched_at > totals.lastSyncedAt)) {
      totals.lastSyncedAt = row.fetched_at;
    }
    byPlatform.set(row.platform, bucket);
  }

  const topPosts = rows
    .sort((a, b) =>
      METRIC_KEYS.reduce((sum, key) => sum + Number(b[key] ?? 0) - Number(a[key] ?? 0), 0)
    )
    .slice(0, 10);

  return {
    ok: true,
    data: {
      range: filters.range,
      from: filters.from.toISOString(),
      to: filters.to.toISOString(),
      totals,
      byPlatform: [...byPlatform.values()],
      topPosts,
      syncHealth: {
        permissionRequired: rows.filter((row) => row.sync_status === 'permission_required')
          .length,
      },
    },
  };
}

export type ListWorkspacePostAnalyticsResult =
  | { ok: true; items: any[]; nextCursor: string | null }
  | AnalyticsServiceError;

export async function listWorkspacePostAnalytics(params: {
  db: DbClient;
  workspaceId: string;
  range?: string | null;
  platform?: string | null;
  accountId?: string | null;
  limit?: number;
  cursor?: string | null;
}): Promise<ListWorkspacePostAnalyticsResult> {
  const filters = validateAnalyticsFilters(params);
  if (!filters.ok) return filters;

  const rawLimit = params.limit ?? DEFAULT_PAGE_LIMIT;
  const limit = Number.isFinite(rawLimit)
    ? Math.min(Math.max(1, Math.trunc(rawLimit)), MAX_PAGE_LIMIT)
    : DEFAULT_PAGE_LIMIT;

  const cursorParam = params.cursor ?? null;
  const cursor = cursorParam ? decodeCursor(cursorParam, AnalyticsCursorSchema) : null;
  if (cursorParam && !cursor) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: MESSAGES_ID.INVALID_INPUT,
    };
  }

  let query = params.db
    .from('post_target_analytics')
    .select('*, posts(caption, scheduled_at), post_targets!inner(platform, published_at)')
    .eq('workspace_id', params.workspaceId)
    .gte('post_targets.published_at', filters.from.toISOString())
    .order('fetched_at', { ascending: false, nullsFirst: false })
    .order('post_target_id', { ascending: false })
    .limit(limit + 1);

  if (filters.platform) query = query.eq('platform', filters.platform);
  if (filters.accountId) query = query.eq('social_account_id', filters.accountId);
  if (cursor) {
    query = query.or(
      `fetched_at.lt.${cursor.fetched_at},and(fetched_at.eq.${cursor.fetched_at},post_target_id.lt.${cursor.post_target_id})`
    );
  }

  const { data, error } = await query;
  if (error) {
    return {
      ok: false,
      status: 500,
      code: 'INTERNAL_ERROR',
      message: MESSAGES_ID.INTERNAL_ERROR,
    };
  }

  const rows = (data ?? []) as any[];
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items[items.length - 1];
  const nextCursor =
    hasMore && last?.fetched_at && last?.post_target_id
      ? encodeCursor({
          fetched_at: last.fetched_at,
          post_target_id: last.post_target_id,
        })
      : null;

  return { ok: true, items, nextCursor };
}

export type TriggerWorkspaceAnalyticsSyncResult =
  | { ok: true; stats: Awaited<ReturnType<typeof syncWorkspaceAnalytics>> }
  | AnalyticsServiceError;

export async function triggerWorkspaceAnalyticsSync(params: {
  db: DbClient;
  env: Env;
  workspaceId: string;
}): Promise<TriggerWorkspaceAnalyticsSyncResult> {
  const { db, env, workspaceId } = params;

  const { data: recent, error } = await db
    .from('post_target_analytics')
    .select('updated_at')
    .eq('workspace_id', workspaceId)
    .gte('updated_at', new Date(Date.now() - ANALYTICS_SYNC_COOLDOWN_MS).toISOString())
    .limit(1);

  if (error) {
    return {
      ok: false,
      status: 500,
      code: 'INTERNAL_ERROR',
      message: MESSAGES_ID.INTERNAL_ERROR,
    };
  }

  if ((recent ?? []).length > 0) {
    return {
      ok: false,
      status: 429,
      code: 'RATE_LIMIT_EXCEEDED',
      message: MESSAGES_ID.ANALYTICS_SYNC_COOLDOWN,
    };
  }

  const stats = await syncWorkspaceAnalytics(env, {
    workspaceId,
    limit: 20,
    force: true,
  });

  return { ok: true, stats };
}
