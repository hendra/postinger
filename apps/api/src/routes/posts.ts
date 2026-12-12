import { Hono } from 'hono';
import { z } from 'zod';
import {
  CreateDraftSchema,
  CreatePostSchema,
  MESSAGES_ID,
  isPlatformAvailable,
} from '@jadwaloka/shared';
import { createSupabaseAdmin } from '@jadwaloka/db';
import { dispatchImmediatePublishing } from '../lib/background';
import { getBillingPublishableAccountIds, getWorkspacePlan } from '../lib/plans';
import {
  createDraftPost,
  createScheduledPost,
  validatePublishablePost,
} from '../lib/post-creation';
import { isPublishingDisabledInStaging, STAGING_PUBLISHING_DISABLED_MESSAGE } from '../lib/publishing-environment';
import { hasWorkspaceRole, workspaceMiddleware } from '../lib/workspace';
import { authMiddleware } from '../middleware/auth';
import { userRateLimit } from '../middleware/rate-limit';
import { runScheduledPublisher } from '../cron/publisher';
import {
  approveWorkspacePost,
  deleteOrCancelWorkspacePost,
  getWorkspacePost,
  listWorkspacePosts,
  rejectWorkspacePost,
  submitWorkspacePost,
  updateWorkspacePost,
  withdrawWorkspacePost,
} from '../services/posts';
import type { AppEnv } from '../types';

export const postRoutes = new Hono<AppEnv>();

postRoutes.use('*', authMiddleware);
postRoutes.use('*', workspaceMiddleware);

const UuidParamSchema = z.string().uuid();

function parsePostIdParam(postId: string): string | null {
  const parsed = UuidParamSchema.safeParse(postId.trim());
  return parsed.success ? parsed.data : null;
}

const PostCreateIntentSchema = z.object({
  saveAsDraft: z.boolean({ invalid_type_error: MESSAGES_ID.INVALID_INPUT }).optional(),
  status: z
    .enum(['draft', 'pending_approval', 'scheduled'], { message: MESSAGES_ID.INVALID_INPUT })
    .optional(),
  publishNow: z.boolean({ invalid_type_error: MESSAGES_ID.INVALID_INPUT }).optional(),
});

async function parseOptionalJsonBody(c: {
  req: { text: () => Promise<string> };
}): Promise<{ ok: true; data: unknown } | { ok: false }> {
  const rawText = await c.req.text();
  if (rawText.trim().length === 0) {
    return { ok: true, data: {} };
  }
  try {
    return { ok: true, data: JSON.parse(rawText) };
  } catch {
    return { ok: false };
  }
}

postRoutes.get('/', async (c) => {
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');
  const rawLimit = c.req.query('limit');
  const result = await listWorkspacePosts({
    db: supabaseUser,
    workspaceId: workspace.id,
    limit: rawLimit !== undefined ? Number(rawLimit) : undefined,
    cursor: c.req.query('cursor') ?? null,
    from: c.req.query('from') ?? null,
    to: c.req.query('to') ?? null,
    status: c.req.query('status') ?? null,
  });

  if (!result.ok) {
    return c.json({ error: result.message }, result.status as any);
  }
  return c.json({ items: result.items, nextCursor: result.nextCursor }, 200);
});

postRoutes.get('/:id', async (c) => {
  const postId = parsePostIdParam(c.req.param('id'));
  if (!postId) {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  }
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');
  const result = await getWorkspacePost({
    db: supabaseUser,
    workspaceId: workspace.id,
    postId,
  });

  if (!result.ok) {
    return c.json({ error: result.message }, result.status as any);
  }
  return c.json({ post: result.post }, 200);
});

