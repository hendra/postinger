# Postinger.id — Astro on Cloudflare WORKER (Full Version)

> Jadwalkan Sekali. Posting di Mana-mana.
> Astro SSR + D1 + KV + R2 + Google OAuth + Blog SEO/AEO/GEO + Legal + Auth

## Routes

| Route | Deskripsi |
|---|---|
| `/` | Landing page |
| `/harga` | Pricing page (separate) |
| `/signup` | Sign up (Google + Email) |
| `/signin` | Sign in (Google + Email) |
| `/blog` | Blog index SEO |
| `/blog/cara-jadwalkan-tiktok` | Blog post + FAQ + HowTo schema |
| `/blog/cara-jadwalkan-instagram-reels` | Blog post |
| `/blog/jam-terbaik-posting-2026` | Blog post |
| `/blog/ai-caption-bahasa-indonesia` | Blog post |
| `/syarat-ketentuan` | Terms — for Google OAuth |
| `/kebijakan-privasi` | Privacy — for Google OAuth |
| `/api/subscribe` | POST — D1 + KV rate-limit |
| `/api/upload` | POST — R2 upload |
| `/api/auth/google` | GET — Redirect to Google OAuth |
| `/api/auth/callback` | GET — Google callback, create user in D1 |
| `/api/auth/signup` | POST — Email signup |
| `/api/auth/signin` | POST — Email signin |

## OG Image

- `public/og-image.png` (1200x630) + `og-image.jpg`
- Used in `src/layouts/Layout.astro`: `og:image`, `twitter:image`
- Test: https://developers.facebook.com/tools/debug/ / https://cards-dev.twitter.com/validator

## Quick Start

```bash
npm install
npm run dev       # http://localhost:4321
npm run preview   # wrangler dev http://localhost:8787
```

## Deploy

```bash
npx wrangler login
npm run deploy
npm run tail
```

## Setup D1 + KV + R2 (sekali saja)

```bash
# D1
npx wrangler d1 create postinger-db
# copy database_id -> wrangler.toml
npx wrangler d1 migrations apply postinger-db --local
npx wrangler d1 migrations apply postinger-db --remote

# KV
npx wrangler kv namespace create CACHE
npx wrangler kv namespace create CACHE --preview
# copy id / preview_id -> wrangler.toml

# R2
npx wrangler r2 bucket create postinger-uploads
# Optional public domain: R2 -> Settings -> Custom Domains -> uploads.postinger.id
```

## Google OAuth Setup (wajib untuk Login Google)

1. https://console.cloud.google.com → Create Project `postinger-id`
2. APIs & Services → OAuth Consent Screen:
   - User type: External
   - App name: Postinger.id
   - User support email: halo@postinger.id
   - **Privacy Policy URL:** https://postinger.id/kebijakan-privasi
   - **Terms URL:** https://postinger.id/syarat-ketentuan
   - Scopes: `openid`, `email`, `profile` (jangan tambah Gmail/Drive)
   - Test users / Publish (jika sudah verifikasi)
3. Credentials → Create OAuth Client ID (Web):
   - **Authorized JavaScript origins:** https://postinger.id
   - **Authorized redirect URIs:** https://postinger.id/api/auth/callback
   - Copy Client ID + Secret
4. Secrets:
```bash
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put SESSION_SECRET
```
5. Set `PUBLIC_GOOGLE_CLIENT_ID` in `wrangler.toml` → redeploy.

> Google verification: Google akan cek Privacy & Terms kamu. Pastikan kedua halaman live di domain yang sama dengan OAuth client.

## Blog — SEO / AEO / GEO

- Setiap post punya: TL;DR answer box (AEO), langkah HowTo, FAQ (FAQPage schema), Article schema, canonical, OG.
- Tambah post baru: copy file di `src/pages/blog/`, ubah slug + JSON-LD.
- GEO: konten menjawab pertanyaan langsung di paragraf pertama, dengan fakta terstruktur — agar dikutip AI Search / ChatGPT / Perplexity.

## Struktur

```
migrations/0001_init.sql   — D1: signups, users, uploads
src/lib/auth.ts            — Google OAuth URL helper
src/pages/api/             — subscribe (D1+KV), upload (R2), auth/*
src/pages/blog/            — Blog SEO/AEO/GEO
src/pages/harga.astro signup.astro signin.astro
src/pages/kebijakan-privasi.astro syarat-ketentuan.astro
public/og-image.png        — OG 1200x630
wrangler.toml              — Worker + D1 + KV + R2 + Assets
```

## Custom Domain

Dashboard → Workers → postinger-id → Settings → Domains → Add `postinger.id` + `www.postinger.id`
