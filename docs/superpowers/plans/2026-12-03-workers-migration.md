# Cloudflare Workers Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Migrate Postinger.id from Cloudflare Pages to Cloudflare Workers with Static Assets and fix the `workspaces in root package.json` build failure.

**Architecture:** Keep Astro's static build (`output: 'static'` to `./dist`), replace `pages_build_output_dir` in `wrangler.toml` with `main = "worker/index.js"` and `[assets]`, move the `/api/subscribe` handler into `worker/index.js`, and remove `functions/` and `workspaces in root package.json`.

**Tech Stack:** Astro 7.4.14 (`output: 'static'`), Cloudflare Workers + Static Assets, Wrangler 3.114.17+, bun / npm.

**Spec:** `docs/superpowers/specs/2026-12-03-workers-migration-design.md`

## Global Constraints
- Keep `output: 'static'` in `astro.config.mjs` (no `@astrojs/cloudflare` adapter).
- Preserve the `/api/subscribe` JSON contract used by `src/components/CTA.astro` (`{ ok: true, message }` on `200`, `{ ok: false, error }` on `400`/`500`).
- Compatible with Wrangler `3.114.17`+ (`[assets]` configuration).

## Review Focus
- `POST /api/subscribe` with malformed JSON body: returns `400` (`Email tidak valid`), not an unhandled exception.
- `POST /api/subscribe` with missing or invalid `email` (no `@`): returns `400` (`{ ok: false, error: 'Email tidak valid' }`).
- Unsupported HTTP method on `/api/subscribe` (e.g. `PUT` or `DELETE`): returns `405` Method Not Allowed instead of falling through to `ASSETS`.
- Non-API paths (e.g. `/`, `/favicon.svg`): fall through to `env.ASSETS.fetch(request)`.
- `workspaces in root package.json` removed so Cloudflare Builds' `bun install` does not fail with `ERROR packages field missing or empty`.

---

### Task 1: Configure Worker Entrypoint, Wrangler Static Assets, and Remove Pages/Workspace Files

**Files:**
- Create: `worker/index.js`
- Modify: `wrangler.toml`
- Delete: `functions/api/subscribe.js` (and `functions/` directory)
- Delete: `workspaces in root package.json`

**Interfaces:**
- Produces: `worker/index.js` exporting default `{ async fetch(request, env) }` handling `/api/subscribe` and delegating all other paths to `env.ASSETS.fetch(request)`.

- [ ] **Step 1: Create `worker/index.js`**

Implement `export default { async fetch(request, env) }` in `worker/index.js`:
- Parse `const url = new URL(request.url)`.
- When `url.pathname === '/api/subscribe'`:
  - `GET`: return `200` JSON `{ ok: true, message: 'Postinger API ready' }`.
  - `POST`: parse JSON safely (`await request.json().catch(() => ({}))`), validate `email` (trimmed string containing `@`), return `400` `{ ok: false, error: 'Email tidak valid' }` if invalid, log `console.log('New signup:', email)` and return `200` `{ ok: true, message: 'Berhasil! Cek email kamu.' }`, or `500` `{ ok: false, error: 'Server error' }` on unexpected error.
  - Any other method: return `405` JSON `{ ok: false, error: 'Method not allowed' }`.
- For all other paths, return `env.ASSETS.fetch(request)`.

- [ ] **Step 2: Update `wrangler.toml`**

Replace `pages_build_output_dir = "./dist"` with:
```toml
name = "postinger-id"
main = "worker/index.js"
compatibility_date = "2024-11-12"

[assets]
directory = "./dist"
binding = "ASSETS"
```

- [ ] **Step 3: Remove `functions/` and `workspaces in root package.json`**

Delete `functions/api/subscribe.js` (removing the empty `functions/` directory) and delete `workspaces in root package.json`.

- [ ] **Step 4: Build and verify Worker config with Wrangler**

Run: `npm run build && npx wrangler deploy --dry-run`
Expected: Astro builds `./dist` cleanly and Wrangler completes the dry-run bundle without `It looks like you've run a Workers-specific command in a Pages project`.

- [ ] **Step 5: Verify `/api/subscribe` and static asset responses locally**

Run a quick check against `npx wrangler dev` (or node/miniflare) for:
- `GET /` -> `200` HTML
- `GET /api/subscribe` -> `200` `{ ok: true, message: 'Postinger API ready' }`
- `POST /api/subscribe` with `{ "email": "test@example.com" }` -> `200` `{ ok: true, message: 'Berhasil! Cek email kamu.' }`
- `POST /api/subscribe` with invalid JSON or `{ "email": "bad" }` -> `400` `{ ok: false, error: 'Email tidak valid' }`
- `PUT /api/subscribe` -> `405`

- [ ] **Step 6: Commit**

```bash
git add wrangler.toml worker/index.js
git rm -r functions workspaces in root package.json
git commit -m "feat: migrate from Cloudflare Pages to Workers with Static Assets"
```

---

### Task 2: Update `package.json` Scripts and `README.md` Docs

**Files:**
- Modify: `package.json:12-13`
- Modify: `README.md`

- [ ] **Step 1: Update `package.json` scripts**

Change:
- `"deploy": "npm run build && npx wrangler deploy"`
- `"cf:dev": "npx wrangler dev"`

- [ ] **Step 2: Update `README.md`**

Update deployment, local preview, and project structure sections to reference Cloudflare Workers (`wrangler deploy`, `wrangler dev`, `worker/index.js`) instead of Cloudflare Pages (`pages deploy`, `functions/api/subscribe.js`).

- [ ] **Step 3: Verify `npm run deploy -- --dry-run` (or `npm run build && npx wrangler deploy --dry-run`)**

Run: `npm run build && npx wrangler deploy --dry-run`
Expected: Clean build and dry-run pass.

- [ ] **Step 4: Commit**

```bash
git add package.json README.md
git commit -m "docs: update scripts and README for Cloudflare Workers"
```
