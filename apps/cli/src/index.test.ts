import { describe, expect, it, spyOn } from 'bun:test';
import pkg from '../package.json';
import { CliError } from './client';
import { runCli, type CliCommandHandlers } from './index';
import { EXIT_CODES, type GlobalOptions } from './types';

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

describe('CLI entrypoint (index.ts)', () => {
  it('--help and -h exit with 0 and print usage to stdout', async () => {
    for (const flag of ['--help', '-h']) {
      const io = captureConsole();
      try {
        const code = await runCli([flag]);
        expect(code).toBe(EXIT_CODES.OK);
        expect(io.errors).toHaveLength(0);
        const out = io.logs.join('\n');
        expect(out).toContain('Usage: jadwaloka');
        expect(out).toContain('auth');
        expect(out).toContain('whoami');
        expect(out).toContain('accounts');
        expect(out).toContain('media');
        expect(out).toContain('posts');
        expect(out).toContain('analytics');
      } finally {
        io.restore();
      }
    }
  });

  it('--version exits with 0 and prints package version (and supports --json)', async () => {
    const ioHuman = captureConsole();
    try {
      const code = await runCli(['--version']);
      expect(code).toBe(EXIT_CODES.OK);
      expect(ioHuman.errors).toHaveLength(0);
      expect(ioHuman.logs.join('\n').trim()).toContain(pkg.version);
    } finally {
      ioHuman.restore();
    }

    const ioJson = captureConsole();
    try {
      const code = await runCli(['--json', '--version']);
      expect(code).toBe(EXIT_CODES.OK);
      expect(ioJson.errors).toHaveLength(0);
      const parsed = JSON.parse(ioJson.logs.join('\n'));
      expect(parsed).toEqual({ version: pkg.version });
    } finally {
      ioJson.restore();
    }
  });

  it('exits with 2 and prints usage to stderr when command is missing or unknown', async () => {
    for (const argv of [[], ['unknown-cmd']]) {
      const io = captureConsole();
      try {
        const code = await runCli(argv);
        expect(code).toBe(EXIT_CODES.USAGE);
        expect(io.logs).toHaveLength(0);
        const err = io.errors.join('\n');
        expect(err).toContain('Usage: jadwaloka');
      } finally {
        io.restore();
      }
    }
  });

  it('exits with 2 and outputs JSON error to stderr when unknown command is used with --json', async () => {
    const io = captureConsole();
    try {
      const code = await runCli(['--json', 'bogus']);
      expect(code).toBe(EXIT_CODES.USAGE);
      expect(io.logs).toHaveLength(0);
      const parsed = JSON.parse(io.errors.join('\n'));
      expect(parsed.error.code).toBe('INVALID_USAGE');
      expect(parsed.error.message).toContain('bogus');
    } finally {
      io.restore();
    }
  });

  it('exits with 2 and prints usage/error to stderr when subcommand is missing', async () => {
    for (const cmd of ['auth', 'accounts', 'media', 'posts', 'analytics']) {
      const io = captureConsole();
      try {
        const code = await runCli([cmd]);
        expect(code).toBe(EXIT_CODES.USAGE);
        expect(io.logs).toHaveLength(0);
        const err = io.errors.join('\n');
        expect(err).toContain('INVALID_USAGE');
      } finally {
        io.restore();
      }
    }
  });

  it('strips --json, --api-url, and --profile and forwards them regardless of position', async () => {
    const calls: Array<{ cmd: string; args: string[]; opts: GlobalOptions }> = [];

    const makeStub =
      (cmd: string) =>
      async (args: string[], opts: GlobalOptions): Promise<number> => {
        calls.push({ cmd, args, opts });
        return EXIT_CODES.OK;
      };

    const handlers: CliCommandHandlers = {
      auth: makeStub('auth'),
      whoami: makeStub('whoami'),
      accounts: makeStub('accounts'),
      media: makeStub('media'),
      posts: makeStub('posts'),
      analytics: makeStub('analytics'),
    };

    // Flags before command
    expect(
      await runCli(
        ['--json', '--api-url', 'https://one.test', '--profile', 'p1', 'posts', 'list', '--limit', '5'],
        handlers
      )
    ).toBe(EXIT_CODES.OK);

    // Flags between command and subcommand, mixed with = syntax
    expect(
      await runCli(
        ['posts', '--json', '--profile=p2', 'create', '--api-url=https://two.test', '--caption', 'hi'],
        handlers
      )
    ).toBe(EXIT_CODES.OK);

    // Flags at the end
    expect(
      await runCli(
        ['analytics', 'overview', '--range', '30d', '--api-url', 'https://three.test', '--profile', 'p3', '--json'],
        handlers
      )
    ).toBe(EXIT_CODES.OK);

    // Remaining commands route correctly
    expect(await runCli(['auth', 'status', '--profile', 'work'], handlers)).toBe(EXIT_CODES.OK);
    expect(await runCli(['--json', 'whoami'], handlers)).toBe(EXIT_CODES.OK);
    expect(await runCli(['accounts', 'list', '--api-url', 'https://acc.test'], handlers)).toBe(EXIT_CODES.OK);
    expect(await runCli(['media', '--json', 'list'], handlers)).toBe(EXIT_CODES.OK);

    expect(calls).toEqual([
      {
        cmd: 'posts',
        args: ['list', '--limit', '5'],
        opts: { json: true, apiUrl: 'https://one.test', profile: 'p1' },
      },
      {
        cmd: 'posts',
        args: ['create', '--caption', 'hi'],
        opts: { json: true, apiUrl: 'https://two.test', profile: 'p2' },
      },
      {
        cmd: 'analytics',
        args: ['overview', '--range', '30d'],
        opts: { json: true, apiUrl: 'https://three.test', profile: 'p3' },
      },
      {
        cmd: 'auth',
        args: ['status'],
        opts: { profile: 'work' },
      },
      {
        cmd: 'whoami',
        args: [],
        opts: { json: true },
      },
      {
        cmd: 'accounts',
        args: ['list'],
        opts: { apiUrl: 'https://acc.test' },
      },
      {
        cmd: 'media',
        args: ['list'],
        opts: { json: true },
      },
    ]);
  });

  it('rejects missing values for --api-url and --profile with exit code 2', async () => {
    for (const argv of [
      ['whoami', '--api-url'],
      ['whoami', '--profile'],
      ['--api-url='],
      ['--profile='],
      ['--api-url', '--json', 'whoami'],
    ]) {
      const io = captureConsole();
      try {
        const code = await runCli(argv);
        expect(code).toBe(EXIT_CODES.USAGE);
        expect(io.errors.length).toBeGreaterThan(0);
      } finally {
        io.restore();
      }
    }
  });

  it('handles uncaught CliError and unexpected Error via printError and returns proper exit code', async () => {
    const handlers: CliCommandHandlers = {
      auth: async () => {
        throw new CliError('Unauthorized', {
          code: 'UNAUTHORIZED',
          status: 401,
          exitCode: EXIT_CODES.AUTH,
        });
      },
      whoami: async () => {
        throw new Error('Boom');
      },
      accounts: async () => EXIT_CODES.OK,
      media: async () => EXIT_CODES.OK,
      posts: async () => EXIT_CODES.OK,
      analytics: async () => EXIT_CODES.OK,
    };

    const ioAuth = captureConsole();
    try {
      const code = await runCli(['--json', 'auth', 'status'], handlers);
      expect(code).toBe(EXIT_CODES.AUTH);
      const parsed = JSON.parse(ioAuth.errors.join('\n'));
      expect(parsed.error.code).toBe('UNAUTHORIZED');
      expect(parsed.error.status).toBe(401);
    } finally {
      ioAuth.restore();
    }

    const ioErr = captureConsole();
    try {
      const code = await runCli(['whoami'], handlers);
      expect(code).toBe(EXIT_CODES.ERROR);
      expect(ioErr.errors.join('\n')).toContain('Boom');
    } finally {
      ioErr.restore();
    }
  });

  it('forwards --help after command to that command handler and exits with 0', async () => {
    const io = captureConsole();
    try {
      const code = await runCli(['posts', '--help']);
      expect(code).toBe(EXIT_CODES.OK);
      expect(io.errors).toHaveLength(0);
      expect(io.logs.join('\n')).toContain('Usage: jadwaloka posts');
    } finally {
      io.restore();
    }
  });

  it('stops stripping global flags after -- end-of-options separator', async () => {
    let seenArgs: string[] = [];
    let seenOpts: GlobalOptions = {};

    const handlers: CliCommandHandlers = {
      auth: async () => EXIT_CODES.OK,
      whoami: async () => EXIT_CODES.OK,
      accounts: async () => EXIT_CODES.OK,
      media: async () => EXIT_CODES.OK,
      posts: async (args, opts) => {
        seenArgs = args;
        seenOpts = opts;
        return EXIT_CODES.OK;
      },
      analytics: async () => EXIT_CODES.OK,
    };

    const code = await runCli(
      ['posts', 'create', '--', '--caption', '--json'],
      handlers
    );
    expect(code).toBe(EXIT_CODES.OK);
    expect(seenOpts).toEqual({});
    expect(seenArgs).toEqual(['create', '--', '--caption', '--json']);
  });
});
