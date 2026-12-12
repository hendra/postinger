import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { JadwalokaClient, type FetchFn } from '../client';
import { EXIT_CODES, type ResolvedAuth } from '../types';
import { runPostsCommand } from './posts';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'jadwaloka-cli-posts-test-'));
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

const ACCOUNT_UUID_1 = '11111111-1111-4111-8111-111111111111';
const ACCOUNT_UUID_2 = '22222222-2222-4222-8222-222222222222';
const MEDIA_UUID_1 = '33333333-3333-4333-8333-333333333333';
const POST_UUID_1 = '44444444-4444-4444-8444-444444444444';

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

describe('posts command', () => {
  it('posts list --status scheduled passes query params and prints table', async () => {
    const payload = {
      data: [
        {
          id: POST_UUID_1,
          caption: 'Launching our summer collection today!',
          scheduled_at: '2026-12-10T10:00:00Z',
          status: 'scheduled',
          created_at: '2026-12-07T00:00:00Z',
          post_targets: [
            {
              id: 't_1',
              post_id: POST_UUID_1,
              social_account_id: ACCOUNT_UUID_1,
              platform: 'instagram',
              status: 'scheduled',
            },
          ],
        },
      ],
      pagination: {
        limit: 20,
        nextCursor: 'cur_next',
        hasMore: true,
      },
    };

    const { fetchFn, requests } = createFetchRecorder(() => jsonResponse(payload));
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const io = captureConsole();
    try {
      const exitCode = await runPostsCommand(
        ['list', '--status', 'scheduled', '--limit', '10', '--cursor', 'cur_1'],
        {},
        client
      );
      expect(exitCode).toBe(EXIT_CODES.OK);
      expect(requests).toHaveLength(1);
      const parsedUrl = new URL(requests[0]!.url);
      expect(parsedUrl.pathname).toBe('/v1/api/posts');
      expect(parsedUrl.searchParams.get('status')).toBe('scheduled');
      expect(parsedUrl.searchParams.get('limit')).toBe('10');
      expect(parsedUrl.searchParams.get('cursor')).toBe('cur_1');

      const stdout = io.logs.join('\n');
      expect(stdout).toContain(POST_UUID_1);
      expect(stdout).toContain('scheduled');
      expect(stdout).toContain('instagram');
      expect(stdout).toContain('cur_next');
    } finally {
      io.restore();
    }
  });

  it('posts get <id> fetches GET /v1/api/posts/:id and supports --json', async () => {
    const payload = {
      post: {
        id: POST_UUID_1,
        caption: 'Hello world',
        media_asset_ids: [MEDIA_UUID_1],
        scheduled_at: '2026-12-10T10:00:00Z',
        status: 'scheduled',
        created_at: '2026-12-07T00:00:00Z',
        post_targets: [
          {
            id: 't_1',
            post_id: POST_UUID_1,
            social_account_id: ACCOUNT_UUID_1,
            platform: 'youtube',
            status: 'scheduled',
            social_accounts: {
              id: ACCOUNT_UUID_1,
              platform: 'youtube',
              platform_account_id: 'yt_123',
              account_name: 'Acme YT',
              avatar_url: null,
              status: 'connected',
            },
          },
        ],
      },
    };

    const { fetchFn, requests } = createFetchRecorder(() => jsonResponse(payload));
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const io = captureConsole();
    try {
      const exitCode = await runPostsCommand(['get', POST_UUID_1, '--json'], {}, client);
      expect(exitCode).toBe(EXIT_CODES.OK);
      expect(requests).toHaveLength(1);
      expect(requests[0]!.method).toBe('GET');
      expect(new URL(requests[0]!.url).pathname).toBe(`/v1/api/posts/${POST_UUID_1}`);
      expect(JSON.parse(io.logs.join('\n'))).toEqual(payload);
    } finally {
      io.restore();
    }
  });

  it('posts create supports repeatable --account, --caption, --media, and --schedule', async () => {
    const responseBody = {
      post: {
        id: POST_UUID_1,
        caption: 'Scheduled launch',
        media_asset_ids: [MEDIA_UUID_1],
        scheduled_at: '2026-12-15T12:00:00Z',
        status: 'scheduled',
        created_at: '2026-12-07T00:00:00Z',
      },
      targets: [
        {
          id: 't_1',
          post_id: POST_UUID_1,
          social_account_id: ACCOUNT_UUID_1,
          platform: 'instagram',
          status: 'scheduled',
        },
        {
          id: 't_2',
          post_id: POST_UUID_1,
          social_account_id: ACCOUNT_UUID_2,
          platform: 'facebook',
          status: 'scheduled',
        },
      ],
      dispatch: 'scheduled',
    };

    const { fetchFn, requests } = createFetchRecorder(() => jsonResponse(responseBody, 201));
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const io = captureConsole();
    try {
      const exitCode = await runPostsCommand(
        [
          'create',
          '--account',
          ACCOUNT_UUID_1,
          '--account',
          ACCOUNT_UUID_2,
          '--caption',
          'Scheduled launch',
          '--media',
          MEDIA_UUID_1,
          '--schedule',
          '2026-12-15T12:00:00Z',
        ],
        {},
        client
      );
      expect(exitCode).toBe(EXIT_CODES.OK);
      expect(requests).toHaveLength(1);
      expect(requests[0]!.method).toBe('POST');
      expect(new URL(requests[0]!.url).pathname).toBe('/v1/api/posts');
      expect(requests[0]!.headers.get('Idempotency-Key')).toBeTruthy();

      const sent = JSON.parse(requests[0]!.bodyText ?? '{}');
      expect(sent.caption).toBe('Scheduled launch');
      expect(sent.scheduledAt).toBe('2026-12-15T12:00:00Z');
      expect(sent.targetAccountIds).toEqual([ACCOUNT_UUID_1, ACCOUNT_UUID_2]);
      expect(sent.mediaAssetIds).toEqual([MEDIA_UUID_1]);
      expect(sent.publishNow).toBe(false);

      const stdout = io.logs.join('\n');
      expect(stdout).toContain(POST_UUID_1);
      expect(stdout).toContain('scheduled');
    } finally {
      io.restore();
    }
  });

  it('posts create supports --caption-file, --now, and --draft', async () => {
    const dir = await makeTempDir();
    const captionPath = path.join(dir, 'caption.txt');
    await writeFile(captionPath, 'Caption loaded from file', 'utf8');

    const { fetchFn, requests } = createFetchRecorder(() =>
      jsonResponse(
        {
          post: {
            id: POST_UUID_1,
            caption: 'Caption loaded from file',
            scheduled_at: '2026-12-07T00:00:00Z',
            status: 'scheduled',
            created_at: '2026-12-07T00:00:00Z',
          },
          targets: [],
          dispatch: 'immediate',
        },
        201
      )
    );
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const io = captureConsole();
    try {
      const nowCode = await runPostsCommand(
        ['create', '--account', ACCOUNT_UUID_1, '--caption-file', captionPath, '--now'],
        {},
        client
      );
      expect(nowCode).toBe(EXIT_CODES.OK);
      const nowPayload = JSON.parse(requests[0]!.bodyText ?? '{}');
      expect(nowPayload.caption).toBe('Caption loaded from file');
      expect(nowPayload.publishNow).toBe(true);
      expect(nowPayload.scheduledAt).toBeUndefined();

      const draftCode = await runPostsCommand(
        ['create', '--account', ACCOUNT_UUID_1, '--caption', 'Draft post', '--draft'],
        {},
        client
      );
      expect(draftCode).toBe(EXIT_CODES.OK);
      const draftPayload = JSON.parse(requests[1]!.bodyText ?? '{}');
      expect(draftPayload.caption).toBe('Draft post');
      expect(draftPayload.publishNow).toBe(false);
      expect(draftPayload.scheduledAt).toBeUndefined();
    } finally {
      io.restore();
    }
  });

  it('posts create merges --platform-options (@file and inline JSON) with shorthand flags', async () => {
    const dir = await makeTempDir();
    const optsPath = path.join(dir, 'platform-options.json');
    await writeFile(
      optsPath,
      JSON.stringify({
        youtube: {
          title: 'Initial Title',
          privacyStatus: 'unlisted',
        },
        threads: {
          topicTag: 'launch',
        },
      }),
      'utf8'
    );

    const { fetchFn, requests } = createFetchRecorder(() =>
      jsonResponse(
        {
          post: {
            id: POST_UUID_1,
            caption: 'Multi-platform post',
            scheduled_at: '2026-12-15T12:00:00Z',
            status: 'scheduled',
            created_at: '2026-12-07T00:00:00Z',
          },
          targets: [],
          dispatch: 'scheduled',
        },
        201
      )
    );
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const io = captureConsole();
    try {
      const exitCode = await runPostsCommand(
        [
          'create',
          '--account',
          ACCOUNT_UUID_1,
          '--caption',
          'Multi-platform post',
          '--media',
          MEDIA_UUID_1,
          '--draft',
          '--platform-options',
          `@${optsPath}`,
          '--youtube-title',
          'Overridden YouTube Title',
          '--tiktok-privacy',
          'PUBLIC_TO_EVERYONE',
          '--tiktok-music-consent',
          '--pinterest-board',
          'board_123',
          '--pinterest-link',
          'https://example.com/product',
        ],
        {},
        client
      );
      expect(exitCode).toBe(EXIT_CODES.OK);
      expect(requests).toHaveLength(1);
      const sent = JSON.parse(requests[0]!.bodyText ?? '{}');
      expect(sent.platformOptions.youtube.title).toBe('Overridden YouTube Title');
      expect(sent.platformOptions.youtube.privacyStatus).toBe('unlisted');
      expect(sent.platformOptions.threads.topicTag).toBe('launch');
      expect(sent.platformOptions.tiktok.privacyLevel).toBe('PUBLIC_TO_EVERYONE');
      expect(sent.platformOptions.tiktok.musicConsent).toBe(true);
      expect(sent.platformOptions.pinterest.boardId).toBe('board_123');
      expect(sent.platformOptions.pinterest.link).toBe('https://example.com/product');

      const inlineCode = await runPostsCommand(
        [
          'create',
          '--account',
          ACCOUNT_UUID_1,
          '--caption',
          'Inline JSON options',
          '--platform-options',
          JSON.stringify({ instagram: { altText: 'Studio shot' } }),
          '--youtube-title',
          'Inline Title',
        ],
        {},
        client
      );
      expect(inlineCode).toBe(EXIT_CODES.OK);
      const inlineSent = JSON.parse(requests[1]!.bodyText ?? '{}');
      expect(inlineSent.platformOptions.instagram.altText).toBe('Studio shot');
      expect(inlineSent.platformOptions.youtube.title).toBe('Inline Title');
    } finally {
      io.restore();
    }
  });

  it('posts create rejects malformed --platform-options JSON or missing @file with exit code 2', async () => {
    const { fetchFn, requests } = createFetchRecorder(() => jsonResponse({}));
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    for (const rawOpt of ['{not-json', '[]', '@/tmp/does-not-exist-platform-opts.json']) {
      const io = captureConsole();
      try {
        const exitCode = await runPostsCommand(
          [
            'create',
            '--account',
            ACCOUNT_UUID_1,
            '--caption',
            'Hello',
            '--platform-options',
            rawOpt,
          ],
          {},
          client
        );
        expect(exitCode).toBe(EXIT_CODES.USAGE);
      } finally {
        io.restore();
      }
    }

    expect(requests).toHaveLength(0);
  });

  it('posts create rejects mutually exclusive flags with exit code 2 without network calls', async () => {
    const { fetchFn, requests } = createFetchRecorder(() => jsonResponse({}));
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const cases: string[][] = [
      [
        'create',
        '--account',
        ACCOUNT_UUID_1,
        '--caption',
        'Hello',
        '--now',
        '--schedule',
        '2026-12-15T12:00:00Z',
      ],
      ['create', '--account', ACCOUNT_UUID_1, '--caption', 'Hello', '--now', '--draft'],
      [
        'create',
        '--account',
        ACCOUNT_UUID_1,
        '--caption',
        'Hello',
        '--schedule',
        '2026-12-15T12:00:00Z',
        '--draft',
      ],
      [
        'create',
        '--account',
        ACCOUNT_UUID_1,
        '--caption',
        'Hello',
        '--caption-file',
        '/tmp/nonexistent.txt',
      ],
    ];

    for (const args of cases) {
      const io = captureConsole();
      try {
        const exitCode = await runPostsCommand(args, {}, client);
        expect(exitCode).toBe(EXIT_CODES.USAGE);
        expect(io.errors.length).toBeGreaterThan(0);
      } finally {
        io.restore();
      }
    }

    expect(requests).toHaveLength(0);
  });

  it('posts create rejects invalid RestCreatePostSchema inputs locally with exit code 2', async () => {
    const { fetchFn, requests } = createFetchRecorder(() => jsonResponse({}));
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const invalidCases: string[][] = [
      // Invalid UUID for --account
      ['create', '--account', 'not-a-uuid', '--caption', 'Hello'],
      // Missing caption
      ['create', '--account', ACCOUNT_UUID_1],
      // Invalid scheduledAt timestamp
      ['create', '--account', ACCOUNT_UUID_1, '--caption', 'Hello', '--schedule', 'tomorrow'],
      // Incomplete TikTok options (missing --tiktok-music-consent)
      [
        'create',
        '--account',
        ACCOUNT_UUID_1,
        '--caption',
        'Hello',
        '--tiktok-privacy',
        'PUBLIC_TO_EVERYONE',
      ],
      // Invalid Pinterest link (http instead of https)
      [
        'create',
        '--account',
        ACCOUNT_UUID_1,
        '--caption',
        'Hello',
        '--pinterest-board',
        'board_1',
        '--pinterest-link',
        'http://example.com',
      ],
      // Empty YouTube title
      ['create', '--account', ACCOUNT_UUID_1, '--caption', 'Hello', '--youtube-title', ''],
    ];

    for (const args of invalidCases) {
      const io = captureConsole();
      try {
        const exitCode = await runPostsCommand(args, {}, client);
        expect(exitCode).toBe(EXIT_CODES.USAGE);
        expect(io.errors.length).toBeGreaterThan(0);
      } finally {
        io.restore();
      }
    }

    expect(requests).toHaveLength(0);
  });

  it('posts update <id> validates with RestUpdatePostSchema and calls PATCH /v1/api/posts/:id', async () => {
    const updated = {
      post: {
        id: POST_UUID_1,
        caption: 'Updated caption',
        scheduled_at: '2026-12-20T15:30:00Z',
        status: 'scheduled',
        created_at: '2026-12-07T00:00:00Z',
      },
    };

    const { fetchFn, requests } = createFetchRecorder(() => jsonResponse(updated));
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const io1 = captureConsole();
    try {
      const invalidCode = await runPostsCommand(['update', POST_UUID_1], {}, client);
      expect(invalidCode).toBe(EXIT_CODES.USAGE);
      expect(requests).toHaveLength(0);
    } finally {
      io1.restore();
    }

    const io2 = captureConsole();
    try {
      const exitCode = await runPostsCommand(
        [
          'update',
          POST_UUID_1,
          '--caption',
          'Updated caption',
          '--schedule',
          '2026-12-20T15:30:00Z',
        ],
        {},
        client
      );
      expect(exitCode).toBe(EXIT_CODES.OK);
      expect(requests).toHaveLength(1);
      expect(requests[0]!.method).toBe('PATCH');
      expect(new URL(requests[0]!.url).pathname).toBe(`/v1/api/posts/${POST_UUID_1}`);
      expect(JSON.parse(requests[0]!.bodyText ?? '{}')).toEqual({
        caption: 'Updated caption',
        scheduledAt: '2026-12-20T15:30:00Z',
      });
      expect(io2.logs.join('\n')).toContain('Updated caption');
    } finally {
      io2.restore();
    }
  });

  it('posts publish <id> and posts delete <id> call expected endpoints', async () => {
    const { fetchFn, requests } = createFetchRecorder((req) => {
      if (req.method === 'POST') {
        return jsonResponse(
          {
            post: {
              id: POST_UUID_1,
              caption: 'Publishing now',
              scheduled_at: '2026-12-07T00:00:00Z',
              status: 'processing',
              created_at: '2026-12-07T00:00:00Z',
            },
            dispatch: 'immediate',
          },
          202
        );
      }
      return jsonResponse({ id: POST_UUID_1, status: 'cancelled' }, 200);
    });
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const io = captureConsole();
    try {
      const publishCode = await runPostsCommand(['publish', POST_UUID_1], {}, client);
      expect(publishCode).toBe(EXIT_CODES.OK);
      expect(requests[0]!.method).toBe('POST');
      expect(new URL(requests[0]!.url).pathname).toBe(`/v1/api/posts/${POST_UUID_1}/publish`);
      expect(requests[0]!.headers.get('Idempotency-Key')).toBeTruthy();

      const deleteCode = await runPostsCommand(['delete', POST_UUID_1, '--yes'], {}, client);
      expect(deleteCode).toBe(EXIT_CODES.OK);
      expect(requests[1]!.method).toBe('DELETE');
      expect(new URL(requests[1]!.url).pathname).toBe(`/v1/api/posts/${POST_UUID_1}`);

      const stdout = io.logs.join('\n');
      expect(stdout).toContain('immediate');
      expect(stdout).toContain('cancelled');
    } finally {
      io.restore();
    }
  });

  it('posts delete <id> aborts without calling API when confirm returns false', async () => {
    const { fetchFn, requests } = createFetchRecorder(() => jsonResponse({}));
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });
    let promptMessage = '';

    const io = captureConsole();
    try {
      const exitCode = await runPostsCommand(['delete', POST_UUID_1], {}, client, {
        confirm: async (message) => {
          promptMessage = message;
          return false;
        },
      });
      expect(exitCode).toBe(EXIT_CODES.OK);
      expect(promptMessage).toContain(POST_UUID_1);
      expect(requests).toHaveLength(0);
      expect(io.errors.join('\n')).toContain('Cancelled.');
    } finally {
      io.restore();
    }
  });

  it('posts delete <id> --yes skips confirmation prompt and deletes post', async () => {
    const { fetchFn, requests } = createFetchRecorder(() =>
      jsonResponse({ id: POST_UUID_1, status: 'cancelled' }, 200)
    );
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });
    let confirmCalled = false;

    const io = captureConsole();
    try {
      const exitCode = await runPostsCommand(['delete', POST_UUID_1, '--yes'], {}, client, {
        confirm: async () => {
          confirmCalled = true;
          return false;
        },
      });
      expect(exitCode).toBe(EXIT_CODES.OK);
      expect(confirmCalled).toBe(false);
      expect(requests).toHaveLength(1);
      expect(requests[0]!.method).toBe('DELETE');
      expect(new URL(requests[0]!.url).pathname).toBe(`/v1/api/posts/${POST_UUID_1}`);
    } finally {
      io.restore();
    }
  });

  it('posts delete <id> --json skips confirmation prompt and deletes post', async () => {
    const payload = { id: POST_UUID_1, status: 'cancelled' };
    const { fetchFn, requests } = createFetchRecorder(() => jsonResponse(payload, 200));
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });
    let confirmCalled = false;

    const io = captureConsole();
    try {
      const exitCode = await runPostsCommand(['delete', POST_UUID_1, '--json'], {}, client, {
        confirm: async () => {
          confirmCalled = true;
          return false;
        },
      });
      expect(exitCode).toBe(EXIT_CODES.OK);
      expect(confirmCalled).toBe(false);
      expect(requests).toHaveLength(1);
      expect(JSON.parse(io.logs.join('\n'))).toEqual(payload);
    } finally {
      io.restore();
    }
  });

  it('returns exit code 3 when unauthenticated and no client is provided', async () => {
    const dir = await makeTempDir();
    const io = captureConsole();
    try {
      const exitCode = await runPostsCommand(
        ['list'],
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

  it('posts create --draft allows omitting --account and --media and prints "-" for null scheduled_at', async () => {
    const { fetchFn, requests } = createFetchRecorder((_req, index) =>
      jsonResponse(
        {
          post: {
            id: POST_UUID_1,
            caption: index === 0 ? 'Idea in progress' : '',
            media_asset_ids: index === 0 ? [] : [MEDIA_UUID_1],
            scheduled_at: null,
            status: 'draft',
            created_at: '2026-12-07T00:00:00Z',
          },
          targets: [],
          dispatch: 'draft',
        },
        201
      )
    );
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const io = captureConsole();
    try {
      const code1 = await runPostsCommand(['create', '--draft', '--caption', 'Idea in progress'], {}, client);
      expect(code1).toBe(EXIT_CODES.OK);

      const sent1 = JSON.parse(requests[0]!.bodyText ?? '{}');
      expect(sent1.caption).toBe('Idea in progress');
      expect(sent1.targetAccountIds).toEqual([]);
      expect(sent1.mediaAssetIds).toEqual([]);
      expect(sent1.publishNow).toBe(false);
      expect(sent1.status).toBe('draft');
      expect(sent1.scheduledAt).toBeUndefined();

      const stdout1 = io.logs.join('\n');
      expect(stdout1).toContain('Status:       draft');
      expect(stdout1).toContain('Dispatch:     draft');
      expect(stdout1).toContain('Scheduled At: -');
      expect(stdout1).not.toContain('Scheduled At: null');

      const code2 = await runPostsCommand(['create', '--draft', '--media', MEDIA_UUID_1], {}, client);
      expect(code2).toBe(EXIT_CODES.OK);
      const sent2 = JSON.parse(requests[1]!.bodyText ?? '{}');
      expect(sent2.caption).toBe('');
      expect(sent2.mediaAssetIds).toEqual([MEDIA_UUID_1]);
      expect(sent2.targetAccountIds).toEqual([]);
      expect(sent2.status).toBe('draft');
    } finally {
      io.restore();
    }
  });

  it('posts list --status draft,pending_approval renders "-" when scheduled_at is null', async () => {
    const payload = {
      data: [
        {
          id: POST_UUID_1,
          caption: 'Draft waiting for media',
          scheduled_at: null,
          status: 'draft',
          created_at: '2026-12-07T00:00:00Z',
          post_targets: [],
        },
        {
          id: '55555555-5555-4555-8555-555555555555',
          caption: 'Needs manager sign-off',
          scheduled_at: null,
          status: 'pending_approval',
          created_at: '2026-12-07T01:00:00Z',
          post_targets: [
            {
              id: 't_1',
              post_id: '55555555-5555-4555-8555-555555555555',
              social_account_id: ACCOUNT_UUID_1,
              platform: 'instagram',
              status: 'scheduled',
            },
          ],
        },
      ],
      pagination: {
        limit: 20,
        nextCursor: null,
        hasMore: false,
      },
    };

    const { fetchFn, requests } = createFetchRecorder(() => jsonResponse(payload));
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const io = captureConsole();
    try {
      const exitCode = await runPostsCommand(
        ['list', '--status', 'draft,pending_approval'],
        {},
        client
      );
      expect(exitCode).toBe(EXIT_CODES.OK);
      const parsedUrl = new URL(requests[0]!.url);
      expect(parsedUrl.searchParams.get('status')).toBe('draft,pending_approval');

      const stdout = io.logs.join('\n');
      expect(stdout).toContain('draft');
      expect(stdout).toContain('pending_approval');
      expect(stdout).not.toContain('null');
    } finally {
      io.restore();
    }
  });

  it('posts get and posts update handle nullable scheduled_at and review metadata', async () => {
    const { fetchFn } = createFetchRecorder((req) => {
      if (req.method === 'GET') {
        return jsonResponse({
          post: {
            id: POST_UUID_1,
            caption: 'Rejected draft',
            scheduled_at: null,
            status: 'draft',
            submitted_at: '2026-12-07T09:00:00Z',
            reviewed_at: '2026-12-07T10:00:00Z',
            rejection_reason: 'Please add product link',
            created_at: '2026-12-07T08:00:00Z',
          },
        });
      }
      return jsonResponse({
        post: {
          id: POST_UUID_1,
          caption: 'Revised draft',
          scheduled_at: null,
          status: 'draft',
          created_at: '2026-12-07T08:00:00Z',
        },
      });
    });
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const io = captureConsole();
    try {
      const getCode = await runPostsCommand(['get', POST_UUID_1], {}, client);
      expect(getCode).toBe(EXIT_CODES.OK);
      const getOut = io.logs.join('\n');
      expect(getOut).toContain('Scheduled At: -');
      expect(getOut).toContain('Submitted At: 2026-12-07T09:00:00Z');
      expect(getOut).toContain('Reviewed At:  2026-12-07T10:00:00Z');
      expect(getOut).toContain('Rejection:    Please add product link');
      expect(getOut).not.toContain('Scheduled At: null');

      io.logs.length = 0;
      const updateCode = await runPostsCommand(
        ['update', POST_UUID_1, '--caption', 'Revised draft'],
        {},
        client
      );
      expect(updateCode).toBe(EXIT_CODES.OK);
      const updateOut = io.logs.join('\n');
      expect(updateOut).toContain('Scheduled At: -');
      expect(updateOut).not.toContain('Scheduled At: null');
    } finally {
      io.restore();
    }
  });

  it('posts submit <id> and posts withdraw <id> call expected endpoints', async () => {
    const { fetchFn, requests } = createFetchRecorder((req) => {
      if (req.url.endsWith('/submit')) {
        return jsonResponse({
          post: {
            id: POST_UUID_1,
            caption: 'Ready for review',
            scheduled_at: '2026-12-20T10:00:00Z',
            status: 'pending_approval',
            submitted_at: '2026-12-07T12:00:00Z',
            created_at: '2026-12-07T00:00:00Z',
          },
        });
      }
      return jsonResponse({
        post: {
          id: POST_UUID_1,
          caption: 'Ready for review',
          scheduled_at: null,
          status: 'draft',
          created_at: '2026-12-07T00:00:00Z',
        },
      });
    });
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const io = captureConsole();
    try {
      const submitCode = await runPostsCommand(['submit', POST_UUID_1], {}, client);
      expect(submitCode).toBe(EXIT_CODES.OK);
      expect(requests[0]!.method).toBe('POST');
      expect(new URL(requests[0]!.url).pathname).toBe(`/v1/api/posts/${POST_UUID_1}/submit`);
      expect(requests[0]!.headers.get('Idempotency-Key')).toBeTruthy();
      expect(io.logs.join('\n')).toContain('pending_approval');

      io.logs.length = 0;
      const submitSchedCode = await runPostsCommand(
        ['submit', POST_UUID_1, '--schedule', '2026-12-20T10:00:00Z'],
        {},
        client
      );
      expect(submitSchedCode).toBe(EXIT_CODES.OK);
      expect(JSON.parse(requests[1]!.bodyText ?? '{}')).toEqual({
        scheduledAt: '2026-12-20T10:00:00Z',
      });

      io.logs.length = 0;
      const withdrawCode = await runPostsCommand(['withdraw', POST_UUID_1], {}, client);
      expect(withdrawCode).toBe(EXIT_CODES.OK);
      expect(requests[2]!.method).toBe('POST');
      expect(new URL(requests[2]!.url).pathname).toBe(`/v1/api/posts/${POST_UUID_1}/withdraw`);
      expect(io.logs.join('\n')).toContain('draft');
      expect(io.logs.join('\n')).toContain('Scheduled At:  -');

      const invalidSubmitCode = await runPostsCommand(
        ['submit', POST_UUID_1, '--schedule', 'invalid-iso'],
        {},
        client
      );
      expect(invalidSubmitCode).toBe(EXIT_CODES.USAGE);
      expect(requests).toHaveLength(3);
    } finally {
      io.restore();
    }
  });

  it('posts approve <id> supports default, --schedule, --now, and rejects invalid combinations locally', async () => {
    const { fetchFn, requests } = createFetchRecorder((_req, index) =>
      jsonResponse({
        post: {
          id: POST_UUID_1,
          caption: 'Approved post',
          scheduled_at: '2026-12-22T09:00:00Z',
          status: 'scheduled',
          created_at: '2026-12-07T00:00:00Z',
        },
        dispatch: index === 2 ? 'immediate' : 'scheduled',
      })
    );
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const io = captureConsole();
    try {
      const codeDefault = await runPostsCommand(['approve', POST_UUID_1], {}, client);
      expect(codeDefault).toBe(EXIT_CODES.OK);
      expect(requests[0]!.method).toBe('POST');
      expect(new URL(requests[0]!.url).pathname).toBe(`/v1/api/posts/${POST_UUID_1}/approve`);
      expect(requests[0]!.bodyText).toBeNull();
      expect(io.logs.join('\n')).toContain('scheduled');

      const codeSchedule = await runPostsCommand(
        ['approve', POST_UUID_1, '--schedule', '2026-12-22T09:00:00Z'],
        {},
        client
      );
      expect(codeSchedule).toBe(EXIT_CODES.OK);
      expect(JSON.parse(requests[1]!.bodyText ?? '{}')).toEqual({
        scheduledAt: '2026-12-22T09:00:00Z',
      });

      const codeNow = await runPostsCommand(['approve', POST_UUID_1, '--now'], {}, client);
      expect(codeNow).toBe(EXIT_CODES.OK);
      expect(JSON.parse(requests[2]!.bodyText ?? '{}')).toEqual({
        publishNow: true,
      });

      const badMutual = await runPostsCommand(
        ['approve', POST_UUID_1, '--now', '--schedule', '2026-12-22T09:00:00Z'],
        {},
        client
      );
      expect(badMutual).toBe(EXIT_CODES.USAGE);

      const badDate = await runPostsCommand(
        ['approve', POST_UUID_1, '--schedule', 'not-a-date'],
        {},
        client
      );
      expect(badDate).toBe(EXIT_CODES.USAGE);
      expect(requests).toHaveLength(3);
    } finally {
      io.restore();
    }
  });

  it('posts reject <id> supports optional --reason and validates max length locally', async () => {
    const { fetchFn, requests } = createFetchRecorder((_req, index) =>
      jsonResponse({
        post: {
          id: POST_UUID_1,
          caption: 'Needs work',
          scheduled_at: null,
          status: 'draft',
          rejection_reason: index === 1 ? 'Missing brand disclaimer' : null,
          created_at: '2026-12-07T00:00:00Z',
        },
      })
    );
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const io = captureConsole();
    try {
      const codeNoReason = await runPostsCommand(['reject', POST_UUID_1], {}, client);
      expect(codeNoReason).toBe(EXIT_CODES.OK);
      expect(requests[0]!.method).toBe('POST');
      expect(new URL(requests[0]!.url).pathname).toBe(`/v1/api/posts/${POST_UUID_1}/reject`);
      expect(requests[0]!.bodyText).toBeNull();

      io.logs.length = 0;
      const codeWithReason = await runPostsCommand(
        ['reject', POST_UUID_1, '--reason', 'Missing brand disclaimer'],
        {},
        client
      );
      expect(codeWithReason).toBe(EXIT_CODES.OK);
      expect(JSON.parse(requests[1]!.bodyText ?? '{}')).toEqual({
        reason: 'Missing brand disclaimer',
      });
      expect(io.logs.join('\n')).toContain('Missing brand disclaimer');

      const codeTooLong = await runPostsCommand(
        ['reject', POST_UUID_1, '--reason', 'x'.repeat(501)],
        {},
        client
      );
      expect(codeTooLong).toBe(EXIT_CODES.USAGE);
      expect(requests).toHaveLength(2);
    } finally {
      io.restore();
    }
  });

  it('posts --help documents draft and approval commands', async () => {
    const io = captureConsole();
    try {
      const exitCode = await runPostsCommand(['--help'], {});
      expect(exitCode).toBe(EXIT_CODES.OK);
      const help = io.logs.join('\n');
      expect(help).toContain('submit <id>');
      expect(help).toContain('withdraw <id>');
      expect(help).toContain('approve <id>');
      expect(help).toContain('reject <id>');
      expect(help).toContain('pending_approval');
    } finally {
      io.restore();
    }
  });
});
