# Postinger.id — Astro Marketing Site for Cloudflare Pages

> Jadwalkan Sekali. Posting di Mana-mana.
> Buffer-style SaaS marketing site, built with Astro, ready for Cloudflare Pages.

## Quick Start

```bash
npm install
npm run dev        # http://localhost:4321
```

## Deploy to Cloudflare Pages (2 ways)

### A) Git — Recommended (auto-deploy)
1. Push this folder to GitHub: `postinger-id`
2. Go to https://dash.cloudflare.com → Workers & Pages → Create → Pages → Import from Git
3. Select repo, set:
   - Framework preset: **Astro**
   - Build command: `npm run build`
   - Build output directory: `dist`
   - Node version: 20
4. Deploy → you get `postinger-id.pages.dev`
5. Pages → Custom domains → Add `postinger.id`

### B) CLI — Wrangler
```bash
npm run build
npx wrangler pages deploy ./dist --project-name postinger-id
# or: npm run deploy
```

## Custom Domain postinger.id
1. Buy / transfer `postinger.id` in Cloudflare Registrar or any registrar
2. In Cloudflare Dashboard → Pages → postinger-id → Custom domains → Add `postinger.id` + `www.postinger.id`
3. If domain is outside Cloudflare, add CNAME: `postinger.id` → `postinger-id.pages.dev` (or use Cloudflare DNS for automatic)

## Email Form
The CTA form posts to `/api/subscribe` (Cloudflare Pages Function in `functions/api/subscribe.js`).
- It currently returns success + logs to console.
- To send real emails, connect it to Mailchimp / Loops / Resend inside that function, or replace form action with Formspree.

## Structure
```
src/
  layouts/Layout.astro   — SEO, head, global styles
  pages/index.astro      — Landing page (imports components)
  components/            — Navbar, Hero, Features, Demo, Pricing, etc.
  styles/global.css      — Design system
public/
  favicon.svg
functions/api/subscribe.js — Pages Function for form
```

## Edit Content
- Headline / pricing / testimonials: edit files in `src/components/`
- Colors: edit CSS variables in `src/styles/global.css`
- SEO: edit `src/layouts/Layout.astro` + `src/pages/index.astro` frontmatter

## Performance
- Static output, no JS framework shipped by default
- Inline CSS, minified, Cloudflare CDN + caching
- Lighthouse-ready: semantic HTML, lazy images, system fonts fallback
