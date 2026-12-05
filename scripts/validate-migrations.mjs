#!/usr/bin/env node
/**
 * Static validation for the deployment migration set.
 *
 * The API's runtime types (packages/db/src/types.ts) depend on the canonical
 * schema in packages/db/supabase/migrations. The root migrations/ folder holds
 * the legacy schema; its contents must never be deployed again (only its version
 * names are reused as no-op history placeholders).
 *
 * This script fails fast if:
 * - the deploy workflow stops using the canonical migrations,
 * - a required API table/function/column disappears from that set,
 * - the database-level quota/activation invariants are removed,
 * - the SQL quota limit drifts from FREE_TIER_QUOTAS.
 *
 * Run: node scripts/validate-migrations.mjs (or bun scripts/validate-migrations.mjs)
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const migrationsDir = join(repoRoot, 'packages/db/supabase/migrations');
const workflowPath = join(repoRoot, '.github/workflows/deploy.yml');
const constantsPath = join(repoRoot, 'packages/shared/src/constants.ts');

const failures = [];
function check(condition, message) {
  if (!condition) failures.push(message);
}

const workflow = readFileSync(workflowPath, 'utf8');
const migrationFiles = readdirSync(migrationsDir)
  .filter((file) => file.endsWith('.sql'))
  .sort();

check(migrationFiles.length > 0, 'no canonical migration files found');
for (const file of migrationFiles) {
  check(/^\d+_.+\.sql$/.test(file), `unexpected migration filename: ${file}`);
}

const sql = migrationFiles
  .map((file) => readFileSync(join(migrationsDir, file), 'utf8'))
  .join('\n');
const lowerSql = sql.toLowerCase();

// The deployment builds its temporary Supabase workdir from this directory.
check(
  workflow.includes('cp packages/db/supabase/migrations/*.sql'),
  'deploy workflow does not copy packages/db/supabase/migrations into the Supabase workdir'
);
check(
  !workflow.includes('cp "$f" "$TMP/supabase/migrations'),
  'deploy workflow copies legacy root migration contents into the deployment set'
);
check(
  workflow.includes('legacy-migration-placeholder'),
  'deploy workflow does not create no-op placeholders for existing legacy migration history'
);
check(
  (workflow.match(/--include-all/g) ?? []).length >= 2,
  'deploy workflow must pass --include-all for both linked and db-url migration paths'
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
];
for (const table of requiredTables) {
  check(
    lowerSql.includes(`create table if not exists public.${table}`),
    `canonical migrations do not create public.${table}`
  );
}

// RPCs required by the API and typed database client.
const requiredFunctions = [
  'claim_due_posts',
  'claim_due_targets',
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

// Atomic quota invariant.
check(
  lowerSql.includes('create trigger enforce_monthly_post_quota'),
  'missing enforce_monthly_post_quota trigger'
);
check(
  lowerSql.includes('pg_advisory_xact_lock'),
  'quota trigger does not serialize concurrent checks with an advisory lock'
);
check(lowerSql.includes("errcode = 'pt429'"), 'quota trigger does not raise SQLSTATE PT429');

// Atomic "one active account per platform" invariant.
check(
  lowerSql.includes('create trigger enforce_one_active_social_account'),
  'missing enforce_one_active_social_account trigger'
);
check(lowerSql.includes("errcode = 'pt409'"), 'account trigger does not raise SQLSTATE PT409');

// SQL quota must match the shared application constant.
const constants = readFileSync(constantsPath, 'utf8');
const sharedQuota = constants.match(/maxScheduledPostsPerMonth:\s*(\d+)/)?.[1];
const sqlQuota = lowerSql.match(/if\s+v_count\s*>=\s*(\d+)\s+then/)?.[1];
check(Boolean(sharedQuota), 'could not read maxScheduledPostsPerMonth from shared constants');
check(Boolean(sqlQuota), 'could not read quota limit from canonical migrations');
check(
  sharedQuota && sqlQuota && sharedQuota === sqlQuota,
  `quota drift: shared=${sharedQuota ?? '?'} sql=${sqlQuota ?? '?'}`
);

if (failures.length > 0) {
  console.error('Migration validation failed:');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log(
  `Migration validation passed (${migrationFiles.length} canonical migrations, ${requiredTables.length} tables, ${requiredFunctions.length} functions).`
);