postRoutes.post('/', userRateLimit('posts:create', 20, 60_000), async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  }

  const intentParsed = PostCreateIntentSchema.safeParse(rawBody);
  if (!intentParsed.success) {
    return c.json(
      { error: intentParsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT },
      400
    );
  }

  const { saveAsDraft, status, publishNow: requestedPublishNow } = intentParsed.data;
  const wantsDraft = saveAsDraft === true || status === 'draft';
  const wantsPendingApproval = status === 'pending_approval';

  if (saveAsDraft === true && (status === 'scheduled' || status === 'pending_approval')) {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  }
  if ((wantsDraft || wantsPendingApproval) && requestedPublishNow === true) {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  }

  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');
  const env = c.env;
  const supabaseAdmin = createSupabaseAdmin(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);

  if (wantsDraft) {
    const parsedDraft = CreateDraftSchema.safeParse(rawBody);
    if (!parsedDraft.success) {
      return c.json(
        { error: parsedDraft.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT },
        400
      );
    }

    const created = await createDraftPost({
      db: supabaseAdmin,
      adminDb: supabaseAdmin,
      env,
      workspaceId: workspace.id,
      userId: user.id,
      input: parsedDraft.data,
    });
    if (!created.ok) return c.json({ error: created.error }, created.status as any);
    return c.json({ post: created.post, targets: created.targets ?? [], dispatch: 'draft' }, 201);
  }

  if (wantsPendingApproval) {
    const parsedDraft = CreateDraftSchema.safeParse(rawBody);
    if (!parsedDraft.success) {
      return c.json(
        { error: parsedDraft.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT },
        400
      );
    }

    const validation = await validatePublishablePost({
      db: supabaseUser,
      adminDb: supabaseAdmin,
      env,
      workspaceId: workspace.id,
      caption: parsedDraft.data.caption,
      targetAccountIds: parsedDraft.data.targetAccountIds,
      mediaAssetIds: parsedDraft.data.mediaAssetIds,
      platformOptions: parsedDraft.data.platformOptions,
      mediaMetadata: parsedDraft.data.mediaMetadata,
      mediaMetadataList: parsedDraft.data.mediaMetadataList,
      allowExtraPlatformOptions: false,
      validatePlatformOptionsSchema: true,
    });
    if (!validation.ok) {
      return c.json({ error: validation.error }, validation.status as any);
    }

    const created = await createDraftPost({
      db: supabaseAdmin,
      adminDb: supabaseAdmin,
      env,
      workspaceId: workspace.id,
      userId: user.id,
      input: parsedDraft.data,
    });
    if (!created.ok) return c.json({ error: created.error }, created.status as any);

    const submitted = await submitWorkspacePost({
      db: supabaseAdmin,
      adminDb: supabaseAdmin,
      env,
      workspaceId: workspace.id,
      postId: created.post.id,
      userId: user.id,
      role: workspace.role,
      input: { scheduledAt: parsedDraft.data.scheduledAt ?? null },
    });
    if (!submitted.ok) {
      await deleteOrCancelWorkspacePost({
        db: supabaseAdmin,
        adminDb: supabaseAdmin,
        workspaceId: workspace.id,
        postId: created.post.id,
        userId: user.id,
        role: workspace.role,
      });
      return c.json({ error: submitted.message }, submitted.status as any);
    }

    return c.json(
      { post: submitted.post, targets: created.targets ?? [], dispatch: 'pending_approval' },
      201
    );
  }

  if (!hasWorkspaceRole(workspace.role, ['owner', 'admin'])) {
    return c.json({ error: MESSAGES_ID.APPROVAL_REQUIRED }, 403);
  }

  const parsed = CreatePostSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT }, 400);
  }

  const {
    caption,
    scheduledAt: requestedScheduledAt,
    targetAccountIds,
    mediaAssetIds,
    platformOptions,
    publishNow,
    mediaMetadata,
    mediaMetadataList,
  } = parsed.data;
  const publishingConsent = (rawBody as any)?.publishingConsent;

  // Immediate publishing reuses the scheduled pipeline: the post is stored as
  // `scheduled` with a due timestamp, then the existing claim/publish/finalize
  // run is dispatched right after commit. Claiming is atomic, so a concurrent
  // cron pass cannot publish the same target twice.
  const scheduledAt = publishNow ? new Date().toISOString() : requestedScheduledAt;

  const created = await createScheduledPost({
    db: supabaseAdmin,
    adminDb: supabaseAdmin,
    env,
    workspaceId: workspace.id,
    userId: user.id,
    planId: getWorkspacePlan(workspace),
    input: {
      caption,
      scheduledAt,
      targetAccountIds,
      mediaAssetIds,
      platformOptions,
      publishNow,
      mediaMetadata,
      mediaMetadataList,
      publishingConsent,
      publishingConsentTrusted: true,
      publishingConsentUserId: user.id,
    },
  });
  if (!created.ok) {
    return c.json(
      created.code === 'QUOTA_EXCEEDED'
        ? { error: created.error, code: created.code }
        : { error: created.error },
      created.status as any
    );
  }
  const { post, targets } = created;

  // `dispatch` tells the client whether the immediate background run started.
  // It is never a claim that the post was published.
  let dispatch: 'scheduled' | 'immediate' | 'fallback' = 'scheduled';
  if (publishNow) {
    dispatch = await dispatchImmediatePublishing({
      env,
      postId: post.id,
      correlationId: c.get('correlationId'),
      observability: c.get('observability'),
      getDispatcher: () => c.executionCtx,
      runPublisher: () => runScheduledPublisher(env),
    });
  }

  return c.json({ post, targets: targets ?? [], dispatch }, 201);
});

