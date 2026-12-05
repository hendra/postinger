# Task 4: Website Migration Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Migrate legacy Astro marketing site into `apps/website` as a static Cloudflare Workers Assets site with SEO/GEO/AEO/CTR markup and platform-compliance legal copy.

**Architecture:** `apps/website` is a standalone Astro `output: 'static'` app deployed as Cloudflare Workers Assets (`[assets] directory="./dist"`). It contains only marketing/legal/blog pages; app/dashboard/auth/API stubs are excluded. External CTAs use `PUBLIC_APP_URL` and `PUBLIC_API_URL`.

**Tech Stack:** Astro 4 static, Cloudflare Workers Assets, bun workspace, Turbo.

---

## File Map

**Create:**
- `apps/website/package.json` — `@postinger/website`, Astro static build scripts.
- `apps/website/astro.config.mjs` — `output: 'static'`, `site: https://postinger.id`.
- `apps/website/wrangler.toml` — Workers Assets config.
- `apps/website/tsconfig.json` — extends Astro/tsconfig strict.
- `apps/website/public/llms.txt` — GEO/AEO summary for AI engines.

**Move (marketing only):**
- `src/components/{CTA,Demo,FAQ,Features,Footer,Hero,HowItWorks,Navbar,Pricing,Testimonials}.astro` -> `apps/website/src/components/`
- `src/layouts/Layout.astro` -> `apps/website/src/layouts/Layout.astro`
- `src/styles/global.css` -> `apps/website/src/styles/global.css`
- `src/pages/index.astro`, `harga.astro`, `kebijakan-privasi.astro`, `syarat-ketentuan.astro`, `robots.txt.ts`, `sitemap.xml.ts` -> `apps/website/src/pages/`
- `src/pages/blog/**` -> `apps/website/src/pages/blog/**`
- `public/favicon.svg`, `public/og-image.jpg`, `public/og-image.png`, `public/.assetsignore` -> `apps/website/public/`

**Exclude/delete (legacy stubs):**
- `src/pages/admin.astro`, `dashboard.astro`, `checkout.astro`, `signin.astro`, `signup.astro`, `src/pages/api/**`
- `src/lib/auth.ts`, `cron.ts`, `email.ts`, `payment.ts`, `seo.ts` (unused), `src/env.d.ts` (recreate if needed)

**Delete after move:**
- root `src/`, `public/`, `astro.config.mjs`, `wrangler.toml`, `tsconfig.json`

---

### Task 1: Scaffold `apps/website`

**Files:**
- Create: `apps/website/package.json`, `apps/website/astro.config.mjs`, `apps/website/wrangler.toml`, `apps/website/tsconfig.json`, `apps/website/src/env.d.ts`

- [ ] **Step 1: Create package/config files**

`apps/website/package.json`:
```json
{
  "name": "@postinger/website",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "astro dev",
    "build": "astro build",
    "preview": "wrangler dev",
    "deploy": "astro build && wrangler deploy",
    "typecheck": "astro check"
  },
  "dependencies": {
    "astro": "^4.16.0"
  },
  "devDependencies": {
    "@astrojs/check": "^0.9.0",
    "@cloudflare/workers-types": "^4.20241127.0",
    "typescript": "^5.6.0",
    "wrangler": "^3.60.0"
  }
}
```

`apps/website/astro.config.mjs`:
```js
import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://postinger.id',
  output: 'static',
  vite: { build: { cssMinify: true } }
});
```

`apps/website/wrangler.toml`:
```toml
name = "postinger-website"
compatibility_date = "2025-01-01"
workers_dev = true

[assets]
directory = "./dist"
not_found_handling = "single-page-application"

[vars]
PUBLIC_SITE_URL = "https://postinger.id"
PUBLIC_API_URL = "https://api.postinger.id"
PUBLIC_APP_URL = "https://app.postinger.id"

[observability]
enabled = true
```

`apps/website/tsconfig.json`:
```json
{
  "extends": "astro/tsconfigs/strict",
  "compilerOptions": { "baseUrl": "." }
}
```

`apps/website/src/env.d.ts`:
```ts
/// <reference types="astro/client" />
```

- [ ] **Step 2: Commit scaffold**

```bash
git add apps/website/package.json apps/website/astro.config.mjs apps/website/wrangler.toml apps/website/tsconfig.json apps/website/src/env.d.ts
git commit -m "feat(website): scaffold static astro app"
```

---

### Task 2: Move marketing assets

**Files:**
- Move: marketing components/layout/styles/pages/blog/public from root.
- Exclude: admin/dashboard/checkout/signin/signup/api pages and legacy lib stubs.

- [ ] **Step 1: Copy marketing files into apps/website**

```bash
mkdir -p apps/website/src/{components,layouts,styles,pages/blog} apps/website/public
cp src/components/{CTA,Demo,FAQ,Features,Footer,Hero,HowItWorks,Navbar,Pricing,Testimonials}.astro apps/website/src/components/
cp src/layouts/Layout.astro apps/website/src/layouts/
cp src/styles/global.css apps/website/src/styles/
cp src/pages/index.astro src/pages/harga.astro src/pages/kebijakan-privasi.astro src/pages/syarat-ketentuan.astro src/pages/robots.txt.ts src/pages/sitemap.xml.ts apps/website/src/pages/
cp -r src/pages/blog/* apps/website/src/pages/blog/
cp public/favicon.svg public/og-image.jpg public/og-image.png public/.assetsignore apps/website/public/
```

- [ ] **Step 2: Verify excluded stubs not copied**

Run: `find apps/website/src -path '*admin*' -o -path '*dashboard*' -o -path '*signin*' -o -path '*signup*' -o -path '*checkout*' -o -path '*/api/*'`
Expected: no output.

