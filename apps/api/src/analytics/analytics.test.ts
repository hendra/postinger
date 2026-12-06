import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAnalyticsFetcher } from './index';

describe('analytics providers', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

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

  it('normalizes Facebook page post metrics and maps page insights names', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        shares: { count: 4 },
        reactions: { summary: { total_count: 9 } },
        comments: { summary: { total_count: 3 } },
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: [
          { name: 'post_impressions', values: [{ value: 120 }] },
          { name: 'post_impressions_unique', values: [{ value: 80 }] },
        ],
      }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await getAnalyticsFetcher('facebook')({ platform: 'facebook', accessToken: 'token', platformAccountId: 'page', externalPostId: 'post-1', publishedAt: null });

    expect(fetchMock).toHaveBeenNthCalledWith(1, expect.stringContaining('/post-1?fields='), expect.anything());
    expect(fetchMock.mock.calls[0]?.[0]).toContain('shares%2Creactions.summary(true)%2Ccomments.summary(true)');
    expect(fetchMock).toHaveBeenNthCalledWith(2, expect.stringContaining('/post-1/insights?metric=post_impressions,post_impressions_unique'), expect.anything());
    expect(result.metrics).toEqual({ views: null, impressions: 120, reach: 80, likes: 9, comments: 3, shares: 4, saves: null });
  });

  it('keeps Facebook engagement when insights returns 400', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        shares: { count: 4 },
        reactions: { summary: { total_count: 9 } },
        comments: { summary: { total_count: 3 } },
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: 'Invalid parameter' } }), { status: 400 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await getAnalyticsFetcher('facebook')({ platform: 'facebook', accessToken: 'token', platformAccountId: 'page', externalPostId: 'post-2', publishedAt: null });

    expect(result.metrics).toEqual({ views: null, impressions: null, reach: null, likes: 9, comments: 3, shares: 4, saves: null });
  });

  it('normalizes Instagram insights metrics', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ like_count: 11, comments_count: 2 }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: [
          { name: 'impressions', values: [{ value: 300 }] },
          { name: 'reach', values: [{ value: 210 }] },
          { name: 'saved', values: [{ value: 5 }] },
          { name: 'shares', values: [{ value: 7 }] },
          { name: 'views', values: [{ value: 450 }] },
        ],
      }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await getAnalyticsFetcher('instagram')({ platform: 'instagram', accessToken: 'token', platformAccountId: 'ig', externalPostId: 'media-1', publishedAt: null });

    expect(fetchMock.mock.calls[0]?.[0]).toContain('like_count%2Ccomments_count');
    expect(fetchMock.mock.calls[1]?.[0]).toContain('/insights?metric=impressions,reach,saved,shares,views');
    expect(result.metrics).toEqual({ views: 450, impressions: 300, reach: 210, likes: 11, comments: 2, shares: 7, saves: 5 });
  });

  it('normalizes Threads insights and combines reposts and quotes into shares', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      data: [
        { name: 'views', values: [{ value: 1000 }] },
        { name: 'likes', values: [{ value: 50 }] },
        { name: 'replies', values: [{ value: 6 }] },
        { name: 'reposts', values: [{ value: 3 }] },
        { name: 'quotes', values: [{ value: 2 }] },
      ],
    }), { status: 200 })));

    const result = await getAnalyticsFetcher('threads')({ platform: 'threads', accessToken: 'token', platformAccountId: 'threads-user', externalPostId: 'thread-1', publishedAt: null });

    expect(result.metrics).toEqual({ views: 1000, impressions: null, reach: null, likes: 50, comments: 6, shares: 5, saves: null });
  });

  it('clamps Pinterest analytics date window and maps supported metrics', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-20T00:00:00Z'));
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ all: { IMPRESSION: 77, SAVE: 4 } }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await getAnalyticsFetcher('pinterest')({
      platform: 'pinterest',
      accessToken: 'token',
      platformAccountId: 'pin-user',
      externalPostId: 'pin-1',
      publishedAt: '2025-01-01T00:00:00Z',
    });

    const url = String(fetchMock.mock.calls[0]?.[0]);
    expect(url).toContain('start_date=2026-02-20');
    expect(url).toContain('end_date=2026-05-20');
    expect(result.metrics).toEqual({ views: null, impressions: 77, reach: null, likes: null, comments: null, shares: null, saves: 4 });
  });
});
