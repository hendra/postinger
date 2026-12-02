// Cloudflare Pages Function — POST /api/subscribe
// Replace this stub with Resend / Loops / Mailchimp / D1 as needed.
export async function onRequestPost(context) {
  try {
    const data = await context.request.json().catch(() => ({}));
    const email = (data.email || '').toString().trim();
    if (!email || !email.includes('@')) {
      return new Response(JSON.stringify({ ok: false, error: 'Email tidak valid' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    }
    // TODO: Save to D1 / KV / send to email provider here
    console.log('New signup:', email);
    return new Response(JSON.stringify({ ok: true, message: 'Berhasil! Cek email kamu.' }), { headers: { 'Content-Type': 'application/json' } });
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: 'Server error' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }
}
export async function onRequestGet() {
  return new Response(JSON.stringify({ ok: true, message: 'Postinger API ready' }), { headers: { 'Content-Type': 'application/json' } });
}
