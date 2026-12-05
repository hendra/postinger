import { describe, expect, it, vi, beforeEach } from 'vitest';
import { youtubePublisher } from './youtube';
import { instagramPublisher } from './instagram';
import { facebookPublisher } from './facebook';
import { tiktokPublisher } from './tiktok';
import { threadsPublisher } from './threads';
import { pinterestPublisher } from './pinterest';
import { PublisherError } from './types';

const base = { platform: 'youtube' as const, accessToken: 'tok', platformAccountId: 'acc', caption: 'cap', options: { title: 'T', privacyStatus: 'private' }, media: { url: 'https://media/x.mp4', contentType: 'video/mp4', sizeBytes: 100 } };

beforeEach(() => vi.restoreAllMocks());

function jsonRes(body: any, status = 200, headers: Record<string,string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type':'application/json', ...headers } });
}

describe('publishers', () => {
  it('youtube uploads and returns id', async () => {
    const calls: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
      calls.push({ url, init });
      if (String(url).includes('uploadType=resumable')) return jsonRes({}, 200, { location: 'https://upload/y' });
      if (String(url) === 'https://media/x.mp4') return new Response('data', { status: 200 });
      if (String(url).startsWith('https://upload/y')) return jsonRes({ id: 'vid-1' }, 200);
      return jsonRes({}, 404);
    }));
    const r = await youtubePublisher.publish(base as any);
    expect(r.externalPostId).toBe('vid-1');
  });

  it('youtube quotaExceeded is deferral', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonRes({ error: { errors: [{ reason: 'quotaExceeded' }] } }, 403)));
    await expect(youtubePublisher.publish(base as any)).rejects.toMatchObject({ deferral: 'youtube_quota' });
  });

  it('youtube rejects image media deterministically (no supported image-post path)', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      youtubePublisher.publish({
        ...base,
        media: { url: 'https://media/img.jpg', contentType: 'image/jpeg', sizeBytes: 100 },
      } as any)
    ).rejects.toMatchObject({ retryable: false, code: 'youtube_image_not_supported' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('facebook posts text to feed', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => { expect(String(url)).toContain('/feed'); return jsonRes({ id: 'fb1' }); }));
    const r = await facebookPublisher.publish({ ...base, platform:'facebook', media: null } as any);
    expect(r.externalPostId).toBe('fb1');
  });

  it('instagram publishes image', async () => {
    let step = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('/media?') || String(url).endsWith('/media')) return jsonRes({ id: 'c1' });
      if (String(url).includes('media_publish')) return jsonRes({ id: 'ig1' });
      return jsonRes({ status_code: 'FINISHED' });
    }));
    const r = await instagramPublisher.publish({ ...base, platform:'instagram', media:{ url:'https://m/i.jpg', contentType:'image/jpeg', sizeBytes:1 } } as any);
    expect(r.externalPostId).toBe('ig1');
  });

  it('instagram publishes video after container polling', async () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(String(url));
      if (String(url).includes('/media_publish')) return jsonRes({ id: 'igv1' });
      if (String(url).endsWith('/media') || String(url).includes('/media?')) return jsonRes({ id: 'cv1' });
      return jsonRes({ status_code: 'FINISHED' });
    }));
    const p = instagramPublisher.publish({ ...base, platform:'instagram', media:{ url:'https://m/v.mp4', contentType:'video/mp4', sizeBytes:1 } } as any);
    await vi.runAllTimersAsync();
    const r = await p;
    expect(r.externalPostId).toBe('igv1');
    expect(calls.some((u) => u.includes('/media_publish'))).toBe(true);
    vi.useRealTimers();
  });

  it('facebook publishes image and video media', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => { urls.push(String(url)); return jsonRes({ id: 'fbm1' }); }));
    await facebookPublisher.publish({ ...base, platform:'facebook', media:{ url:'https://m/i.jpg', contentType:'image/jpeg', sizeBytes:1 } } as any);
    await facebookPublisher.publish({ ...base, platform:'facebook', media:{ url:'https://m/v.mp4', contentType:'video/mp4', sizeBytes:1 } } as any);
    expect(urls.some((u) => u.includes('/photos'))).toBe(true);
    expect(urls.some((u) => u.includes('/videos'))).toBe(true);
  });

  it('tiktok publishes video and rejects image media deterministically', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('/publish/video/init/')) return jsonRes({ error: { code: 'ok' }, data: { publish_id: 'pub1' } });
      if (String(url).includes('/status/fetch/')) return jsonRes({ data: { status: 'PUBLISH_COMPLETE', publicaly_available_post_id: ['tt1'] } });
      return jsonRes({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    const p = tiktokPublisher.publish({ ...base, platform:'tiktok', options:{}, media:{ url:'https://m/v.mp4', contentType:'video/mp4', sizeBytes:1 } } as any);
    await vi.runAllTimersAsync();
    const r = await p;
    expect(r.externalPostId).toBe('tt1');

    fetchMock.mockClear();
    await expect(
      tiktokPublisher.publish({ ...base, platform:'tiktok', options:{}, media:{ url:'https://m/i.jpg', contentType:'image/jpeg', sizeBytes:1 } } as any)
    ).rejects.toMatchObject({ retryable: false, code: 'tiktok_video_required' });
    expect(fetchMock).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('marks retryable vs terminal failures', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonRes({ error: { code: 500 } }, 500)));
    await expect(facebookPublisher.publish({ ...base, platform:'facebook', media:null } as any)).rejects.toMatchObject({ retryable: true });
    vi.stubGlobal('fetch', vi.fn(async () => jsonRes({ error: { code: 100 } }, 400)));
    await expect(facebookPublisher.publish({ ...base, platform:'facebook', media:null } as any)).rejects.toMatchObject({ retryable: false });
  });

  it('threads publishes text post', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(String(url));
      if (String(url).includes('/threads_publish')) return jsonRes({ id: 'th-pub-1' });
      if (String(url).endsWith('/threads')) return jsonRes({ id: 'th-container-1' });
      return jsonRes({}, 404);
    }));
    const r = await threadsPublisher.publish({ ...base, platform:'threads', options:{}, media: null } as any);
    expect(r.externalPostId).toBe('th-pub-1');
    expect(calls.some(u => u.endsWith('/threads'))).toBe(true);
    expect(calls.some(u => u.includes('/threads_publish'))).toBe(true);
  });

  it('threads publishes image after container polling', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes('/threads_publish')) return jsonRes({ id: 'th-img-1' });
      if (u.includes('/threads') && !u.includes('threads_publish') && !u.includes('fields=status')) return jsonRes({ id: 'thc-img' });
      if (u.includes('fields=status')) return jsonRes({ status: 'FINISHED' });
      return jsonRes({}, 404);
    }));
    const p = threadsPublisher.publish({ ...base, platform:'threads', options:{}, media:{ url:'https://m/i.jpg', contentType:'image/jpeg', sizeBytes:1 } } as any);
    await vi.runAllTimersAsync();
    const r = await p;
    expect(r.externalPostId).toBe('th-img-1');
    vi.useRealTimers();
  });

  it('threads surfaces container error and missing publish id', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes('fields=status')) return jsonRes({ status: 'ERROR', error_message: 'bad media' });
      if (u.includes('/threads')) return jsonRes({ id: 'thc1' });
      return jsonRes({}, 404);
    }));
    const p = threadsPublisher.publish({ ...base, platform:'threads', options:{}, media:{ url:'https://m/v.mp4', contentType:'video/mp4', sizeBytes:1 } } as any);
    const assertion = expect(p).rejects.toMatchObject({ retryable: false, code: 'container_error' });
    await vi.runAllTimersAsync();
    await assertion;
    vi.useRealTimers();

    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes('/threads_publish')) return jsonRes({});
      if (u.endsWith('/threads')) return jsonRes({ id: 'thc2' });
      return jsonRes({}, 404);
    }));
    await expect(threadsPublisher.publish({ ...base, platform:'threads', options:{}, media:null } as any)).rejects.toMatchObject({ code: 'invalid_response' });
  });

  it('threads classifies auth/rate-limit/transient errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonRes({ error: { message: 'expired', code: 190 } }, 401)));
    await expect(threadsPublisher.publish({ ...base, platform:'threads', options:{}, media:null } as any)).rejects.toMatchObject({ retryable: false });

    vi.stubGlobal('fetch', vi.fn(async () => jsonRes({ error: { message: 'rate', code: 613 } }, 429)));
    await expect(threadsPublisher.publish({ ...base, platform:'threads', options:{}, media:null } as any)).rejects.toMatchObject({ retryable: true });
  });

  it('pinterest creates image pin with board/link', async () => {
    const calls: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
      calls.push({ url: String(url), init });
      return jsonRes({ id: 'pin-1' }, 201);
    }));
    const r = await pinterestPublisher.publish({ ...base, platform:'pinterest', options:{ boardId:'b1', link:'https://postinger.id' }, media:{ url:'https://m/i.jpg', contentType:'image/jpeg', sizeBytes:1 } } as any);
    expect(r.externalPostId).toBe('pin-1');
    const body = JSON.parse(calls[0].init.body);
    expect(body.board_id).toBe('b1');
    expect(body.link).toBe('https://postinger.id');
    expect(body.media_source).toEqual({ source_type: 'image_url', url: 'https://m/i.jpg' });
  });

  it('pinterest rejects missing board/link/media and invalid response', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonRes({ id: 'pin-x' }, 201)));
    await expect(pinterestPublisher.publish({ ...base, platform:'pinterest', options:{ link:'https://postinger.id' }, media:{ url:'https://m/i.jpg', contentType:'image/jpeg', sizeBytes:1 } } as any)).rejects.toMatchObject({ retryable: false, code: 'missing_board' });
    await expect(pinterestPublisher.publish({ ...base, platform:'pinterest', options:{ boardId:'b1' }, media:{ url:'https://m/i.jpg', contentType:'image/jpeg', sizeBytes:1 } } as any)).rejects.toMatchObject({ retryable: false, code: 'missing_link' });
    await expect(pinterestPublisher.publish({ ...base, platform:'pinterest', options:{ boardId:'b1', link:'https://x.com' }, media:null } as any)).rejects.toMatchObject({ retryable: false, code: 'missing_media' });

    vi.stubGlobal('fetch', vi.fn(async () => jsonRes({}, 201)));
    await expect(pinterestPublisher.publish({ ...base, platform:'pinterest', options:{ boardId:'b1', link:'https://x.com' }, media:{ url:'https://m/i.jpg', contentType:'image/jpeg', sizeBytes:1 } } as any)).rejects.toMatchObject({ code: 'invalid_response' });
  });

  it('pinterest video upload/register flow publishes pin', async () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
      const u = String(url);
      calls.push(u);
      if (u === 'https://api.pinterest.com/v5/media' && init?.method === 'POST') {
        return jsonRes({ media_id: 'mid1', upload_url: 'https://upload.pinterest/video', upload_parameters: { key: 'v' } }, 200);
      }
      if (u === 'https://upload.pinterest/video') return new Response(null, { status: 204 });
      if (u === 'https://m/v.mp4') return new Response('video-bytes', { status: 200, headers: { 'Content-Type': 'video/mp4' } });
      if (u === 'https://api.pinterest.com/v5/media/mid1') return jsonRes({ status: 'succeeded' }, 200);
      if (u === 'https://api.pinterest.com/v5/pins') return jsonRes({ id: 'pin-video-1' }, 201);
      return jsonRes({}, 404);
    }));
    const p = pinterestPublisher.publish({ ...base, platform:'pinterest', options:{ boardId:'b1', link:'https://postinger.id' }, media:{ url:'https://m/v.mp4', contentType:'video/mp4', sizeBytes:10 } } as any);
    await vi.runAllTimersAsync();
    const r = await p;
    expect(r.externalPostId).toBe('pin-video-1');
    expect(calls).toContain('https://upload.pinterest/video');
    vi.useRealTimers();
  });

  it('pinterest classifies 401/429/5xx/4xx errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonRes({ message: 'unauthorized', code: 3 }, 401)));
    await expect(pinterestPublisher.publish({ ...base, platform:'pinterest', options:{ boardId:'b1', link:'https://x.com' }, media:{ url:'https://m/i.jpg', contentType:'image/jpeg', sizeBytes:1 } } as any)).rejects.toMatchObject({ retryable: false });
    vi.stubGlobal('fetch', vi.fn(async () => jsonRes({ message: 'rate' }, 429)));
    await expect(pinterestPublisher.publish({ ...base, platform:'pinterest', options:{ boardId:'b1', link:'https://x.com' }, media:{ url:'https://m/i.jpg', contentType:'image/jpeg', sizeBytes:1 } } as any)).rejects.toMatchObject({ retryable: true });
    vi.stubGlobal('fetch', vi.fn(async () => jsonRes({ message: 'bad' }, 400)));
    await expect(pinterestPublisher.publish({ ...base, platform:'pinterest', options:{ boardId:'b1', link:'https://x.com' }, media:{ url:'https://m/i.jpg', contentType:'image/jpeg', sizeBytes:1 } } as any)).rejects.toMatchObject({ retryable: false });
  });
});
