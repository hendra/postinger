import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { chmod, mkdtemp, rm, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import {
  getConfigPath,
  loadCredentials,
  maskToken,
  resolveAuth,
  saveCredentials,
} from './config';
import { printError, printResult, printTable } from './output';
import { DEFAULT_API_URL, EXIT_CODES, type CredentialsFile } from './types';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'jadwaloka-cli-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('getConfigPath', () => {
  it('respects XDG_CONFIG_HOME', () => {
    const result = getConfigPath({ XDG_CONFIG_HOME: '/tmp/custom-xdg' });
    expect(result).toBe(path.join('/tmp/custom-xdg', 'jadwaloka', 'credentials.json'));
  });

  it('falls back to ~/.config/jadwaloka/credentials.json', () => {
    const result = getConfigPath({ HOME: '/tmp/fake-home' });
    expect(result).toBe(path.join('/tmp/fake-home', '.config', 'jadwaloka', 'credentials.json'));

    const fallback = getConfigPath({});
    expect(fallback).toBe(path.join(homedir(), '.config', 'jadwaloka', 'credentials.json'));
  });
});

describe('loadCredentials and saveCredentials', () => {
  it('returns empty profiles when credentials file does not exist', async () => {
    const dir = await makeTempDir();
    const missingPath = path.join(dir, 'jadwaloka', 'credentials.json');

    const loaded = await loadCredentials(missingPath);
    expect(loaded).toEqual({ profiles: {} });
  });

  it('creates parent dir (0o700) and file (0o600) and round-trips profiles', async () => {
    const dir = await makeTempDir();
    const filePath = path.join(dir, 'jadwaloka', 'credentials.json');

    const data: CredentialsFile = {
      default_profile: 'work',
      profiles: {
        work: {
          apiUrl: 'https://api.jadwaloka.id',
          authType: 'oauth',
          accessToken: 'pst_oa_secret12345678',
          refreshToken: 'pst_or_refresh12345678',
          expiresAt: '2026-12-08T00:00:00.000Z',
          clientId: 'pst_oc_client123',
          workspaceId: 'ws-1',
          workspaceName: 'Acme Corp',
          userEmail: 'alice@example.com',
          scopes: ['read', 'draft', 'schedule', 'publish'],
        },
      },
    };

    await saveCredentials(data, filePath);

    if (process.platform !== 'win32') {
      const dirStat = await stat(path.dirname(filePath));
      const fileStat = await stat(filePath);
      expect(dirStat.mode & 0o777).toBe(0o700);
      expect(fileStat.mode & 0o777).toBe(0o600);
    }

    const loaded = await loadCredentials(filePath);
    expect(loaded).toEqual(data);
  });

  it('enforces 0o700 dir and 0o600 file permissions on existing loose paths', async () => {
    if (process.platform === 'win32') return;

    const dir = await makeTempDir();
    const configDir = path.join(dir, 'jadwaloka');
    const filePath = path.join(configDir, 'credentials.json');

    await saveCredentials({ default_profile: 'default', profiles: {} }, filePath);
    await chmod(configDir, 0o755);
    await chmod(filePath, 0o644);

    await saveCredentials(
      {
        default_profile: 'default',
        profiles: {
          default: {
            apiUrl: DEFAULT_API_URL,
            authType: 'static',
            accessToken: 'pst_live_abcdef123456',
          },
        },
      },
      filePath
    );

    const dirStat = await stat(configDir);
    const fileStat = await stat(filePath);
    expect(dirStat.mode & 0o777).toBe(0o700);
    expect(fileStat.mode & 0o777).toBe(0o600);
  });
});

