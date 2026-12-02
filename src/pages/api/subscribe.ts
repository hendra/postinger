// POST /api/subscribe — Cloudflare Worker API route (Astro SSR)
// Runs on the Worker, not Pages Functions. Has access to Astro.locals.runtime.env
export const prerender = false;

export async function POST({ request, locals }) {
  try {
    const data = await request.json().catch(() => ({}));
    const email = (data.email || '').toString().trim();

    if (!email || !email.includes('@')) {
      return new Response(JSON.stringify({ ok: false, error: 'Email tidak valid' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // Access Cloudflare bindings here:
    // const { env } = locals.runtime;
    // await env.DB.prepare('INSERT INTO signups (email) VALUES (?)').bind(email).run();
    // await env.CACHE.put(`signup:${email}`, new Date().toISOString());
    console.log('[Postinger] New signup:', email);

    return new Response(JSON.stringify({ ok: true, message: 'Berhasil! Cek email kamu.' }), {
      headers: { 'Content-Type': 'application/json' }
    });
  } catch (e) {
    console.error(e);
    return new Response(JSON.stringify({ ok: false, error: 'Server error' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}

export async function GET() {
  return new Response(JSON.stringify({ ok: true, message: 'Postinger API ready (Worker)' }), {
    headers: { 'Content-Type': 'application/json' }
  });
}
