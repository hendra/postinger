import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { MESSAGES_ID } from '@postinger/shared';
import { createSupabaseAdmin } from '@postinger/db';
import { createServerObservability } from '@postinger/observability/server';
import { classifyMcpPath, validateMcpOrigin } from './lib/mcp-path';
import { problemResponse } from './lib/problem-details';
import { sanitizeErrorForSlack, sendSlackMessage } from './lib/slack';
import { adminRoutes } from './routes/admin';
import { healthRoutes } from './routes/health';
import { meRoutes } from './routes/me';
import { postRoutes } from './routes/posts';
import { socialAccountRoutes } from './routes/social-accounts';
import { subscribeRoutes } from './routes/subscribe';
import { uploadRoutes } from './routes/uploads';
import { mediaRoutes } from './routes/media';
import { templateRoutes } from './routes/templates';
import { aiRoutes } from './routes/ai';
import { bulkRoutes } from './routes/bulk';
import { internalNotificationRoutes } from './routes/internal-notifications';
import { mcpRoutes } from './routes/mcp';
import { oauthApiRoutes, oauthRoutes, wellKnownRoutes } from './routes/oauth';
import { workspaceRoutes } from './routes/workspaces';
import { analyticsRoutes } from './routes/analytics';
import { apiV1Routes } from './routes/api-v1';
import { billingRoutes } from './routes/billing';
import { metaWebhookRoutes } from './routes/webhooks-meta';
import { runScheduledPublisher } from './cron/publisher';
import { processPendingYouTubeDeletions, verifyYouTubeAuthorizations } from './cron/youtube-auth';
import { applyDueBillingPlanChanges, reconcilePendingBillingPayments } from './cron/billing-reconcile';
import { syncWorkspaceAnalytics } from './cron/analytics-sync';
import type { AppEnv, Env, PublishingDispatchMessage } from './types';

const ALLOWED_ORIGINS = new Set([
  'https://postinger.id',
  'https://www.postinger.id',
  'https://app.postinger.id',
  'https://admin.postinger.id',
]);

