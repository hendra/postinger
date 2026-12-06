# Bun-Native Migration Design

**Date:** 2026-12-06
**Status:** Draft (Pending Review)

## Intent & Why

Postinger already uses Bun (`bun@1.4.4`) as its package manager and workspace runner, but several parts of the repository still execute on or depend on Node.js—most notably `vitest` for testing, a `node` step in CI, `node:*` built-in imports in utility scripts, and `npm`/`npx` references in documentation.

The goal of this change is to remove those remaining Node.js runtime, script, and test-runner dependencies and standardize on Bun natively for better performance across local development and CI.

## Goals

- Eliminate direct `node` / `npx` / `npm` invocations in CI, `package.json` scripts, utility scripts, and operational docs.
- Migrate all unit/integration tests from `vitest` to `bun:test` and remove `vitest` from all workspace `devDependencies`.
- Ensure TypeScript (`bun run typecheck`), tests (`bun run test`), migration validation (`bun run validate:migrations`), and builds (`bun run build`) pass cleanly under Bun `1.4.4`.

## Non-Goals

- **Cloudflare Workers runtime flags:** `compatibility_flags = ["nodejs_compat"]` in `apps/api/wrangler.toml` is a Cloudflare Workers runtime setting required for Worker dependencies, not a local/CI Node.js dependency. It will be preserved.
- **Build & deploy frameworks:** `wrangler`, `turbo`, `astro`, and `vite` remain in `devDependencies` and continue to be invoked via `bun` / `bunx` / `package.json` scripts.
- **Historical documentation:** Completed historical plans and specs under `docs/superpowers/` will not be retroactively rewritten.

## Anti-Goals

- Weakening, skipping, or deleting test assertions during the `vitest` → `bun:test` migration.
- Introducing new Node.js tooling or polyfills.

## Constraints

- Target runtime is **Bun 1.4.4** (matching `packageManager: "bun@1.4.4"` in `package.json` and `oven-sh/setup-bun@v2` in `.github/workflows/deploy.yml`).
- All existing test coverage, mocking isolation, and migration validation invariants must be preserved.

## Approaches Considered

1. **CI, Scripts & Docs Only (Keep Vitest):** Replace `node` in `.github/workflows/deploy.yml`, rewrite `scripts/` to use Bun APIs, and update `docs/environments.md`, while keeping `vitest` as the test runner.
   - *Trade-off:* Lowest migration risk, but `bun run test` still pays Vitest/Vite startup and Node worker overhead—missing the primary performance win.
2. **Full Bun Native (Chosen):** Everything in Approach 1, plus migrate all test suites from `vitest` to `bun:test` and remove `vitest` completely.
   - *Trade-off:* Requires converting `apps/api` test mocks and fake timers (`vi.mock`, `vi.importActual`, `vi.stubGlobal`, `vi.useFakeTimers()`, `vi.runAllTimersAsync()`) to `bun:test` equivalents, in exchange for native `bun test` speed and zero Node test-runner dependencies.

## Architecture & Scope of Changes

### 1. CI Workflow (`.github/workflows/deploy.yml`)
- In the `migrate` job, add `oven-sh/setup-bun@v2` with `bun-version: 1.4.4` and replace `run: node scripts/validate-migrations.mjs` with `run: bun scripts/validate-migrations.mjs`.

### 2. Utility Scripts (`scripts/`)
- **`scripts/validate-migrations.mjs`:** Replace `node:fs`, `node:url`, `node:path` imports and `#!/usr/bin/env node` shebang with `#!/usr/bin/env bun` and Bun-native APIs (`Bun.file`, `Bun.Glob` / `import.meta.dir`, etc.). Update the usage comment to reference `bun`.
- **`scripts/seed-demo.ts`:** Remove `import { createRequire } from 'node:module'` and load `@supabase/supabase-js` via standard ES/Bun import (or workspace resolution) instead of `createRequire`.
- **`scripts/seed-super-admin.ts`:** Update the header usage comment from `npx tsx` to `bun`.

### 3. Test Runner Migration (`vitest` → `bun:test`)
- **TypeScript support:** Add `@types/bun` to root `devDependencies` (or relevant workspace `tsconfig.json` `types`) so `bun:test` and `Bun` globals pass `turbo run typecheck`.
- **Workspace scripts & dependencies:**
  - Root `package.json`: update `"test"` script from `bun scripts/validate-migrations.mjs && turbo run test && bunx vitest run scripts/seed-demo.test.ts` to `bun scripts/validate-migrations.mjs && turbo run test && bun test scripts/seed-demo.test.ts`.
  - `apps/api/package.json`: change `"test": "vitest run"` → `"test": "bun test"`, remove `"vitest"` from `devDependencies`.
  - `apps/app/package.json`: change `"test": "vitest run"` → `"test": "bun test"`, remove `"vitest"` from `devDependencies`. Remove `apps/app/vitest.config.ts` and its reference in `apps/app/tsconfig.json`.
  - `packages/shared/package.json`: change `"test": "vitest run"` → `"test": "bun test"`, remove `"vitest"` from `devDependencies`.
- **Test files:** Update imports in all `*.test.ts` files (and `apps/api/src/test/helpers.ts`) from `'vitest'` to `'bun:test'`.

### 4. Documentation (`docs/environments.md`)
- Replace `npm run` / `npx` command examples with `bun run` / `bunx`.

## Left to the Builder

- **Mocking & Timer Conversion in `apps/api` Tests:** Convert `vi.fn`, `vi.mock`, `vi.importActual`, `vi.stubGlobal`, `vi.useFakeTimers()`, `vi.setSystemTime()`, `vi.runAllTimersAsync()`, `vi.clearAllMocks()`, and `vi.restoreAllMocks()` to their `bun:test` equivalents (`mock`, `spyOn`, `mock.module`, `setSystemTime`, `globalThis.fetch` save/restore, etc.), ensuring no cross-file `mock.module` leakage or timer flakiness when `bun test` runs all files in a workspace.
- **Verification:** Run `bun install`, `bun run validate:migrations`, `bun run test`, `bun run typecheck`, and `bun run build` and confirm all checks pass.
