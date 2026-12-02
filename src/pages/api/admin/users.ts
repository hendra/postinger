export const prerender = false;
export async function GET({ request, locals }) {
  const { env } = locals.runtime;
  if(request.headers.get('x-admin-key') !== env.ADMIN_KEY) return new Response(JSON.stringify({ok:false,error:'Admin only'}),{status:403,headers:{'Content-Type':'application/json'}});
  const url = new URL(request.url);
  const q = url.searchParams.get('q') || '';
  let rows;
  if(q) rows = await env.DB.prepare('SELECT id,email,name,provider,plan,created_at,last_login_at FROM users WHERE email LIKE ? OR name LIKE ? ORDER BY created_at DESC LIMIT 100').bind(`%${q}%`,`%${q}%`).all();
  else rows = await env.DB.prepare('SELECT id,email,name,provider,plan,created_at,last_login_at FROM users ORDER BY created_at DESC LIMIT 100').all();
  return new Response(JSON.stringify({ok:true, users:rows.results}),{headers:{'Content-Type':'application/json'}});
}
