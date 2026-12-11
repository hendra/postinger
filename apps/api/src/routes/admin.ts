import { Hono } from 'hono';
import { z } from 'zod';
import {
  DAILY_PUBLISH_LIMITS,
  FREE_TIER_QUOTAS,
  MESSAGES_ID,
  PHASE1_PLATFORMS,
  PLAN_DEFINITIONS,
  PLAN_IDS,
  PLAN_STATUSES,
  PLATFORM_LABELS,
  POST_STATUSES,
  resolveEffectivePlan,
} from '@postinger/shared';
import { authMiddleware, adminMiddleware } from '../middleware/auth';
import { userRateLimit } from '../middleware/rate-limit';
import type { AppEnv } from '../types';

const adminPostsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  status: z.enum(POST_STATUSES).optional(),
  platform: z.enum(PHASE1_PLATFORMS).optional(),
  userId: z.string().uuid().optional(),
});

const adminUsersQuerySchema = z.object({
  q: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

const adminWorkspacesQuerySchema = z.object({
  q: z.string().optional(),
  plan: z.enum(PLAN_IDS).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

const workspaceIdParamSchema = z.string().uuid();

const adminUpdateWorkspacePlanSchema = z.object({
  plan: z.enum(PLAN_IDS),
  plan_status: z.enum(PLAN_STATUSES).optional(),
  plan_expires_at: z.string().datetime({ offset: true }).nullable().optional(),
  trial_ends_at: z.string().datetime({ offset: true }).nullable().optional(),
});

const WORKSPACE_ADMIN_SELECT =
  'id, name, slug, owner_user_id, is_personal, plan, plan_status, trial_started_at, trial_ends_at, plan_expires_at, trial_used_plans, created_at, updated_at, profiles!workspaces_owner_user_id_fkey(id, email, full_name)';

interface AdminWorkspaceDbRow {
  id: string;
  name: string;
  slug: string;
  owner_user_id: string;
  is_personal: boolean;
  plan?: string | null;
  plan_status?: string | null;
  trial_started_at?: string | null;
  trial_ends_at?: string | null;
  plan_expires_at?: string | null;
  trial_used_plans?: string[] | null;
  created_at: string;
  updated_at?: string | null;
  profiles?:
    | { id?: string; email?: string | null; full_name?: string | null }
    | Array<{ id?: string; email?: string | null; full_name?: string | null }>
    | null;
}

function formatAdminWorkspace(row: AdminWorkspaceDbRow, now: Date = new Date()) {
  const ownerProfile = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
  const effective = resolveEffectivePlan(row, now);
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    owner_user_id: row.owner_user_id,
    is_personal: Boolean(row.is_personal),
    owner: ownerProfile
      ? {
          id: ownerProfile.id ?? row.owner_user_id,
          email: ownerProfile.email ?? null,
          full_name: ownerProfile.full_name ?? null,
        }
      : null,
    plan: row.plan ?? 'free',
    plan_status: row.plan_status ?? 'active',
    effective_plan: effective.planId,
    effective_status: effective.effectiveStatus,
    is_expired: effective.isExpired,
    trial_started_at: row.trial_started_at ?? null,
    trial_ends_at: row.trial_ends_at ?? null,
    plan_expires_at: row.plan_expires_at ?? null,
    trial_used_plans: Array.isArray(row.trial_used_plans) ? row.trial_used_plans : [],
    created_at: row.created_at,
    updated_at: row.updated_at ?? null,
  };
}

export const adminRoutes = new Hono<AppEnv>();
adminRoutes.use('*', authMiddleware, adminMiddleware, userRateLimit('admin', 120, 60_000));

adminRoutes.get('/stats', async (c) => {
  const db = c.get('supabaseAdmin');
  const { data, error } = await db.rpc('get_admin_stats');
  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  return c.json({
    stats: data,
    limits: {
      platforms: PHASE1_PLATFORMS,
      platformLabels: PLATFORM_LABELS,
      maxAccountsPerPlatform: FREE_TIER_QUOTAS.maxAccountsPerPlatform,
      dailyPublishLimits: DAILY_PUBLISH_LIMITS,
      maxScheduledPostsPerMonth: FREE_TIER_QUOTAS.maxScheduledPostsPerMonth,
      plans: PLAN_DEFINITIONS,
    },
  });
});

adminRoutes.get('/users', async (c) => {
  const parsed = adminUsersQuerySchema.safeParse({
    q: c.req.query('q') || undefined,
    limit: c.req.query('limit'),
    offset: c.req.query('offset'),
  });
  if (!parsed.success) {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  }

  const db = c.get('supabaseAdmin');
  const q = (parsed.data.q ?? '').replace(/[(),]/g, '');
  const { limit, offset } = parsed.data;

  let query = db
    .from('profiles')
    .select('id, email, full_name, role, created_at', { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);
  if (q) query = query.or(`email.ilike.%${q}%,full_name.ilike.%${q}%`);

  const { data, error, count } = await query;
  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);

  const users = data ?? [];
  const total = count ?? users.length;
  return c.json({
    users,
    total,
    limit,
    offset,
    hasMore: offset + users.length < total,
  });
});

adminRoutes.get('/workspaces', async (c) => {
  const parsed = adminWorkspacesQuerySchema.safeParse({
    q: c.req.query('q') || undefined,
    plan: c.req.query('plan') || undefined,
    limit: c.req.query('limit'),
    offset: c.req.query('offset'),
  });
  if (!parsed.success) {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  }

  const db = c.get('supabaseAdmin');
  const q = (parsed.data.q ?? '').replace(/[(),]/g, '');
  const { plan, limit, offset } = parsed.data;

  let query = db
    .from('workspaces')
    .select(WORKSPACE_ADMIN_SELECT, { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);

  if (q) query = query.or(`name.ilike.%${q}%,slug.ilike.%${q}%`);
  if (plan) query = query.eq('plan', plan);

  const { data, error, count } = await query;
  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);

  const now = new Date();
  const rows = ((data ?? []) as unknown as AdminWorkspaceDbRow[]).map((row) =>
    formatAdminWorkspace(row, now)
  );
  const total = count ?? rows.length;
  return c.json({
    workspaces: rows,
    total,
    limit,
    offset,
    hasMore: offset + rows.length < total,
  });
});

adminRoutes.patch('/workspaces/:id/plan', async (c) => {
  const idParsed = workspaceIdParamSchema.safeParse(c.req.param('id'));
  if (!idParsed.success) {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  }

  const body = await c.req.json().catch(() => null);
  const parsed = adminUpdateWorkspacePlanSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT }, 400);
  }

  const { plan, plan_status, plan_expires_at, trial_ends_at } = parsed.data;
  const now = new Date();
  const nowIso = now.toISOString();

  const updatePayload: {
    plan: (typeof PLAN_IDS)[number];
    plan_status: (typeof PLAN_STATUSES)[number];
    plan_expires_at?: string | null;
    trial_started_at?: string | null;
    trial_ends_at?: string | null;
    updated_at: string;
  } = {
    plan,
    plan_status: plan === 'free' ? 'active' : (plan_status ?? 'active'),
    updated_at: nowIso,
  };

  if (plan === 'free') {
    updatePayload.plan_status = 'active';
    updatePayload.trial_ends_at = null;
    updatePayload.plan_expires_at = null;
  } else {
    if (plan_expires_at !== undefined) {
      updatePayload.plan_expires_at = plan_expires_at;
    }
    if (
      updatePayload.plan_status === 'trialing' &&
      (trial_ends_at === undefined || trial_ends_at === null)
    ) {
      const trialDays = PLAN_DEFINITIONS[plan].trialDays;
      updatePayload.trial_started_at = nowIso;
      updatePayload.trial_ends_at = new Date(
        now.getTime() + trialDays * 24 * 60 * 60 * 1000
      ).toISOString();
    } else if (trial_ends_at !== undefined) {
      updatePayload.trial_ends_at = trial_ends_at;
    }
  }

  const db = c.get('supabaseAdmin');
  const { data: updated, error } = await db.rpc('admin_update_workspace_plan', {
    p_workspace_id: idParsed.data,
    p_plan: updatePayload.plan,
    p_plan_status: updatePayload.plan_status,
    p_update_payload: updatePayload,
  });

  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  if (!updated) return c.json({ error: 'Workspace tidak ditemukan.' }, 404);

  const { data, error: loadError } = await db
    .from('workspaces')
    .select(WORKSPACE_ADMIN_SELECT)
    .eq('id', idParsed.data)
    .maybeSingle();
  if (loadError) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  if (!data) return c.json({ error: 'Workspace tidak ditemukan.' }, 404);

  return c.json({
    workspace: formatAdminWorkspace(data as unknown as AdminWorkspaceDbRow),
  });
});

