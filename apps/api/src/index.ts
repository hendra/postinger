import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { MESSAGES_ID } from '@postinger/shared';
import { adminRoutes } from './routes/admin';
import { healthRoutes } from './routes/health';
import { postRoutes } from './routes/posts';
import { socialAccountRoutes } from './routes/social-accounts';
import { subscribeRoutes } from './routes/subscribe';
import { uploadRoutes } from './routes/uploads';
import type { AppEnv } from './types';

const ALLOWED_ORIGINS = new Set([
  'https://postinger.id',
  'https://www.postinger.id',
  'https://app.postinger.id',
  'https://admin.postinger.id',
]);

export const app = new Hono<AppEnv>();

app.use(
  '*',
  cors({
    origin: (origin, c) => {
      if (!origin) return '*';
      if (ALLOWED_ORIGINS.has(origin)) return origin;
      if (
        origin === c.env.FRONTEND_SITE_URL ||
        origin === c.env.FRONTEND_APP_URL ||
        origin === c.env.FRONTEND_ADMIN_URL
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
app.route('/v1/posts', postRoutes);
app.route('/v1/social-accounts', socialAccountRoutes);
app.route('/v1/admin', adminRoutes);

app.notFound((c) => c.json({ error: 'Endpoint tidak ditemukan.' }, 404));

app.onError((err, c) => {
  console.error('Unhandled API error:', err);
  return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
});

import { runScheduledPublisher } from './cron/publisher';
import type { Env } from './types';

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runScheduledPublisher(env));
  },
};
