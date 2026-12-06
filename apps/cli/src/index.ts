#!/usr/bin/env bun
import pkg from '../package.json';
import { CliError } from './client';
import { runAccountsCommand } from './commands/accounts';
import { runAnalyticsCommand } from './commands/analytics';
import { runAuthCommand } from './commands/auth';
import { runMediaCommand } from './commands/media';
import { runPostsCommand } from './commands/posts';
import { runWhoamiCommand } from './commands/whoami';
import { printError, printResult } from './output';
import { DEFAULT_API_URL, EXIT_CODES, type GlobalOptions } from './types';

export type CommandRunner = (args: string[], opts: GlobalOptions) => Promise<number>;

export interface CliCommandHandlers {
  auth: CommandRunner;
  whoami: CommandRunner;
  accounts: CommandRunner;
  media: CommandRunner;
  posts: CommandRunner;
  analytics: CommandRunner;
}

const DEFAULT_HANDLERS: CliCommandHandlers = {
  auth: (args, opts) => runAuthCommand(args, opts),
  whoami: (args, opts) => runWhoamiCommand(args, opts),
  accounts: (args, opts) => runAccountsCommand(args, opts),
  media: (args, opts) => runMediaCommand(args, opts),
  posts: (args, opts) => runPostsCommand(args, opts),
  analytics: (args, opts) => runAnalyticsCommand(args, opts),
};

export const MAIN_HELP = `Usage: postinger <command> [options]

Commands:
  auth       Manage CLI authentication (login, status, logout)
  whoami     Show active workspace, user, and auth token info
  accounts   Manage connected social media accounts
  media      Upload and manage media assets
  posts      Create, list, update, publish, and delete posts
  analytics  View post/workspace analytics and trigger sync

Global Options:
  --json            Output machine-readable JSON
  --api-url <url>   Override API base URL (default: ${DEFAULT_API_URL})
  --profile <name>  Profile name to use (default: "default")
  -h, --help        Show help
  -V, --version     Show CLI version`;

function readFlagValue(flag: string, nextArg: string | undefined): string {
  if (nextArg === undefined || nextArg.startsWith('-') || nextArg.trim() === '') {
    throw new CliError(`Missing value for ${flag}`, {
      code: 'INVALID_USAGE',
      exitCode: EXIT_CODES.USAGE,
    });
  }
  return nextArg;
}

export function extractGlobalOptions(argv: string[]): {
  globalOpts: GlobalOptions;
  remainingArgs: string[];
} {
  const globalOpts: GlobalOptions = {};
  const remainingArgs: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === undefined) {
      continue;
    }

    if (arg === '--') {
      remainingArgs.push(...argv.slice(i));
      break;
    }

    if (arg === '--json') {
      globalOpts.json = true;
      continue;
    }

    if (arg === '--api-url') {
      globalOpts.apiUrl = readFlagValue('--api-url', argv[i + 1]);
      i += 1;
      continue;
    }

    if (arg.startsWith('--api-url=')) {
      const value = arg.slice('--api-url='.length);
      if (value.trim() === '') {
        throw new CliError('Missing value for --api-url', {
          code: 'INVALID_USAGE',
          exitCode: EXIT_CODES.USAGE,
        });
      }
      globalOpts.apiUrl = value;
      continue;
    }

    if (arg === '--profile') {
      globalOpts.profile = readFlagValue('--profile', argv[i + 1]);
      i += 1;
      continue;
    }

    if (arg.startsWith('--profile=')) {
      const value = arg.slice('--profile='.length);
      if (value.trim() === '') {
        throw new CliError('Missing value for --profile', {
          code: 'INVALID_USAGE',
          exitCode: EXIT_CODES.USAGE,
        });
      }
      globalOpts.profile = value;
      continue;
    }

    remainingArgs.push(arg);
  }

  return { globalOpts, remainingArgs };
}

function hasJsonFlagBeforeSeparator(argv: string[]): boolean {
  for (const arg of argv) {
    if (arg === '--') {
      return false;
    }
    if (arg === '--json') {
      return true;
    }
  }
  return false;
}

export async function runCli(
  argv: string[] = process.argv.slice(2),
  handlers: CliCommandHandlers = DEFAULT_HANDLERS
): Promise<number> {
  let jsonMode = hasJsonFlagBeforeSeparator(argv);
  let showRootUsageOnError = false;

  try {
    const { globalOpts, remainingArgs } = extractGlobalOptions(argv);
    jsonMode = Boolean(globalOpts.json);

    const [command, ...rest] = remainingArgs;

    if (command === '--help' || command === '-h') {
      console.log(MAIN_HELP);
      return EXIT_CODES.OK;
    }

    if (command === '--version' || command === '-V') {
      printResult(
        { version: pkg.version },
        () => {
          console.log(pkg.version);
        },
        jsonMode
      );
      return EXIT_CODES.OK;
    }

    if (!command) {
      showRootUsageOnError = true;
      throw new CliError(
        'Missing command. Expected: auth, whoami, accounts, media, posts, or analytics.',
        {
          code: 'INVALID_USAGE',
          exitCode: EXIT_CODES.USAGE,
        }
      );
    }

    switch (command) {
      case 'auth':
        return await handlers.auth(rest, globalOpts);
      case 'whoami':
        return await handlers.whoami(rest, globalOpts);
      case 'accounts':
        return await handlers.accounts(rest, globalOpts);
      case 'media':
        return await handlers.media(rest, globalOpts);
      case 'posts':
        return await handlers.posts(rest, globalOpts);
      case 'analytics':
        return await handlers.analytics(rest, globalOpts);
      default:
        showRootUsageOnError = true;
        throw new CliError(
          `Unknown command "${command}". Expected: auth, whoami, accounts, media, posts, or analytics.`,
          {
            code: 'INVALID_USAGE',
            exitCode: EXIT_CODES.USAGE,
          }
        );
    }
  } catch (err) {
    const exitCode = printError(err, jsonMode);
    if (showRootUsageOnError && !jsonMode) {
      console.error(`\n${MAIN_HELP}`);
    }
    return exitCode;
  }
}

if (import.meta.main) {
  const exitCode = await runCli();
  process.exit(exitCode);
}
