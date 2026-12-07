import { Hono } from 'hono';
import { createScheduledPost } from '../lib/post-creation';
import { authMiddleware } from '../middleware/auth';
import { workspaceMiddleware } from '../lib/workspace';
import { userRateLimit } from '../middleware/rate-limit';
import { MESSAGES_ID, CreatePostSchema } from '@postinger/shared';
import { createSupabaseAdmin } from '@postinger/db';
import { dispatchInBackground } from '../lib/background';
import { runScheduledPublisher } from '../cron/publisher';
import {
  cancelWorkspacePost,
  listWorkspacePosts,
  updateWorkspacePost,
} from '../services/posts';
import type { AppEnv } from '../types';

export const postRoutes = new Hono<AppEnv>();

postRoutes.use('*', authMiddleware);
postRoutes.use('*', workspaceMiddleware);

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

postRoutes.post('/', userRateLimit('posts:create', 20, 60_000), async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const parsed = CreatePostSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT }, 400);
  }

  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');
  const env = c.env;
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

  // Immediate publishing reuses the scheduled pipeline: the post is stored as
  // `scheduled` with a due timestamp, then the existing claim/publish/finalize
  // run is dispatched right after commit. Claiming is atomic, so a concurrent
  // cron pass cannot publish the same target twice.
  const scheduledAt = publishNow ? new Date().toISOString() : requestedScheduledAt;


  const supabaseAdmin = createSupabaseAdmin(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  const created = await createScheduledPost({
    db: supabaseUser,
    adminDb: supabaseAdmin,
    env,
    workspaceId: workspace.id,
    userId: user.id,
    input: {
      caption,
      scheduledAt,
      targetAccountIds,
      mediaAssetIds,
      platformOptions,
      publishNow,
      mediaMetadata,
      mediaMetadataList,
    },
  });
  if (!created.ok) return c.json({ error: created.error }, created.status as any);
  const { post, targets } = created;

  // `dispatch` tells the client whether the immediate background run started.
  // It is never a claim that the post was published.
  let dispatch: 'scheduled' | 'immediate' | 'fallback' = 'scheduled';
  if (publishNow) {
    dispatch = dispatchInBackground(
      () => c.executionCtx,
      () => runScheduledPublisher(env)
    )
      ? 'immediate'
      : 'fallback';
  }

  return c.json({ post, targets: targets ?? [], dispatch }, 201);
});

postRoutes.patch('/:id', async (c) => {
  const postId = c.req.param('id');
  const rawBody = await c.req.json().catch(() => null);
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');
  const result = await updateWorkspacePost({
    db: supabaseUser,
    adminDb: createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY),
    env: c.env,
    workspaceId: workspace.id,
    postId,
    input: rawBody,
  });

  if (!result.ok) {
    return c.json({ error: result.message }, result.status as any);
  }
  return c.json({ post: result.post });
});

postRoutes.delete('/:id', async (c) => {
  const postId = c.req.param('id');
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');

  const result = await cancelWorkspacePost({
    db: supabaseUser,
    workspaceId: workspace.id,
    postId,
  });

  if (!result.ok) {
    return c.json({ error: result.message }, result.status as any);
  }
  return c.json({ ok: true });
});