export function createApp(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const requestLogger = logger();

  app.use('*', async (c, next) => {
    const requestId = c.req.header('cf-ray') || c.req.header('x-request-id') || crypto.randomUUID();
    const correlationId = c.req.header('x-correlation-id') || requestId;
    c.set('requestId', requestId);
    c.set('correlationId', correlationId);

    const env = (c.env ?? {}) as Partial<Env>;
    const environment = (env.POSTHOG_ENVIRONMENT?.trim()) ||
      (((env.API_PUBLIC_URL || '')).includes('localhost') ? 'development'
        : ((env.API_PUBLIC_URL || '')).includes('workers.dev') ? 'staging'
          : env.API_PUBLIC_URL ? 'production' : 'unknown');
    const observability = createServerObservability(env as unknown as Record<string, unknown>, {
      service: 'postinger-api',
      environment,
      release: env.POSTHOG_RELEASE,
    });
    const waitUntil = (() => {
      try { return c.executionCtx?.waitUntil?.bind(c.executionCtx); } catch { return undefined; }
    })();
    observability.withWaitUntil(waitUntil);
    c.set('observability', observability);

    const startedAt = Date.now();
    try {
      await next();
    } finally {
      // No-op flush for noop client; real client schedules delivery via waitUntil.
      // Avoid blocking response; flush is bounded when called.
      if (!waitUntil) {
        void observability.flush();
      }
      (void startedAt);
    }
  });

  app.use('*', async (c, next) => {
    if (c.req.path === '/v1/health') {
      return next();
    }
    return requestLogger(c, next);
  });

  const globalCorsMiddleware = cors({
    origin: (origin, c) => {
      if (!origin) return '*';
      if (ALLOWED_ORIGINS.has(origin)) return origin;
      const env = (c.env ?? {}) as Partial<Env>;
      if (
        origin === env.FRONTEND_SITE_URL ||
        origin === env.FRONTEND_APP_URL ||
        origin === env.FRONTEND_ADMIN_URL
      ) {
        return origin;
      }
      if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
        return origin;
      }
      if (/^(chrome|moz)-extension:\/\/[a-z0-9-]+$/i.test(origin)) {
        return origin;
      }
      return '';
    },
    allowHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Workspace-Id'],
    exposeHeaders: [
      'X-RateLimit-Limit',
      'X-RateLimit-Remaining',
      'X-RateLimit-Reset',
      'Retry-After',
      'Idempotent-Replayed',
    ],
    allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    maxAge: 86400,
  });

  const mcpCorsMiddleware = cors({
    origin: (origin, c) => {
      if (!origin) return '*';
      const decision = validateMcpOrigin(origin, (c.env ?? {}) as Env);
      return decision.ok ? origin : '';
    },
    allowHeaders: ['Content-Type', 'Authorization', 'Mcp-Session-Id', 'MCP-Protocol-Version', 'Last-Event-ID'],
    exposeHeaders: [
      'Mcp-Session-Id',
      'WWW-Authenticate',
      'X-RateLimit-Limit',
      'X-RateLimit-Remaining',
      'X-RateLimit-Reset',
      'Retry-After',
    ],
    allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    maxAge: 86400,
  });

  const oauthCorsMiddleware = cors({
    origin: '*',
    allowHeaders: ['Content-Type', 'Authorization', 'MCP-Protocol-Version'],
    allowMethods: ['GET', 'POST', 'OPTIONS'],
    maxAge: 86400,
  });

  app.use('*', async (c, next) => {
    const pathClass = classifyMcpPath(c.req.path, c.req.url);
    if (pathClass === 'none') {
      if (c.req.path.startsWith('/.well-known/') || c.req.path === '/oauth' || c.req.path.startsWith('/oauth/')) {
        return oauthCorsMiddleware(c, next);
      }
      return globalCorsMiddleware(c, next);
    }

    const originDecision = validateMcpOrigin(c.req.header('Origin'), c.env);
    if (!originDecision.ok) {
      return c.json({ error: originDecision.error }, 403);
    }

    // Ambiguous or alternate MCP-targeting paths are rejected fail-closed after Origin validation.
    if (pathClass !== 'exact') {
      return c.json({ error: 'Endpoint tidak ditemukan.' }, 404);
    }

    return mcpCorsMiddleware(c, next);
  });

  app.route('/.well-known', wellKnownRoutes);
  app.route('/oauth', oauthRoutes);
  app.route('/v1/oauth', oauthApiRoutes);
  app.route('/v1/health', healthRoutes);
  app.route('/v1/subscribe', subscribeRoutes);
  app.route('/v1/uploads', uploadRoutes);
  app.route('/v1/media', mediaRoutes);
  app.route('/v1/templates', templateRoutes);
  app.route('/v1/ai', aiRoutes);
  app.route('/v1/bulk', bulkRoutes);
  app.route('/v1/posts', postRoutes);
  app.route('/v1/social-accounts', socialAccountRoutes);
  app.route('/v1/me', meRoutes);
  app.route('/v1/admin', adminRoutes);
  app.route('/v1/internal/notifications', internalNotificationRoutes);
  app.route('/v1/mcp', mcpRoutes);
  app.route('/v1/workspaces', workspaceRoutes);
  app.route('/v1/analytics', analyticsRoutes);
  app.route('/v1/api', apiV1Routes);
  app.route('/v1/billing', billingRoutes);
  app.route('/v1/webhooks', metaWebhookRoutes);

  app.notFound((c) => {
    if (c.req.path.startsWith('/v1/api')) {
      return problemResponse(c, {
        status: 404,
        code: 'NOT_FOUND',
        title: 'Not Found',
        detail: 'Endpoint tidak ditemukan.',
      });
    }
    return c.json({ error: 'Endpoint tidak ditemukan.' }, 404);
  });

  app.onError((err, c) => {
    console.error('Unhandled API error:', err);

    const status = typeof (err as any)?.status === 'number' ? (err as any).status as number : 500;
    const method = c.req.method;
    const path = new URL(c.req.url).pathname;
    const requestId = c.get('requestId') || c.req.header('cf-ray') || c.req.header('x-request-id') || crypto.randomUUID();
    const correlationId = c.get('correlationId') || requestId;
    const timestamp = new Date().toISOString();
    const env = (c.env ?? {}) as Partial<Env>;
    const envName = (env.POSTHOG_ENVIRONMENT?.trim()) || (((env.API_PUBLIC_URL || '')).includes('localhost') ? 'development'
      : ((env.API_PUBLIC_URL || '')).includes('workers.dev') ? 'staging'
      : env.API_PUBLIC_URL ? 'production' : 'unknown');

    // Notify/capture only for unexpected unhandled server errors (5xx / unknown thrown errors).
    if (status >= 500) {
      const sanitized = sanitizeErrorForSlack(err);
      const text = [
        'Postinger API unexpected error',
        `Environment: ${envName}`,
        `Method: ${method}`,
        `Path: ${path}`,
        `Status: ${status}`,
        `Error: ${sanitized.name}: ${sanitized.message}`,
        `Request ID: ${requestId}`,
        `Correlation ID: ${correlationId}`,
        `Timestamp: ${timestamp}`,
      ].join('\n');

      const obs = c.get('observability');
      obs?.captureException(err, {
        service: 'postinger-api',
        environment: envName,
        release: env.POSTHOG_RELEASE,
        requestId,
        correlationId,
        operation: 'http.request',
        route: path,
        method,
        httpStatus: status,
        errorCategory: 'unknown',
      });

      const notify = () => sendSlackMessage(
        { botToken: env.SLACK_BOT_TOKEN, channelId: env.SLACK_CHANNEL_ID },
        text
      ).catch(() => undefined);

      try {
        const ctx = c.executionCtx;
        if (ctx && typeof ctx.waitUntil === 'function') {
          ctx.waitUntil(Promise.resolve().then(notify));
        } else {
          void notify();
        }
      } catch {
        void notify();
      }
    }

    if (c.req.path.startsWith('/v1/api')) {
      return problemResponse(c, {
        status: 500,
        code: 'INTERNAL_ERROR',
        title: 'Internal Server Error',
        detail: MESSAGES_ID.INTERNAL_ERROR,
      });
    }

    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  });

  return app;
}

