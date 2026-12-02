export const prerender = false;
export async function GET({ locals }) {
  const { env } = locals.runtime;
  try {
    const r = await env.DB.prepare('SELECT * FROM posts ORDER BY scheduled_at ASC LIMIT 100').all();
    return new Response(JSON.stringify({ ok: true, posts: r.results }), { headers: { 'Content-Type': 'application/json' } });
  } catch(e){ return new Response(JSON.stringify({ ok:false, error:String(e) }), { status:500, headers:{'Content-Type':'application/json'} }); }
}
export async function POST({ request, locals }) {
  const { env } = locals.runtime;
  const { title, caption, platform, scheduled_at, hashtags, media_url } = await request.json().catch(()=>({}));
  if(!caption || !scheduled_at) return new Response(JSON.stringify({ok:false,error:'Caption & tanggal wajib'}),{status:400,headers:{'Content-Type':'application/json'}});
  const id = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO posts (id, user_id, title, caption, platform, scheduled_at, status, hashtags, media_url) VALUES (?,?,?,?,?,?,?, ?, ?)').bind(id,'demo',title||'',caption,platform||'instagram',scheduled_at,'scheduled',hashtags||'',media_url||'').run();
  // KV cache invalidate
  if(env.CACHE) await env.CACHE.delete('posts:list');
  return new Response(JSON.stringify({ok:true,id}),{headers:{'Content-Type':'application/json'}});
}
