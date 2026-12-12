import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@postinger/db';
import * as tigrisModule from '../lib/tigris';
import { clearPreviewUrlCache } from '../services/media';
import { app } from '../index';
import { TEST_ENV, USER_ID, createBuilder } from '../test/helpers';

const mockGetUser = mock();
const mockFrom = mock();
const mockCreatePresignedGetUrl = mock();
const auth = { Authorization: 'Bearer jwt', 'Content-Type': 'application/json' };

describe('media routes', () => {
  beforeEach(() => {
    clearPreviewUrlCache();
    mockGetUser.mockReset();
    mockFrom.mockReset();
    mockCreatePresignedGetUrl.mockReset();
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation((() => ({ auth: { getUser: mockGetUser }, from: mockFrom })) as any);
    spyOn(dbModule, 'createSupabaseUser').mockImplementation((() => ({ from: mockFrom })) as any);
    spyOn(tigrisModule, 'createPresignedGetUrl').mockImplementation((...args: unknown[]) => (mockCreatePresignedGetUrl as any)(...args));
    spyOn(tigrisModule, 'deleteTigrisObject').mockImplementation((async () => {}) as any);
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID, email: 'u@test.id' } }, error: null });
    mockCreatePresignedGetUrl.mockResolvedValue('https://signed.example/media');
  });

  afterEach(() => {
    mock.restore();
  });

  it('lists media without requesting updated_at and returns previewUrl', async () => {
    const row = {
      id: '11111111-1111-4111-8111-111111111111',
      user_id: USER_ID,
      object_key: 'uploads/u/file.png',
      content_type: 'image/png',
      size_bytes: 123,
      status: 'pending',
      attached_post_id: null,
      created_at: '2026-01-01T00:00:00Z',
    };
    let selectArg = '';
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'media_assets') {
        const b = createBuilder({ data: [row], error: null });
        b.select = mock((arg: string) => { selectArg = arg; return b; });
        return b;
      }
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request('http://localhost/v1/media', { headers: auth }, TEST_ENV);
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(selectArg).not.toContain('updated_at');
    expect(selectArg).toContain('created_at');
    expect(body.items).toHaveLength(1);
    expect(body.items[0].previewUrl).toBe('https://signed.example/media');
    expect(body.items[0]).not.toHaveProperty('updated_at');
  });

  it('returns metadata when preview signing fails', async () => {
    mockCreatePresignedGetUrl.mockRejectedValue(new Error('sign failed'));
    const row = {
      id: '11111111-1111-4111-8111-111111111111',
      user_id: USER_ID,
      object_key: 'uploads/u/file.png',
      content_type: 'image/png',
      size_bytes: 123,
      status: 'pending',
      attached_post_id: null,
      created_at: '2026-01-01T00:00:00Z',
    };
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'media_assets') return createBuilder({ data: [row], error: null });
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request('http://localhost/v1/media', { headers: auth }, TEST_ENV);
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.items[0].id).toBe(row.id);
    expect(body.items[0].previewUrl).toBeNull();
  });

  it('retries preview signing after a transient failure', async () => {
    mockCreatePresignedGetUrl
      .mockRejectedValueOnce(new Error('sign failed'))
      .mockResolvedValueOnce('https://signed.example/media-retry');
    const row = {
      id: '11111111-1111-4111-8111-111111111111',
      user_id: USER_ID,
      object_key: 'uploads/u/file.png',
      content_type: 'image/png',
      size_bytes: 123,
      status: 'pending',
      attached_post_id: null,
      created_at: '2026-01-01T00:00:00Z',
    };
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'media_assets') return createBuilder({ data: [row], error: null });
      return createBuilder({ data: null, error: null });
    });

    const first = await app.request('http://localhost/v1/media', { headers: auth }, TEST_ENV);
    const second = await app.request('http://localhost/v1/media', { headers: auth }, TEST_ENV);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const firstBody = await first.json() as any;
    const secondBody = await second.json() as any;
    expect(firstBody.items[0].previewUrl).toBeNull();
    expect(secondBody.items[0].previewUrl).toBe('https://signed.example/media-retry');
    expect(mockCreatePresignedGetUrl).toHaveBeenCalledTimes(2);
  });

  it('reuses signed preview URL for the same asset and sets cache-control hint', async () => {
    const row = {
      id: '11111111-1111-4111-8111-111111111111',
      user_id: USER_ID,
      object_key: 'uploads/u/file.png',
      content_type: 'image/png',
      size_bytes: 123,
      status: 'pending',
      attached_post_id: null,
      created_at: '2026-01-01T00:00:00Z',
    };
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'media_assets') return createBuilder({ data: [row], error: null });
      return createBuilder({ data: null, error: null });
    });

    const first = await app.request('http://localhost/v1/media', { headers: auth }, TEST_ENV);
    const second = await app.request('http://localhost/v1/media', { headers: auth }, TEST_ENV);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const firstBody = await first.json() as any;
    const secondBody = await second.json() as any;
    expect(firstBody.items[0].previewUrl).toBe('https://signed.example/media');
    expect(secondBody.items[0].previewUrl).toBe('https://signed.example/media');
    expect(mockCreatePresignedGetUrl).toHaveBeenCalledTimes(1);
    const [params, expiresIn, options] = mockCreatePresignedGetUrl.mock.calls[0] as any[];
    expect(params.objectKey).toBe('uploads/u/file.png');
    expect(expiresIn).toBe(900);
    expect(options).toEqual({ responseCacheControl: 'private, max-age=600' });
  });
});
