import { z } from 'zod';
import {
  DAILY_PUBLISH_LIMITS,
  MESSAGES_ID,
  PHASE1_PLATFORMS,
  type Phase1Platform,
} from '@postinger/shared';
import { decodeCursor, encodeCursor } from '../lib/pagination';
import type { ProblemCode } from '../lib/problem-details';

type DbClient = {
  from: (table: string) => any;
};

export type AccountServiceError = {
  ok: false;
  status: number;
  code: ProblemCode;
  message: string;
};

const DEFAULT_PAGE_LIMIT = 20;
const MAX_PAGE_LIMIT = 50;
const VALID_ACTIVE_STATUSES = new Set(['connected', 'expired', 'error']);

const AccountCursorSchema = z.object({
  created_at: z.string().datetime({ offset: true }),
  id: z.string().uuid(),
});

const ACCOUNT_SELECT =
  'id, platform, platform_account_id, account_name, avatar_url, status, token_expires_at, created_at, updated_at, pending_group_id';

export type ListWorkspaceAccountsResult =
  | { ok: true; accounts: any[]; nextCursor: string | null }
  | AccountServiceError;

export async function listWorkspaceAccounts(params: {
  db: DbClient;
  workspaceId: string;
  status?: string | null;
  group?: string | null;
  platform?: string | null;
  paginate?: boolean;
  limit?: number;
  cursor?: string | null;
}): Promise<ListWorkspaceAccountsResult> {
  const { db, workspaceId, status, group, platform, paginate = false } = params;

  const rawLimit = params.limit ?? DEFAULT_PAGE_LIMIT;
  const limit = Number.isFinite(rawLimit)
    ? Math.min(Math.max(1, Math.trunc(rawLimit)), MAX_PAGE_LIMIT)
    : DEFAULT_PAGE_LIMIT;

  const cursorParam = params.cursor ?? null;
  const cursor = cursorParam ? decodeCursor(cursorParam, AccountCursorSchema) : null;
  if (paginate && cursorParam && !cursor) {
    return {
      ok: false,
      status: 400,
      code: 'VALIDATION_ERROR',
      message: MESSAGES_ID.INVALID_INPUT,
    };
  }

  if (platform) {
    const normalized = platform.toLowerCase();
    if (!PHASE1_PLATFORMS.includes(normalized as Phase1Platform)) {
      return {
        ok: false,
        status: 400,
        code: 'VALIDATION_ERROR',
        message: MESSAGES_ID.INVALID_INPUT,
      };
    }
  }

  let q = db
    .from('social_accounts')
    .select(ACCOUNT_SELECT)
    .eq('workspace_id', workspaceId);

  if (!paginate && status === 'pending' && group) {
    q = q.eq('status', 'pending').eq('pending_group_id', group);
  } else if (paginate && status) {
    const statuses = status
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (
      statuses.length === 0 ||
      statuses.length > 3 ||
      statuses.some((s) => !VALID_ACTIVE_STATUSES.has(s))
    ) {
      return {
        ok: false,
        status: 400,
        code: 'VALIDATION_ERROR',
        message: MESSAGES_ID.INVALID_INPUT,
      };
    }
    q =
      statuses.length === 1
        ? q.eq('status', statuses[0] as any)
        : q.in('status', statuses as any);
  } else {
    q = q.in('status', ['connected', 'expired', 'error']);
  }

  if (platform) {
    q = q.eq('platform', platform.toLowerCase() as Phase1Platform);
  }

  q = q.order('created_at', { ascending: false });

  if (paginate) {
    q = q.order('id', { ascending: false }).limit(limit + 1);
    if (cursor) {
      q = q.or(
        `created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`
      );
    }
  }

  const { data, error } = await q;
  if (error) {
    return {
      ok: false,
      status: 500,
      code: 'INTERNAL_ERROR',
      message: MESSAGES_ID.INTERNAL_ERROR,
    };
  }

  const rows = (data ?? []) as any[];
  const hasMore = paginate && rows.length > limit;
  const accounts = hasMore ? rows.slice(0, limit) : rows;
  const last = accounts[accounts.length - 1];
  const nextCursor =
    paginate && hasMore && last?.created_at && last?.id
      ? encodeCursor({ created_at: last.created_at, id: last.id })
      : null;

  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart);
  dayEnd.setUTCDate(dayEnd.getUTCDate() + 1);

  const ids = accounts.map((a) => a.id);
  const usageByAccount: Record<string, number> = {};
  if (ids.length > 0) {
    const { data: targets } = await db
      .from('post_targets')
      .select('social_account_id')
      .in('social_account_id', ids)
      .eq('status', 'published')
      .gte('published_at', dayStart.toISOString())
      .lt('published_at', dayEnd.toISOString());
    for (const t of (targets ?? []) as Array<{ social_account_id: string }>) {
      usageByAccount[t.social_account_id] = (usageByAccount[t.social_account_id] ?? 0) + 1;
    }
  }

  const dailyLimits = DAILY_PUBLISH_LIMITS as Record<string, number>;
  const enriched = accounts.map((a) => ({
    ...a,
    daily_published_today: usageByAccount[a.id] ?? 0,
    daily_publish_limit: dailyLimits[a.platform] ?? null,
  }));

  return { ok: true, accounts: enriched, nextCursor };
}
