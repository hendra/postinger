import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@postinger/db';
import * as tigrisModule from '../lib/tigris';
import { MESSAGES_ID } from '@postinger/shared';
import { app } from '../index';
import { TEST_ENV, USER_ID, createBuilder } from '../test/helpers';

const mockGetUser = mock();
const mockFrom = mock();
const ASSET = '33333333-3333-4333-8333-333333333333';

describe('upload presign failure', () => {
  beforeEach(() => {
    mockGetUser.mockReset();
    mockFrom.mockReset();
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation((() => ({ auth: { getUser: mockGetUser }, from: mockFrom })) as any);
    spyOn(dbModule, 'createSupabaseUser').mockImplementation((() => ({ from: mockFrom })) as any);
    spyOn(tigrisModule, 'createPresignedPutUrl').mockImplementation(async () => {
      throw new Error('presign unavailable');
    });
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID, email: 'u@test.id' } }, error: null });
  });

  afterEach(() => {
    mock.restore();
  });

  it('deletes the just-created pending asset and returns 500 when presigning fails', async () => {
    const deleteChain = createBuilder({ data: null, error: null });
    let mediaCalls = 0;

    mockFrom.mockImplementation((table: string) => {
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'profiles') return createBuilder({ data: { role: 'user' }, error: null });
      if (table === 'media_assets') {
        mediaCalls += 1;
        if (mediaCalls === 1) return createBuilder({ count: 0, data: null, error: null });
        if (mediaCalls === 2) return createBuilder({ data: [], error: null }); // storage usage sum
        if (mediaCalls === 3) {
          return createBuilder({
            data: {
              id: ASSET,
              user_id: USER_ID,
              object_key: `uploads/${USER_ID}/clip.mp4`,
              content_type: 'video/mp4',
              size_bytes: 1024,
              status: 'pending',
              created_at: '',
            },
            error: null,
          });
        }
        return deleteChain;
      }
      return createBuilder({ data: null, error: null });
    });

    const errorSpy = spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = await app.request(
        'http://localhost/v1/uploads/presign',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer jwt' },
          body: JSON.stringify({ filename: 'clip.mp4', contentType: 'video/mp4', sizeBytes: 1024 }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(500);
      expect((await res.json() as any).error).toBe(MESSAGES_ID.INTERNAL_ERROR);
      expect(mediaCalls).toBe(4);
      // Only the row created by this request is removed.
      expect(deleteChain.delete).toHaveBeenCalledTimes(1);
      expect(deleteChain.eq).toHaveBeenCalledWith('id', ASSET);
      expect(deleteChain.eq).toHaveBeenCalledWith('workspace_id', 'ws-test');
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('POST /v1/uploads/from-url rejects non-https and SSRF/private URLs', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      return createBuilder({ data: null, error: null });
    });
    const fetchMock = mock(async () => new Response('should-not-fetch'));
    const origFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as any;
    try {
      for (const badUrl of [
        'http://cdn.example.com/a.jpg',
        'https://localhost/secret.jpg',
        'https://127.0.0.1/secret.jpg',
        'https://169.254.169.254/latest/meta-data',
        'https://10.0.0.1/internal.jpg',
        'https://192.168.1.5/internal.jpg',
      ]) {
        const res = await app.request(
          'http://localhost/v1/uploads/from-url',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer jwt' },
            body: JSON.stringify({ url: badUrl }),
          },
          TEST_ENV
        );
        expect(res.status).toBe(400);
      }
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('POST /v1/uploads/from-url imports valid remote image into Tigris and media_assets', async () => {
    const putSpy = spyOn(tigrisModule, 'putTigrisObject').mockResolvedValue(undefined);
    spyOn(tigrisModule, 'createPresignedGetUrl').mockResolvedValue('https://tigris.test/preview.jpg');
    let mediaCalls = 0;
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'media_assets') {
        mediaCalls++;
        if (mediaCalls === 1) return createBuilder({ data: null, error: null, count: 0 });
        return createBuilder({
          data: { id: ASSET, user_id: USER_ID, object_key: 'uploads/u/a.jpg', content_type: 'image/jpeg', size_bytes: 4, status: 'pending', created_at: '2026-01-01T00:00:00Z' },
          error: null,
        });
      }
      return createBuilder({ data: null, error: null });
    });

    const origFetch = globalThis.fetch;
    globalThis.fetch = mock(async () => new Response(new Uint8Array([1, 2, 3, 4]), {
      status: 200,
      headers: { 'Content-Type': 'image/jpeg' },
    })) as any;

    try {
      const res = await app.request(
        'http://localhost/v1/uploads/from-url',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer jwt' },
          body: JSON.stringify({ url: 'https://cdn.example.com/photo.jpg' }),
        },
        TEST_ENV
      );
      expect(res.status).toBe(201);
      const body = await res.json() as any;
      expect(body.asset.id).toBe(ASSET);
      expect(body.asset.preview_url).toBe('https://tigris.test/preview.jpg');
      expect(putSpy).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
