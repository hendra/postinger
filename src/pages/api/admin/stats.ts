// GET /api/admin/stats — Admin only. Auth: header x-admin-key == ADMIN_KEY OR session email in ADMIN_EMAILS
export const prerender = false;
function isAdmin(request:any, env:any){
  const key = request.headers.get('x-admin-key');
  if(env.ADMIN_KEY && key===env.ADMIN_KEY) return true;
  return false; // extend: check postinger_session cookie -> users.email in ADMIN_EMAILS
}
export async function GET({ request, locals }) {
  const { env } = locals.runtime;
  if(!isAdmin(request, env)) return new Response(JSON.stringify({ok:false,error:'Admin only'}),{status:403,headers:{'Content-Type':'application/json'}});
  const users = await env.DB.prepare('SELECT COUNT(*) c FROM users').first();
  const posts = await env.DB.prepare('SELECT COUNT(*) c FROM posts').first();
  const scheduled = await env.DB.prepare("SELECT COUNT(*) c FROM posts WHERE status='scheduled'").first();
  const published = await env.DB.prepare("SELECT COUNT(*) c FROM posts WHERE status='published'").first();
  const payments = await env.DB.prepare("SELECT COUNT(*) c, COALESCE(SUM(CASE WHEN status='paid' THEN amount ELSE 0 END),0) revenue FROM payments").first();
  const signups = await env.DB.prepare('SELECT COUNT(*) c FROM signups').first();
  return new Response(JSON.stringify({ok:true, stats:{ users:users?.c||0, posts:posts?.c||0, scheduled:scheduled?.c||0, published:published?.c||0, payments:payments?.c||0, revenue:payments?.revenue||0, signups:signups?.c||0 }}),{headers:{'Content-Type':'application/json'}});
}
