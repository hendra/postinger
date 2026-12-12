import { parseArgs, type ParseArgsConfig } from 'node:util';
import { AnalyticsRangeSchema } from '@jadwaloka/shared';
import { CliError, JadwalokaClient, type FetchFn } from '../client';
import { getConfigPath, resolveAuth } from '../config';
import { printError, printResult, printTable } from '../output';
import { EXIT_CODES, type GlobalOptions } from '../types';

export interface AnalyticsCommandDeps {
  configPath?: string;
  env?: Record<string, string | undefined>;
  fetchFn?: FetchFn;
}

const ANALYTICS_HELP = `Usage: jadwaloka analytics <command> [options]

Commands:
  overview          Show workspace analytics totals, platform breakdown, and top posts
  posts             List per-post analytics metrics
  sync              Trigger an on-demand analytics sync (requires publish scope)

Overview & Posts Options:
  --range <7d|30d|90d>  Reporting window (default: 30d)
  --platform <platform> Filter by platform (instagram, youtube, facebook, tiktok, threads, pinterest)
  --account <id>        Filter by social account UUID

Posts Options:
  --limit <n>           Maximum number of rows to return (1-50)
  --cursor <cursor>     Pagination cursor from a previous response

Global Options:
  --profile <name>      Profile name to use
  --api-url <url>       Override API base URL
  --json                Output raw API JSON response
  -h, --help            Show help`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseFlags<T extends NonNullable<ParseArgsConfig['options']>>(
  args: string[],
  extraOptions: T
) {
  try {
    return parseArgs({
      args,
      options: {
        ...extraOptions,
        profile: { type: 'string' },
        'api-url': { type: 'string' },
        json: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
      allowPositionals: true,
      strict: true,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid command arguments';
    throw new CliError(message, {
      code: 'INVALID_USAGE',
      exitCode: EXIT_CODES.USAGE,
    });
  }
}

function rejectPositionals(positionals: string[]): void {
  if (positionals.length > 0) {
    throw new CliError(`Unexpected argument: ${positionals[0]}`, {
      code: 'INVALID_USAGE',
      exitCode: EXIT_CODES.USAGE,
    });
  }
}

function parseRangeOption(rawRange: string | undefined): '7d' | '30d' | '90d' | undefined {
  if (rawRange === undefined) {
    return undefined;
  }
  const parsed = AnalyticsRangeSchema.safeParse(rawRange);
  if (!parsed.success) {
    throw new CliError(`Invalid --range value "${rawRange}". Expected one of: 7d, 30d, 90d.`, {
      code: 'VALIDATION_ERROR',
      exitCode: EXIT_CODES.USAGE,
      errors: [{ field: 'range', message: 'Expected 7d, 30d, or 90d' }],
    });
  }
  return parsed.data;
}

function parseLimitOption(rawLimit: string | undefined): number | undefined {
  if (rawLimit === undefined) {
    return undefined;
  }
  const trimmed = rawLimit.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new CliError(`Invalid --limit value "${rawLimit}". Expected an integer between 1 and 50.`, {
      code: 'INVALID_USAGE',
      exitCode: EXIT_CODES.USAGE,
    });
  }
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 50) {
    throw new CliError(`Invalid --limit value "${rawLimit}". Expected an integer between 1 and 50.`, {
      code: 'INVALID_USAGE',
      exitCode: EXIT_CODES.USAGE,
    });
  }
  return parsed;
}

function formatMetric(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    return value;
  }
  return '-';
}

