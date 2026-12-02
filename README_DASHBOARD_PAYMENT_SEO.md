# Dashboard + Payment + Sitemap/RSS — Setup Guide

## 1. Dashboard (/dashboard)
- SSR page, reads D1 `posts` table.
- Create post: form POST /api/posts → D1.
- Delete: DELETE /api/posts/:id
- Upload: POST /api/upload → R2 (already in previous version)
- Run migration: `npx wrangler d1 migrations apply postinger-db --remote` (includes 0002_posts_payments.sql with demo posts)

## 2. Sitemap + RSS
- `/sitemap.xml` — static + blog routes, auto for Google Search Console
- `/robots.txt` — Allow /, Disallow /api/ + /dashboard
- `/blog/rss.xml` — RSS 2.0 for blog
- Submit in Google Search Console: https://postinger.id/sitemap.xml
- Test: curl https://postinger.id/sitemap.xml

## 3. Payment — Midtrans
Dashboard: https://dashboard.midtrans.com
1. Create account → Settings → Access Keys → copy Server Key (Sandbox) + Client Key
2. Settings → Snap Preferences → set Finish URL: https://postinger.id/dashboard?payment=success
3. Secrets:
```bash
npx wrangler secret put MIDTRANS_SERVER_KEY
npx wrangler secret put MIDTRANS_CLIENT_KEY
npx wrangler secret put MIDTRANS_IS_PRODUCTION  # 'false' for sandbox, 'true' for prod
```
4. Webhook: Midtrans Dashboard → Settings → Configuration → Payment Notification URL: https://postinger.id/api/payment/webhook
5. Test: use Midtrans Sandbox test cards / QRIS simulator. Status should flip to 'paid' in D1 + subscription active.

## 4. Payment — Xendit
Dashboard: https://dashboard.xendit.co
1. Settings → Developers → API Keys → Secret Key
2. Settings → Callbacks → Invoice Callback → Token + URL: https://postinger.id/api/payment/xendit-webhook
```bash
npx wrangler secret put XENDIT_SECRET_KEY
npx wrangler secret put XENDIT_CALLBACK_TOKEN
```
3. Test with Xendit test mode invoice.

## 5. Checkout flow
`/checkout?plan=pro` → choose Midtrans/Xendit → POST /api/payment/* → pay → webhook → D1 payments + subscriptions updated → /dashboard shows Pro.

## Env vars to set (wrangler secret)
- MIDTRANS_SERVER_KEY, MIDTRANS_CLIENT_KEY, MIDTRANS_IS_PRODUCTION
- XENDIT_SECRET_KEY, XENDIT_CALLBACK_TOKEN
- GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, SESSION_SECRET (already)
