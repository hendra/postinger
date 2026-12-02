export const prerender = false;
export async function POST({ request, locals }) {
  try {
    const { env } = locals.runtime;
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    // KV Rate limit: 5 signups / 60s per IP
    if (env.CACHE) {
      const key = `ratelimit:signup:${ip}`;
      const count = parseInt((await env.CACHE.get(key)) || '0', 10);
      if (count >= 5) return new Response(JSON.stringify({ ok: false, error: 'Terlalu banyak percobaan. Coba lagi 1 menit.' }), { status: 429, headers: { 'Content-Type': 'application/json' } });
      await env.CACHE.put(key, String(count + 1), { expirationTtl: 60 });
    }
    const data = await request.json().catch(() => ({}));
    const email = (data.email || '').toString().trim().toLowerCase();
    if (!email || !email.includes('@')) return new Response(JSON.stringify({ ok: false, error: 'Email tidak valid' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    // D1 — save signup (idempotent)
    if (env.DB) {
      await env.DB.prepare('INSERT OR IGNORE INTO signups (id, email, source) VALUES (?, ?, ?)').bind(crypto.randomUUID(), email, data.source || 'landing').run();
    }
    // KV — cache latest signup for fast dashboard / GEO
    if (env.CACHE) await env.CACHE.put(`signup:${email}`, JSON.stringify({ email, at: new Date().toISOString() }), { expirationTtl: 86400 });
    return new Response(JSON.stringify({ ok: true, message: 'Berhasil! Cek email kamu.' }), { headers: { 'Content-Type': 'application/json' } });
  } catch (e) {
    console.error(e);
    return new Response(JSON.stringify({ ok: false, error: 'Server error' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }
}
export async function GET() { return new Response(JSON.stringify({ ok: true, message: 'Postinger API ready (Worker + D1 + KV)' }), { headers: { 'Content-Type': 'application/json' } }); }
