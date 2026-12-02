// Helpers for Google OAuth + session cookie (Worker)
export function getGoogleAuthUrl(env: Env, state: string) {
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID || env.PUBLIC_GOOGLE_CLIENT_ID,
    redirect_uri: `${env.PUBLIC_SITE_URL || 'https://postinger.id'}/api/auth/callback`,
    response_type: 'code',
    scope: 'openid email profile',
    access_type: 'offline',
    prompt: 'consent',
    state
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}
export function sessionCookie(userId: string) {
  // In production, sign this with SESSION_SECRET (HMAC) + use httpOnly secure cookie via Workers
  return `postinger_session=${userId}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`;
}
