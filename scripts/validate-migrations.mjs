#!/usr/bin/env bun
/**
 * Static validation for the canonical Supabase migration set.
 *
 * Canonical source of truth: packages/db/supabase/migrations
 *
 * This script fails fast if:
 * - the deploy workflow stops using the canonical migrations,
 * - migrations are not run before app deploys,
 * - a required API table/function/column disappears from the canonical set,
 * - database-level safety invariants are removed.
 *
 * Run: bun scripts/validate-migrations.mjs
 */
const repoRoot = new URL('..', import.meta.url).pathname;
const migrationsDir = `${repoRoot}packages/db/supabase/migrations`;
const workflowPath = `${repoRoot}.github/workflows/deploy.yml`;
const constantsPath = `${repoRoot}packages/shared/src/constants.ts`;

const failures = [];
function check(condition, message) {
  if (!condition) failures.push(message);
}

const workflow = await Bun.file(workflowPath).text();
const migrationFiles = Array.from(new Bun.Glob('*.sql').scanSync({ cwd: migrationsDir })).sort();

check(migrationFiles.length > 0, 'no canonical migration files found');
const migrationVersions = new Set();
for (const file of migrationFiles) {
  check(/^\d+_.+\.sql$/.test(file), `unexpected migration filename: ${file}`);
  const version = file.match(/^(\d+)_/)?.[1];
  if (version) {
    check(!migrationVersions.has(version), `duplicate canonical migration version: ${version}`);
    migrationVersions.add(version);
  }
}

const sql = (
  await Promise.all(migrationFiles.map((file) => Bun.file(`${migrationsDir}/${file}`).text()))
)
  .join('\n');
const lowerSql = sql.toLowerCase();

// Deployment must use only the canonical migrations and run them before app deploys.
check(
  workflow.includes('cp packages/db/supabase/migrations/*.sql'),
  'deploy workflow does not copy packages/db/supabase/migrations into the Supabase workdir'
);
check(
  !workflow.includes('cp migrations/*.sql') && !workflow.includes('cp "$f" "$TMP/supabase/migrations'),
  'deploy workflow copies legacy root migration contents into the deployment set'
);
check(
  !workflow.includes('legacy-migration-placeholder'),
  'deploy workflow still contains legacy migration placeholder logic'
);
check(
  workflow.includes('supabase db push'),
  'deploy workflow does not run supabase db push'
);
check(
  workflow.includes('bun scripts/validate-migrations.mjs'),
  'deploy workflow does not validate migrations before deploy'
);
check(
  workflow.includes('migrate:') && workflow.includes('needs: [migrate]'),
  'deploy workflow does not gate app deploys on migration job'
);
check(
  !workflow.includes('run_migrations'),
  'deploy workflow still has manual run_migrations gating'
);
check(
  !workflow.includes('db push --linked') && !workflow.includes('--db-url'),
  'deploy workflow uses removed Supabase CLI flags (use --remote/--remote=<url> with CLI v3)'
);

// Tables required by apps/api and packages/db/src/types.ts.
const requiredTables = [
  'profiles',
  'social_accounts',
  'media_assets',
  'posts',
  'post_targets',
  'publish_logs',
  'email_logs',
  'newsletter_subscribers',
  'caption_templates',
  'bulk_imports',
  'bulk_import_rows',
  'post_target_analytics',
];
for (const table of requiredTables) {
  check(
    lowerSql.includes(`create table if not exists public.${table}`),
    `canonical migrations do not create public.${table}`
  );
}

// RPCs required by the API and typed database client.
check(lowerSql.includes('bulk_imports_user_created_idx'), 'missing index: bulk_imports_user_created_idx');
check(lowerSql.includes('bulk_import_rows_import_idx'), 'missing index: bulk_import_rows_import_idx');
check(lowerSql.includes('idx_publish_logs_created_at'), 'missing index: idx_publish_logs_created_at');
check(lowerSql.includes('idx_email_logs_created_at'), 'missing index: idx_email_logs_created_at');
check(lowerSql.includes('idx_post_targets_pending_retry'), 'missing index: idx_post_targets_pending_retry');
check(lowerSql.includes('idx_post_targets_processing_locked'), 'missing index: idx_post_targets_processing_locked');
check(lowerSql.includes('idx_media_assets_user_created_at'), 'missing index: idx_media_assets_user_created_at');

const requiredFunctions = [
  'claim_due_posts',
  'claim_due_targets',
  'claim_due_post_targets',
  'resolve_ambiguous_publish_target',
  'confirm_published_target',
  'finalize_post',
  'get_admin_stats',
];
for (const fn of requiredFunctions) {
  check(
    lowerSql.includes(`create or replace function public.${fn}`),
    `canonical migrations do not define public.${fn}()`
  );
}

// Columns added by later migrations that runtime code depends on.
for (const column of [
  'timezone',
  'pending_group_id',
  'attached_post_id',
  'platform_options',
  'locked_at',
  'provider_started_at',
  'finalized_at',
  'failure_notified_at',
]) {
  check(lowerSql.includes(column), `canonical migrations do not define column ${column}`);
}

// posts.id must be UUID, not the legacy text id.
check(
  /create table if not exists public\.posts\s*\([\s\S]*?\bid uuid primary key/.test(sql),
  'canonical public.posts does not use a UUID primary key'
);
check(
  !/create table if not exists public\.posts\s*\([\s\S]*?\bid text primary key/.test(sql),
  'canonical public.posts still uses a text primary key'
);

// Concurrency invariants.
check(
  lowerSql.includes('pg_advisory_xact_lock'),
  'migrations do not use advisory locks for concurrency-sensitive checks'
);

// Account-limit invariant (max active accounts per platform).
check(
  lowerSql.includes('create trigger enforce_one_active_social_account'),
  'missing enforce_one_active_social_account trigger'
);
check(lowerSql.includes("errcode = 'pt409'"), 'account trigger does not raise SQLSTATE PT409');
check(
  lowerSql.includes('active social account limit exceeded for platform') || lowerSql.includes('active social account already exists for platform'),
  'account limit trigger message missing'
);

// Daily publish limit primitives.
check(lowerSql.includes('create table if not exists public.account_daily_publish_usage'), 'missing account_daily_publish_usage table');
check(lowerSql.includes('create or replace function public.reserve_daily_publish_slot'), 'missing reserve_daily_publish_slot()');
check(lowerSql.includes('create or replace function public.finalize_daily_publish_slot'), 'missing finalize_daily_publish_slot()');
check(lowerSql.includes('create or replace function public.release_daily_publish_slot'), 'missing release_daily_publish_slot()');

// Monthly scheduled-post quota is intentionally removed (unlimited scheduling).
check(
  lowerSql.includes('drop trigger if exists enforce_monthly_post_quota'),
  'missing migration to drop enforce_monthly_post_quota (scheduling is unlimited)'
);
const constants = await Bun.file(constantsPath).text();
const sharedQuota = constants.match(/maxScheduledPostsPerMonth:\s*(null|\d+)/)?.[1];
check(sharedQuota === 'null', `expected unlimited scheduled content (maxScheduledPostsPerMonth null), got ${sharedQuota ?? '?'}`);

if (failures.length > 0) {
  console.error('Migration validation failed:');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log(
  `Migration validation passed (${migrationFiles.length} canonical migrations, ${requiredTables.length} tables, ${requiredFunctions.length} functions).`
);
