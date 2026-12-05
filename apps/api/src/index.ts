import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { MESSAGES_ID } from '@postinger/shared';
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
import { runScheduledPublisher } from './cron/publisher';
import type { AppEnv, Env } from './types';

const ALLOWED_ORIGINS = new Set([
  'https://postinger.id',
  'https://www.postinger.id',
  'https://app.postinger.id',
  'https://admin.postinger.id',
]);

function createApp(env: Env): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use('*', logger());

  app.use(
    '*',
    cors({
      origin: (origin, c) => {
        if (!origin) return '*';
        if (ALLOWED_ORIGINS.has(origin)) return origin;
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
        return '';
      },
      allowHeaders: ['Content-Type', 'Authorization'],
      allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      maxAge: 86400,
    })
  );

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

  app.notFound((c) => c.json({ error: 'Endpoint tidak ditemukan.' }, 404));

  app.onError((err, c) => {
    console.error('Unhandled API error:', err);
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  });

  return app;
}

// Create a default app instance for tests
// In production, use the default export which creates app per-request
let _envForTest: Env | undefined;
export const app = createApp({
  SUPABASE_URL: '',
  SUPABASE_ANON_KEY: '',
  SUPABASE_SERVICE_ROLE_KEY: '',
  TOKEN_ENCRYPTION_KEY: '',
  TIGRIS_ACCESS_KEY_ID: '',
  TIGRIS_SECRET_ACCESS_KEY: '',
  TIGRIS_BUCKET: '',
  MEDIA_PUBLIC_BASE_URL: '',
  BREVO_API_KEY: '',
  BREVO_SENDER_EMAIL: '',
  BREVO_SENDER_NAME: '',
  GOOGLE_CLIENT_ID: '',
  GOOGLE_CLIENT_SECRET: '',
  META_APP_ID: '',
  META_APP_SECRET: '',
  META_INSTAGRAM_LOGIN_CONFIG_ID: '',
  TIKTOK_CLIENT_KEY: '',
  TIKTOK_CLIENT_SECRET: '',
  THREADS_APP_ID: '',
  THREADS_APP_SECRET: '',
  PINTEREST_APP_ID: '',
  PINTEREST_APP_SECRET: '',
});

// Default export for Cloudflare Workers
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const app = createApp(env);
    return app.fetch(request, env, ctx);
  },

  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runScheduledPublisher(env));
  },
};