# Cron + Admin + Email (Resend) — Setup

## 1. Cron Auto-Publish (setiap 5 menit)

### Cara A — Separate Cron Worker (recommended, sudah dibuat)
```bash
cd workers/cron
npx wrangler secret put CRON_SECRET
npx wrangler deploy
# Cek: Dashboard > Workers > postinger-cron > Triggers > Cron: */5 * * * *
# Logs: npx wrangler tail --config workers/cron/wrangler.toml
```

### Cara B — External cron (gratis, tanpa deploy)
- https://cron-job.org → Create Cron Job → URL: https://postinger.id/api/cron/publish?secret=YOUR_CRON_SECRET → Every 5 min
- Atau Cloudflare Dashboard > Workers > postinger-id > Triggers > Cron (jika pakai Astro scheduled handler)

### Main Worker secrets:
```bash
npx wrangler secret put CRON_SECRET
# Harus sama dengan CRON_SECRET di postinger-cron
```

### Cara kerja:
1. Cron Worker fetch `/api/cron/publish` (header x-cron-secret)
2. `src/lib/cron.ts: publishDuePosts()` → SELECT posts WHERE scheduled_at <= now AND status='scheduled'
3. Untuk tiap post: UPDATE status='published' + kirim email `post_published` via Resend
4. TODO real publish: ganti bagian TODO di `cron.ts` dengan Instagram Graph / TikTok API call memakai token user yang tersimpan.

### Test manual:
```bash
curl "https://postinger.id/api/cron/publish?secret=YOUR_CRON_SECRET"
# atau dari Admin panel: tombol ▶️ Jalankan Cron Sekarang
```

## 2. Admin Panel (/admin)

```bash
npx wrangler secret put ADMIN_KEY
# contoh: openssl rand -hex 16
```
- Buka https://postinger.id/admin → masukkan ADMIN_KEY → lihat stats, users, payments
- API: GET /api/admin/stats, /api/admin/users?q=, /api/admin/payments (header x-admin-key)
- Security: ADMIN_KEY hanya di header, tidak di URL. Untuk prod yang lebih ketat, tambahkan cek session + ADMIN_EMAILS di `src/pages/api/admin/*.ts`.

## 3. Email via Resend

1. https://resend.com → Sign up → Domains → Add `postinger.id` → tambahkan DNS (SPF/DKIM) di Cloudflare → Verify
2. API Keys → Create → copy `re_...`
```bash
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put EMAIL_FROM
# EMAIL_FROM = "Postinger.id <halo@postinger.id>" — harus domain yang sudah verified
```
3. Test:
```bash
curl -X POST https://postinger.id/api/email/test -H 'Content-Type: application/json' -d '{"to":"kamu@email.com","template":"welcome"}'
# atau dari /admin → Test Email
```
4. Otomatis terkirim:
- `welcome` — saat signup (panggil sendEmail di signup.ts — tambahkan jika belum)
- `payment_success` — saat webhook Midtrans/Xendit sukses (tambahkan sendEmail di webhook — lihat contoh di bawah)
- `post_published` — saat cron publish
- `post_failed` — saat publish gagal

### Integrasi ke payment webhook (tambahkan 2 baris):
```ts
import { sendEmail } from '../../../lib/email';
// setelah subscription aktif:
await sendEmail(env, pay.email, 'payment_success', { plan: pay.plan, order_id, amount: pay.amount });
```

### Integrasi ke signup:
```ts
await sendEmail(env, email, 'welcome', { name });
```

## 4. Semua secrets yang dipakai proyek ini:
- GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / SESSION_SECRET
- MIDTRANS_SERVER_KEY / MIDTRANS_CLIENT_KEY / MIDTRANS_IS_PRODUCTION
- XENDIT_SECRET_KEY / XENDIT_CALLBACK_TOKEN
- RESEND_API_KEY / EMAIL_FROM
- CRON_SECRET
- ADMIN_KEY

Cek: `npx wrangler secret list`