describe('resolveAuth', () => {
  it('prioritizes JADWALOKA_API_KEY over saved default_profile without writing to disk', async () => {
    const dir = await makeTempDir();
    const credsPath = getConfigPath({ XDG_CONFIG_HOME: dir });

    await saveCredentials(
      {
        default_profile: 'default',
        profiles: {
          default: {
            apiUrl: 'https://saved.jadwaloka.id',
            authType: 'oauth',
            accessToken: 'pst_oa_savedtoken1234',
          },
        },
      },
      credsPath
    );

    const resolved = await resolveAuth(
      { json: false },
      {
        XDG_CONFIG_HOME: dir,
        JADWALOKA_API_KEY: 'pst_live_envkey9999',
        JADWALOKA_API_URL: 'http://localhost:8789/',
      }
    );

    expect(resolved).toEqual({
      profileName: null,
      source: 'env',
      apiUrl: 'http://localhost:8789',
      authType: 'static',
      token: 'pst_live_envkey9999',
    });

    const after = await loadCredentials(credsPath);
    expect(after.profiles.default?.accessToken).toBe('pst_oa_savedtoken1234');
  });

  it('does not create credentials file when resolving JADWALOKA_API_KEY on fresh environment', async () => {
    const dir = await makeTempDir();
    const credsPath = getConfigPath({ XDG_CONFIG_HOME: dir });

    const resolved = await resolveAuth(
      { json: false },
      {
        XDG_CONFIG_HOME: dir,
        JADWALOKA_API_KEY: 'pst_live_stateless1234',
      }
    );

    expect(resolved?.token).toBe('pst_live_stateless1234');
    expect(resolved?.apiUrl).toBe(DEFAULT_API_URL);
    await expect(stat(credsPath)).rejects.toThrow();
  });

  it('respects --profile over JADWALOKA_PROFILE and default_profile, and --api-url over JADWALOKA_API_URL', async () => {
    const dir = await makeTempDir();
    const credsPath = getConfigPath({ XDG_CONFIG_HOME: dir });

    await saveCredentials(
      {
        default_profile: 'default',
        profiles: {
          default: {
            apiUrl: 'https://api.jadwaloka.id',
            authType: 'static',
            accessToken: 'pst_live_default0000',
          },
          staging: {
            apiUrl: 'https://staging-api.jadwaloka.id',
            authType: 'oauth',
            accessToken: 'pst_oa_staging1111',
            refreshToken: 'pst_or_staging2222',
            expiresAt: '2026-12-08T00:00:00.000Z',
            clientId: 'pst_oc_staging',
          },
          prod: {
            apiUrl: 'https://prod-api.jadwaloka.id',
            authType: 'static',
            accessToken: 'pst_live_prod3333',
          },
        },
      },
      credsPath
    );

    const fromEnvProfile = await resolveAuth(
      { json: false },
      {
        XDG_CONFIG_HOME: dir,
        JADWALOKA_PROFILE: 'staging',
      }
    );
    expect(fromEnvProfile).toEqual({
      profileName: 'staging',
      source: 'profile',
      apiUrl: 'https://staging-api.jadwaloka.id',
      authType: 'oauth',
      token: 'pst_oa_staging1111',
      refreshToken: 'pst_or_staging2222',
      expiresAt: '2026-12-08T00:00:00.000Z',
      clientId: 'pst_oc_staging',
    });

    const fromFlags = await resolveAuth(
      {
        json: false,
        profile: 'prod',
        apiUrl: 'http://127.0.0.1:8789/',
      },
      {
        XDG_CONFIG_HOME: dir,
        JADWALOKA_PROFILE: 'staging',
        JADWALOKA_API_URL: 'https://env-override.example.com',
      }
    );
    expect(fromFlags).toEqual({
      profileName: 'prod',
      source: 'profile',
      apiUrl: 'http://127.0.0.1:8789',
      authType: 'static',
      token: 'pst_live_prod3333',
    });
  });

  it('returns null when no credentials or matching profile exist', async () => {
    const dir = await makeTempDir();
    const resolved = await resolveAuth({ json: false }, { XDG_CONFIG_HOME: dir });
    expect(resolved).toBeNull();
  });

  it('rejects invalid or non-http(s) apiUrl with usage exitCode', async () => {
    const dir = await makeTempDir();
    const credsPath = getConfigPath({ XDG_CONFIG_HOME: dir });

    for (const badUrl of ['not-a-url', 'ftp://api.jadwaloka.id', 'file:///etc/passwd']) {
      let caught: unknown;
      try {
        await resolveAuth(
          { json: false, apiUrl: badUrl },
          { XDG_CONFIG_HOME: dir, JADWALOKA_API_KEY: 'pst_live_testkey1234' },
          credsPath
        );
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(Error);
      expect((caught as { exitCode?: number }).exitCode).toBe(EXIT_CODES.USAGE);
    }

    await saveCredentials(
      {
        default_profile: 'bad',
        profiles: {
          bad: {
            apiUrl: 'javascript:alert(1)',
            authType: 'static',
            accessToken: 'pst_live_profile1234',
          },
        },
      },
      credsPath
    );

    let profileErr: unknown;
    try {
      await resolveAuth({ json: false }, { XDG_CONFIG_HOME: dir }, credsPath);
    } catch (err) {
      profileErr = err;
    }

    expect(profileErr).toBeInstanceOf(Error);
    expect((profileErr as { exitCode?: number }).exitCode).toBe(EXIT_CODES.USAGE);
  });
});

describe('maskToken', () => {
  it('masks pst_live_ token showing prefix and last 4 chars', () => {
    expect(maskToken('pst_live_1234567890abcdef')).toBe('pst_live_...cdef');
  });

  it('masks pst_oa_ token without exposing secret body', () => {
    expect(maskToken('pst_oa_1234567890abcdef')).toBe('pst_oa_...cdef');
  });

  it('does not expose short tokens', () => {
    expect(maskToken('short')).toBe('***');
    expect(maskToken('pst_live_abcd')).toBe('***');
  });
});

describe('output helpers', () => {
  it('printResult prints JSON in jsonMode and calls humanFn otherwise', () => {
    const logSpy = spyOn(console, 'log').mockImplementation(() => {});

    let humanCalled = false;
    printResult(
      { ok: true },
      () => {
        humanCalled = true;
      },
      true
    );
    expect(humanCalled).toBe(false);
    expect(logSpy).toHaveBeenCalledWith(JSON.stringify({ ok: true }, null, 2));

    logSpy.mockClear();
    printResult(
      { ok: true },
      () => {
        humanCalled = true;
      },
      false
    );
    expect(humanCalled).toBe(true);
    expect(logSpy).not.toHaveBeenCalled();

    logSpy.mockRestore();
  });

  it('printTable formats aligned columns', () => {
    const lines: string[] = [];
    const logSpy = spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });

    printTable(
      ['ID', 'PLATFORM', 'STATUS'],
      [
        ['1', 'instagram', 'connected'],
        ['22', 'x', 'ok'],
      ]
    );

    expect(lines).toEqual([
      'ID  PLATFORM   STATUS',
      '--  ---------  ---------',
      '1   instagram  connected',
      '22  x          ok',
    ]);

    logSpy.mockRestore();
  });

  it('printError maps exit codes and formats stderr output', () => {
    const errors: string[] = [];
    const errSpy = spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(' '));
    });

    const authErr = Object.assign(new Error('Invalid token'), {
      code: 'UNAUTHORIZED',
      status: 401,
      exitCode: EXIT_CODES.AUTH,
    });
    const code1 = printError(authErr, true);
    expect(code1).toBe(EXIT_CODES.AUTH);
    expect(JSON.parse(errors[0] ?? '{}')).toEqual({
      error: {
        code: 'UNAUTHORIZED',
        message: 'Invalid token',
        status: 401,
      },
    });

    errors.length = 0;
    const usageErr = Object.assign(new Error('Missing --account'), {
      code: 'USAGE_ERROR',
      exitCode: EXIT_CODES.USAGE,
      errors: [{ field: 'account', message: 'At least one account is required' }],
    });
    const code2 = printError(usageErr, false);
    expect(code2).toBe(EXIT_CODES.USAGE);
    expect(errors[0]).toContain('Missing --account');
    expect(errors[1]).toContain('account: At least one account is required');

    errors.length = 0;
    const genericCode = printError(new Error('Boom'), false);
    expect(genericCode).toBe(EXIT_CODES.ERROR);
    expect(errors[0]).toContain('Boom');

    errSpy.mockRestore();
  });
});
