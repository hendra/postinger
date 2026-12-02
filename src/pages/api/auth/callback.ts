// GET /api/auth/callback?code=...&state=... — Exchange code, create user in D1, set session
export const prerender = false;
export async function GET({ url, locals, cookies, redirect }) {
  const { env } = locals.runtime;
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const savedState = cookies.get('oauth_state')?.value;
  if (!code || !state || state !== savedState) return new Response('Invalid OAuth state', { status: 400 });
  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: `${env.PUBLIC_SITE_URL}/api/auth/callback`,
        grant_type: 'authorization_code'
      })
    });
    const tokens = await tokenRes.json();
    if (!tokens.access_token) return new Response('Gagal tukar token Google', { status: 400 });
    const userRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${tokens.access_token}` } });
    const profile = await userRes.json();
    // Save / upsert user in D1
    const id = crypto.randomUUID();
    if (env.DB) {
      await env.DB.prepare('INSERT INTO users (id, email, name, avatar_url, provider, google_id, last_login_at) VALUES (?, ?, ?, ?, ?, ?, datetime(\'now\')) ON CONFLICT(email) DO UPDATE SET name=excluded.name, avatar_url=excluded.avatar_url, google_id=excluded.google_id, last_login_at=datetime(\'now\')').bind(id, profile.email, profile.name, profile.picture, 'google', profile.sub).run();
    }
    cookies.set('postinger_session', profile.sub, { path: '/', httpOnly: true, secure: true, sameSite: 'lax', maxAge: 2592000 });
    cookies.delete('oauth_state', { path: '/' });
    return redirect('/signup?google=success', 302);
  } catch (e) {
    console.error(e);
    return new Response('OAuth callback error', { status: 500 });
  }
}
