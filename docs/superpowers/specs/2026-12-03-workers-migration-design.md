# Migrate Jadwaloka.id from Cloudflare Pages to Cloudflare Workers

**Date:** 2026-12-03

## Intent & Why
Resolve two Cloudflare build/deploy errors:
1. `[ERROR] It looks like you've run a Workers-specific command in a Pages project.` — caused by `pages_build_output_dir` in `wrangler.toml` when running `wrangler deploy`.
2. `ERROR packages field missing or empty` — caused by `workspaces in root package.json` containing bun v10 `allowBuilds` placeholders without a `packages` field in Cloudflare's build environment.

## Goals, Non-Goals, Anti-Goals
- **Goals:** Serve the static Astro site (`./dist`) via Workers Static Assets, handle `/api/subscribe` (`GET` and `POST`) in a Worker entrypoint, and fix `bun install` on Cloudflare Builds.
- **Non-Goals:** Adding Astro SSR (`@astrojs/cloudflare`), changing the frontend UI, or wiring `/api/subscribe` to an external email provider/D1/KV (keep the existing stub behavior).
- **Anti-Goals:** Breaking static asset serving or introducing unnecessary SSR/adapter dependencies.

## Constraints
- Keep Astro configured with `output: 'static'` in `astro.config.mjs`.
- Preserve the `/api/subscribe` request/response contract used by `src/components/CTA.astro`.
- Work with the installed Wrangler CLI (`3.114.17`+, which supports `[assets]`).

## Approaches Considered
1. **Workers with Static Assets + Lightweight Worker Entrypoint (Chosen):** Keep Astro static output in `./dist`, configure `main` and `[assets]` in `wrangler.toml`, handle `/api/subscribe` in a small Worker `fetch()` handler, and remove `workspaces in root package.json`. Zero new dependencies and minimal surface area for a single API route.
2. **Astro Cloudflare Adapter (`@astrojs/cloudflare`):** Move `/api/subscribe` into `src/pages/api/subscribe.js` and let Astro compile the Worker. Rejected as unnecessary overhead for a static marketing site with one stub endpoint.

## Design
- **`wrangler.toml`:** Remove `pages_build_output_dir = "./dist"`. Add `main = "worker/index.js"` and `[assets]` with `directory = "./dist"` and `binding = "ASSETS"`.
- **`worker/index.js`:** Implement `export default { async fetch(request, env) }` to route `/api/subscribe` (`POST` and `GET`, matching `functions/api/subscribe.js`, returning `405` for other methods) and fall back to `env.ASSETS.fetch(request)` for all other requests.
- **`functions/api/subscribe.js`:** Remove the `functions/` directory once migrated to `worker/index.js`.
- **`workspaces in root package.json`:** Remove this file (single-package repo; not a workspace).
- **`package.json`:** Update `deploy` to `npm run build && npx wrangler deploy` and `cf:dev` to `npx wrangler dev`.
- **`README.md`:** Update deployment instructions from Pages to Workers.

## Verification (Left to Builder)
- Run `npm run build` (or `bun build`) to confirm `./dist` builds cleanly.
- Run `npx wrangler deploy --dry-run` to confirm Wrangler accepts the Workers config without the Pages error.
