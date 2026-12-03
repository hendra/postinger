# Task 4: Website Migration Design

**Date:** 2026-12-03

**Parent plan:** `docs/superpowers/plans/2026-12-03-monorepo-architecture.md` (Task 4)

## Intent
Migrate the legacy Astro marketing prototype into `apps/website` as a static Cloudflare Workers Assets site, with SEO/GEO/AEO/CTR markup and platform-compliance legal copy.

## Goals
- `apps/website` builds as Astro `output: 'static'`; Wrangler uses `[assets] directory="./dist"`.
- Marketing pages/components/styles/public assets move from root `src/` and `public/`; old app/admin/api SSR stubs excluded.
- CTA/newsletter points to `PUBLIC_API_URL + /v1/subscribe`; pricing/signup CTAs point to `PUBLIC_APP_URL`.
- Add `public/llms.txt` and JSON-LD (`SoftwareApplication`, `Organization`, `FAQPage`, `Article`, `BreadcrumbList`) where applicable.
- Privacy/terms explicitly cover YouTube API Services ToS, Google Privacy Policy + revocation, Meta Platform Terms, TikTok Developer Terms.

## Non-goals
- No app/admin/dashboard/auth functionality in website.
- No new backend endpoints.
- No redesign beyond compliance/SEO/link fixes required by Task 4.

## Approach
Single sensible approach: static Astro app in monorepo, moved assets, env-driven external links. Alternatives rejected: keep root Astro (breaks monorepo separation), SSR website (unneeded cost/complexity).

## Calls (builder)
- Exclude `src/pages/admin.astro`, `dashboard.astro`, `checkout.astro`, `signin.astro`, `signup.astro`, `src/pages/api/*`, `src/lib/auth.ts`, `cron.ts`, `email.ts`, `payment.ts`.
- Keep `src/lib/seo.ts` only if imported by retained website code; otherwise remove.
- Delete root `src/`, `public/`, `astro.config.mjs`, `wrangler.toml`, `tsconfig.json`; keep monorepo root configs.

## Verification
- `pnpm --filter @postinger/website build`
- `pnpm --filter @postinger/website exec wrangler deploy --dry-run`
