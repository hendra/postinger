import type { MiddlewareHandler } from 'hono';
import { createSupabaseAdmin, createSupabaseUser } from '@postinger/db';
import { MESSAGES_ID } from '@postinger/shared';
import type { AppEnv } from '../types';

/**
 * Checks for required environment variables and returns 500 error if missing.
 */
function validateEnv(env: AppEnv['Bindings']) {
  const missing = [];
  if (!env.SUPABASE_URL) missing.push('SUPABASE_URL');
  if (!env.SUPABASE_SERVICE_ROLE_KEY) missing.push('SUPABASE_SERVICE_ROLE_KEY');
  if (!env.SUPABASE_ANON_KEY) missing.push('SUPABASE_ANON_KEY');
  return missing;
}

/**
 * Verifies Supabase JWT from Authorization Bearer header and attaches user + scoped clients.
 */
export const authMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const missing = validateEnv(c.env);
  if (missing.length > 0) {
    return c.json({ error: `Server configuration error: Missing ${missing.join(', ')}` }, 500);
  }
  
  const authHeader = c.req.header('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return c.json({ error: MESSAGES_ID.UNAUTHORIZED }, 401);
  }

  const jwt = authHeader.slice('Bearer '.length).trim();
  if (!jwt) {
    return c.json({ error: MESSAGES_ID.UNAUTHORIZED }, 401);
  }

  const supabaseAdmin = createSupabaseAdmin(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY);
  const { data, error } = await supabaseAdmin.auth.getUser(jwt);

  if (error || !data.user) {
    return c.json({ error: MESSAGES_ID.UNAUTHORIZED }, 401);
  }

  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('role')
    .eq('id', data.user.id)
    .maybeSingle();

  const role = profile?.role === 'admin' ? 'admin' : 'user';

  c.set('user', {
    id: data.user.id,
    email: data.user.email ?? '',
    role,
  });
  c.set('jwt', jwt);
  c.set('supabaseAdmin', supabaseAdmin);
  c.set('supabaseUser', createSupabaseUser(c.env.SUPABASE_URL, c.env.SUPABASE_ANON_KEY, jwt));

  await next();
  c.header('Cache-Control', 'private, no-store');
};

/**
 * Requires the authenticated user to have role === 'admin'.
 */
export const adminMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = c.get('user');
  if (!user || user.role !== 'admin') {
    return c.json({ error: MESSAGES_ID.FORBIDDEN }, 403);
  }
  await next();
};
