import { describe, expect, it, mock, beforeEach } from 'bun:test';

const mockFetch = mock();
mock.module('aws4fetch', () => ({
  AwsClient: class { fetch = mockFetch; sign = mock(async (r: Request) => r); },
}));

const { headTigrisObject } = await import('./tigris');
const cfg = { accessKeyId: 'a', secretAccessKey: 's', bucket: 'b', endpoint: 'https://e.test', objectKey: 'k' };

describe('headTigrisObject', () => {
  beforeEach(() => mockFetch.mockReset());
  it('returns true for 200', async () => {
    mockFetch.mockResolvedValue({ ok: true, status: 200 });
    await expect(headTigrisObject(cfg)).resolves.toBe(true);
  });
  it('returns false for 404', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 404 });
    await expect(headTigrisObject(cfg)).resolves.toBe(false);
  });
  it('falls back to a ranged GET when HEAD is forbidden', async () => {
    mockFetch
      .mockResolvedValueOnce({ ok: false, status: 403 })
      .mockResolvedValueOnce({ ok: true, status: 206, body: null });
    await expect(headTigrisObject(cfg)).resolves.toBe(true);
    expect(mockFetch).toHaveBeenNthCalledWith(2, 'https://e.test/b/k', {
      method: 'GET',
      headers: { Range: 'bytes=0-0' },
    });
  });
  it('throws for 500', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 500 });
    await expect(headTigrisObject(cfg)).rejects.toThrow('500');
  });
});
