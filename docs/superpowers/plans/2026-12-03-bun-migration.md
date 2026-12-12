# Bun Migration Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace bun with Bun for package management and scripts across the monorepo, keeping Vitest/Vite/Astro/Wrangler/Turbo and Cloudflare workerd deploy target.

**Architecture:** Bun workspaces in root `package.json`, `bun.lock` text lockfile, `packageManager` pinned to installed Bun. Turbo continues to orchestrate tasks; app tool scripts remain unchanged.

**Tech Stack:** Bun 1.4.4, Turbo, existing app toolchains.

---

### Task 1: Switch workspace/package manager to Bun

**Files:**
- Modify: `package.json`
- Delete: `workspaces in root package.json`, `bun.lock`
- Create: `bun.lock` (generated)
- Modify: `.gitignore`

- [ ] **Step 1: Update root package.json**

Set `packageManager` to `bun@1.4.4`. Add workspaces:
```json
"workspaces": ["apps/*", "packages/*"]
```
Add `trustedDependencies` for packages that need build scripts (at minimum `esbuild`, `workerd`; include `sharp` only if needed by deps). Keep scripts as `turbo run ...`.

- [ ] **Step 2: Remove bun files and install**

```bash
git rm workspaces in root package.json bun.lock
bun install
```
Expected: `bun.lock` created, install succeeds.

- [ ] **Step 3: Update .gitignore**

Replace/add Bun logs as appropriate (`bun-debug.log*`), keep `pnpm-debug.log*` optional or remove; do not ignore `bun.lock`.

- [ ] **Step 4: Commit**

```bash
git add package.json .gitignore bun.lock
git commit -m "chore: migrate package manager from bun to bun"
```

### Task 2: Update active docs/commands

**Files:**
- Modify: active docs/READMEs that reference bun commands (exclude `.superpowers/` historical artifacts unless trivial)
- Check: `README.md`, `README_CRON_ADMIN_EMAIL.md`, `README_DASHBOARD_PAYMENT_SEO.md`, `docs/superpowers/plans/*.md`, `docs/superpowers/specs/*.md`

- [ ] **Step 1: Replace bun commands in active docs**

Map:
- `bun install` -> `bun install`
- `bun run <x>` / `bun run <x>` -> `bun run <x>` where appropriate
- `bun --filter <pkg> ...` -> `bun run --filter <pkg> ...`
- `bunx` -> `bunx`
- `bun turbo ...` -> `bunx turbo ...` or `bun run turbo -- ...` (pick one consistent; prefer `bun run build/test/typecheck` via root scripts)

- [ ] **Step 2: Commit**

```bash
git add -A
git commit -m "docs: update commands for bun"
```

### Task 3: Verify

**Files:**
- No code changes expected unless compatibility fix required.

- [ ] **Step 1: Run full verification**

```bash
bun install
bun run test
bun run typecheck
bun run build
```
Expected: all pass.

- [ ] **Step 2: Wrangler dry-runs**

```bash
bun run --filter @jadwaloka/api exec wrangler deploy --dry-run
bun run --filter @jadwaloka/website exec wrangler deploy --dry-run
bun run --filter @jadwaloka/app exec wrangler deploy --dry-run
bun run --filter @jadwaloka/admin exec wrangler deploy --dry-run
```
Expected: all pass. If Bun cannot run a specific tool, document fallback and use `node`/`npx` only for that tool.

- [ ] **Step 3: Commit fixes if any**

```bash
git add -A
git commit -m "chore: fix bun compatibility issues"
```