function truncateText(text: string, maxLength = 42): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxLength - 3)}...`;
}

function formatAnalyticsPostRow(row: Record<string, unknown>): string[] {
  const postRel = isRecord(row.posts) ? row.posts : null;
  const targetRel = isRecord(row.post_targets) ? row.post_targets : null;

  const postId =
    (typeof row.post_id === 'string' && row.post_id) ||
    (typeof row.id === 'string' && row.id) ||
    '-';
  const platform =
    (typeof row.platform === 'string' && row.platform) ||
    (targetRel && typeof targetRel.platform === 'string' && targetRel.platform) ||
    '-';
  const captionRaw =
    (postRel && typeof postRel.caption === 'string' && postRel.caption) ||
    (typeof row.caption === 'string' && row.caption) ||
    '';

  return [
    postId,
    platform,
    formatMetric(row.views),
    formatMetric(row.impressions),
    formatMetric(row.reach),
    formatMetric(row.likes),
    formatMetric(row.comments),
    formatMetric(row.shares),
    formatMetric(row.saves),
    captionRaw ? truncateText(captionRaw) : '-',
  ];
}

async function resolveClient(
  opts: GlobalOptions,
  overrides: { profile?: string; apiUrl?: string },
  providedClient: JadwalokaClient | undefined,
  deps: AnalyticsCommandDeps
): Promise<JadwalokaClient> {
  if (providedClient) {
    return providedClient;
  }

  const env = deps.env ?? process.env;
  const configPath = deps.configPath ?? getConfigPath(env);
  const effectiveOpts: GlobalOptions = {
    ...opts,
    ...(overrides.profile ? { profile: overrides.profile } : {}),
    ...(overrides.apiUrl ? { apiUrl: overrides.apiUrl } : {}),
  };

  const auth = await resolveAuth(effectiveOpts, env, configPath);
  if (!auth) {
    throw new CliError(
      'Not authenticated. Run "jadwaloka auth login" or set JADWALOKA_API_KEY.',
      {
        code: 'NOT_AUTHENTICATED',
        exitCode: EXIT_CODES.AUTH,
      }
    );
  }

  return new JadwalokaClient({
    auth,
    fetchFn: deps.fetchFn,
    configPath,
  });
}

async function handleOverview(
  args: string[],
  opts: GlobalOptions,
  providedClient: JadwalokaClient | undefined,
  deps: AnalyticsCommandDeps
): Promise<number> {
  const parsed = parseFlags(args, {
    range: { type: 'string' },
    platform: { type: 'string' },
    account: { type: 'string' },
  });
  const jsonMode = parsed.values.json ?? opts.json ?? false;

  if (parsed.values.help) {
    console.log(ANALYTICS_HELP);
    return EXIT_CODES.OK;
  }

  rejectPositionals(parsed.positionals);
  const range = parseRangeOption(parsed.values.range);
  const client = await resolveClient(
    { ...opts, json: jsonMode },
    { profile: parsed.values.profile, apiUrl: parsed.values['api-url'] },
    providedClient,
    deps
  );

  const response = await client.getAnalyticsOverview({
    ...(range !== undefined ? { range } : {}),
    ...(parsed.values.platform !== undefined ? { platform: parsed.values.platform } : {}),
    ...(parsed.values.account !== undefined ? { accountId: parsed.values.account } : {}),
  });

  printResult(
    response,
    () => {
      console.log(`Analytics Overview (${response.range}: ${response.from} -> ${response.to})`);
      console.log(`Published Posts:     ${response.totals.publishedPosts}`);
      console.log(`Published Targets:   ${response.totals.publishedTargets}`);
      console.log(`Views:               ${formatMetric(response.totals.views)}`);
      console.log(`Impressions:         ${formatMetric(response.totals.impressions)}`);
      console.log(`Reach:               ${formatMetric(response.totals.reach)}`);
      console.log(`Likes:               ${formatMetric(response.totals.likes)}`);
      console.log(`Comments:            ${formatMetric(response.totals.comments)}`);
      console.log(`Shares:              ${formatMetric(response.totals.shares)}`);
      console.log(`Saves:               ${formatMetric(response.totals.saves)}`);
      console.log(`Last Synced:         ${response.totals.lastSyncedAt ?? '(never)'}`);
      console.log(`Permission Required: ${response.syncHealth.permissionRequired}`);

      if (response.byPlatform.length > 0) {
        console.log('\nBy Platform:');
        printTable(
          ['Platform', 'Targets', 'Views', 'Impressions', 'Reach', 'Likes', 'Comments', 'Shares', 'Saves'],
          response.byPlatform.map((item) => [
            formatMetric(item.platform),
            formatMetric(item.publishedTargets),
            formatMetric(item.views),
            formatMetric(item.impressions),
            formatMetric(item.reach),
            formatMetric(item.likes),
            formatMetric(item.comments),
            formatMetric(item.shares),
            formatMetric(item.saves),
          ])
        );
      }

      if (response.topPosts.length > 0) {
        console.log('\nTop Posts:');
        printTable(
          ['Post ID', 'Platform', 'Views', 'Impressions', 'Reach', 'Likes', 'Comments', 'Shares', 'Saves', 'Caption'],
          response.topPosts.map((row) => formatAnalyticsPostRow(row))
        );
      } else {
        console.log('\nTop Posts: (none)');
      }
    },
    jsonMode
  );

  return EXIT_CODES.OK;
}

async function handlePosts(
  args: string[],
  opts: GlobalOptions,
  providedClient: JadwalokaClient | undefined,
  deps: AnalyticsCommandDeps
): Promise<number> {
  const parsed = parseFlags(args, {
    range: { type: 'string' },
    platform: { type: 'string' },
    account: { type: 'string' },
    limit: { type: 'string' },
    cursor: { type: 'string' },
  });
  const jsonMode = parsed.values.json ?? opts.json ?? false;

  if (parsed.values.help) {
    console.log(ANALYTICS_HELP);
    return EXIT_CODES.OK;
  }

  rejectPositionals(parsed.positionals);
  const range = parseRangeOption(parsed.values.range);
  const limit = parseLimitOption(parsed.values.limit);
  const client = await resolveClient(
    { ...opts, json: jsonMode },
    { profile: parsed.values.profile, apiUrl: parsed.values['api-url'] },
    providedClient,
    deps
  );

  const response = await client.listAnalyticsPosts({
    ...(range !== undefined ? { range } : {}),
    ...(parsed.values.platform !== undefined ? { platform: parsed.values.platform } : {}),
    ...(parsed.values.account !== undefined ? { accountId: parsed.values.account } : {}),
    ...(limit !== undefined ? { limit } : {}),
    ...(parsed.values.cursor !== undefined ? { cursor: parsed.values.cursor } : {}),
  });

  printResult(
    response,
    () => {
      if (response.data.length === 0) {
        console.log('No post analytics found.');
        return;
      }

      printTable(
        ['Post ID', 'Platform', 'Views', 'Impressions', 'Reach', 'Likes', 'Comments', 'Shares', 'Saves', 'Caption'],
        response.data.map((row) => formatAnalyticsPostRow(row))
      );

      if (response.pagination.hasMore && response.pagination.nextCursor) {
        console.log(`\nNext cursor: ${response.pagination.nextCursor}`);
      }
    },
    jsonMode
  );

  return EXIT_CODES.OK;
}

async function handleSync(
  args: string[],
  opts: GlobalOptions,
  providedClient: JadwalokaClient | undefined,
  deps: AnalyticsCommandDeps
): Promise<number> {
  const parsed = parseFlags(args, {});
  const jsonMode = parsed.values.json ?? opts.json ?? false;

  if (parsed.values.help) {
    console.log(ANALYTICS_HELP);
    return EXIT_CODES.OK;
  }

  rejectPositionals(parsed.positionals);
  const client = await resolveClient(
    { ...opts, json: jsonMode },
    { profile: parsed.values.profile, apiUrl: parsed.values['api-url'] },
    providedClient,
    deps
  );

  const response = await client.syncAnalytics();

  printResult(
    response,
    () => {
      console.log(`Synced:              ${response.synced}`);
      console.log(`Permission Required: ${response.permissionRequired}`);
      console.log(`Unavailable:         ${response.unavailable}`);
      console.log(`Failed:              ${response.failed}`);
    },
    jsonMode
  );

  return EXIT_CODES.OK;
}

export async function runAnalyticsCommand(
  args: string[],
  opts: GlobalOptions,
  client?: JadwalokaClient,
  deps: AnalyticsCommandDeps = {}
): Promise<number> {
  const jsonMode = opts.json || args.includes('--json');

  try {
    const [subcommand, ...rest] = args;
    if (!subcommand || subcommand === '--help' || subcommand === '-h') {
      if (subcommand === '--help' || subcommand === '-h') {
        console.log(ANALYTICS_HELP);
        return EXIT_CODES.OK;
      }
      throw new CliError('Missing analytics subcommand. Expected: overview, posts, or sync.', {
        code: 'INVALID_USAGE',
        exitCode: EXIT_CODES.USAGE,
      });
    }

    switch (subcommand) {
      case 'overview':
        return await handleOverview(rest, opts, client, deps);
      case 'posts':
        return await handlePosts(rest, opts, client, deps);
      case 'sync':
        return await handleSync(rest, opts, client, deps);
      default:
        throw new CliError(
          `Unknown analytics subcommand "${subcommand}". Expected: overview, posts, or sync.`,
          {
            code: 'INVALID_USAGE',
            exitCode: EXIT_CODES.USAGE,
          }
        );
    }
  } catch (err) {
    return printError(err, jsonMode);
  }
}
