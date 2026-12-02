// POST /api/payment/webhook — Midtrans HTTP Notification
// Verify: SHA512(order_id + status_code + gross_amount + server_key) == signature_key
export const prerender = false;
import { sendEmail } from '../../../lib/email';
async function sha512Hex(str:string){
  const buf = await crypto.subtle.digest('SHA-512', new TextEncoder().encode(str));
  return [...new Uint8Array(buf)].map(b=>b.toString(16).padStart(2,'0')).join('');
}
export async function POST({ request, locals }) {
  const { env } = locals.runtime;
  const n = await request.json().catch(()=>({}));
  const { order_id, status_code, gross_amount, signature_key, transaction_status, fraud_status } = n;
  if(env.MIDTRANS_SERVER_KEY){
    const expect = await sha512Hex(`${order_id}${status_code}${gross_amount}${env.MIDTRANS_SERVER_KEY}`);
    if(expect !== signature_key) return new Response(JSON.stringify({ok:false,error:'Invalid signature'}),{status:401,headers:{'Content-Type':'application/json'}});
  }
  let status='pending';
  if(['capture','settlement'].includes(transaction_status) && fraud_status!=='deny') status='paid';
  else if(['deny','cancel','expire','failure'].includes(transaction_status)) status='failed';
  if(env.DB){
    await env.DB.prepare('UPDATE payments SET status=?, paid_at=CASE WHEN ?=? THEN datetime(\'now\') ELSE paid_at END WHERE order_id=?').bind(status,'paid',status,order_id).run();
    if(status==='paid'){
      const pay = await env.DB.prepare('SELECT email, plan FROM payments WHERE order_id=?').bind(order_id).first();
      if(pay){
        const user = await env.DB.prepare('SELECT id FROM users WHERE email=?').bind(pay.email).first();
        const uid = user?.id || crypto.randomUUID();
        if(!user) await env.DB.prepare('INSERT OR IGNORE INTO users (id,email,provider) VALUES (?,?,?)').bind(uid,pay.email,'midtrans').run();
        await env.DB.prepare('INSERT INTO subscriptions (id,user_id,plan,status,current_period_end) VALUES (?,?,?,\'active\',datetime(\'now\',\'+1 month\')) ON CONFLICT(user_id) DO UPDATE SET plan=excluded.plan, status=\'active\', current_period_end=excluded.current_period_end').bind(crypto.randomUUID(),uid,pay.plan).run();
        await env.DB.prepare('UPDATE users SET plan=? WHERE id=?').bind(pay.plan,uid).run();
      }
    }
  }
  if(status==='paid'){ try{ const pay2 = await env.DB?.prepare('SELECT email, plan, amount FROM payments WHERE order_id=?').bind(order_id).first(); if(pay2?.email) await sendEmail(env, pay2.email, 'payment_success', { plan: pay2.plan, order_id, amount: pay2.amount }); }catch(e){ console.error('email failed', e); } }
  return new Response(JSON.stringify({ok:true,status}),{headers:{'Content-Type':'application/json'}});
}
