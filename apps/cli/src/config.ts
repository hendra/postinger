import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import {
  DEFAULT_API_URL,
  EXIT_CODES,
  type CliProfile,
  type CredentialsFile,
  type GlobalOptions,
  type ResolvedAuth,
} from './types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeAndValidateApiUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw Object.assign(new Error(`Invalid API URL: ${rawUrl}`), {
      code: 'INVALID_API_URL',
      exitCode: EXIT_CODES.USAGE,
    });
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw Object.assign(new Error(`API URL must use http or https: ${rawUrl}`), {
      code: 'INVALID_API_URL',
      exitCode: EXIT_CODES.USAGE,
    });
  }

  return trimmed;
}

function isErrnoException(err: unknown): err is NodeJS.ErrnoException {
  return err instanceof Error && 'code' in err;
}

function legacyConfigPath(env: Record<string, string | undefined>): string {
  const xdgConfigHome = env.XDG_CONFIG_HOME?.trim();
  if (xdgConfigHome) {
    return path.join(xdgConfigHome, 'postinger', 'credentials.json');
  }
  if (process.platform === 'win32') {
    const appData = env.APPDATA?.trim();
    if (appData) {
      return path.join(appData, 'postinger', 'credentials.json');
    }
  }
  const home = env.HOME?.trim() || homedir();
  return path.join(home, '.config', 'postinger', 'credentials.json');
}

export function getConfigPath(
  env: Record<string, string | undefined> = process.env
): string {
  const xdgConfigHome = env.XDG_CONFIG_HOME?.trim();
  if (xdgConfigHome) {
    return path.join(xdgConfigHome, 'jadwaloka', 'credentials.json');
  }

  if (process.platform === 'win32') {
    const appData = env.APPDATA?.trim();
    if (appData) {
      return path.join(appData, 'jadwaloka', 'credentials.json');
    }
  }

  const home = env.HOME?.trim() || homedir();
  return path.join(home, '.config', 'jadwaloka', 'credentials.json');
}

export async function loadCredentials(
  configPath?: string,
  env: Record<string, string | undefined> = process.env
): Promise<CredentialsFile> {
  const targetPath = configPath ?? getConfigPath(env);
  const fallbackPath = configPath ? null : legacyConfigPath(env);

  let raw: string;
  let loadedFromFallback = false;
  try {
    raw = await readFile(targetPath, 'utf8');
  } catch (err) {
    if (isErrnoException(err) && err.code === 'ENOENT') {
      if (fallbackPath) {
        try {
          raw = await readFile(fallbackPath, 'utf8');
          loadedFromFallback = true;
        } catch (fallbackErr) {
          if (isErrnoException(fallbackErr) && fallbackErr.code === 'ENOENT') {
            return { profiles: {} };
          }
          throw fallbackErr;
        }
      } else {
        return { profiles: {} };
      }
    } else {
      throw err;
    }
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`Invalid credentials JSON at ${targetPath}`);
  }

  if (!isRecord(parsed)) {
    throw new Error(`Invalid credentials format at ${targetPath}`);
  }

  const profiles: Record<string, CliProfile> = {};
  if (isRecord(parsed.profiles)) {
    for (const [name, entry] of Object.entries(parsed.profiles)) {
      if (
        isRecord(entry) &&
        typeof entry.accessToken === 'string' &&
        (entry.authType === 'oauth' || entry.authType === 'static')
      ) {
        profiles[name] = entry as unknown as CliProfile;
      }
    }
  }

  const result: CredentialsFile = { profiles };
  if (typeof parsed.default_profile === 'string' && parsed.default_profile.trim()) {
    result.default_profile = parsed.default_profile;
  }

  if (loadedFromFallback) {
    try {
      await saveCredentials(result, targetPath);
    } catch {
      // Best-effort migration: keep using legacy-read credentials.
    }
  }

  return result;
}

export async function saveCredentials(
  data: CredentialsFile,
  configPath?: string
): Promise<void> {
  const targetPath = configPath ?? getConfigPath();
  const dir = path.dirname(targetPath);

  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') {
    await chmod(dir, 0o700);
  }

  const content = `${JSON.stringify(data, null, 2)}\n`;
  await writeFile(targetPath, content, { encoding: 'utf8', mode: 0o600 });
  if (process.platform !== 'win32') {
    await chmod(targetPath, 0o600);
  }
}

export async function resolveAuth(
  opts: GlobalOptions,
  env: Record<string, string | undefined> = process.env,
  configPath?: string
): Promise<ResolvedAuth | null> {
  const envApiKey = env.JADWALOKA_API_KEY?.trim() || env.POSTINGER_API_KEY?.trim();
  if (envApiKey) {
    const apiUrl = normalizeAndValidateApiUrl(
      opts.apiUrl?.trim() || env.JADWALOKA_API_URL?.trim() || env.POSTINGER_API_URL?.trim() || DEFAULT_API_URL
    );

    return {
      profileName: null,
      source: 'env',
      apiUrl,
      authType: 'static',
      token: envApiKey,
    };
  }

  const creds = await loadCredentials(configPath ?? getConfigPath(env), env);
  const profileName =
    opts.profile?.trim() || env.JADWALOKA_PROFILE?.trim() || env.POSTINGER_PROFILE?.trim() || creds.default_profile;

  if (!profileName) {
    return null;
  }

  const profile = creds.profiles[profileName];
  if (!profile || !profile.accessToken) {
    return null;
  }

  const apiUrl = normalizeAndValidateApiUrl(
    opts.apiUrl?.trim() ||
      env.JADWALOKA_API_URL?.trim() ||
      env.POSTINGER_API_URL?.trim() ||
      profile.apiUrl ||
      DEFAULT_API_URL
  );

  const resolved: ResolvedAuth = {
    profileName,
    source: 'profile',
    apiUrl,
    authType: profile.authType,
    token: profile.accessToken,
  };

  if (profile.refreshToken !== undefined) {
    resolved.refreshToken = profile.refreshToken;
  }
  if (profile.expiresAt !== undefined) {
    resolved.expiresAt = profile.expiresAt;
  }
  if (profile.clientId !== undefined) {
    resolved.clientId = profile.clientId;
  }

  return resolved;
}

export function maskToken(token: string): string {
  const trimmed = token.trim();
  if (trimmed.length <= 8) {
    return '***';
  }

  const prefixMatch = trimmed.match(/^(pst_(?:[a-z]+_)?)/);
  if (prefixMatch && prefixMatch[1]) {
    const prefix = prefixMatch[1];
    if (trimmed.length - prefix.length < 6) {
      return '***';
    }
    return `${prefix}...${trimmed.slice(-4)}`;
  }

  if (trimmed.length <= 12) {
    return '***';
  }

  return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
}
