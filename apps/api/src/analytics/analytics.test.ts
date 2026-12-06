import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAnalyticsFetcher } from './index';

describe('analytics providers', () => {
  afterEach(() => vi.restoreAllMocks());

  it('normalizes YouTube statistics and leaves unsupported metrics null', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [{ statistics: { viewCount: '120', likeCount: '7', commentCount: '2' } }] }), { status: 200 })));
    const result = await getAnalyticsFetcher('youtube')({ platform: 'youtube', accessToken: 'token', platformAccountId: 'channel', externalPostId: 'video', publishedAt: null });
    expect(result.metrics).toEqual({ views: 120, impressions: null, reach: null, likes: 7, comments: 2, shares: null, saves: null });
  });

  it('classifies permission failures without exposing provider payloads', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: 'secret provider details' } }), { status: 403 })));
    const promise = getAnalyticsFetcher('youtube')({ platform: 'youtube', accessToken: 'token', platformAccountId: 'channel', externalPostId: 'video', publishedAt: null });
    await expect(promise).rejects.toMatchObject({ code: 'permission_required', retryable: false, status: 403 });
    await expect(promise).rejects.not.toThrow('secret provider details');
  });

  it('classifies missing TikTok media as unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: { videos: [] } }), { status: 200 })));
    await expect(getAnalyticsFetcher('tiktok')({ platform: 'tiktok', accessToken: 'token', platformAccountId: 'account', externalPostId: 'publish-id', publishedAt: null }))
      .rejects.toMatchObject({ code: 'unavailable', retryable: false });
  });
});
