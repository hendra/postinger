// POST /api/payment/xendit-webhook — Xendit Callback
// Verify header: X-Callback-Token == XENDIT_CALLBACK_TOKEN
export const prerender = false;
import { sendEmail } from '../../../lib/email';
export async function POST({ request, locals }) {
  const { env } = locals.runtime;
  const token = request.headers.get('X-Callback-Token') || request.headers.get('x-callback-token');
  if(env.XENDIT_CALLBACK_TOKEN && token !== env.XENDIT_CALLBACK_TOKEN) return new Response(JSON.stringify({ok:false,error:'Invalid callback token'}),{status:401,headers:{'Content-Type':'application/json'}});
  const n = await request.json().catch(()=>({}));
  const { external_id, status } = n; // PAID, EXPIRED, etc
  let s='pending'; if(status==='PAID') s='paid'; else if(['EXPIRED','FAILED'].includes(status)) s='failed';
  if(env.DB){
    await env.DB.prepare('UPDATE payments SET status=?, paid_at=CASE WHEN ?=? THEN datetime(\'now\') ELSE paid_at END WHERE order_id=?').bind(s,'paid',s,external_id).run();
    if(s==='paid'){
      const pay = await env.DB.prepare('SELECT email, plan FROM payments WHERE order_id=?').bind(external_id).first();
      if(pay){
        const user = await env.DB.prepare('SELECT id FROM users WHERE email=?').bind(pay.email).first();
        const uid = user?.id || crypto.randomUUID();
        if(!user) await env.DB.prepare('INSERT OR IGNORE INTO users (id,email,provider) VALUES (?,?,?)').bind(uid,pay.email,'xendit').run();
        await env.DB.prepare('INSERT INTO subscriptions (id,user_id,plan,status,current_period_end) VALUES (?,?,?,\'active\',datetime(\'now\',\'+1 month\')) ON CONFLICT(user_id) DO UPDATE SET plan=excluded.plan, status=\'active\'').bind(crypto.randomUUID(),uid,pay.plan).run();
      }
    }
  }
  if(s==='paid'){ try{ const pay2 = await env.DB?.prepare('SELECT email, plan, amount FROM payments WHERE order_id=?').bind(external_id).first(); if(pay2?.email) await sendEmail(env, pay2.email, 'payment_success', { plan: pay2.plan, order_id: external_id, amount: pay2.amount }); }catch(e){ console.error('email failed', e); } }
  return new Response(JSON.stringify({ok:true,status:s}),{headers:{'Content-Type':'application/json'}});
}
