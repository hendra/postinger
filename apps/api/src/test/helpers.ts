import { mock } from 'bun:test';
import type { Env } from '../types';

export const TEST_ENV: Env = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  TOKEN_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  TIGRIS_ACCESS_KEY_ID: 'tid_test',
  TIGRIS_SECRET_ACCESS_KEY: 'tsec_test',
  TIGRIS_BUCKET: 'postinger-media',
  TIGRIS_ENDPOINT: 'https://fly.storage.tigris.dev',
  TIGRIS_REGION: 'auto',
  MEDIA_PUBLIC_BASE_URL: 'https://media.postinger.id',
  BREVO_API_KEY: 'xkeysib-test',
  BREVO_SENDER_EMAIL: 'noreply@postinger.id',
  BREVO_SENDER_NAME: 'Postinger.id',
  FRONTEND_APP_URL: 'https://app.postinger.test',
  FRONTEND_ADMIN_URL: 'https://admin.postinger.test',
  FRONTEND_SITE_URL: 'https://postinger.test',
  GOOGLE_CLIENT_ID: 'test-google-client-id',
  GOOGLE_CLIENT_SECRET: 'test-google-secret',
  META_APP_ID: 'test-meta-app-id',
  META_APP_SECRET: 'test-meta-secret',
  META_INSTAGRAM_LOGIN_CONFIG_ID: 'test-ig-config-id',
  TIKTOK_CLIENT_KEY: 'test-tiktok-client-key',
  TIKTOK_CLIENT_SECRET: 'test-tiktok-secret',
  THREADS_APP_ID: 'test-threads-app-id',
  THREADS_APP_SECRET: 'test-threads-app-secret',
  PINTEREST_APP_ID: 'test-pinterest-app-id',
  PINTEREST_APP_SECRET: 'test-pinterest-app-secret',
  SLACK_BOT_TOKEN: '',
  SLACK_CHANNEL_ID: '',
  SUPABASE_SIGNUP_WEBHOOK_SECRET: '',
};

export const USER_ID = '11111111-1111-4111-8111-111111111111';
export const ACCOUNT_ID = '22222222-2222-4222-8222-222222222222';

export function createBuilder(result: { data?: unknown; error?: unknown; count?: number | null }) {
  const chain: Record<string, unknown> = {};
  const methods = [
    'select', 'insert', 'update', 'upsert', 'delete', 'eq', 'neq', 'gte', 'lt', 'lte',
    'in', 'is', 'or', 'order', 'limit', 'single', 'maybeSingle', 'not',
  ];
  for (const m of methods) {
    chain[m] = mock(() => chain);
  }
  chain.then = (resolve: (val: unknown) => unknown) => Promise.resolve(result).then(resolve);
  return chain;
}
