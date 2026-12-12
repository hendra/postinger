import { parseArgs } from 'node:util';
import { loginWithBrowserOAuth, revokeOAuthToken } from '../auth/oauth';
import { CliError, JadwalokaClient, type FetchFn } from '../client';
import {
  getConfigPath,
  loadCredentials,
  maskToken,
  resolveAuth,
  saveCredentials,
} from '../config';
import { printError, printResult } from '../output';
import {
  DEFAULT_API_URL,
  EXIT_CODES,
  type CliProfile,
  type GlobalOptions,
  type ResolvedAuth,
} from '../types';

export interface AuthCommandDeps {
  configPath?: string;
  env?: Record<string, string | undefined>;
  fetchFn?: FetchFn;
  openBrowser?: (url: string) => Promise<void>;
  timeoutMs?: number;
  readStdin?: () => Promise<string>;
}

const AUTH_HELP = `Usage: jadwaloka auth <command> [options]

Commands:
  login    Authenticate via browser OAuth 2.1 PKCE or --api-key
  status   Show active authentication profile and masked token
  logout   Revoke OAuth token (if applicable) and remove saved profile

Options:
  --api-key <key>   Authenticate with a static workspace API key (or "-" for stdin)
  --profile <name>  Profile name to use (default: "default")
  --api-url <url>   Override API base URL (default: ${DEFAULT_API_URL})
  --json            Output machine-readable JSON
  -h, --help        Show help`;

function normalizeAndValidateApiUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new CliError(`Invalid API URL: ${rawUrl}`, {
      code: 'INVALID_API_URL',
      exitCode: EXIT_CODES.USAGE,
    });
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new CliError(`API URL must use http or https: ${rawUrl}`, {
      code: 'INVALID_API_URL',
      exitCode: EXIT_CODES.USAGE,
    });
  }

  return trimmed;
}

function validateStaticApiKey(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (
    !trimmed ||
    !trimmed.startsWith('pst_') ||
    trimmed.startsWith('pst_oa_') ||
    trimmed.startsWith('pst_or_') ||
    trimmed.startsWith('pst_oc_') ||
    !/^pst_[A-Za-z0-9_-]{4,}$/.test(trimmed)
  ) {
    throw new CliError(
      'Invalid API key format. Workspace API keys must start with "pst_" (OAuth tokens are not accepted here).',
      {
        code: 'INVALID_API_KEY',
        exitCode: EXIT_CODES.USAGE,
      }
    );
  }
  return trimmed;
}

async function readStdinText(): Promise<string> {
  return await new Response(Bun.stdin.stream()).text();
}

async function saveProfile(
  configPath: string,
  profileName: string,
  profile: CliProfile
): Promise<void> {
  const creds = await loadCredentials(configPath);
  creds.profiles[profileName] = profile;
  if (!creds.default_profile || !creds.profiles[creds.default_profile]) {
    creds.default_profile = profileName;
  }
  await saveCredentials(creds, configPath);
}

