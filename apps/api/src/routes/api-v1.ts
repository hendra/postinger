import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  MESSAGES_ID,
  PresignUploadSchema,
  RestCreatePostSchema,
  RestUpdatePostSchema,
} from '@postinger/shared';
import { runScheduledPublisher } from '../cron/publisher';
import { dispatchInBackground } from '../lib/background';
import { paginatedJson, parsePaginationParams } from '../lib/pagination';
import { createScheduledPost } from '../lib/post-creation';
import { problemResponse, type ProblemCode } from '../lib/problem-details';
import { agentTokenAuthMiddleware, requireAgentScope } from '../middleware/agent-token-auth';
import { idempotencyMiddleware } from '../middleware/idempotency';
import { keyRateLimitMiddleware } from '../middleware/key-rate-limit';
import { listWorkspaceAccounts } from '../services/accounts';
import {
  getWorkspaceAnalyticsOverview,
  listWorkspacePostAnalytics,
  triggerWorkspaceAnalyticsSync,
} from '../services/analytics';
import {
  deleteWorkspaceMedia,
  getWorkspaceMedia,
  importWorkspaceMediaFromUrl,
  listWorkspaceMedia,
  presignWorkspaceUpload,
} from '../services/media';
import {
  cancelWorkspacePost,
  getWorkspacePost,
  listWorkspacePosts,
  publishWorkspacePostNow,
  updateWorkspacePost,
} from '../services/posts';
import type { AgentTokenScope, AppEnv } from '../types';

const PLACEHOLDER_OFFSET_MS = 365 * 24 * 60 * 60 * 1000;

const PROBLEM_TITLES: Record<ProblemCode, string> = {
  VALIDATION_ERROR: 'Validation Error',
  UNAUTHORIZED: 'Unauthorized',
  FORBIDDEN: 'Forbidden',
  NOT_FOUND: 'Not Found',
  RATE_LIMIT_EXCEEDED: 'Rate Limit Exceeded',
  IDEMPOTENCY_CONFLICT: 'Idempotency Conflict',
  IDEMPOTENCY_MISMATCH: 'Idempotency Key Mismatch',
  QUOTA_EXCEEDED: 'Quota Exceeded',
  INVALID_STATE: 'Invalid State',
  INTERNAL_ERROR: 'Internal Server Error',
};

function serviceErrorResponse(
  c: Context<AppEnv>,
  err: { status: number; code: ProblemCode; message: string }
): Response {
  return problemResponse(c, {
    status: err.status,
    code: err.code,
    title: PROBLEM_TITLES[err.code],
    detail: err.message,
  });
}

function statusToProblemCode(status: number): ProblemCode {
  if (status === 400) return 'VALIDATION_ERROR';
  if (status === 401) return 'UNAUTHORIZED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409) return 'INVALID_STATE';
  if (status === 429) return 'RATE_LIMIT_EXCEEDED';
  return 'INTERNAL_ERROR';
}

function zodValidationProblem(c: Context<AppEnv>, error: z.ZodError): Response {
  return problemResponse(c, {
    status: 400,
    code: 'VALIDATION_ERROR',
    title: PROBLEM_TITLES.VALIDATION_ERROR,
    detail: error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT,
    errors: error.issues.map((issue) => ({
      field: issue.path.length > 0 ? issue.path.join('.') : undefined,
      message: issue.message,
      code: issue.code,
    })),
  });
}

const UuidParamSchema = z.string().uuid();

function parseUuidParam(
  c: Context<AppEnv>,
  name = 'id'
): { ok: true; value: string } | { ok: false; response: Response } {
  const raw = c.req.param(name);
  const parsed = UuidParamSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      response: problemResponse(c, {
        status: 400,
        code: 'VALIDATION_ERROR',
        title: PROBLEM_TITLES.VALIDATION_ERROR,
        detail: MESSAGES_ID.INVALID_INPUT,
        errors: [{ field: name, message: 'Must be a valid UUID', code: 'invalid_string' }],
      }),
    };
  }
  return { ok: true, value: parsed.data };
}

