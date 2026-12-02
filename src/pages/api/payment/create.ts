// POST /api/payment/create — Midtrans Snap
// Body: { plan: 'pro'|'business'|'pro_yearly', email }
// Requires secrets: MIDTRANS_SERVER_KEY, MIDTRANS_CLIENT_KEY
// Sandbox: https://app.sandbox.midtrans.com/snap/v1/transactions
// Prod: https://app.midtrans.com/snap/v1/transactions
export const prerender = false;
import { PLANS } from '../../../lib/payment';
export async function POST({ request, locals }) {
  const { env } = locals.runtime;
  const { plan='pro', email } = await request.json().catch(()=>({}));
  const p = PLANS[plan] || PLANS.pro;
  if(!email?.includes('@')) return new Response(JSON.stringify({ok:false,error:'Email tidak valid'}),{status:400,headers:{'Content-Type':'application/json'}});
  const order_id = `POSTINGER-${Date.now()}-${crypto.randomUUID().slice(0,8)}`;
  // Save pending payment in D1
  if(env.DB) await env.DB.prepare('INSERT INTO payments (id, email, plan, provider, order_id, amount, status) VALUES (?,?,?,?,?,?,?)').bind(crypto.randomUUID(),email,plan,'midtrans',order_id,p.price,'pending').run();
  // If no Midtrans key yet (local dev), return demo token so UI still works
  if(!env.MIDTRANS_SERVER_KEY) return new Response(JSON.stringify({ok:true,order_id,snap_token:'DEMO_SNAP_TOKEN',demo:true,message:'Set MIDTRANS_SERVER_KEY via wrangler secret to go live'}),{headers:{'Content-Type':'application/json'}});
  const isProd = env.MIDTRANS_IS_PRODUCTION === 'true';
  const base = isProd ? 'https://app.midtrans.com' : 'https://app.sandbox.midtrans.com';
  const res = await fetch(`${base}/snap/v1/transactions`, {
    method:'POST',
    headers:{ 'Content-Type':'application/json', 'Accept':'application/json', Authorization: 'Basic ' + btoa(env.MIDTRANS_SERVER_KEY + ':') },
    body: JSON.stringify({ transaction_details:{ order_id, gross_amount:p.price }, customer_details:{ email }, callbacks:{ finish: `${env.PUBLIC_SITE_URL}/dashboard?payment=success` } })
  });
  const j = await res.json();
  if(!j.token) return new Response(JSON.stringify({ok:false,error:'Midtrans error',detail:j}),{status:502,headers:{'Content-Type':'application/json'}});
  if(env.DB) await env.DB.prepare('UPDATE payments SET snap_token=? WHERE order_id=?').bind(j.token,order_id).run();
  return new Response(JSON.stringify({ok:true,order_id,snap_token:j.token,redirect_url:j.redirect_url}),{headers:{'Content-Type':'application/json'}});
}