function parseSubcommandFlags(args: string[]) {
  try {
    return parseArgs({
      args,
      options: {
        'api-key': { type: 'string' },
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

async function handleLogin(
  args: string[],
  opts: GlobalOptions,
  deps: AuthCommandDeps
): Promise<number> {
  const parsed = parseSubcommandFlags(args);
  const jsonMode = parsed.values.json ?? opts.json ?? false;

  if (parsed.values.help) {
    console.log(AUTH_HELP);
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
  const profileName =
    parsed.values.profile?.trim() ||
    opts.profile?.trim() ||
    env.JADWALOKA_PROFILE?.trim() || env.POSTINGER_PROFILE?.trim() ||
    'default';

  const apiUrl = normalizeAndValidateApiUrl(
    parsed.values['api-url']?.trim() ||
      opts.apiUrl?.trim() ||
      env.JADWALOKA_API_URL?.trim() || env.POSTINGER_API_URL?.trim() ||
      DEFAULT_API_URL
  );

  const rawApiKeyArg = parsed.values['api-key'];
  let profileToSave: CliProfile;
  let tempAuth: ResolvedAuth;

  if (rawApiKeyArg !== undefined) {
    const rawKey =
      rawApiKeyArg === '-'
        ? await (deps.readStdin ?? readStdinText)()
        : rawApiKeyArg;
    const apiKey = validateStaticApiKey(rawKey);

    tempAuth = {
      profileName,
      source: 'profile',
      apiUrl,
      authType: 'static',
      token: apiKey,
    };

    const client = new JadwalokaClient({
      auth: tempAuth,
      fetchFn: deps.fetchFn,
      configPath,
    });
    const whoami = await client.whoami();

    profileToSave = {
      apiUrl,
      authType: 'static',
      accessToken: apiKey,
      workspaceId: whoami.workspace.id,
      workspaceName: whoami.workspace.name,
      userEmail: whoami.user.email,
      scopes: whoami.auth.scopes,
    };

    await saveProfile(configPath, profileName, profileToSave);

    const summary = {
      profile: profileName,
      authType: 'static' as const,
      apiUrl,
      token: maskToken(apiKey),
      workspace: whoami.workspace,
      user: whoami.user,
      scopes: whoami.auth.scopes,
    };

    printResult(
      summary,
      () => {
        console.log(
          `Logged in profile "${profileName}" (static) to ${whoami.workspace.name} (${whoami.workspace.id}) as ${whoami.user.email}`
        );
        console.log(`Token:  ${summary.token}`);
        console.log(
          `Scopes: ${summary.scopes.length > 0 ? summary.scopes.join(', ') : '(none)'}`
        );
      },
      jsonMode
    );

    return EXIT_CODES.OK;
  }

  const oauthResult = await loginWithBrowserOAuth({
    apiUrl,
    openBrowser: deps.openBrowser,
    timeoutMs: deps.timeoutMs,
    fetchFn: deps.fetchFn,
  });

  tempAuth = {
    profileName,
    source: 'profile',
    apiUrl,
    authType: 'oauth',
    token: oauthResult.accessToken,
    refreshToken: oauthResult.refreshToken,
    expiresAt: oauthResult.expiresAt,
    clientId: oauthResult.clientId,
  };

  const client = new JadwalokaClient({
    auth: tempAuth,
    fetchFn: deps.fetchFn,
    configPath,
  });
  const whoami = await client.whoami();

  const scopes = whoami.auth.scopes.length > 0 ? whoami.auth.scopes : oauthResult.scopes;
  profileToSave = {
    apiUrl,
    authType: 'oauth',
    accessToken: oauthResult.accessToken,
    ...(oauthResult.refreshToken !== undefined ? { refreshToken: oauthResult.refreshToken } : {}),
    ...(oauthResult.expiresAt !== undefined ? { expiresAt: oauthResult.expiresAt } : {}),
    clientId: oauthResult.clientId,
    workspaceId: whoami.workspace.id,
    workspaceName: whoami.workspace.name,
    userEmail: whoami.user.email,
    scopes,
  };

  await saveProfile(configPath, profileName, profileToSave);

  const summary = {
    profile: profileName,
    authType: 'oauth' as const,
    apiUrl,
    token: maskToken(oauthResult.accessToken),
    ...(oauthResult.expiresAt ? { expiresAt: oauthResult.expiresAt } : {}),
    workspace: whoami.workspace,
    user: whoami.user,
    scopes,
  };

  printResult(
    summary,
    () => {
      console.log(
        `Logged in profile "${profileName}" (oauth) to ${whoami.workspace.name} (${whoami.workspace.id}) as ${whoami.user.email}`
      );
      console.log(`Token:   ${summary.token}`);
      if (summary.expiresAt) {
        console.log(`Expires: ${summary.expiresAt}`);
      }
      console.log(`Scopes:  ${summary.scopes.length > 0 ? summary.scopes.join(', ') : '(none)'}`);
    },
    jsonMode
  );

  return EXIT_CODES.OK;
}

async function handleStatus(
  args: string[],
  opts: GlobalOptions,
  deps: AuthCommandDeps
): Promise<number> {
  const parsed = parseSubcommandFlags(args);
  const jsonMode = parsed.values.json ?? opts.json ?? false;

  if (parsed.values.help) {
    console.log(AUTH_HELP);
    return EXIT_CODES.OK;
  }

  if (parsed.positionals.length > 0) {
    throw new CliError(`Unexpected argument: ${parsed.positionals[0]}`, {
      code: 'INVALID_USAGE',
      exitCode: EXIT_CODES.USAGE,
    });
  }

  if (parsed.values['api-key'] !== undefined) {
    throw new CliError('--api-key is only valid with "auth login"', {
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

  let profileMeta: CliProfile | undefined;
  if (auth.source === 'profile' && auth.profileName) {
    const creds = await loadCredentials(configPath);
    profileMeta = creds.profiles[auth.profileName];
  }

  const statusData = {
    authenticated: true,
    source: auth.source,
    profile: auth.profileName,
    authType: auth.authType,
    apiUrl: auth.apiUrl,
    token: maskToken(auth.token),
    ...(auth.expiresAt ? { expiresAt: auth.expiresAt } : {}),
    ...(profileMeta?.workspaceId ? { workspaceId: profileMeta.workspaceId } : {}),
    ...(profileMeta?.workspaceName ? { workspaceName: profileMeta.workspaceName } : {}),
    ...(profileMeta?.userEmail ? { userEmail: profileMeta.userEmail } : {}),
    ...(profileMeta?.scopes ? { scopes: profileMeta.scopes } : {}),
  };

  printResult(
    statusData,
    () => {
      if (statusData.source === 'env') {
        console.log('Source:    JADWALOKA_API_KEY (environment)');
      } else {
        console.log(`Profile:   ${statusData.profile}`);
      }
      console.log(`Auth Type: ${statusData.authType}`);
      console.log(`API URL:   ${statusData.apiUrl}`);
      console.log(`Token:     ${statusData.token}`);
      if (statusData.expiresAt) {
        console.log(`Expires:   ${statusData.expiresAt}`);
      }
      if (statusData.workspaceName || statusData.workspaceId) {
        const wsName = statusData.workspaceName ?? 'Unknown';
        const wsId = statusData.workspaceId ? ` (${statusData.workspaceId})` : '';
        console.log(`Workspace: ${wsName}${wsId}`);
      }
      if (statusData.userEmail) {
        console.log(`User:      ${statusData.userEmail}`);
      }
      if (statusData.scopes) {
        console.log(
          `Scopes:    ${statusData.scopes.length > 0 ? statusData.scopes.join(', ') : '(none)'}`
        );
      }
    },
    jsonMode
  );

  return EXIT_CODES.OK;
}

async function handleLogout(
  args: string[],
  opts: GlobalOptions,
  deps: AuthCommandDeps
): Promise<number> {
  const parsed = parseSubcommandFlags(args);
  const jsonMode = parsed.values.json ?? opts.json ?? false;

  if (parsed.values.help) {
    console.log(AUTH_HELP);
    return EXIT_CODES.OK;
  }

  if (parsed.positionals.length > 0) {
    throw new CliError(`Unexpected argument: ${parsed.positionals[0]}`, {
      code: 'INVALID_USAGE',
      exitCode: EXIT_CODES.USAGE,
    });
  }

  if (parsed.values['api-key'] !== undefined) {
    throw new CliError('--api-key is only valid with "auth login"', {
      code: 'INVALID_USAGE',
      exitCode: EXIT_CODES.USAGE,
    });
  }

  const env = deps.env ?? process.env;
  const configPath = deps.configPath ?? getConfigPath(env);
  const creds = await loadCredentials(configPath);

  const targetProfile =
    parsed.values.profile?.trim() ||
    opts.profile?.trim() ||
    env.JADWALOKA_PROFILE?.trim() || env.POSTINGER_PROFILE?.trim() ||
    creds.default_profile;

  const profile = targetProfile ? creds.profiles[targetProfile] : undefined;
  if (!targetProfile || !profile) {
    throw new CliError(
      targetProfile
        ? `Profile "${targetProfile}" was not found.`
        : 'No active profile found to log out from.',
      {
        code: 'PROFILE_NOT_FOUND',
        exitCode: EXIT_CODES.AUTH,
      }
    );
  }

  const apiUrl = normalizeAndValidateApiUrl(
    parsed.values['api-url']?.trim() ||
      opts.apiUrl?.trim() ||
      env.JADWALOKA_API_URL?.trim() || env.POSTINGER_API_URL?.trim() ||
      profile.apiUrl ||
      DEFAULT_API_URL
  );

  let revoked = false;
  if (profile.authType === 'oauth') {
    const tokenToRevoke = profile.refreshToken || profile.accessToken;
    try {
      await revokeOAuthToken(apiUrl, tokenToRevoke, {
        clientId: profile.clientId,
        fetchFn: deps.fetchFn,
      });
      revoked = true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown revocation error';
      console.error(`Warning: failed to revoke OAuth token on server: ${msg}`);
    }
  }

  delete creds.profiles[targetProfile];
  if (creds.default_profile === targetProfile) {
    const remainingProfiles = Object.keys(creds.profiles);
    if (remainingProfiles.length > 0) {
      creds.default_profile = remainingProfiles[0];
    } else {
      delete creds.default_profile;
    }
  }

  await saveCredentials(creds, configPath);

  const payload = {
    loggedOut: true,
    profile: targetProfile,
    authType: profile.authType,
    revoked,
  };

  printResult(
    payload,
    () => {
      console.log(`Logged out of profile "${targetProfile}".`);
    },
    jsonMode
  );

  return EXIT_CODES.OK;
}

export async function runAuthCommand(
  args: string[],
  opts: GlobalOptions,
  deps: AuthCommandDeps = {}
): Promise<number> {
  const jsonMode = opts.json || args.includes('--json');

  try {
    const [subcommand, ...rest] = args;
    if (!subcommand || subcommand === '--help' || subcommand === '-h') {
      if (subcommand === '--help' || subcommand === '-h') {
        console.log(AUTH_HELP);
        return EXIT_CODES.OK;
      }
      throw new CliError('Missing auth subcommand. Expected: login, status, or logout.', {
        code: 'INVALID_USAGE',
        exitCode: EXIT_CODES.USAGE,
      });
    }

    switch (subcommand) {
      case 'login':
        return await handleLogin(rest, opts, deps);
      case 'status':
        return await handleStatus(rest, opts, deps);
      case 'logout':
        return await handleLogout(rest, opts, deps);
      default:
        throw new CliError(
          `Unknown auth subcommand "${subcommand}". Expected: login, status, or logout.`,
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