export const app = createApp();

// Default export for Cloudflare Workers
export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response> {
    return app.fetch(request, env, ctx);
  },

  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    const environment = (env.POSTHOG_ENVIRONMENT?.trim()) || ((env.API_PUBLIC_URL || '').includes('localhost') ? 'development'
      : (env.API_PUBLIC_URL || '').includes('workers.dev') ? 'staging'
        : env.API_PUBLIC_URL ? 'production' : 'unknown');
    const obs = createServerObservability(env as unknown as Record<string, unknown>, {
      service: 'postinger-cron',
      environment,
      release: env.POSTHOG_RELEASE,
    });
    obs.withWaitUntil(ctx.waitUntil.bind(ctx));

    const captureCronError = (operation: string, error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`${operation} failed:`, message);
      obs.captureException(error, {
        service: 'postinger-cron',
        environment,
        release: env.POSTHOG_RELEASE,
        operation,
        errorCategory: 'unknown',
      });
    };

    const maintenance = Math.floor(_event.scheduledTime / 60_000) % 5 === 0;
    ctx.waitUntil(runScheduledPublisher(env, {
      observability: obs,
      waitUntil: ctx.waitUntil.bind(ctx),
      maintenance,
    }).catch((error) => {
      captureCronError('publisher.run', error);
    }));

    // These jobs previously shared the five-minute publisher cron. Preserve
    // their cadence now that publishing itself runs every minute.
    if (!maintenance) {
      ctx.waitUntil(obs.flush());
      return;
    }
    ctx.waitUntil(verifyYouTubeAuthorizations(env, 25).catch((error) => {
      captureCronError('youtube_auth.verify', error);
    }));
    ctx.waitUntil(processPendingYouTubeDeletions(env, 25).catch((error) => {
      captureCronError('youtube_auth.deletions', error);
    }));
    ctx.waitUntil(syncWorkspaceAnalytics(env, { limit: 20 }).catch((error) => {
      captureCronError('analytics.sync', error);
    }));
    ctx.waitUntil(applyDueBillingPlanChanges(env).then((stats) => {
      if (stats.applied > 0) {
        console.log(JSON.stringify({ event: 'billing.plan_changes.applied', ...stats }));
      }
    }).catch((error) => {
      captureCronError('billing.plan_changes', error);
    }));
    ctx.waitUntil(reconcilePendingBillingPayments(env).then((stats) => {
      if (stats.checked > 0 || stats.updated > 0 || stats.failed > 0) {
        console.log(JSON.stringify({ event: 'billing.reconcile.end', ...stats }));
      }
    }).catch((error) => {
      captureCronError('billing.reconcile', error);
    }));
    ctx.waitUntil(obs.flush());
  },

  async queue(batch: MessageBatch<PublishingDispatchMessage>, env: Env, ctx: ExecutionContext) {
    const environment = (env.POSTHOG_ENVIRONMENT?.trim()) || ((env.API_PUBLIC_URL || '').includes('localhost') ? 'development'
      : (env.API_PUBLIC_URL || '').includes('workers.dev') ? 'staging'
        : env.API_PUBLIC_URL ? 'production' : 'unknown');
    const obs = createServerObservability(env as unknown as Record<string, unknown>, {
      service: 'postinger-queue-consumer',
      environment,
      release: env.POSTHOG_RELEASE,
    });
    obs.withWaitUntil(ctx.waitUntil.bind(ctx));

    for (const message of batch.messages) {
      const body = message.body;
      if (
        !body || body.version !== 1 || typeof body.postId !== 'string' ||
        typeof body.correlationId !== 'string' ||
        !Number.isFinite(Date.parse(body.acceptedAt)) ||
        (body.kind !== undefined && body.kind !== 'dispatch' && body.kind !== 'confirmation') ||
        (body.kind === 'confirmation' && (!body.targetId || !body.lockedAt ||
          (body.externalPostId !== null && typeof body.externalPostId !== 'string')))
      ) {
        console.error(JSON.stringify({ event: 'publisher.queue.invalid_message', messageId: message.id }));
        message.ack();
        continue;
      }

      const receivedAt = new Date().toISOString();
      console.log(JSON.stringify({
        event: 'publisher.queue.received',
        messageId: message.id,
        postId: body.postId,
        correlationId: body.correlationId,
        acceptedAt: body.acceptedAt,
        receivedAt,
        acceptanceToDispatchMs: Math.max(0, Date.parse(receivedAt) - Date.parse(body.acceptedAt)),
      }));

      try {
        if (body.kind === 'confirmation') {
          const db = createSupabaseAdmin(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
          const { error: confirmError } = await db.rpc('confirm_published_target', {
            p_target_id: body.targetId,
            p_expected_locked_at: body.lockedAt,
            p_external_post_id: body.externalPostId,
          });
          if (confirmError) throw confirmError;
          const { data: target, error: readError } = await db.from('post_targets')
            .select('status').eq('id', body.targetId).eq('post_id', body.postId).maybeSingle();
          if (readError || target?.status !== 'published') throw readError ?? new Error('Provider confirmation remains unresolved');
          const { error: finalError } = await db.rpc('finalize_post', { p_post_id: body.postId });
          if (finalError) throw finalError;
          const { error: quotaError } = await db.rpc('finalize_billing_quota_slots_for_post', { p_post_id: body.postId, p_outcome: 'consumed' });
          if (quotaError) throw quotaError;
        } else {
          for (let batchIndex = 0; batchIndex < 2; batchIndex++) {
            const result = await runScheduledPublisher(env, {
              observability: obs,
              correlationId: body.correlationId,
              maintenance: false,
              dispatchPostId: body.postId,
              dispatchMessageId: message.id,
              dispatchReceivedAt: Date.parse(receivedAt),
            });
            if (result.claimed < 20) break;
          }
        }
        message.ack();
      } catch (error) {
        console.error(JSON.stringify({
          event: 'publisher.queue.consume_failed',
          messageId: message.id,
          postId: body.postId,
          correlationId: body.correlationId,
          error: error instanceof Error ? error.message : String(error),
        }));
        try {
          obs.captureException(error, {
            service: 'postinger-queue-consumer',
            environment,
            release: env.POSTHOG_RELEASE,
            operation: 'publisher.queue.consume',
            requestId: message.id,
            correlationId: body.correlationId,
            postId: body.postId,
            errorCategory: 'unknown',
          });
        } catch {
          // Retry the message even if the telemetry client is unavailable.
        }
        message.retry();
      }
    }

    ctx.waitUntil(obs.flush());
  },
};