export const apiV1Routes = new Hono<AppEnv>();

apiV1Routes.use('*', agentTokenAuthMiddleware);
apiV1Routes.use('*', keyRateLimitMiddleware());
apiV1Routes.use('*', idempotencyMiddleware);

apiV1Routes.get('/posts', requireAgentScope('read'), async (c) => {
  const page = parsePaginationParams(c);
  if (!page.ok) return page.response;

  const result = await listWorkspacePosts({
    db: c.get('supabaseAdmin'),
    workspaceId: c.get('workspace').id,
    limit: page.limit,
    cursor: page.cursor,
    from: c.req.query('from') ?? null,
    to: c.req.query('to') ?? null,
    status: c.req.query('status') ?? null,
    paginateRange: true,
  });

  if (!result.ok) return serviceErrorResponse(c, result);
  return paginatedJson(c, result.items, page.limit, result.nextCursor);
});

apiV1Routes.get('/posts/:id', requireAgentScope('read'), async (c) => {
  const id = parseUuidParam(c);
  if (!id.ok) return id.response;

  const result = await getWorkspacePost({
    db: c.get('supabaseAdmin'),
    workspaceId: c.get('workspace').id,
    postId: id.value,
  });

  if (!result.ok) return serviceErrorResponse(c, result);
  return c.json({ post: result.post }, 200);
});

apiV1Routes.post('/posts', async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const parsed = RestCreatePostSchema.safeParse(rawBody);
  if (!parsed.success) {
    return zodValidationProblem(c, parsed.error);
  }

  const {
    caption,
    scheduledAt: requestedScheduledAt,
    targetAccountIds,
    mediaAssetIds,
    platformOptions,
    publishNow,
  } = parsed.data;

  const requiredScope: AgentTokenScope = publishNow
    ? 'publish'
    : requestedScheduledAt
      ? 'schedule'
      : 'draft';

  const token = c.get('agentToken');
  if (!token || !token.scopes.includes(requiredScope)) {
    return problemResponse(c, {
      status: 403,
      code: 'FORBIDDEN',
      title: PROBLEM_TITLES.FORBIDDEN,
      detail: MESSAGES_ID.FORBIDDEN,
    });
  }

  const scheduledAt = publishNow
    ? new Date().toISOString()
    : requestedScheduledAt ?? new Date(Date.now() + PLACEHOLDER_OFFSET_MS).toISOString();

  const supabaseAdmin = c.get('supabaseAdmin');
  const created = await createScheduledPost({
    db: supabaseAdmin,
    adminDb: supabaseAdmin,
    env: c.env,
    workspaceId: c.get('workspace').id,
    userId: c.get('user').id,
    input: {
      caption,
      scheduledAt,
      targetAccountIds,
      mediaAssetIds,
      platformOptions,
      publishNow,
    },
  });

  if (!created.ok) {
    const code = statusToProblemCode(created.status);
    return serviceErrorResponse(c, {
      status: created.status,
      code,
      message: created.error,
    });
  }

  let dispatch: 'scheduled' | 'immediate' | 'fallback' = 'scheduled';
  if (publishNow) {
    dispatch = dispatchInBackground(
      () => c.executionCtx,
      () => runScheduledPublisher(c.env)
    )
      ? 'immediate'
      : 'fallback';
  }

  return c.json({ post: created.post, targets: created.targets ?? [], dispatch }, 201);
});

apiV1Routes.patch('/posts/:id', requireAgentScope('schedule'), async (c) => {
  const id = parseUuidParam(c);
  if (!id.ok) return id.response;

  const rawBody = await c.req.json().catch(() => null);
  const parsed = RestUpdatePostSchema.safeParse(rawBody);
  if (!parsed.success) {
    return zodValidationProblem(c, parsed.error);
  }

  const result = await updateWorkspacePost({
    db: c.get('supabaseAdmin'),
    workspaceId: c.get('workspace').id,
    postId: id.value,
    input: parsed.data,
  });

  if (!result.ok) return serviceErrorResponse(c, result);
  return c.json({ post: result.post }, 200);
});

