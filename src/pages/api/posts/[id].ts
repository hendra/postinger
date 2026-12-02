export const prerender = false;
export async function DELETE({ params, locals }) {
  const { env } = locals.runtime;
  await env.DB.prepare('DELETE FROM posts WHERE id = ?').bind(params.id).run();
  return new Response(JSON.stringify({ ok:true }), { headers:{'Content-Type':'application/json'} });
}