postRoutes.patch('/:id', async (c) => {
  const postId = parsePostIdParam(c.req.param('id'));
  if (!postId) {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  }
  const rawBody = await c.req.json().catch(() => null);
  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseAdmin = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  const publishingConsent = rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)
    ? (rawBody as any).publishingConsent
    : undefined;
  const result = await updateWorkspacePost({
    db: supabaseAdmin,
    adminDb: supabaseAdmin,
    env: c.env,
    workspaceId: workspace.id,
    postId,
    userId: user.id,
    role: workspace.role,
    planId: getWorkspacePlan(workspace),
    input: rawBody,
    publishingConsent,
    publishingConsentTrusted: true,
    publishingConsentUserId: user.id,
  });

  if (!result.ok) {
    return c.json(
      result.code === 'QUOTA_EXCEEDED'
        ? { error: result.message, code: result.code }
        : { error: result.message },
      result.status as any
    );
  }
  return c.json({ post: result.post });
});

postRoutes.post('/:id/submit', async (c) => {
  const postId = parsePostIdParam(c.req.param('id'));
  if (!postId) {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  }
  const parsedBody = await parseOptionalJsonBody(c);
  if (!parsedBody.ok) {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  }

  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseAdmin = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  const result = await submitWorkspacePost({
    db: supabaseAdmin,
    adminDb: supabaseAdmin,
    env: c.env,
    workspaceId: workspace.id,
    postId,
    userId: user.id,
    role: workspace.role,
    input: parsedBody.data,
  });

  if (!result.ok) {
    return c.json({ error: result.message }, result.status as any);
  }
  return c.json({ post: result.post }, 200);
});

postRoutes.post('/:id/withdraw', async (c) => {
  const postId = parsePostIdParam(c.req.param('id'));
  if (!postId) {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  }
  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseAdmin = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  const result = await withdrawWorkspacePost({
    db: supabaseAdmin,
    workspaceId: workspace.id,
    postId,
    userId: user.id,
    role: workspace.role,
  });

  if (!result.ok) {
    return c.json({ error: result.message }, result.status as any);
  }
  return c.json({ post: result.post }, 200);
});

postRoutes.post('/:id/approve', async (c) => {
  const postId = parsePostIdParam(c.req.param('id'));
  if (!postId) {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  }
  const parsedBody = await parseOptionalJsonBody(c);
  if (!parsedBody.ok) {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  }

  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseAdmin = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  const publishingConsent = parsedBody.data && typeof parsedBody.data === 'object' && !Array.isArray(parsedBody.data)
    ? (parsedBody.data as any).publishingConsent
    : undefined;
  const result = await approveWorkspacePost({
    db: supabaseAdmin,
    adminDb: supabaseAdmin,
    env: c.env,
    workspaceId: workspace.id,
    postId,
    userId: user.id,
    role: workspace.role,
    planId: getWorkspacePlan(workspace),
    input: parsedBody.data,
    publishingConsent,
    publishingConsentTrusted: true,
    publishingConsentUserId: user.id,
    getExecutionCtx: () => c.executionCtx,
    correlationId: c.get('correlationId'),
  });

  if (!result.ok) {
    return c.json(
      result.code === 'QUOTA_EXCEEDED'
        ? { error: result.message, code: result.code }
        : { error: result.message },
      result.status as any
    );
  }
  return c.json({ post: result.post, dispatch: result.dispatch }, 200);
});

