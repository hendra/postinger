// Resend email helper — server only
// Env: RESEND_API_KEY (re_...), EMAIL_FROM (e.g. Postinger <halo@postinger.id>)
// Get key: https://resend.com/api-keys — verify domain postinger.id in Resend > Domains
export type EmailTemplate = 'welcome' | 'payment_success' | 'post_published' | 'post_failed' | 'scheduled_reminder';
export function emailHtml(template: EmailTemplate, data: any) {
  const brand = `<div style="font-family:Inter,Arial,sans-serif;max-width:560px;margin:auto"><div style="font-size:22px;font-weight:900">Postinger<span style="color:#7C5CFF">.id</span></div>`;
  const foot = `<p style="color:#888;font-size:12px;margin-top:24px">Postinger.id — Bandung, Indonesia • <a href="https://postinger.id/kebijakan-privasi">Privasi</a> • <a href="https://postinger.id/syarat-ketentuan">Syarat</a><br/>Balas email ini jika butuh bantuan.</p></div>`;
  switch(template){
    case 'welcome': return brand + `<h1>Selamat datang, ${data.name||'Creator'}! 🎉</h1><p>Akunmu sudah aktif. Coba jadwalkan post pertama dalam 2 menit:</p><p><a href="https://postinger.id/dashboard" style="background:#7C5CFF;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:700">Buka Dashboard →</a></p><p>Tips: jadwalkan 7 post di minggu pertama agar algoritma kenal akunmu.</p>` + foot;
    case 'payment_success': return brand + `<h1>Pembayaran Berhasil ✅</h1><p>Terima kasih! Paket <b>${data.plan||'Pro'}</b> sudah aktif.</p><p>Order: <b>${data.order_id}</b><br/>Jumlah: <b>Rp ${Number(data.amount||0).toLocaleString('id-ID')}</b></p><p><a href="https://postinger.id/dashboard" style="background:#7C5CFF;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:700">Buka Dashboard →</a></p>` + foot;
    case 'post_published': return brand + `<h1>Post Terbit ✅</h1><p>Post <b>${data.title||''}</b> ke <b>${data.platform}</b> sudah terbit pada ${data.scheduled_at}.</p><p style="background:#F7F3FF;padding:12px;border-radius:10px">${data.caption||''}</p>` + foot;
    case 'post_failed': return brand + `<h1>Post Gagal Terbit ⚠️</h1><p>Post <b>${data.title||''}</b> gagal. Penyebab: ${data.error||'Token platform kedaluwarsa — hubungkan ulang akun di Dashboard.'}</p><p><a href="https://postinger.id/dashboard">Cek Dashboard →</a></p>` + foot;
    case 'scheduled_reminder': return brand + `<h1>Besok ada ${data.count} post terjadwal 📅</h1><p>Jangan lupa cek caption & media di Dashboard sebelum terbit.</p>` + foot;
    default: return brand + `<p>${data.text||''}</p>` + foot;
  }
}
export async function sendEmail(env:any, to:string, template:EmailTemplate, data:any={}) {
  const subjectMap:Record<string,string> = {
    welcome: 'Selamat datang di Postinger.id 🎉',
    payment_success: `Pembayaran ${data.plan||'Pro'} Berhasil — Postinger.id`,
    post_published: `Post Terbit: ${data.title||''} — Postinger.id`,
    post_failed: `Post Gagal Terbit — Cek Dashboard`,
    scheduled_reminder: `Besok ada ${data.count} post terjadwal`
  };
  const subject = subjectMap[template] || 'Postinger.id';
  const html = emailHtml(template, data);
  // Log to D1 first (even if Resend not configured)
  try { if(env.DB) await env.DB.prepare('INSERT INTO email_logs (id,to_email,template,subject,status) VALUES (?,?,?,?,?)').bind(crypto.randomUUID(), to, template, subject, env.RESEND_API_KEY ? 'sending' : 'skipped_no_key').run(); } catch {}
  if(!env.RESEND_API_KEY) { console.log('[email] skipped, no RESEND_API_KEY', to, template); return { ok:true, skipped:true }; }
  const res = await fetch('https://api.resend.com/emails', {
    method:'POST',
    headers:{ Authorization:`Bearer ${env.RESEND_API_KEY}`, 'Content-Type':'application/json' },
    body: JSON.stringify({ from: env.EMAIL_FROM || 'Postinger.id <halo@postinger.id>', to:[to], subject, html })
  });
  const j = await res.json().catch(()=>({}));
  if(!res.ok){ console.error('[email] resend error', j); try{ if(env.DB) await env.DB.prepare('UPDATE email_logs SET status=?, error=? WHERE to_email=? AND template=? ORDER BY created_at DESC LIMIT 1').bind('failed', JSON.stringify(j).slice(0,500), to, template).run(); }catch{} return { ok:false, error:j }; }
  try{ if(env.DB) await env.DB.prepare('UPDATE email_logs SET status=?, resend_id=? WHERE to_email=? AND template=? ORDER BY created_at DESC LIMIT 1').bind('sent', j.id||'', to, template).run(); }catch{}
  return { ok:true, id:j.id };
}
