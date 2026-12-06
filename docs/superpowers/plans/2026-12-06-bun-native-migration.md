# Bun-Native Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove all remaining Node.js runtime, script, and `vitest` test-runner dependencies from Postinger and standardize on Bun `1.4.4` across CI, scripts, tests, and docs.

**Architecture:** Replace the `node` step in `.github/workflows/deploy.yml` with `oven-sh/setup-bun@v2` + `bun`, rewrite `scripts/` to use Bun-native APIs without `node:*` imports, and migrate all test suites (`packages/shared`, `apps/app`, `apps/api`, `scripts/seed-demo.test.ts`) from `vitest` to `bun:test` with `@types/bun` for TypeScript support. Preserve `compatibility_flags = ["nodejs_compat"]` in `apps/api/wrangler.toml` and existing build tools (`wrangler`, `turbo`, `astro`, `vite`).

**Tech Stack:** Bun `1.4.4`, `bun:test`, `@types/bun`, Turborepo, TypeScript, Hono, Preact.

**Spec:** [2026-12-06-bun-native-migration-design.md](file:///home/hendra/Documents/projects/personal/postinger/.worktrees/bun-native-migration/docs/superpowers/specs/2026-12-06-bun-native-migration-design.md)

## Global Constraints

- Target runtime is **Bun 1.4.4** (`packageManager: "bun@1.4.4"`).
- Preserve `compatibility_flags = ["nodejs_compat"]` in `apps/api/wrangler.toml`.
- Do not weaken, skip, or delete test assertions during `vitest` → `bun:test` migration.
- Do not introduce new Node.js tooling or polyfills.
- All verification commands (`bun run validate:migrations`, `bun run test`, `bun run typecheck`, `bun run build`) must pass.

## Review Focus

- **Cross-file `mock.module` leakage in `apps/api`:** `bun test` runs test files in a shared process; if one test calls `mock.module('../lib/oauth', ...)` and another tests `src/lib/oauth.ts` directly (`src/lib/oauth.test.ts`), module mocks can leak across files unless isolated or restored (`spyOn` on module exports or re-binding mocks cleanly). Verify `bun test` passes when running all `apps/api` tests together in a single command.
- **`vi.useFakeTimers()` / `vi.runAllTimersAsync()` in `publishers.test.ts` and `slack.test.ts`:** Retry/backoff tests rely on advancing timers without real sleeps; verify converted tests remain fast and deterministic without hanging.
- **Migration validator invariant check:** `scripts/validate-migrations.mjs` inspects `.github/workflows/deploy.yml` for canonical migration rules; verify `bun run validate:migrations` still passes after updating `.github/workflows/deploy.yml` and rewriting `validate-migrations.mjs`.
- **Workspace module resolution in `scripts/seed-demo.ts`:** Removing `createRequire` (`node:module`) must still resolve `@supabase/supabase-js` (which is declared in `packages/db/package.json`) when running `bun scripts/seed-demo.ts`.
- **TypeScript `typecheck` for `bun:test` and `Bun` globals:** Ensure `turbo run typecheck` passes across all workspaces without `Cannot find module 'bun:test'` or `Cannot find name 'Bun'`.

---

### Task 1: Migrate CI Workflow, Utility Scripts, and Operational Docs to Bun

**Files:**
- Modify: `.github/workflows/deploy.yml:37-50`
- Modify: `scripts/validate-migrations.mjs:1-45`
- Modify: `scripts/seed-demo.ts:1-25`
- Modify: `scripts/seed-super-admin.ts:1-10`
- Modify: `docs/environments.md`

- [ ] **Step 1: Update `.github/workflows/deploy.yml` `migrate` job**
  Add `oven-sh/setup-bun@v2` (`bun-version: 1.4.4`) before `Validate deployment migration set`, and change `run: node scripts/validate-migrations.mjs` to `run: bun scripts/validate-migrations.mjs`.

- [ ] **Step 2: Rewrite `scripts/validate-migrations.mjs` to use Bun APIs**
  Replace `#!/usr/bin/env node` with `#!/usr/bin/env bun` and update the usage comment to `bun scripts/validate-migrations.mjs`. Replace `node:fs`, `node:url`, and `node:path` imports with Bun-native APIs (`import.meta.dir`, `Bun.file(...).text()`, `new Bun.Glob('*.sql').scanSync(...)`). Keep all validation checks and exit behavior identical.

- [ ] **Step 3: Remove `node:module` `createRequire` from `scripts/seed-demo.ts`**
  Remove `import { createRequire } from 'node:module'` and `loadCreateClient()`. Import `createClient` directly from `../packages/db/node_modules/@supabase/supabase-js` (or `@supabase/supabase-js` if hoisted/resolved by Bun, or re-exported from `@postinger/db`) so `bun scripts/seed-demo.ts` resolves without `node:module`.

- [ ] **Step 4: Update `scripts/seed-super-admin.ts` and `docs/environments.md`**
  Update the `npx tsx` usage comment in `scripts/seed-super-admin.ts` to `bun scripts/seed-super-admin.ts`. Replace `npm run` / `npx` command examples in `docs/environments.md` with `bun run` / `bunx`.

- [ ] **Step 5: Verify migration validation and script syntax**
  Run: `bun run validate:migrations && bun test scripts/seed-demo.test.ts`
  Expected: `Migration validation passed` and all 6 tests in `scripts/seed-demo.test.ts` pass.

- [ ] **Step 6: Commit**
  ```bash
  git add .github/workflows/deploy.yml scripts/validate-migrations.mjs scripts/seed-demo.ts scripts/seed-super-admin.ts docs/environments.md
  git commit -m "chore: migrate CI, scripts, and docs from node to bun"
  ```

---

### Task 2: Configure `@types/bun`, Remove `vitest`, and Migrate Non-API Tests

**Files:**
- Modify: `package.json`
- Modify: `packages/shared/package.json`
- Modify: `apps/app/package.json`
- Modify: `apps/app/tsconfig.json`
- Delete: `apps/app/vitest.config.ts`
- Modify: `apps/api/package.json`
- Modify: `scripts/seed-demo.test.ts`
- Modify: `packages/shared/src/schemas.test.ts`
- Modify: `apps/app/src/lib/auth-gate.test.ts`
- Modify: `apps/app/src/lib/bulk-csv.test.ts`
- Modify: `apps/app/src/lib/composer-validation.test.ts`
- Modify: `apps/app/src/lib/queue.test.ts`
- Modify: `apps/app/src/lib/timezone.test.ts`

- [ ] **Step 1: Add `@types/bun` and update `package.json` scripts & `devDependencies`**
  Install `@types/bun` at the root (`bun add -D @types/bun`). Update root `package.json` `"test"` script to `"bun scripts/validate-migrations.mjs && turbo run test && bun test scripts/seed-demo.test.ts"`. In `packages/shared/package.json`, `apps/app/package.json`, and `apps/api/package.json`, change `"test": "vitest run"` to `"test": "bun test"` and remove `"vitest"` from `devDependencies`. Delete `apps/app/vitest.config.ts` and remove `"vitest.config.ts"` from `apps/app/tsconfig.json`. Run `bun install` to update `bun.lock`.

- [ ] **Step 2: Migrate `scripts/seed-demo.test.ts`, `packages/shared`, and `apps/app` test imports**
  Replace `from 'vitest'` with `from 'bun:test'` in `scripts/seed-demo.test.ts`, `packages/shared/src/schemas.test.ts`, and the 5 test files under `apps/app/src/lib/*.test.ts`.

- [ ] **Step 3: Verify `scripts`, `packages/shared`, and `apps/app` tests and typecheck**
  Run: `bun test scripts/seed-demo.test.ts && bun run --filter @postinger/shared test && bun run --filter @postinger/app test && bun run --filter @postinger/shared typecheck && bun run --filter @postinger/app typecheck`
  Expected: All 6 `seed-demo` tests, 56 `@postinger/shared` tests, and 43 `@postinger/app` tests pass; typecheck passes with 0 errors.

- [ ] **Step 4: Commit**
  ```bash
  git add package.json bun.lock packages/shared apps/app apps/api/package.json scripts/seed-demo.test.ts
  git commit -m "chore: switch shared, app, and script tests from vitest to bun:test"
  ```

---

### Task 3: Migrate `apps/api` Non-Mocked & Helper Tests to `bun:test`

**Files:**
- Modify: `apps/api/src/test/helpers.ts`
- Modify: `apps/api/src/cron/time.test.ts`
- Modify: `apps/api/src/lib/agent-tokens.test.ts`
- Modify: `apps/api/src/lib/crypto.test.ts`
- Modify: `apps/api/src/lib/oauth.test.ts`
- Modify: `apps/api/src/lib/tigris.test.ts`
- Modify: `apps/api/src/lib/slack.test.ts`

- [ ] **Step 1: Update `apps/api/src/test/helpers.ts` and pure unit tests**
  Replace `import { vi } from 'vitest'` in `apps/api/src/test/helpers.ts` with `import { mock } from 'bun:test'` (`vi.fn` → `mock`). Update `time.test.ts`, `agent-tokens.test.ts`, and `crypto.test.ts` imports from `'vitest'` to `'bun:test'`.

- [ ] **Step 2: Migrate `oauth.test.ts`, `tigris.test.ts`, and `slack.test.ts`**
  Replace `'vitest'` imports with `'bun:test'`. Convert `vi.fn` → `mock`, `vi.stubGlobal('fetch', ...)` → save/restore `globalThis.fetch` in `beforeEach`/`afterEach`, and `vi.useFakeTimers()` / `vi.runAllTimersAsync()` in `slack.test.ts` using `setSystemTime` / `spyOn(globalThis, 'setTimeout')` or Bun timer helpers so retries execute immediately without real delays.

- [ ] **Step 3: Verify these `apps/api` test files pass under `bun test`**
  Run: `cd apps/api && bun test src/cron/time.test.ts src/lib/agent-tokens.test.ts src/lib/crypto.test.ts src/lib/oauth.test.ts src/lib/tigris.test.ts src/lib/slack.test.ts`
  Expected: All tests in these 6 files pass.

- [ ] **Step 4: Commit**
  ```bash
  git add apps/api/src/test/helpers.ts apps/api/src/cron/time.test.ts apps/api/src/lib/
  git commit -m "test(api): migrate lib and time tests to bun:test"
  ```

---

### Task 4: Migrate `apps/api` Mocked Route, Cron, Publisher, and Analytics Tests to `bun:test`

**Files:**
- Modify: `apps/api/src/analytics/analytics.test.ts`
- Modify: `apps/api/src/publishers/publishers.test.ts`
- Modify: `apps/api/src/cron/analytics-sync.test.ts`
- Modify: `apps/api/src/cron/publisher.test.ts`
- Modify: `apps/api/src/routes/ai.test.ts`
- Modify: `apps/api/src/routes/analytics.test.ts`
- Modify: `apps/api/src/routes/api.test.ts`
- Modify: `apps/api/src/routes/bulk.test.ts`
- Modify: `apps/api/src/routes/error-notification.test.ts`
- Modify: `apps/api/src/routes/internal-notifications.test.ts`
- Modify: `apps/api/src/routes/mcp.test.ts`
- Modify: `apps/api/src/routes/mcp.more.test.ts`
- Modify: `apps/api/src/routes/media.test.ts`
- Modify: `apps/api/src/routes/posts-immediate.test.ts`
- Modify: `apps/api/src/routes/posts.test.ts`
- Modify: `apps/api/src/routes/social-accounts.test.ts`
- Modify: `apps/api/src/routes/templates.test.ts`
- Modify: `apps/api/src/routes/uploads.test.ts`

- [ ] **Step 1: Migrate `analytics.test.ts` and `publishers.test.ts`**
  Convert `'vitest'` → `'bun:test'`, `vi.fn` → `mock`, `vi.stubGlobal('fetch', ...)` → `globalThis.fetch` save/restore in `afterEach`, and `vi.useFakeTimers()` / `vi.setSystemTime()` / `vi.runAllTimersAsync()` → `setSystemTime` + immediate timer/backoff handling.

- [ ] **Step 2: Migrate `cron/analytics-sync.test.ts` and `cron/publisher.test.ts`**
  Convert `vi.mock` / `vi.importActual` to `bun:test` (`spyOn` on imported module objects or `mock.module` with careful restoration so `analytics.test.ts` and `oauth.test.ts` are not polluted when running `bun test` across all files).

- [ ] **Step 3: Migrate `routes/*.test.ts` (14 files)**
  Convert `'vitest'` → `'bun:test'`, `vi.fn` → `mock`, `vi.clearAllMocks()` → resetting mock call counts/implementations, and `vi.mock` → `spyOn` / `mock.module` without cross-file leakage.

- [ ] **Step 4: Run full verification suite in the worktree**
  Run:
  ```bash
  bun run validate:migrations
  bun run test
  bun run typecheck
  bun run build
  ```
  Expected: All 163+ `apps/api` tests, 43 `apps/app` tests, 56 `packages/shared` tests, 6 `seed-demo` tests, `validate:migrations`, `typecheck`, and `build` pass with 0 failures and 0 `vitest` references remaining.

- [ ] **Step 5: Commit**
  ```bash
  git add apps/api/src/
  git commit -m "test(api): migrate remaining api tests from vitest to bun:test"
  ```
