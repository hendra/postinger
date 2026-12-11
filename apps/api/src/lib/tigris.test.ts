import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { AwsClient } from 'aws4fetch';
import { headTigrisObject } from './tigris';

const mockFetch = mock();
const cfg = { accessKeyId: 'a', secretAccessKey: 's', bucket: 'b', endpoint: 'https://e.test', objectKey: 'k' };

describe('headTigrisObject', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    spyOn(AwsClient.prototype, 'fetch').mockImplementation((...args: any[]) => (mockFetch as any)(...args));
  });
  afterEach(() => {
    mock.restore();
  });
  it('returns true for 200', async () => {
    mockFetch.mockResolvedValue({ ok: true, status: 200 });
    await expect(headTigrisObject(cfg)).resolves.toBe(true);
  });
  it('returns the object version evidence required for publishing consent', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ etag: '"version-2"', 'content-length': '123', 'content-type': 'video/mp4' }),
    });
    await expect(headTigrisObject(cfg, { withMetadata: true })).resolves.toEqual({
      exists: true,
      contentLength: 123,
      contentType: 'video/mp4',
      etag: '"version-2"',
    });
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
