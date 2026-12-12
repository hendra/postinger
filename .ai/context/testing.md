# Jadwaloka Testing & Verification

## Verification Commands (Root `package.json`)
- `bun run validate:migrations` — Runs `scripts/validate-migrations.mjs` (static check of `packages/db/supabase/migrations/*.sql`, `.github/workflows/deploy.yml`, and `packages/shared/src/constants.ts`).
- `bun run test` — Runs `validate-migrations.mjs`, then `turbo run test`, then `bunx vitest run scripts/seed-demo.test.ts`.
- `bun run typecheck` — Runs `turbo run typecheck` (`tsc --noEmit` across TS packages/apps, `astro check` in `apps/website`).
- `bun run build` — Runs `turbo run build` (builds `apps/app`, `apps/admin`, `apps/website`; `apps/api` has no `build` script in `package.json`, deployed directly via `wrangler deploy`).

## Workspace Test Suites (Vitest)
- **`@jadwaloka/shared`** (`packages/shared/src/schemas.test.ts`):
  - Quota/platform constants, `PresignUploadSchema`, `CreatePostSchema`, `SubscribeSchema`, `PlatformOptionsSchema`, `mediaRequirementError`, `validateMediaFile`, `validateMediaSelection`, `validateCaption`.
- **`@jadwaloka/api`** (`apps/api/src/**/*.test.ts`, helper in `apps/api/src/test/helpers.ts`):
  - **Core & routes**: `routes/api.test.ts`, `routes/posts.test.ts`, `routes/posts-immediate.test.ts`, `routes/social-accounts.test.ts`, `routes/uploads.test.ts`, `routes/media.test.ts`, `routes/templates.test.ts`, `routes/ai.test.ts`, `routes/bulk.test.ts`, `routes/mcp.test.ts`, `routes/internal-notifications.test.ts`, `routes/error-notification.test.ts`.
  - **Libraries & cron**: `lib/crypto.test.ts`, `lib/oauth.test.ts`, `lib/slack.test.ts`, `lib/tigris.test.ts`, `lib/agent-tokens.test.ts`, `cron/time.test.ts`, `cron/publisher.test.ts`, `publishers/publishers.test.ts`.
  - **Mocking pattern**: `@jadwaloka/db` (`createSupabaseAdmin`, `createSupabaseUser`), `../lib/tigris`, `../lib/brevo`, and global `fetch` are mocked with `vi.mock` / `vi.stubGlobal` and `createBuilder()` in `apps/api/src/test/helpers.ts`. Tests invoke Hono directly via `app.request(url, init, TEST_ENV, ctx)`.
- **`@jadwaloka/app`** (`apps/app/vitest.config.ts`, `environment: 'node'`):
  - `src/lib/auth-gate.test.ts`, `src/lib/composer-validation.test.ts`, `src/lib/queue.test.ts`, `src/lib/timezone.test.ts`, `src/lib/bulk-csv.test.ts` (if present on branch).
  - Pure logic helpers are tested without Preact/DOM rendering.
- **Root scripts**:
  - `scripts/seed-demo.test.ts`: Tests `parseDemoSeedConfig`, `assertAllowedSeedEnv` (blocks `production`), and `buildDemoSeedData` idempotency.

## SQL Tests (`packages/db/supabase/tests/`)
- `0002_task3.sql`: Verifies `claim_due_targets`, `finalize_post`, and 20-minute stale lease reclaim.
- `0005_atomic_constraints.sql`: Tests DB triggers (`enforce_monthly_post_quota` / `enforce_one_active_social_account`). **Note**: Not updated for `0007_free_plan_limits.sql` (which removed `enforce_monthly_post_quota` and raised account limit to 3) and not executed automatically in CI.
- `0011_threads_pinterest_platforms.sql`: Verifies `threads` and `pinterest` check constraints on `social_accounts` and `post_targets`.

## Coverage Gaps / Not Verified
- **Not tested with unit/integration suites**: `apps/admin` (no test script), `apps/website` (no test script), `apps/api/src/routes/admin.ts`, `apps/api/src/routes/me.ts`, `apps/api/src/routes/workspaces.ts`, and `apps/api/src/cron/publisher.ts` full happy-path/retry/daily-limit integration against real Postgres.
- **Live E2E**: Real Supabase RLS policies, Tigris uploads, and social provider OAuth/publishing are not exercised in automated tests (`Not verified` in CI; requires staging smoke tests).
