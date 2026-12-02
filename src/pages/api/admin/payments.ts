export const prerender = false;
export async function GET({ request, locals }) {
  const { env } = locals.runtime;
  if(request.headers.get('x-admin-key') !== env.ADMIN_KEY) return new Response(JSON.stringify({ok:false,error:'Admin only'}),{status:403,headers:{'Content-Type':'application/json'}});
  const rows = await env.DB.prepare('SELECT id,email,plan,provider,order_id,amount,status,paid_at,created_at FROM payments ORDER BY created_at DESC LIMIT 100').all();
  return new Response(JSON.stringify({ok:true, payments:rows.results}),{headers:{'Content-Type':'application/json'}});
}
