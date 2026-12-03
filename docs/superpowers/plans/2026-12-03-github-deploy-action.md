# GitHub Deploy Action Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a GitHub Actions workflow that deploys all 4 Cloudflare Workers and syncs GitHub Environment secrets to the right worker secrets/build env.

**Architecture:** One workflow, `production` environment, triggered on push to main and manual dispatch. Uses Bun + Wrangler CLI. API secrets synced via `wrangler secret bulk`; static apps receive build-time env vars.

**Tech Stack:** GitHub Actions, Bun, Wrangler, Cloudflare Workers.

---

### Task 1: Create deploy workflow

**Files:**
- Create: `.github/workflows/deploy.yml`

- [ ] **Step 1: Add workflow**

Workflow:
- `on: push: branches: [main]` and `workflow_dispatch`
- `env: CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}`, `CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}`
- Jobs run in `environment: production`

Jobs:
1. `deploy-api` - checkout, setup-bun, bun install --frozen-lockfile, create JSON from API secrets and `wrangler secret bulk --config apps/api/wrangler.toml`, then `wrangler deploy --config apps/api/wrangler.toml`.
2. `deploy-website` - build with PUBLIC_SITE_URL/PUBLIC_API_URL/PUBLIC_APP_URL secrets/env, deploy apps/website.
3. `deploy-app` - build with PUBLIC_API_URL/PUBLIC_SUPABASE_URL/PUBLIC_SUPABASE_ANON_KEY, deploy apps/app.
4. `deploy-admin` - build with PUBLIC_API_URL/PUBLIC_SUPABASE_URL/PUBLIC_SUPABASE_ANON_KEY, deploy apps/admin.

Use `bunx wrangler ...`. Avoid echoing secrets. Use `jq` or `python -c` to build JSON; `jq` is available on ubuntu runners.

- [ ] **Step 2: Validate YAML locally**

Run: `python3 -c "import yaml,sys; yaml.safe_load(open('.github/workflows/deploy.yml'))"` (if PyYAML available) or basic syntax check.

- [ ] **Step 3: Commit**

```bash
git add .github/workflows/deploy.yml docs/superpowers/plans/2026-12-03-github-deploy-action.md
git commit -m "ci: add cloudflare deploy workflow"
```
