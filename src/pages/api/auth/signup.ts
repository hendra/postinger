// POST /api/auth/signup — Email signup (demo, hash in prod with bcrypt / argon2)
export const prerender = false;
import { sendEmail } from '../../../lib/email';
export async function POST({ request, locals }) {
  const { env } = locals.runtime;
  const { email, name, password } = await request.json().catch(() => ({}));
  if (!email?.includes('@') || !password || password.length < 8) return new Response(JSON.stringify({ ok: false, error: 'Email / password tidak valid (min 8 karakter)' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  try {
    if (env.DB) await env.DB.prepare('INSERT INTO users (id, email, name, provider, password_hash) VALUES (?, ?, ?, ?, ?)').bind(crypto.randomUUID(), email.toLowerCase(), name || '', 'email', 'HASH_IN_PROD:' + password.length).run();
    try{ await sendEmail(env, email.toLowerCase(), 'welcome', { name }); }catch(e){ console.error('welcome email failed', e); }
    return new Response(JSON.stringify({ ok: true, message: 'Akun dibuat. Silakan masuk.' }), { headers: { 'Content-Type': 'application/json' } });
  } catch { return new Response(JSON.stringify({ ok: false, error: 'Email sudah terdaftar' }), { status: 409, headers: { 'Content-Type': 'application/json' } }); }
}