apiV1Routes.post('/posts/:id/publish', requireAgentScope('publish'), async (c) => {
  const id = parseUuidParam(c);
  if (!id.ok) return id.response;

  const result = await publishWorkspacePostNow({
    db: c.get('supabaseAdmin'),
    env: c.env,
    workspaceId: c.get('workspace').id,
    postId: id.value,
    getExecutionCtx: () => c.executionCtx,
  });

  if (!result.ok) return serviceErrorResponse(c, result);
  return c.json({ post: result.post, dispatch: result.dispatch }, 202);
});

apiV1Routes.delete('/posts/:id', requireAgentScope('schedule'), async (c) => {
  const id = parseUuidParam(c);
  if (!id.ok) return id.response;

  const result = await cancelWorkspacePost({
    db: c.get('supabaseAdmin'),
    workspaceId: c.get('workspace').id,
    postId: id.value,
  });

  if (!result.ok) return serviceErrorResponse(c, result);
  return c.json({ id: result.id, status: 'cancelled' }, 200);
});

apiV1Routes.get('/media', requireAgentScope('read'), async (c) => {
  const page = parsePaginationParams(c);
  if (!page.ok) return page.response;

  const result = await listWorkspaceMedia({
    db: c.get('supabaseAdmin'),
    env: c.env,
    workspaceId: c.get('workspace').id,
    limit: page.limit,
    cursor: page.cursor,
    status: c.req.query('status') ?? null,
  });

  if (!result.ok) return serviceErrorResponse(c, result);
  return paginatedJson(c, result.items, page.limit, result.nextCursor);
});

apiV1Routes.get('/media/:id', requireAgentScope('read'), async (c) => {
  const id = parseUuidParam(c);
  if (!id.ok) return id.response;

  const result = await getWorkspaceMedia({
    db: c.get('supabaseAdmin'),
    env: c.env,
    workspaceId: c.get('workspace').id,
    mediaId: id.value,
  });

  if (!result.ok) return serviceErrorResponse(c, result);
  return c.json({ asset: result.asset }, 200);
});

apiV1Routes.post('/media/uploads', requireAgentScope('draft'), async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const parsed = PresignUploadSchema.safeParse(rawBody);
  if (!parsed.success) {
    return zodValidationProblem(c, parsed.error);
  }

  const result = await presignWorkspaceUpload({
    db: c.get('supabaseAdmin'),
    env: c.env,
    workspaceId: c.get('workspace').id,
    userId: c.get('user').id,
    input: parsed.data,
  });

  if (!result.ok) return serviceErrorResponse(c, result);
  return c.json(
    {
      asset: result.asset,
      uploadUrl: result.uploadUrl,
      publicUrl: result.publicUrl,
      expiresIn: result.expiresIn,
    },
    201
  );
});

apiV1Routes.post('/media/from-url', requireAgentScope('draft'), async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const result = await importWorkspaceMediaFromUrl({
    db: c.get('supabaseAdmin'),
    env: c.env,
    workspaceId: c.get('workspace').id,
    userId: c.get('user').id,
    input: rawBody,
  });

  if (!result.ok) return serviceErrorResponse(c, result);
  return c.json({ asset: result.asset }, 201);
});

apiV1Routes.delete('/media/:id', requireAgentScope('draft'), async (c) => {
  const id = parseUuidParam(c);
  if (!id.ok) return id.response;

  const result = await deleteWorkspaceMedia({
    db: c.get('supabaseAdmin'),
    env: c.env,
    workspaceId: c.get('workspace').id,
    mediaId: id.value,
  });

  if (!result.ok) return serviceErrorResponse(c, result);
  return c.json({ id: result.id, deleted: true }, 200);
});

