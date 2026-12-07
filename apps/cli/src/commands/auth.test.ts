import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runAuthCommand } from './auth';
import { runWhoamiCommand } from './whoami';
import { loadCredentials, saveCredentials } from '../config';
import type { FetchFn } from '../client';
import { EXIT_CODES } from '../types';

const tempDirs: string[] = [];

async function makeTempConfigPath(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'postinger-auth-cmd-test-'));
  tempDirs.push(dir);
  return path.join(dir, 'postinger', 'credentials.json');
}

function captureConsole(): {
  logs: string[];
  errors: string[];
  restore: () => void;
} {
  const logs: string[] = [];
  const errors: string[] = [];
  const logSpy = spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    logs.push(args.map(String).join(' '));
  });
  const errSpy = spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    errors.push(args.map(String).join(' '));
  });

  return {
    logs,
    errors,
    restore: () => {
      logSpy.mockRestore();
      errSpy.mockRestore();
    },
  };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

const SAMPLE_WHOAMI = {
  workspace: {
    id: 'ws_123',
    name: 'Acme Social',
    role: 'owner',
  },
  user: {
    id: 'usr_456',
    email: 'owner@acme.test',
  },
  auth: {
    type: 'static' as const,
    tokenId: 'tok_789',
    label: 'CI Deploy Key',
    scopes: ['read', 'draft', 'schedule', 'publish'],
  },
};

