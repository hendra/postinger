// POST /api/payment/xendit-create — Xendit Invoice
export const prerender = false;
import { PLANS } from '../../../lib/payment';
export async function POST({ request, locals }) {
  const { env } = locals.runtime;
  const { plan='pro', email } = await request.json().catch(()=>({}));
  const p = PLANS[plan] || PLANS.pro;
  if(!email?.includes('@')) return new Response(JSON.stringify({ok:false,error:'Email tidak valid'}),{status:400,headers:{'Content-Type':'application/json'}});
  const external_id = `POSTINGER-${Date.now()}-${crypto.randomUUID().slice(0,8)}`;
  if(env.DB) await env.DB.prepare('INSERT INTO payments (id,email,plan,provider,order_id,external_id,amount,status) VALUES (?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),email,plan,'xendit',external_id,external_id,p.price,'pending').run();
  if(!env.XENDIT_SECRET_KEY) return new Response(JSON.stringify({ok:true,order_id:external_id,invoice_url:'https://checkout.xendit.co/demo/'+external_id,demo:true,message:'Set XENDIT_SECRET_KEY to go live'}),{headers:{'Content-Type':'application/json'}});
  const res = await fetch('https://api.xendit.co/v2/invoices', { method:'POST', headers:{ 'Content-Type':'application/json', Authorization:'Basic '+btoa(env.XENDIT_SECRET_KEY+':') }, body: JSON.stringify({ external_id, amount:p.price, payer_email:email, description:`Postinger.id ${p.name}`, success_redirect_url:`${env.PUBLIC_SITE_URL}/dashboard?payment=success`, failure_redirect_url:`${env.PUBLIC_SITE_URL}/checkout?payment=failed` }) });
  const j = await res.json();
  if(!j.invoice_url) return new Response(JSON.stringify({ok:false,error:'Xendit error',detail:j}),{status:502,headers:{'Content-Type':'application/json'}});
  if(env.DB) await env.DB.prepare('UPDATE payments SET invoice_url=? WHERE order_id=?').bind(j.invoice_url,external_id).run();
  return new Response(JSON.stringify({ok:true,order_id:external_id,invoice_url:j.invoice_url,invoice_id:j.id}),{headers:{'Content-Type':'application/json'}});
}
