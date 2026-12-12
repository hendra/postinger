import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { JadwalokaClient, type FetchFn } from '../client';
import { EXIT_CODES, type ResolvedAuth } from '../types';
import { runAnalyticsCommand } from './analytics';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'jadwaloka-cli-analytics-test-'));
  tempDirs.push(dir);
  return dir;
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

const TEST_AUTH: ResolvedAuth = {
  profileName: 'default',
  source: 'profile',
  apiUrl: 'https://api.jadwaloka.test',
  authType: 'static',
  token: 'pst_live_test_token_1234',
};

interface RecordedRequest {
  url: string;
  method: string;
  headers: Headers;
  bodyText: string | null;
}

function createFetchRecorder(
  handler: (req: RecordedRequest, index: number) => Response | Promise<Response>
): { fetchFn: FetchFn; requests: RecordedRequest[] } {
  const requests: RecordedRequest[] = [];
  const fetchFn: FetchFn = async (input, init) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = new Headers(init?.headers);
    const bodyText = typeof init?.body === 'string' ? init.body : null;

    const req: RecordedRequest = { url, method, headers, bodyText };
    requests.push(req);
    return handler(req, requests.length - 1);
  };

  return { fetchFn, requests };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('analytics command', () => {
  it('analytics overview --range 30d displays totals, byPlatform, and topPosts', async () => {
    const overviewPayload = {
      range: '30d',
      from: '2026-11-07T00:00:00.000Z',
      to: '2026-12-07T00:00:00.000Z',
      totals: {
        publishedPosts: 12,
        publishedTargets: 18,
        views: 42500,
        impressions: 60100,
        reach: 38900,
        likes: 2340,
        comments: 145,
        shares: 89,
        saves: 312,
        lastSyncedAt: '2026-12-07T04:30:00.000Z',
      },
      byPlatform: [
        {
          platform: 'tiktok',
          publishedTargets: 10,
          views: 30000,
          impressions: 40000,
          reach: 28000,
          likes: 1800,
          comments: 100,
          shares: 70,
          saves: 200,
        },
        {
          platform: 'instagram',
          publishedTargets: 8,
          views: 12500,
          impressions: 20100,
          reach: 10900,
          likes: 540,
          comments: 45,
          shares: 19,
          saves: 112,
        },
      ],
      topPosts: [
        {
          post_id: 'post_top_1',
          platform: 'tiktok',
          views: 19200,
          likes: 1250,
          comments: 62,
          shares: 48,
          posts: {
            caption: 'Behind the scenes product demo',
            scheduled_at: '2026-12-01T10:00:00.000Z',
          },
          post_targets: {
            platform: 'tiktok',
            published_at: '2026-12-01T10:00:00.000Z',
          },
        },
      ],
      syncHealth: {
        permissionRequired: 1,
      },
    };

    const { fetchFn, requests } = createFetchRecorder(() => jsonResponse(overviewPayload));
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const io = captureConsole();
    try {
      const exitCode = await runAnalyticsCommand(['overview', '--range', '30d'], {}, client);
      expect(exitCode).toBe(EXIT_CODES.OK);
      expect(requests).toHaveLength(1);
      const parsedUrl = new URL(requests[0]!.url);
      expect(parsedUrl.pathname).toBe('/v1/api/analytics/overview');
      expect(parsedUrl.searchParams.get('range')).toBe('30d');

      const stdout = io.logs.join('\n');
      expect(stdout).toContain('42500');
      expect(stdout).toContain('2340');
      expect(stdout).toContain('tiktok');
      expect(stdout).toContain('instagram');
      expect(stdout).toContain('post_top_1');
      expect(stdout).toContain('Behind the scenes product demo');
    } finally {
      io.restore();
    }
  });

  it('analytics overview --json outputs raw JSON and rejects invalid --range locally', async () => {
    const overviewPayload = {
      range: '7d',
      from: '2026-11-30T00:00:00.000Z',
      to: '2026-12-07T00:00:00.000Z',
      totals: {
        publishedPosts: 2,
        publishedTargets: 2,
        views: 100,
        impressions: 120,
        reach: 90,
        likes: 10,
        comments: 1,
        shares: 0,
        saves: 2,
        lastSyncedAt: null,
      },
      byPlatform: [],
      topPosts: [],
      syncHealth: { permissionRequired: 0 },
    };

    const { fetchFn, requests } = createFetchRecorder(() => jsonResponse(overviewPayload));
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const ioInvalid = captureConsole();
    try {
      const badCode = await runAnalyticsCommand(['overview', '--range', '365d'], {}, client);
      expect(badCode).toBe(EXIT_CODES.USAGE);
      expect(requests).toHaveLength(0);
    } finally {
      ioInvalid.restore();
    }

    const ioJson = captureConsole();
    try {
      const okCode = await runAnalyticsCommand(
        ['overview', '--range', '7d', '--platform', 'tiktok', '--json'],
        {},
        client
      );
      expect(okCode).toBe(EXIT_CODES.OK);
      expect(requests).toHaveLength(1);
      const parsedUrl = new URL(requests[0]!.url);
      expect(parsedUrl.searchParams.get('range')).toBe('7d');
      expect(parsedUrl.searchParams.get('platform')).toBe('tiktok');
      expect(JSON.parse(ioJson.logs.join('\n'))).toEqual(overviewPayload);
    } finally {
      ioJson.restore();
    }
  });

  it('analytics posts --range 7d --platform tiktok fetches GET /v1/api/analytics/posts', async () => {
    const payload = {
      data: [
        {
          post_id: 'post_tt_1',
          platform: 'tiktok',
          views: 8400,
          impressions: 9100,
          reach: 8000,
          likes: 610,
          comments: 24,
          shares: 15,
          saves: 40,
          posts: {
            caption: 'Quick tip clip',
            scheduled_at: '2026-12-05T09:00:00.000Z',
          },
          post_targets: {
            platform: 'tiktok',
            published_at: '2026-12-05T09:00:00.000Z',
          },
        },
      ],
      pagination: {
        limit: 20,
        nextCursor: 'cur_analytics_next',
        hasMore: true,
      },
    };

    const { fetchFn, requests } = createFetchRecorder(() => jsonResponse(payload));
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const io = captureConsole();
    try {
      const exitCode = await runAnalyticsCommand(
        ['posts', '--range', '7d', '--platform', 'tiktok', '--limit', '15'],
        {},
        client
      );
      expect(exitCode).toBe(EXIT_CODES.OK);
      expect(requests).toHaveLength(1);
      const parsedUrl = new URL(requests[0]!.url);
      expect(parsedUrl.pathname).toBe('/v1/api/analytics/posts');
      expect(parsedUrl.searchParams.get('range')).toBe('7d');
      expect(parsedUrl.searchParams.get('platform')).toBe('tiktok');
      expect(parsedUrl.searchParams.get('limit')).toBe('15');

      const stdout = io.logs.join('\n');
      expect(stdout).toContain('post_tt_1');
      expect(stdout).toContain('8400');
      expect(stdout).toContain('Quick tip clip');
      expect(stdout).toContain('cur_analytics_next');
    } finally {
      io.restore();
    }
  });

  it('analytics sync calls POST /v1/api/analytics/sync and prints sync counts', async () => {
    const syncPayload = {
      synced: 8,
      permissionRequired: 1,
      unavailable: 0,
      failed: 0,
    };

    const { fetchFn, requests } = createFetchRecorder(() => jsonResponse(syncPayload));
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const io = captureConsole();
    try {
      const exitCode = await runAnalyticsCommand(['sync'], {}, client);
      expect(exitCode).toBe(EXIT_CODES.OK);
      expect(requests).toHaveLength(1);
      expect(requests[0]!.method).toBe('POST');
      expect(new URL(requests[0]!.url).pathname).toBe('/v1/api/analytics/sync');
      expect(requests[0]!.headers.get('Idempotency-Key')).toBeTruthy();

      const stdout = io.logs.join('\n');
      expect(stdout).toContain('8');
      expect(stdout).toContain('1');
    } finally {
      io.restore();
    }
  });

  it('analytics sync propagates 429 cooldown and 403 scope errors with expected exit codes', async () => {
    const { fetchFn: fetch429 } = createFetchRecorder(() =>
      jsonResponse(
        {
          code: 'RATE_LIMIT_EXCEEDED',
          detail: 'Analytics sync cooldown active',
        },
        429
      )
    );
    const client429 = new JadwalokaClient({ auth: TEST_AUTH, fetchFn: fetch429 });

    const io429 = captureConsole();
    try {
      const code = await runAnalyticsCommand(['sync'], {}, client429);
      expect(code).toBe(EXIT_CODES.ERROR);
    } finally {
      io429.restore();
    }

    const { fetchFn: fetch403 } = createFetchRecorder(() =>
      jsonResponse(
        {
          code: 'FORBIDDEN',
          detail: 'Missing publish scope',
        },
        403
      )
    );
    const client403 = new JadwalokaClient({ auth: TEST_AUTH, fetchFn: fetch403 });

    const io403 = captureConsole();
    try {
      const code = await runAnalyticsCommand(['sync'], {}, client403);
      expect(code).toBe(EXIT_CODES.AUTH);
    } finally {
      io403.restore();
    }
  });

  it('returns exit code 3 when unauthenticated and no client is provided', async () => {
    const dir = await makeTempDir();
    const io = captureConsole();
    try {
      const exitCode = await runAnalyticsCommand(
        ['overview'],
        {},
        undefined,
        {
          configPath: path.join(dir, 'missing-credentials.json'),
          env: {},
        }
      );
      expect(exitCode).toBe(EXIT_CODES.AUTH);
    } finally {
      io.restore();
    }
  });
});
