export const prerender = false;
export async function POST({ request, locals }) {
  const { env } = locals.runtime;
  const { email } = await request.json().catch(() => ({}));
  if (!email?.includes('@')) return new Response(JSON.stringify({ ok: false, error: 'Email tidak valid' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  // Demo: check user exists in D1
  let user = null;
  if (env.DB) user = await env.DB.prepare('SELECT id, email, name, plan FROM users WHERE email = ?').bind(email.toLowerCase()).first();
  if (!user) return new Response(JSON.stringify({ ok: false, error: 'Akun tidak ditemukan. Daftar dulu.' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  return new Response(JSON.stringify({ ok: true, user }), { headers: { 'Content-Type': 'application/json', 'Set-Cookie': `postinger_session=${user.id}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000` } });
}
