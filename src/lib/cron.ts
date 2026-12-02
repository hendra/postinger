// Shared cron logic: publish due posts
import { sendEmail } from './email';
export async function publishDuePosts(env:any) {
  const now = new Date().toISOString();
  // D1 stores scheduled_at as 'YYYY-MM-DDTHH:MM' or ISO — compare lexicographically works for ISO
  const due = await env.DB.prepare("SELECT * FROM posts WHERE status='scheduled' AND scheduled_at <= ? ORDER BY scheduled_at ASC LIMIT 50").bind(now).all();
  const posts = due.results || [];
  const results = [];
  for(const p of posts){
    try {
      // TODO: Real publish — call Instagram Graph / TikTok Content Posting API here using stored token
      // For now: mark as published (simulation) + email. Replace with real API call when tokens are stored.
      // Example: await fetch(`https://graph.facebook.com/v19.0/${p.ig_user_id}/media`, { method:'POST', ... })
      await env.DB.prepare("UPDATE posts SET status='published', published_at=datetime('now') WHERE id=?").bind(p.id).run();
      // Find owner email
      let email = '';
      try { const u = await env.DB.prepare('SELECT email FROM users WHERE id=?').bind(p.user_id).first(); email = u?.email || ''; } catch {}
      if(email) await sendEmail(env, email, 'post_published', { title:p.title, platform:p.platform, scheduled_at:p.scheduled_at, caption:p.caption });
      results.push({ id:p.id, status:'published' });
    } catch(e:any){
      await env.DB.prepare("UPDATE posts SET status='failed' WHERE id=?").bind(p.id).run();
      results.push({ id:p.id, status:'failed', error:String(e) });
    }
  }
  return { checked_at: now, due: posts.length, results };
}
