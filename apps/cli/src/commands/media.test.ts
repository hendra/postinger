import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PresignUploadSchema } from '@jadwaloka/shared';
import { JadwalokaClient, type FetchFn } from '../client';
import { EXIT_CODES, type ResolvedAuth } from '../types';
import { runAccountsCommand } from './accounts';
import { runMediaCommand } from './media';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'jadwaloka-cli-media-test-'));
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
  bodyBytes: Uint8Array | null;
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

    let bodyText: string | null = null;
    let bodyBytes: Uint8Array | null = null;
    if (typeof init?.body === 'string') {
      bodyText = init.body;
    } else if (init?.body !== undefined && init?.body !== null) {
      const buf = await new Response(init.body).arrayBuffer();
      bodyBytes = new Uint8Array(buf);
    }

    const req: RecordedRequest = { url, method, headers, bodyText, bodyBytes };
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

describe('accounts command', () => {
  it('accounts list --platform instagram --status connected passes query params and formats table', async () => {
    const payload = {
      data: [
        {
          id: 'acc_1',
          platform: 'instagram',
          platform_account_id: 'ig_999',
          account_name: '@acme.studio',
          avatar_url: null,
          status: 'connected',
          token_expires_at: null,
          created_at: '2026-12-01T00:00:00.000Z',
          updated_at: '2026-12-01T00:00:00.000Z',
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
      const exitCode = await runAccountsCommand(
        ['list', '--platform', 'instagram', '--status', 'connected'],
        {},
        client
      );
      expect(exitCode).toBe(EXIT_CODES.OK);
      expect(requests).toHaveLength(1);
      const parsedUrl = new URL(requests[0]!.url);
      expect(parsedUrl.pathname).toBe('/v1/api/accounts');
      expect(parsedUrl.searchParams.get('platform')).toBe('instagram');
      expect(parsedUrl.searchParams.get('status')).toBe('connected');

      const stdout = io.logs.join('\n');
      expect(stdout).toContain('acc_1');
      expect(stdout).toContain('instagram');
      expect(stdout).toContain('@acme.studio');
      expect(stdout).toContain('connected');
    } finally {
      io.restore();
    }
  });

  it('accounts list --json outputs raw JSON and supports --limit and --cursor', async () => {
    const payload = {
      data: [
        {
          id: 'acc_2',
          platform: 'youtube',
          platform_account_id: 'yt_123',
          account_name: 'Acme Channel',
          avatar_url: null,
          status: 'connected',
          token_expires_at: null,
          created_at: '2026-12-01T00:00:00.000Z',
          updated_at: '2026-12-01T00:00:00.000Z',
        },
      ],
      pagination: {
        limit: 5,
        nextCursor: 'cur_next',
        hasMore: true,
      },
    };

    const { fetchFn, requests } = createFetchRecorder(() => jsonResponse(payload));
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const io = captureConsole();
    try {
      const exitCode = await runAccountsCommand(
        ['list', '--limit', '5', '--cursor', 'cur_1', '--json'],
        {},
        client
      );
      expect(exitCode).toBe(EXIT_CODES.OK);
      const parsedUrl = new URL(requests[0]!.url);
      expect(parsedUrl.searchParams.get('limit')).toBe('5');
      expect(parsedUrl.searchParams.get('cursor')).toBe('cur_1');
      expect(JSON.parse(io.logs.join('\n'))).toEqual(payload);
    } finally {
      io.restore();
    }
  });

  it('accounts list rejects invalid --limit with exit code 2 without network call', async () => {
    const { fetchFn, requests } = createFetchRecorder(() => jsonResponse({}));
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const io = captureConsole();
    try {
      const exitCode = await runAccountsCommand(['list', '--limit', 'abc'], {}, client);
      expect(exitCode).toBe(EXIT_CODES.USAGE);
      expect(requests).toHaveLength(0);
    } finally {
      io.restore();
    }
  });
});

describe('media command', () => {
  it('media list --status pending passes status=pending to GET /v1/api/media', async () => {
    const payload = {
      data: [
        {
          id: 'med_1',
          user_id: 'usr_1',
          object_key: 'uploads/ws_1/photo.png',
          content_type: 'image/png',
          size_bytes: 2048,
          status: 'pending',
          attached_post_id: null,
          created_at: '2026-12-02T10:00:00.000Z',
          previewUrl: 'https://cdn.jadwaloka.test/photo.png',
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
      const exitCode = await runMediaCommand(['list', '--status', 'pending'], {}, client);
      expect(exitCode).toBe(EXIT_CODES.OK);
      expect(requests).toHaveLength(1);
      const parsedUrl = new URL(requests[0]!.url);
      expect(parsedUrl.pathname).toBe('/v1/api/media');
      expect(parsedUrl.searchParams.get('status')).toBe('pending');

      const stdout = io.logs.join('\n');
      expect(stdout).toContain('med_1');
      expect(stdout).toContain('image/png');
      expect(stdout).toContain('pending');
    } finally {
      io.restore();
    }
  });

  it('media get <id> fetches GET /v1/api/media/:id and supports --json', async () => {
    const payload = {
      asset: {
        id: 'med_99',
        user_id: 'usr_1',
        object_key: 'uploads/ws_1/clip.mp4',
        content_type: 'video/mp4',
        size_bytes: 102400,
        status: 'attached',
        attached_post_id: 'post_12',
        created_at: '2026-12-02T10:00:00.000Z',
        previewUrl: 'https://cdn.jadwaloka.test/clip.mp4',
      },
    };

    const { fetchFn, requests } = createFetchRecorder(() => jsonResponse(payload));
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const io = captureConsole();
    try {
      const exitCode = await runMediaCommand(['get', 'med_99', '--json'], {}, client);
      expect(exitCode).toBe(EXIT_CODES.OK);
      expect(requests).toHaveLength(1);
      expect(requests[0]!.method).toBe('GET');
      expect(new URL(requests[0]!.url).pathname).toBe('/v1/api/media/med_99');
      expect(JSON.parse(io.logs.join('\n'))).toEqual(payload);
    } finally {
      io.restore();
    }
  });

  it('media upload fails with exit code 2 when file is missing before any network call', async () => {
    const dir = await makeTempDir();
    const missingPath = path.join(dir, 'does-not-exist.png');
    const { fetchFn, requests } = createFetchRecorder(() => jsonResponse({}));
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const io = captureConsole();
    try {
      const exitCode = await runMediaCommand(['upload', missingPath], {}, client);
      expect(exitCode).toBe(EXIT_CODES.USAGE);
      expect(requests).toHaveLength(0);
      expect(io.errors.join('\n')).toContain('File not found');
    } finally {
      io.restore();
    }
  });

  it('media upload fails with exit code 2 when file is empty before any network call', async () => {
    const dir = await makeTempDir();
    const emptyPath = path.join(dir, 'empty.png');
    await writeFile(emptyPath, new Uint8Array(0));

    const { fetchFn, requests } = createFetchRecorder(() => jsonResponse({}));
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const io = captureConsole();
    try {
      const exitCode = await runMediaCommand(['upload', emptyPath], {}, client);
      expect(exitCode).toBe(EXIT_CODES.USAGE);
      expect(requests).toHaveLength(0);
      expect(io.errors.join('\n')).toContain('empty');
    } finally {
      io.restore();
    }
  });

  it('media upload fails with exit code 2 for unsupported file type before any network call', async () => {
    const dir = await makeTempDir();
    const txtPath = path.join(dir, 'notes.txt');
    await writeFile(txtPath, 'hello world');

    const { fetchFn, requests } = createFetchRecorder(() => jsonResponse({}));
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const io = captureConsole();
    try {
      const exitCode = await runMediaCommand(['upload', txtPath], {}, client);
      expect(exitCode).toBe(EXIT_CODES.USAGE);
      expect(requests).toHaveLength(0);
    } finally {
      io.restore();
    }
  });

  it('media upload presigns via POST /v1/api/media/uploads, PUTs bytes to uploadUrl, and outputs asset.id + publicUrl', async () => {
    const dir = await makeTempDir();
    const filePath = path.join(dir, 'banner.png');
    const fileBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    await writeFile(filePath, fileBytes);

    const presignResponse = {
      asset: {
        id: 'med_uploaded_1',
        user_id: 'usr_1',
        object_key: 'uploads/ws_1/banner.png',
        content_type: 'image/png',
        size_bytes: fileBytes.byteLength,
        status: 'pending',
        attached_post_id: null,
        created_at: '2026-12-02T11:00:00.000Z',
      },
      uploadUrl: 'https://storage.tigris.test/presigned/banner.png?sig=abc',
      publicUrl: 'https://cdn.jadwaloka.test/uploads/ws_1/banner.png',
      expiresIn: 300,
    };

    const { fetchFn: apiFetchFn, requests: apiRequests } = createFetchRecorder((req) => {
      expect(req.method).toBe('POST');
      expect(new URL(req.url).pathname).toBe('/v1/api/media/uploads');
      const body = JSON.parse(req.bodyText ?? '{}');
      const validated = PresignUploadSchema.safeParse(body);
      expect(validated.success).toBe(true);
      expect(body).toEqual({
        filename: 'banner.png',
        contentType: 'image/png',
        sizeBytes: fileBytes.byteLength,
      });
      return jsonResponse(presignResponse, 201);
    });

    const { fetchFn: putFetchFn, requests: putRequests } = createFetchRecorder(() => {
      return new Response(null, { status: 200 });
    });

    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
      putFetchFn as unknown as typeof fetch
    );

    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn: apiFetchFn });
    const io = captureConsole();
    try {
      const exitCode = await runMediaCommand(['upload', filePath], {}, client);
      expect(exitCode).toBe(EXIT_CODES.OK);
      expect(apiRequests).toHaveLength(1);
      expect(putRequests).toHaveLength(1);

      const putReq = putRequests[0]!;
      expect(putReq.method).toBe('PUT');
      expect(putReq.url).toBe(presignResponse.uploadUrl);
      expect(putReq.headers.get('Content-Type')).toBe('image/png');
      expect(putReq.headers.get('Authorization')).toBeNull();
      expect(putReq.bodyBytes).toEqual(fileBytes);

      const stdout = io.logs.join('\n');
      expect(stdout).toContain('med_uploaded_1');
      expect(stdout).toContain(presignResponse.publicUrl);
    } finally {
      fetchSpy.mockRestore();
      io.restore();
    }
  });

  it('media upload --json outputs asset and publicUrl JSON', async () => {
    const dir = await makeTempDir();
    const filePath = path.join(dir, 'photo.jpg');
    const fileBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]);
    await writeFile(filePath, fileBytes);

    const presignResponse = {
      asset: {
        id: 'med_jpg_1',
        user_id: 'usr_1',
        object_key: 'uploads/ws_1/photo.jpg',
        content_type: 'image/jpeg',
        size_bytes: fileBytes.byteLength,
        status: 'pending',
        attached_post_id: null,
        created_at: '2026-12-02T11:00:00.000Z',
      },
      uploadUrl: 'https://storage.tigris.test/presigned/photo.jpg?sig=xyz',
      publicUrl: 'https://cdn.jadwaloka.test/uploads/ws_1/photo.jpg',
      expiresIn: 300,
    };

    const { fetchFn: apiFetchFn } = createFetchRecorder(() => jsonResponse(presignResponse, 201));
    const { fetchFn: putFetchFn } = createFetchRecorder(() => new Response(null, { status: 200 }));
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
      putFetchFn as unknown as typeof fetch
    );

    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn: apiFetchFn });
    const io = captureConsole();
    try {
      const exitCode = await runMediaCommand(['upload', filePath, '--json'], {}, client);
      expect(exitCode).toBe(EXIT_CODES.OK);
      const parsed = JSON.parse(io.logs.join('\n'));
      expect(parsed).toEqual({
        asset: presignResponse.asset,
        publicUrl: presignResponse.publicUrl,
      });
    } finally {
      fetchSpy.mockRestore();
      io.restore();
    }
  });

  it('media upload fails with exit code 1 when PUT to uploadUrl returns non-2xx', async () => {
    const dir = await makeTempDir();
    const filePath = path.join(dir, 'clip.mp4');
    await writeFile(filePath, new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]));

    const presignResponse = {
      asset: {
        id: 'med_fail_1',
        user_id: 'usr_1',
        object_key: 'uploads/ws_1/clip.mp4',
        content_type: 'video/mp4',
        size_bytes: 8,
        status: 'pending',
        attached_post_id: null,
        created_at: '2026-12-02T11:00:00.000Z',
      },
      uploadUrl: 'https://storage.tigris.test/presigned/clip.mp4?sig=expired',
      publicUrl: 'https://cdn.jadwaloka.test/uploads/ws_1/clip.mp4',
      expiresIn: 300,
    };

    const { fetchFn: apiFetchFn } = createFetchRecorder(() => jsonResponse(presignResponse, 201));
    const { fetchFn: putFetchFn } = createFetchRecorder(
      () => new Response('SignatureDoesNotMatch', { status: 403, statusText: 'Forbidden' })
    );
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
      putFetchFn as unknown as typeof fetch
    );

    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn: apiFetchFn });
    const io = captureConsole();
    try {
      const exitCode = await runMediaCommand(['upload', filePath], {}, client);
      expect(exitCode).toBe(EXIT_CODES.ERROR);
      expect(io.errors.join('\n')).toContain('403');
    } finally {
      fetchSpy.mockRestore();
      io.restore();
    }
  });

  it('media delete <id> deletes asset via DELETE /v1/api/media/:id when confirmed', async () => {
    const payload = { id: 'med_del_1', deleted: true };
    const { fetchFn, requests } = createFetchRecorder(() => jsonResponse(payload));
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });

    const io = captureConsole();
    try {
      const exitCode = await runMediaCommand(['delete', 'med_del_1'], {}, client, {
        confirm: async () => true,
      });
      expect(exitCode).toBe(EXIT_CODES.OK);
      expect(requests).toHaveLength(1);
      expect(requests[0]!.method).toBe('DELETE');
      expect(new URL(requests[0]!.url).pathname).toBe('/v1/api/media/med_del_1');
      expect(io.logs.join('\n')).toContain('med_del_1');
    } finally {
      io.restore();
    }
  });

  it('media delete <id> defaults to proceeding without prompt when stdin is not a TTY', async () => {
    const payload = { id: 'med_del_nontty', deleted: true };
    const { fetchFn, requests } = createFetchRecorder(() => jsonResponse(payload));
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });
    const originalIsTTY = process.stdin.isTTY;
    Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });

    const io = captureConsole();
    try {
      const exitCode = await runMediaCommand(['delete', 'med_del_nontty'], {}, client);
      expect(exitCode).toBe(EXIT_CODES.OK);
      expect(requests).toHaveLength(1);
      expect(requests[0]!.method).toBe('DELETE');
    } finally {
      Object.defineProperty(process.stdin, 'isTTY', { value: originalIsTTY, configurable: true });
      io.restore();
    }
  });

  it('media delete <id> aborts without calling API when confirm returns false', async () => {
    const { fetchFn, requests } = createFetchRecorder(() => jsonResponse({}));
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });
    let promptMessage = '';

    const io = captureConsole();
    try {
      const exitCode = await runMediaCommand(['delete', 'med_del_cancel'], {}, client, {
        confirm: async (message) => {
          promptMessage = message;
          return false;
        },
      });
      expect(exitCode).toBe(EXIT_CODES.OK);
      expect(promptMessage).toContain('med_del_cancel');
      expect(requests).toHaveLength(0);
      expect(io.errors.join('\n')).toContain('Cancelled.');
    } finally {
      io.restore();
    }
  });

  it('media delete <id> --yes skips confirmation prompt and deletes asset', async () => {
    const payload = { id: 'med_del_yes', deleted: true };
    const { fetchFn, requests } = createFetchRecorder(() => jsonResponse(payload));
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });
    let confirmCalled = false;

    const io = captureConsole();
    try {
      const exitCode = await runMediaCommand(['delete', 'med_del_yes', '--yes'], {}, client, {
        confirm: async () => {
          confirmCalled = true;
          return false;
        },
      });
      expect(exitCode).toBe(EXIT_CODES.OK);
      expect(confirmCalled).toBe(false);
      expect(requests).toHaveLength(1);
      expect(requests[0]!.method).toBe('DELETE');
      expect(new URL(requests[0]!.url).pathname).toBe('/v1/api/media/med_del_yes');
    } finally {
      io.restore();
    }
  });

  it('media delete <id> --json skips confirmation prompt and deletes asset', async () => {
    const payload = { id: 'med_del_json', deleted: true };
    const { fetchFn, requests } = createFetchRecorder(() => jsonResponse(payload));
    const client = new JadwalokaClient({ auth: TEST_AUTH, fetchFn });
    let confirmCalled = false;

    const io = captureConsole();
    try {
      const exitCode = await runMediaCommand(['delete', 'med_del_json', '--json'], {}, client, {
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
    const missingConfig = path.join(dir, 'credentials.json');
    const io = captureConsole();
    try {
      const exitCode = await runMediaCommand(
        ['list'],
        {},
        undefined,
        { configPath: missingConfig, env: {} }
      );
      expect(exitCode).toBe(EXIT_CODES.AUTH);
    } finally {
      io.restore();
    }
  });
});