apiV1Routes.get('/accounts', requireAgentScope('read'), async (c) => {
  const page = parsePaginationParams(c);
  if (!page.ok) return page.response;

  const result = await listWorkspaceAccounts({
    db: c.get('supabaseAdmin'),
    workspaceId: c.get('workspace').id,
    status: c.req.query('status') ?? null,
    platform: c.req.query('platform') ?? null,
    paginate: true,
    limit: page.limit,
    cursor: page.cursor,
  });

  if (!result.ok) return serviceErrorResponse(c, result);
  return paginatedJson(c, result.accounts, page.limit, result.nextCursor);
});

apiV1Routes.get('/whoami', requireAgentScope('read'), async (c) => {
  const workspace = c.get('workspace');
  const user = c.get('user');
  const agentToken = c.get('agentToken');
  if (!agentToken) {
    return serviceErrorResponse(c, {
      status: 401,
      code: 'UNAUTHORIZED',
      message: MESSAGES_ID.UNAUTHORIZED,
    });
  }

  const supabaseAdmin = c.get('supabaseAdmin');
  const authType = agentToken.authType ?? 'static';
  let label: string | null = null;

  try {
    if (authType === 'oauth') {
      const { data, error } = await supabaseAdmin
        .from('mcp_oauth_grants')
        .select('id, mcp_oauth_clients(client_name)')
        .eq('id', agentToken.id)
        .maybeSingle();

      if (!error && data) {
        const clientRel = (data as unknown as {
          mcp_oauth_clients?:
            | { client_name?: string | null }
            | { client_name?: string | null }[]
            | null;
        }).mcp_oauth_clients;
        const client = Array.isArray(clientRel) ? clientRel[0] : clientRel;
        label = client?.client_name ?? null;
      }
    } else {
      const { data, error } = await supabaseAdmin
        .from('workspace_agent_tokens')
        .select('name')
        .eq('id', agentToken.id)
        .maybeSingle();

      if (!error && data) {
        label = data.name ?? null;
      }
    }
  } catch {
    label = null;
  }

  return c.json(
    {
      workspace: {
        id: workspace.id,
        name: workspace.name,
        role: workspace.role,
      },
      user: {
        id: user.id,
        email: user.email,
      },
      auth: {
        type: authType,
        tokenId: agentToken.id,
        label,
        scopes: agentToken.scopes,
      },
    },
    200
  );
});

apiV1Routes.get('/analytics/overview', requireAgentScope('read'), async (c) => {
  const result = await getWorkspaceAnalyticsOverview({
    db: c.get('supabaseAdmin'),
    workspaceId: c.get('workspace').id,
    range: c.req.query('range') ?? null,
    platform: c.req.query('platform') ?? null,
    accountId: c.req.query('accountId') ?? null,
  });

  if (!result.ok) return serviceErrorResponse(c, result);
  return c.json(result.data, 200);
});

apiV1Routes.get('/analytics/posts', requireAgentScope('read'), async (c) => {
  const page = parsePaginationParams(c);
  if (!page.ok) return page.response;

  const result = await listWorkspacePostAnalytics({
    db: c.get('supabaseAdmin'),
    workspaceId: c.get('workspace').id,
    range: c.req.query('range') ?? null,
    platform: c.req.query('platform') ?? null,
    accountId: c.req.query('accountId') ?? null,
    limit: page.limit,
    cursor: page.cursor,
  });

  if (!result.ok) return serviceErrorResponse(c, result);
  return paginatedJson(c, result.items, page.limit, result.nextCursor);
});

apiV1Routes.post('/analytics/sync', requireAgentScope('publish'), async (c) => {
  const result = await triggerWorkspaceAnalyticsSync({
    db: c.get('supabaseAdmin'),
    env: c.env,
    workspaceId: c.get('workspace').id,
  });

  if (!result.ok) return serviceErrorResponse(c, result);
  return c.json(result.stats, 200);
});
