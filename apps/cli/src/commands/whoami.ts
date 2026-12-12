import { parseArgs } from 'node:util';
import { CliError, JadwalokaClient, type FetchFn } from '../client';
import { getConfigPath, maskToken, resolveAuth } from '../config';
import { printError, printResult } from '../output';
import { EXIT_CODES, type GlobalOptions } from '../types';

export interface WhoamiCommandDeps {
  configPath?: string;
  env?: Record<string, string | undefined>;
  fetchFn?: FetchFn;
}

const WHOAMI_HELP = `Usage: jadwaloka whoami [options]

Display the active workspace, authenticated user, auth method, label, and scopes.

Options:
  --profile <name>  Profile name to use
  --api-url <url>   Override API base URL
  --json            Output raw API JSON response
  -h, --help        Show help`;

export async function runWhoamiCommand(
  args: string[],
  opts: GlobalOptions,
  deps: WhoamiCommandDeps = {}
): Promise<number> {
  let jsonMode = opts.json ?? false;

  try {
    let parsed;
    try {
      parsed = parseArgs({
        args,
        options: {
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

    jsonMode = parsed.values.json ?? opts.json ?? false;

    if (parsed.values.help) {
      console.log(WHOAMI_HELP);
      return EXIT_CODES.OK;
    }

    if (parsed.positionals.length > 0) {
      throw new CliError(`Unexpected argument: ${parsed.positionals[0]}`, {
        code: 'INVALID_USAGE',
        exitCode: EXIT_CODES.USAGE,
      });
    }

    const env = deps.env ?? process.env;
    const configPath = deps.configPath ?? getConfigPath(env);
    const effectiveOpts: GlobalOptions = {
      ...opts,
      ...(parsed.values.profile ? { profile: parsed.values.profile } : {}),
      ...(parsed.values['api-url'] ? { apiUrl: parsed.values['api-url'] } : {}),
      json: jsonMode,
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

    const client = new JadwalokaClient({
      auth,
      fetchFn: deps.fetchFn,
      configPath,
    });
    const whoami = await client.whoami();
    const maskedToken = maskToken(client.getAuth().token);

    printResult(
      whoami,
      () => {
        console.log(
          `Workspace: ${whoami.workspace.name} (${whoami.workspace.id}) [${whoami.workspace.role}]`
        );
        console.log(`User:      ${whoami.user.email} (${whoami.user.id})`);
        console.log(`Auth Type: ${whoami.auth.type}`);
        console.log(`Label:     ${whoami.auth.label ?? '(none)'}`);
        console.log(`Token:     ${maskedToken}`);
        console.log(
          `Scopes:    ${whoami.auth.scopes.length > 0 ? whoami.auth.scopes.join(', ') : '(none)'}`
        );
      },
      jsonMode
    );

    return EXIT_CODES.OK;
  } catch (err) {
    return printError(err, jsonMode);
  }
}
