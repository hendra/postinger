// POST /api/upload — R2 upload (multipart form, field 'file')
// Returns public R2 URL. Requires auth in production — add session check.
export const prerender = false;
export async function POST({ request, locals }) {
  try {
    const { env } = locals.runtime;
    const form = await request.formData();
    const file = form.get('file');
    if (!file || typeof file === 'string') return new Response(JSON.stringify({ ok: false, error: 'File tidak ditemukan' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    const key = `uploads/${Date.now()}-${crypto.randomUUID()}-${file.name}`.replace(/[^a-zA-Z0-9._\/-]/g, '_');
    await env.UPLOADS.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.type || 'application/octet-stream' } });
    // If R2 public bucket / custom domain: https://uploads.postinger.id/<key>
    const publicUrl = `https://uploads.postinger.id/${key}`;
    if (env.DB) {
      await env.DB.prepare('INSERT INTO uploads (id, key, filename, content_type, size, public_url) VALUES (?, ?, ?, ?, ?, ?)').bind(crypto.randomUUID(), key, file.name, file.type, file.size, publicUrl).run();
    }
    return new Response(JSON.stringify({ ok: true, key, url: publicUrl, size: file.size }), { headers: { 'Content-Type': 'application/json' } });
  } catch (e) {
    console.error(e);
    return new Response(JSON.stringify({ ok: false, error: 'Upload gagal' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }
}
