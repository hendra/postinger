// GET /api/auth/google — Redirect to Google OAuth consent
export const prerender = false;
import { getGoogleAuthUrl } from '../../../lib/auth';
export async function GET({ locals, cookies }) {
  const { env } = locals.runtime;
  const state = crypto.randomUUID();
  cookies.set('oauth_state', state, { path: '/', httpOnly: true, secure: true, sameSite: 'lax', maxAge: 600 });
  return Response.redirect(getGoogleAuthUrl(env, state), 302);
}
