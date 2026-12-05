import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_ENV, USER_ID, createBuilder } from '../test/helpers';

const mockGetUser = vi.fn();
const mockFrom = vi.fn();
const mockCreatePresignedGetUrl = vi.fn();

vi.mock('@postinger/db', () => ({
  createSupabaseAdmin: vi.fn(() => ({ auth: { getUser: mockGetUser }, from: mockFrom })),
  createSupabaseUser: vi.fn(() => ({ from: mockFrom })),
}));

vi.mock('../lib/tigris', () => ({
  createPresignedGetUrl: (...args: unknown[]) => mockCreatePresignedGetUrl(...args),
  deleteTigrisObject: vi.fn(),
}));

const { app } = await import('../index');
const auth = { Authorization: 'Bearer jwt', 'Content-Type': 'application/json' };

describe('media routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID, email: 'u@test.id' } }, error: null });
    mockCreatePresignedGetUrl.mockResolvedValue('https://signed.example/media');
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
        b.select = vi.fn((arg: string) => { selectArg = arg; return b; });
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
});
