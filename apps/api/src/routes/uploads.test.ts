import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES_ID } from '@postinger/shared';
import { TEST_ENV, USER_ID, createBuilder } from '../test/helpers';

const mockGetUser = vi.fn();
const mockFrom = vi.fn();

vi.mock('@postinger/db', () => ({
  createSupabaseAdmin: vi.fn(() => ({ auth: { getUser: mockGetUser }, from: mockFrom })),
  createSupabaseUser: vi.fn(() => ({ from: mockFrom })),
}));
vi.mock('../lib/tigris', async (orig) => {
  const actual = await orig<typeof import('../lib/tigris')>();
  return {
    ...actual,
    createPresignedPutUrl: vi.fn(async () => {
      throw new Error('presign unavailable');
    }),
  };
});

const { app } = await import('../index');
const ASSET = '33333333-3333-4333-8333-333333333333';

describe('upload presign failure', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID, email: 'u@test.id' } }, error: null });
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
        if (mediaCalls === 2) {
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

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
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
      expect(mediaCalls).toBe(3);
      // Only the row created by this request is removed.
      expect(deleteChain.delete).toHaveBeenCalledTimes(1);
      expect(deleteChain.eq).toHaveBeenCalledWith('id', ASSET);
      expect(deleteChain.eq).toHaveBeenCalledWith('workspace_id', 'ws-test');
    } finally {
      errorSpy.mockRestore();
    }
  });
});