postRoutes.post('/:id/reject', async (c) => {
  const postId = parsePostIdParam(c.req.param('id'));
  if (!postId) {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  }
  const parsedBody = await parseOptionalJsonBody(c);
  if (!parsedBody.ok) {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  }

  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseAdmin = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  const result = await rejectWorkspacePost({
    db: supabaseAdmin,
    workspaceId: workspace.id,
    postId,
    userId: user.id,
    role: workspace.role,
    input: parsedBody.data,
  });

  if (!result.ok) {
    return c.json({ error: result.message }, result.status as any);
  }
  return c.json({ post: result.post }, 200);
});

postRoutes.post('/:id/targets/:targetId/resume', async (c) => {
  if (isPublishingDisabledInStaging(c.env)) {
    return c.json({ error: STAGING_PUBLISHING_DISABLED_MESSAGE, code: 'INVALID_STATE' }, 409);
  }

  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');

  const postId = parsePostIdParam(c.req.param('id'));
  if (!postId) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  const targetIdParsed = UuidParamSchema.safeParse(c.req.param('targetId').trim());
  if (!targetIdParsed.success) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  const targetId = targetIdParsed.data;

  if (!hasWorkspaceRole(workspace.role, ['owner', 'admin'])) {
    return c.json({ error: MESSAGES_ID.APPROVAL_REQUIRED }, 403);
  }

  const { data: post, error: postErr } = await supabaseUser
    .from('posts')
    .select('id, status, workspace_id, scheduled_at')
    .eq('id', postId)
    .eq('workspace_id', workspace.id)
    .maybeSingle();
  if (postErr) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  if (!post) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 404);
  if (!['scheduled', 'processing', 'partial_failed', 'failed'].includes(String((post as any).status))) {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 409);
  }
  const scheduledAt = (post as any).scheduled_at ? Date.parse(String((post as any).scheduled_at)) : NaN;
  if (!Number.isFinite(scheduledAt) || scheduledAt <= Date.now()) {
    return c.json({ error: MESSAGES_ID.RESUME_REQUIRES_RESCHEDULE }, 409);
  }

  const { data: target, error: targetErr } = await supabaseUser
    .from('post_targets')
    .select('id, post_id, social_account_id, platform, status')
    .eq('id', targetId)
    .eq('post_id', postId)
    .maybeSingle();
  if (targetErr) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  if (!target) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 404);
  if ((target as any).status !== 'paused') {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 409);
  }

  const platform = String((target as any).platform);
  if (!isPlatformAvailable(platform as any)) {
    return c.json({ error: MESSAGES_ID.PLATFORM_UNAVAILABLE }, 409);
  }

  const publishable = await getBillingPublishableAccountIds(supabaseUser, workspace.id);
  if (!publishable || !publishable.has(String((target as any).social_account_id))) {
    return c.json({ error: MESSAGES_ID.QUOTA_ACCOUNTS_EXCEEDED }, 409);
  }

  const { data: updated, error: updateErr } = await supabaseUser
    .from('post_targets')
    .update({
      status: 'pending',
      locked_at: null,
      next_retry_at: null,
      last_error: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', targetId)
    .eq('post_id', postId)
    .eq('status', 'paused')
    .select('id, status')
    .maybeSingle();
  if (updateErr) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  if (!updated) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 409);

  // Ensure post is schedulable again if it was left in a terminal/processing mismatch.
  await supabaseUser
    .from('posts')
    .update({ status: 'scheduled', updated_at: new Date().toISOString() })
    .eq('id', postId)
    .eq('workspace_id', workspace.id)
    .in('status', ['partial_failed', 'failed']);

  return c.json({ target: updated });
});

postRoutes.delete('/:id', async (c) => {
  const postId = parsePostIdParam(c.req.param('id'));
  if (!postId) {
    return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  }
  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseAdmin = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);

  const result = await deleteOrCancelWorkspacePost({
    db: supabaseAdmin,
    adminDb: supabaseAdmin,
    env: c.env,
    workspaceId: workspace.id,
    postId,
    userId: user.id,
    role: workspace.role,
  });

  if (!result.ok) {
    return c.json({ error: result.message }, result.status as any);
  }
  return c.json({ ok: true, id: result.id, action: result.action });
});
