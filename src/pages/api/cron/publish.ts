// GET /api/cron/publish — Cron auto-publish
// Secured: header x-cron-secret == CRON_SECRET OR ?secret=
// Called by: workers/cron (separate Worker) every 5 min, or cron-job.org
export const prerender = false;
import { publishDuePosts } from '../../../lib/cron';
export async function GET({ request, locals }) {
  const { env } = locals.runtime;
  const url = new URL(request.url);
  const secret = request.headers.get('x-cron-secret') || url.searchParams.get('secret');
  if(env.CRON_SECRET && secret !== env.CRON_SECRET) return new Response(JSON.stringify({ok:false,error:'Unauthorized cron'}),{status:401,headers:{'Content-Type':'application/json'}});
  if(!env.DB) return new Response(JSON.stringify({ok:false,error:'DB not configured'}),{status:500,headers:{'Content-Type':'application/json'}});
  try {
    const out = await publishDuePosts(env);
    return new Response(JSON.stringify({ok:true,...out}),{headers:{'Content-Type':'application/json'}});
  } catch(e:any){ return new Response(JSON.stringify({ok:false,error:String(e)}),{status:500,headers:{'Content-Type':'application/json'}}); }
}
