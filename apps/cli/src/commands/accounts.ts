import { parseArgs } from 'node:util';
import { CliError, PostingerClient, type FetchFn } from '../client';
import { getConfigPath, resolveAuth } from '../config';
import { printError, printResult, printTable } from '../output';
import { EXIT_CODES, type GlobalOptions } from '../types';

export interface AccountsCommandDeps {
  configPath?: string;
  env?: Record<string, string | undefined>;
  fetchFn?: FetchFn;
}

const ACCOUNTS_HELP = `Usage: postinger accounts <command> [options]

Commands:
  list    List connected social media accounts in the workspace

List Options:
  --platform <platform>  Filter by platform (instagram, youtube, facebook, tiktok, threads, pinterest)
  --status <status>      Filter by status (connected, expired, error)
  --limit <n>            Maximum number of accounts to return (1-50)
  --cursor <cursor>      Pagination cursor from a previous response

Global Options:
  --profile <name>       Profile name to use
  --api-url <url>        Override API base URL
  --json                 Output raw API JSON response
  -h, --help             Show help`;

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

async function resolveClient(
  opts: GlobalOptions,
  overrides: { profile?: string; apiUrl?: string },
  providedClient: PostingerClient | undefined,
  deps: AccountsCommandDeps
): Promise<PostingerClient> {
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
      'Not authenticated. Run "postinger auth login" or set POSTINGER_API_KEY.',
      {
        code: 'NOT_AUTHENTICATED',
        exitCode: EXIT_CODES.AUTH,
      }
    );
  }

  return new PostingerClient({
    auth,
    fetchFn: deps.fetchFn,
    configPath,
  });
}

async function handleList(
  args: string[],
  opts: GlobalOptions,
  providedClient: PostingerClient | undefined,
  deps: AccountsCommandDeps
): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      options: {
        platform: { type: 'string' },
        status: { type: 'string' },
        limit: { type: 'string' },
        cursor: { type: 'string' },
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

  const jsonMode = parsed.values.json ?? opts.json ?? false;

  if (parsed.values.help) {
    console.log(ACCOUNTS_HELP);
    return EXIT_CODES.OK;
  }

  if (parsed.positionals.length > 0) {
    throw new CliError(`Unexpected argument: ${parsed.positionals[0]}`, {
      code: 'INVALID_USAGE',
      exitCode: EXIT_CODES.USAGE,
    });
  }

  const limit = parseLimitOption(parsed.values.limit);
  const client = await resolveClient(
    { ...opts, json: jsonMode },
    {
      profile: parsed.values.profile,
      apiUrl: parsed.values['api-url'],
    },
    providedClient,
    deps
  );

  const response = await client.listAccounts({
    ...(parsed.values.platform !== undefined ? { platform: parsed.values.platform } : {}),
    ...(parsed.values.status !== undefined ? { status: parsed.values.status } : {}),
    ...(limit !== undefined ? { limit } : {}),
    ...(parsed.values.cursor !== undefined ? { cursor: parsed.values.cursor } : {}),
  });

  printResult(
    response,
    () => {
      if (response.data.length === 0) {
        console.log('No social accounts found.');
        return;
      }

      printTable(
        ['ID', 'Platform', 'Account Name', 'Platform ID', 'Status'],
        response.data.map((acc) => [
          acc.id,
          acc.platform,
          acc.account_name,
          acc.platform_account_id,
          acc.status,
        ])
      );

      if (response.pagination.hasMore && response.pagination.nextCursor) {
        console.log(`\nNext cursor: ${response.pagination.nextCursor}`);
      }
    },
    jsonMode
  );

  return EXIT_CODES.OK;
}

export async function runAccountsCommand(
  args: string[],
  opts: GlobalOptions,
  client?: PostingerClient,
  deps: AccountsCommandDeps = {}
): Promise<number> {
  const jsonMode = opts.json || args.includes('--json');

  try {
    const [subcommand, ...rest] = args;
    if (!subcommand || subcommand === '--help' || subcommand === '-h') {
      if (subcommand === '--help' || subcommand === '-h') {
        console.log(ACCOUNTS_HELP);
        return EXIT_CODES.OK;
      }
      throw new CliError('Missing accounts subcommand. Expected: list.', {
        code: 'INVALID_USAGE',
        exitCode: EXIT_CODES.USAGE,
      });
    }

    if (subcommand === 'list') {
      return await handleList(rest, opts, client, deps);
    }

    throw new CliError(`Unknown accounts subcommand "${subcommand}". Expected: list.`, {
      code: 'INVALID_USAGE',
      exitCode: EXIT_CODES.USAGE,
    });
  } catch (err) {
    return printError(err, jsonMode);
  }
}