adminRoutes.get('/posts', async (c) => {
  const parsed = adminPostsQuerySchema.safeParse({
    limit: c.req.query('limit'),
    offset: c.req.query('offset'),
    status: c.req.query('status') || undefined,
    platform: c.req.query('platform') || undefined,
    userId: c.req.query('userId') || undefined,
  });
  if (!parsed.success) {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  }

  const db = c.get('supabaseAdmin');
  const { limit, offset, status, platform, userId } = parsed.data;

  const { data: idRows, error: rpcError } = await db.rpc('admin_list_post_ids', {
    p_status: status ?? null,
    p_platform: platform ?? null,
    p_user_id: userId ?? null,
    p_limit: limit,
    p_offset: offset,
  });
  if (rpcError) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);

  const rows = idRows ?? [];
  const total = Number(rows[0]?.total_count ?? 0);
  const postIds = rows
    .map((row) => row.post_id)
    .filter((id): id is string => typeof id === 'string' && id.length > 0);

  if (postIds.length === 0) {
    return c.json({
      posts: [],
      total,
      limit,
      offset,
      hasMore: false,
    });
  }

  const { data, error } = await db
    .from('posts')
    .select('id, user_id, caption, scheduled_at, status, created_at, finalized_at, post_targets(id, platform, status, attempts, last_error, social_accounts(id, platform, platform_account_id, account_name, avatar_url, status))')
    .in('id', postIds)
    .order('created_at', { ascending: false });

  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);

  const posts = data ?? [];
  return c.json({
    posts,
    total,
    limit,
    offset,
    hasMore: offset + posts.length < total,
  });
});