- [ ] **Step 3: Commit moved assets**

```bash
git add apps/website/src apps/website/public
git commit -m "feat(website): move marketing pages and assets"
```

---

### Task 3: Update Layout SEO/GEO/AEO

**Files:**
- Modify: `apps/website/src/layouts/Layout.astro`

- [ ] **Step 1: Add jsonLd prop, OG image, canonical, and structured data defaults**

Update interface to accept `jsonLd?: Record<string, unknown> | Record<string, unknown>[]`. Render `<link rel="canonical">`, `<meta property="og:image">`, `<meta name="twitter:image">`. Render default Organization + SoftwareApplication JSON-LD and page-specific jsonLd when provided. Use `Astro.site`/`PUBLIC_SITE_URL` for absolute URLs.

- [ ] **Step 2: Build check**

Run: `bun run --filter @postinger/website build`
Expected: build succeeds.

- [ ] **Step 3: Commit**

```bash
git add apps/website/src/layouts/Layout.astro
git commit -m "feat(website): add seo metadata and json-ld layout support"
```

---

### Task 4: Update CTAs, pricing links, nav/footer, sitemap/robots

**Files:**
- Modify: `apps/website/src/components/CTA.astro`, `Pricing.astro`, `Navbar.astro`, `Footer.astro`
- Modify: `apps/website/src/pages/sitemap.xml.ts`, `robots.txt.ts`

- [ ] **Step 1: CTA uses PUBLIC_API_URL subscribe endpoint**

Replace `/api/subscribe` with `${import.meta.env.PUBLIC_API_URL || 'https://api.postinger.id'}/v1/subscribe`. Keep Bahasa Indonesia messaging.

- [ ] **Step 2: Pricing/Navbar CTAs use PUBLIC_APP_URL**

Starter/Pro/Business CTAs and Navbar "Coba Gratis"/"Masuk" point to `${import.meta.env.PUBLIC_APP_URL || 'https://app.postinger.id'}` (signup/signin paths as appropriate: `/signup`, `/signin`). Remove `#cta` anchors where they should go to app.

- [ ] **Step 3: Footer legal/real links**

Point Privasi to `/kebijakan-privasi`, Syarat Layanan to `/syarat-ketentuan`. Remove dead `#` links or keep only real destinations.

- [ ] **Step 4: Fix sitemap/robots for static marketing site**

Remove `/signup`, `/signin`, `/dashboard`, `/checkout` from sitemap. Keep `/`, `/harga`, `/blog`, legal pages, blog posts. Robots: allow `/`, remove stale `/dashboard` disallow; keep sitemap URL.

- [ ] **Step 5: Build check**

Run: `bun run --filter @postinger/website build`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/website/src/components apps/website/src/pages/sitemap.xml.ts apps/website/src/pages/robots.txt.ts
git commit -m "feat(website): wire marketing ctas and clean sitemap"
```

---

### Task 5: Legal compliance and llms.txt

**Files:**
- Modify: `apps/website/src/pages/kebijakan-privasi.astro`, `syarat-ketentuan.astro`
- Create: `apps/website/public/llms.txt`

- [ ] **Step 1: Update privacy policy**

Add/adjust sections to explicitly cover: YouTube API Services usage and compliance with YouTube API Services Terms of Service (https://www.youtube.com/t/terms), Google Privacy Policy (http://www.google.com/policies/privacy), Google security settings revocation (https://security.google.com/settings/security/permissions), Meta Platform Terms, TikTok Developer Terms/Policy. Keep Bahasa Indonesia, clear section headings. Retain data deletion contact.

- [ ] **Step 2: Update terms**

Add explicit third-party platform terms section referencing YouTube API Services Terms, Meta Platform Terms, TikTok Developer Terms. Clarify Postinger is not affiliated with those platforms.

- [ ] **Step 3: Add llms.txt**

Create `apps/website/public/llms.txt` with concise structured markdown: what Postinger is, target market (Indonesia), supported platforms, pricing summary, key pages, contact, and legal links.

- [ ] **Step 4: Build check**

Run: `bun run --filter @postinger/website build`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/website/src/pages/kebijakan-privasi.astro apps/website/src/pages/syarat-ketentuan.astro apps/website/public/llms.txt
git commit -m "feat(website): update platform compliance and llms.txt"
```

---

### Task 6: Remove legacy root site files and verify

**Files:**
- Delete: root `src/`, `public/`, `astro.config.mjs`, `wrangler.toml`, `tsconfig.json`
- Modify: root `package.json` (remove old Astro/cloudflare root app scripts/deps that are now owned by apps/website; keep workspace/turbo scripts)

- [ ] **Step 1: Install deps and verify website builds**

Run: `bun install`
Run: `bun run --filter @postinger/website build`
Expected: PASS.

- [ ] **Step 2: Remove legacy root files**

```bash
git rm -r src public astro.config.mjs wrangler.toml tsconfig.json
```

Be careful not to delete `tsconfig.base.json`, `workspaces in root package.json`, `turbo.json`, `package.json`, `packages/db/supabase/migrations/`, `workers/`, `docs/`.

- [ ] **Step 3: Update root package.json**

Remove root Astro app dependencies/scripts no longer needed (`dev/start/build/preview/deploy/cf-typegen/tail` Astro-specific if replaced). Keep `test`, `typecheck`, `packageManager`, workspace tooling. Ensure no scripts point at deleted root Astro config.

- [ ] **Step 4: Full verification**

Run: `bun install`
Run: `bunx turbo test typecheck`
Run: `bun run --filter @postinger/website build`
Run: `(cd apps/website && bunx wrangler deploy --dry-run)`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "chore(website): remove legacy root astro app"
```
