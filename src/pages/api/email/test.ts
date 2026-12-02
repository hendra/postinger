// POST /api/email/test — Test Resend (admin / dev only)
export const prerender = false;
import { sendEmail } from '../../../lib/email';
export async function POST({ request, locals }) {
  const { env } = locals.runtime;
  const { to, template='welcome' } = await request.json().catch(()=>({}));
  if(!to?.includes('@')) return new Response(JSON.stringify({ok:false,error:'Email tidak valid'}),{status:400,headers:{'Content-Type':'application/json'}});
  const r = await sendEmail(env, to, template, { name:'Creator', plan:'Pro', order_id:'TEST-123', amount:99000, title:'Test Post', platform:'instagram', caption:'Test caption' });
  return new Response(JSON.stringify({ok:true, result:r}),{headers:{'Content-Type':'application/json'}});
}