adminRoutes.post('/posts/:id/retry', async (c) => {
  const db = c.get('supabaseAdmin');
  const postId = c.req.param('id');
  const { data: post } = await db.from('posts').select('id, status, media_asset_ids').eq('id', postId).maybeSingle();
  if (!post) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 404);
  if (!['failed', 'partial_failed'].includes(post.status)) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 409);

  const mediaId = (post.media_asset_ids ?? [])[0];
  if (mediaId) {
    const { data: asset } = await db.from('media_assets').select('id, status').eq('id', mediaId).maybeSingle();
    if (!asset || asset.status === 'deleted') return c.json({ error: MESSAGES_ID.MEDIA_EXPIRED }, 409);
  }

  const { data: failed } = await db.from('post_targets').select('id').eq('post_id', postId).eq('status', 'failed');
  const failedIds = (failed ?? []).map((t: { id: string }) => t.id);
  if (failedIds.length > 0) {
    await db
      .from('post_targets')
      .update({
        status: 'pending',
        attempts: 0,
        next_retry_at: new Date().toISOString(),
        locked_at: null,
        last_error: null,
        updated_at: new Date().toISOString(),
      })
      .in('id', failedIds);
  }
  await db
    .from('posts')
    .update({ status: 'processing', finalized_at: null, failure_notified_at: null, updated_at: new Date().toISOString() })
    .eq('id', postId);
  return c.json({ reset: failedIds.length });
});

adminRoutes.get('/logs', async (c) => {
  const db = c.get('supabaseAdmin');
  const type = c.req.query('type');
  const limit = Math.min(Math.max(Number(c.req.query('limit') ?? 50) || 50, 1), 100);
  if (type !== 'email' && type !== 'publish') return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  if (type === 'email') {
    const { data, error } = await db
      .from('email_logs')
      .select('id, recipient, template_name, subject, status, provider_message_id, error_message, created_at')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
    return c.json({ logs: data ?? [] });
  }

  const { data, error } = await db
    .from('publish_logs')
    .select('id, post_id, post_target_id, platform, status, attempt, response_code, error_message, created_at')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  return c.json({ logs: data ?? [] });
});

adminRoutes.get('/publisher-status', async (c) => {
  const db = c.get('supabaseAdmin');
  const [latestRes, healthRes] = await Promise.all([
    db
      .from('publish_logs')
      .select('id, created_at, status, platform, post_id, post_target_id, attempt, error_message')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    db.rpc('get_admin_publisher_health'),
  ]);

  if (latestRes.error || healthRes.error) {
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }

  const health = healthRes.data ?? {
    pending_due_targets: 0,
    stale_processing_targets: 0,
    failed_targets: 0,
    published_24h: 0,
    failed_24h: 0,
    failed_by_platform: {},
  };

  return c.json({
    lastPublishLog: latestRes.data ?? null,
    health,
    failedTargets: health.failed_targets ?? 0,
    pendingDueTargets: health.pending_due_targets ?? 0,
    checkedAt: new Date().toISOString(),
  });
});