describe('auth command', () => {
  it('auth login --api-key verifies via GET /v1/api/whoami and saves profile with masked output', async () => {
    const configPath = await makeTempConfigPath();
    const rawKey = 'pst_live_secret_token_987654';
    let seenAuthHeader = '';

    const mockFetch: FetchFn = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      expect(url).toBe('https://api.postinger.test/v1/api/whoami');
      expect(init?.method).toBe('GET');
      seenAuthHeader = (init?.headers as Record<string, string>)?.Authorization ?? '';
      return new Response(JSON.stringify(SAMPLE_WHOAMI), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const io = captureConsole();
    try {
      const exitCode = await runAuthCommand(
        ['login', '--api-key', rawKey],
        { apiUrl: 'https://api.postinger.test' },
        { configPath, fetchFn: mockFetch, env: {} }
      );

      expect(exitCode).toBe(EXIT_CODES.OK);
      expect(seenAuthHeader).toBe(`Bearer ${rawKey}`);
      const stdout = io.logs.join('\n');
      expect(stdout).toContain('Acme Social');
      expect(stdout).toContain('pst_live_...7654');
      expect(stdout).not.toContain(rawKey);
    } finally {
      io.restore();
    }

    const saved = await loadCredentials(configPath);
    expect(saved.default_profile).toBe('default');
    expect(saved.profiles.default).toEqual({
      apiUrl: 'https://api.postinger.test',
      authType: 'static',
      accessToken: rawKey,
      workspaceId: 'ws_123',
      workspaceName: 'Acme Social',
      userEmail: 'owner@acme.test',
      scopes: ['read', 'draft', 'schedule', 'publish'],
    });

    if (process.platform !== 'win32') {
      const fileStat = await stat(configPath);
      expect(fileStat.mode & 0o777).toBe(0o600);
    }
  });

  it('auth login rejects invalid API key format with usage error (exit code 2)', async () => {
    const configPath = await makeTempConfigPath();
    let fetchCalled = false;
    const mockFetch: FetchFn = async () => {
      fetchCalled = true;
      return new Response('{}', { status: 200 });
    };

    const io = captureConsole();
    try {
      const exitCode = await runAuthCommand(
        ['login', '--api-key', 'pst_oa_not_a_static_key'],
        {},
        { configPath, fetchFn: mockFetch, env: {} }
      );
      expect(exitCode).toBe(EXIT_CODES.USAGE);
      expect(fetchCalled).toBe(false);
    } finally {
      io.restore();
    }
  });

  it('auth login without --api-key runs OAuth PKCE browser flow and saves oauth profile', async () => {
    const configPath = await makeTempConfigPath();
    let redirectUri = '';

    const mockFetch: FetchFn = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'https://api.postinger.test/oauth/register') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { redirect_uris?: string[] };
        redirectUri = body.redirect_uris?.[0] ?? '';
        return new Response(JSON.stringify({ client_id: 'mcpc_browser_1' }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === 'https://api.postinger.test/oauth/token') {
        return new Response(
          JSON.stringify({
            access_token: 'pst_oa_browser_access_123456',
            refresh_token: 'pst_or_browser_refresh_123456',
            expires_in: 3600,
            scope: 'read draft',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === 'https://api.postinger.test/v1/api/whoami') {
        return new Response(
          JSON.stringify({
            ...SAMPLE_WHOAMI,
            auth: {
              type: 'oauth',
              tokenId: 'grant_1',
              label: 'Postinger CLI',
              scopes: ['read', 'draft'],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected fetch to ${url}`);
    };

    const io = captureConsole();
    try {
      const exitCode = await runAuthCommand(
        ['login', '--profile', 'work'],
        { apiUrl: 'https://api.postinger.test', json: true },
        {
          configPath,
          fetchFn: mockFetch,
          env: {},
          timeoutMs: 5000,
          openBrowser: async (url) => {
            const state = new URL(url).searchParams.get('state')!;
            await fetch(`${redirectUri}?code=pst_oc_code123&state=${encodeURIComponent(state)}`);
          },
        }
      );

      expect(exitCode).toBe(EXIT_CODES.OK);
      const parsed = JSON.parse(io.logs.join('\n')) as {
        profile: string;
        authType: string;
        token: string;
      };
      expect(parsed.profile).toBe('work');
      expect(parsed.authType).toBe('oauth');
      expect(parsed.token).toBe('pst_oa_...3456');
      expect(io.logs.join('\n')).not.toContain('pst_oa_browser_access_123456');
      expect(io.logs.join('\n')).not.toContain('pst_or_browser_refresh_123456');
    } finally {
      io.restore();
    }

    const saved = await loadCredentials(configPath);
    expect(saved.profiles.work?.authType).toBe('oauth');
    expect(saved.profiles.work?.clientId).toBe('mcpc_browser_1');
    expect(saved.profiles.work?.refreshToken).toBe('pst_or_browser_refresh_123456');
  });

  it('auth status prints active profile and masked token without network calls', async () => {
    const configPath = await makeTempConfigPath();
    await saveCredentials(
      {
        default_profile: 'default',
        profiles: {
          default: {
            apiUrl: 'https://api.postinger.test',
            authType: 'static',
            accessToken: 'pst_secret_key_abcdef',
            workspaceId: 'ws_123',
            workspaceName: 'Acme Social',
            userEmail: 'owner@acme.test',
            scopes: ['read', 'publish'],
          },
        },
      },
      configPath
    );

    let fetchCalled = false;
    const mockFetch: FetchFn = async () => {
      fetchCalled = true;
      return new Response('{}', { status: 200 });
    };

    const io = captureConsole();
    try {
      const exitCode = await runAuthCommand(
        ['status'],
        {},
        { configPath, fetchFn: mockFetch, env: {} }
      );
      expect(exitCode).toBe(EXIT_CODES.OK);
      expect(fetchCalled).toBe(false);

      const output = io.logs.join('\n');
      expect(output).toContain('default');
      expect(output).toContain('static');
      expect(output).toContain('pst_secret_...cdef');
      expect(output).not.toContain('pst_secret_key_abcdef');
    } finally {
      io.restore();
    }
  });

  it('auth logout calls /oauth/revoke for oauth profile and removes it from credentials', async () => {
    const configPath = await makeTempConfigPath();
    await saveCredentials(
      {
        default_profile: 'oauth-prof',
        profiles: {
          'oauth-prof': {
            apiUrl: 'https://api.postinger.test',
            authType: 'oauth',
            accessToken: 'pst_oa_access_to_revoke',
            refreshToken: 'pst_or_refresh_to_revoke',
            clientId: 'mcpc_client_99',
          },
          backup: {
            apiUrl: 'https://api.postinger.test',
            authType: 'static',
            accessToken: 'pst_backup_token_123456',
          },
        },
      },
      configPath
    );

    let revokeCalled = false;
    let revokedToken = '';

    const mockFetch: FetchFn = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      expect(url).toBe('https://api.postinger.test/oauth/revoke');
      revokeCalled = true;
      const params = new URLSearchParams(String(init?.body ?? ''));
      revokedToken = params.get('token') ?? '';
      expect(params.get('client_id')).toBe('mcpc_client_99');
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const io = captureConsole();
    try {
      const exitCode = await runAuthCommand(
        ['logout'],
        {},
        { configPath, fetchFn: mockFetch, env: {} }
      );
      expect(exitCode).toBe(EXIT_CODES.OK);
      expect(revokeCalled).toBe(true);
      expect(revokedToken).toBe('pst_or_refresh_to_revoke');
    } finally {
      io.restore();
    }

    const updated = await loadCredentials(configPath);
    expect(updated.profiles['oauth-prof']).toBeUndefined();
    expect(updated.default_profile).toBe('backup');
  });

  it('auth login --api-key - reads key from stdin and auth logout removes static profile without /oauth/revoke', async () => {
    const configPath = await makeTempConfigPath();
    const rawKey = 'pst_stdin_secret_4321';
    let revokeCalled = false;

    const mockFetch: FetchFn = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/oauth/revoke')) {
        revokeCalled = true;
      }
      return new Response(JSON.stringify(SAMPLE_WHOAMI), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const io = captureConsole();
    try {
      const loginCode = await runAuthCommand(
        ['login', '--api-key', '-'],
        { apiUrl: 'https://api.postinger.test' },
        {
          configPath,
          fetchFn: mockFetch,
          env: {},
          readStdin: async () => `${rawKey}\n`,
        }
      );
      expect(loginCode).toBe(EXIT_CODES.OK);

      const logoutCode = await runAuthCommand(
        ['logout'],
        {},
        { configPath, fetchFn: mockFetch, env: {} }
      );
      expect(logoutCode).toBe(EXIT_CODES.OK);
      expect(revokeCalled).toBe(false);
    } finally {
      io.restore();
    }

    const afterLogout = await loadCredentials(configPath);
    expect(afterLogout).toEqual({ profiles: {} });
  });
});

describe('whoami command', () => {
  it('prints workspace, user, auth type, label, and scopes in human mode', async () => {
    const configPath = await makeTempConfigPath();
    await saveCredentials(
      {
        default_profile: 'default',
        profiles: {
          default: {
            apiUrl: 'https://api.postinger.test',
            authType: 'static',
            accessToken: 'pst_whoami_secret_1234',
          },
        },
      },
      configPath
    );

    const mockFetch: FetchFn = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      expect(url).toBe('https://api.postinger.test/v1/api/whoami');
      return new Response(JSON.stringify(SAMPLE_WHOAMI), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const io = captureConsole();
    try {
      const exitCode = await runWhoamiCommand(
        [],
        {},
        { configPath, fetchFn: mockFetch, env: {} }
      );

      expect(exitCode).toBe(EXIT_CODES.OK);
      const output = io.logs.join('\n');
      expect(output).toContain('Acme Social');
      expect(output).toContain('ws_123');
      expect(output).toContain('owner@acme.test');
      expect(output).toContain('static');
      expect(output).toContain('CI Deploy Key');
      expect(output).toContain('read, draft, schedule, publish');
      expect(output).toContain('pst_whoami_...1234');
      expect(output).not.toContain('pst_whoami_secret_1234');
    } finally {
      io.restore();
    }
  });

  it('supports --json output', async () => {
    const configPath = await makeTempConfigPath();
    const mockFetch: FetchFn = async () =>
      new Response(JSON.stringify(SAMPLE_WHOAMI), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    const io = captureConsole();
    try {
      const exitCode = await runWhoamiCommand(
        ['--json'],
        {},
        {
          configPath,
          fetchFn: mockFetch,
          env: {
            POSTINGER_API_KEY: 'pst_env_token_abcd',
            POSTINGER_API_URL: 'https://api.postinger.test',
          },
        }
      );

      expect(exitCode).toBe(EXIT_CODES.OK);
      const parsed = JSON.parse(io.logs.join('\n'));
      expect(parsed).toEqual(SAMPLE_WHOAMI);
    } finally {
      io.restore();
    }
  });

  it('returns auth exit code 3 when not authenticated', async () => {
    const configPath = await makeTempConfigPath();
    const io = captureConsole();
    try {
      const exitCode = await runWhoamiCommand([], { json: true }, { configPath, env: {} });
      expect(exitCode).toBe(EXIT_CODES.AUTH);
      const errJson = JSON.parse(io.errors.join('\n')) as { error: { code: string } };
      expect(errJson.error.code).toBe('NOT_AUTHENTICATED');
    } finally {
      io.restore();
    }
  });
});
