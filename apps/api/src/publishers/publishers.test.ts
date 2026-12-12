import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { youtubePublisher } from './youtube';
import { instagramPublisher } from './instagram';
import { facebookPublisher } from './facebook';
import { tiktokPublisher } from './tiktok';
import { threadsPublisher } from './threads';
import { pinterestPublisher } from './pinterest';
import { PublisherError } from './types';

const base = { platform: 'youtube' as const, accessToken: 'tok', platformAccountId: 'acc', caption: 'cap', options: { title: 'T', privacyStatus: 'private' }, media: { url: 'https://media/x.mp4', contentType: 'video/mp4', sizeBytes: 100 } };

const originalFetch = globalThis.fetch;

function stubFetch(fn: (...args: any[]) => any) {
  globalThis.fetch = fn as unknown as typeof fetch;
}

function useImmediateTimers() {
  return spyOn(globalThis, 'setTimeout').mockImplementation(((fn: (...args: any[]) => void) => {
    queueMicrotask(() => fn());
    return 0 as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout);
}

beforeEach(() => {
  globalThis.fetch = originalFetch;
  mock.restore();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  mock.restore();
});

function jsonRes(body: any, status = 200, headers: Record<string,string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type':'application/json', ...headers } });
}

describe('publishers', () => {
  it('youtube uploads and returns id', async () => {
    const calls: any[] = [];
    stubFetch(mock(async (url: string, init: any) => {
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
    stubFetch(mock(async () => jsonRes({ error: { errors: [{ reason: 'quotaExceeded' }] } }, 403)));
    await expect(youtubePublisher.publish(base as any)).rejects.toMatchObject({ deferral: 'youtube_quota' });
  });

  it('youtube rejects image media deterministically (no supported image-post path)', async () => {
    const fetchMock = mock();
    stubFetch(fetchMock);
    await expect(
      youtubePublisher.publish({
        ...base,
        media: { url: 'https://media/img.jpg', contentType: 'image/jpeg', sizeBytes: 100 },
      } as any)
    ).rejects.toMatchObject({ retryable: false, code: 'youtube_image_not_supported' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('facebook posts text to feed', async () => {
    stubFetch(mock(async (url: string) => { expect(String(url)).toContain('/feed'); return jsonRes({ id: 'fb1' }); }));
    const r = await facebookPublisher.publish({ ...base, platform:'facebook', media: null } as any);
    expect(r.externalPostId).toBe('fb1');
  });

  it('publishes Facebook multi-image carousel as unpublished photos attached to feed', async () => {
    const calls: Array<{ url: string; body: URLSearchParams }> = [];
    let photoSeq = 0;
    stubFetch(mock(async (url: string, init: any) => {
      const urlStr = String(url);
      const body = new URLSearchParams(String(init?.body ?? ''));
      calls.push({ url: urlStr, body });
      if (urlStr.endsWith('/photos')) {
        expect(body.get('published')).toBe('false');
        return jsonRes({ id: `photo-${++photoSeq}` });
      }
      if (urlStr.endsWith('/feed')) {
        return jsonRes({ id: 'fb-carousel-post' });
      }
      return jsonRes({}, 404);
    }));

    const res = await facebookPublisher.publish({
      ...base,
      platform: 'facebook',
      caption: 'Carousel FB',
      options: {},
      media: { url: 'https://m/1.jpg', contentType: 'image/jpeg', sizeBytes: 10 },
      mediaItems: [
        { url: 'https://m/1.jpg', contentType: 'image/jpeg', sizeBytes: 10 },
        { url: 'https://m/2.jpg', contentType: 'image/jpeg', sizeBytes: 12 },
      ],
    } as any);

    expect(res.externalPostId).toBe('fb-carousel-post');
    const photoCalls = calls.filter((c) => c.url.endsWith('/photos'));
    const feedCall = calls.find((c) => c.url.endsWith('/feed'));
    expect(photoCalls).toHaveLength(2);
    expect(photoCalls[0]!.body.get('url')).toBe('https://m/1.jpg');
    expect(photoCalls[1]!.body.get('url')).toBe('https://m/2.jpg');
    expect(feedCall).toBeDefined();
    expect(feedCall!.body.get('message')).toBe('Carousel FB');
    expect(feedCall!.body.get('attached_media[0]')).toBe(JSON.stringify({ media_fbid: 'photo-1' }));
    expect(feedCall!.body.get('attached_media[1]')).toBe(JSON.stringify({ media_fbid: 'photo-2' }));
    // malformed single-key format must not be used
    expect(feedCall!.body.get('attached_media')).toBeNull();
  });

  it('publishes Facebook Reels through the resumable video_reels flow', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    stubFetch(mock(async (url: string, init?: RequestInit) => {
      const value = String(url);
      calls.push({ url: value, init });
      if (value.includes('/video_reels')) {
        const body = new URLSearchParams(String(init?.body));
        if (body.get('upload_phase') === 'start') return jsonRes({ video_id: 'fb-reel-id', upload_url: 'https://upload.local/reel' });
        expect(body.get('upload_phase')).toBe('finish');
        expect(body.get('video_state')).toBe('PUBLISHED');
        expect(body.get('description')).toBe('cap');
        return jsonRes({ post_id: 'fb-reel-post' });
      }
      if (value === 'https://m/reel.mp4') return new Response('video-bytes');
      if (value === 'https://upload.local/reel') {
        expect(init?.method).toBe('POST');
        expect(new Headers(init?.headers).get('Authorization')).toBe('OAuth tok');
        expect(new Headers(init?.headers).get('offset')).toBe('0');
        return new Response(null, { status: 200 });
      }
      return jsonRes({}, 404);
    }));
    const result = await facebookPublisher.publish({
      ...base,
      platform: 'facebook',
      options: { mode: 'reel' },
      media: { url: 'https://m/reel.mp4', contentType: 'video/mp4', sizeBytes: 11 },
    } as any);
    expect(result.externalPostId).toBe('fb-reel-post');
    expect(calls.some(({ url }) => url.endsWith('/video_reels'))).toBe(true);
  });

  it('publishes Facebook photo Stories as an unpublished photo followed by a story', async () => {
    const calls: Array<{ url: string; body: URLSearchParams }> = [];
    stubFetch(mock(async (url: string, init?: RequestInit) => {
      const body = new URLSearchParams(String(init?.body));
      calls.push({ url: String(url), body });
      if (String(url).endsWith('/photos')) return jsonRes({ id: 'fb-story-photo' });
      if (String(url).endsWith('/photo_stories')) return jsonRes({ post_id: 'fb-story-post' });
      return jsonRes({}, 404);
    }));
    const result = await facebookPublisher.publish({
      ...base,
      platform: 'facebook',
      options: { mode: 'story' },
      media: { url: 'https://m/story.jpg', contentType: 'image/jpeg', sizeBytes: 1 },
    } as any);
    expect(result.externalPostId).toBe('fb-story-post');
    expect(calls[0].url).toContain('/photos');
    expect(calls[0].body.get('published')).toBe('false');
    expect(calls[1].url).toContain('/fb-story-photo/photo_stories');
  });

  it('instagram publishes image', async () => {
    let step = 0;
    stubFetch(mock(async (url: string) => {
      if (String(url).includes('/media?') || String(url).endsWith('/media')) return jsonRes({ id: 'c1' });
      if (String(url).includes('media_publish')) return jsonRes({ id: 'ig1' });
      return jsonRes({ status_code: 'FINISHED' });
    }));
    const r = await instagramPublisher.publish({ ...base, platform:'instagram', media:{ url:'https://m/i.jpg', contentType:'image/jpeg', sizeBytes:1 } } as any);
    expect(r.externalPostId).toBe('ig1');
  });

  it('publishes Instagram Story as a STORIES container and publishes it', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    stubFetch(mock(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      if (String(url).endsWith('/media')) return jsonRes({ id: 'ig-story-container' });
      if (String(url).includes('/media_publish')) return jsonRes({ id: 'ig-story-1' });
      return jsonRes({ status_code: 'FINISHED' });
    }));
    const result = await instagramPublisher.publish({
      ...base,
      platform: 'instagram',
      options: { mode: 'story' },
      media: { url: 'https://m/story.jpg', contentType: 'image/jpeg', sizeBytes: 1 },
    } as any);
    expect(result.externalPostId).toBe('ig-story-1');
    const create = calls.find(({ url }) => url.endsWith('/media'));
    const params = new URLSearchParams(String(create?.init?.body));
    expect(params.get('media_type')).toBe('STORIES');
    expect(params.get('image_url')).toBe('https://m/story.jpg');
    expect(calls.some(({ url }) => url.includes('/media_publish'))).toBe(true);
  });

  it('instagram publishes video after container polling', async () => {
    useImmediateTimers();
    const calls: string[] = [];
    stubFetch(mock(async (url: string) => {
      calls.push(String(url));
      if (String(url).includes('/media_publish')) return jsonRes({ id: 'igv1' });
      if (String(url).endsWith('/media') || String(url).includes('/media?')) return jsonRes({ id: 'cv1' });
      return jsonRes({ status_code: 'FINISHED' });
    }));
    const p = instagramPublisher.publish({ ...base, platform:'instagram', media:{ url:'https://m/v.mp4', contentType:'video/mp4', sizeBytes:1 } } as any);
    
    const r = await p;
    expect(r.externalPostId).toBe('igv1');
    expect(calls.some((u) => u.includes('/media_publish'))).toBe(true);
    
  });

  it('facebook publishes image and video media', async () => {
    const urls: string[] = [];
    stubFetch(mock(async (url: string) => { urls.push(String(url)); return jsonRes({ id: 'fbm1' }); }));
    await facebookPublisher.publish({ ...base, platform:'facebook', media:{ url:'https://m/i.jpg', contentType:'image/jpeg', sizeBytes:1 } } as any);
    await facebookPublisher.publish({ ...base, platform:'facebook', media:{ url:'https://m/v.mp4', contentType:'video/mp4', sizeBytes:1 } } as any);
    expect(urls.some((u) => u.includes('/photos'))).toBe(true);
    expect(urls.some((u) => u.includes('/videos'))).toBe(true);
  });

  it('tiktok publishes video and rejects image media deterministically', async () => {
    useImmediateTimers();
    const fetchMock = mock(async (url: string) => {
      if (String(url).includes('/publish/video/init/')) return jsonRes({ error: { code: 'ok' }, data: { publish_id: 'pub1' } });
      if (String(url).includes('/status/fetch/')) return jsonRes({ data: { status: 'PUBLISH_COMPLETE', publicaly_available_post_id: ['tt1'] } });
      return jsonRes({}, 404);
    });
    stubFetch(fetchMock);
    const p = tiktokPublisher.publish({ ...base, platform:'tiktok', options:{}, media:{ url:'https://m/v.mp4', contentType:'video/mp4', sizeBytes:1 } } as any);
    
    const r = await p;
    expect(r.externalPostId).toBe('tt1');

    fetchMock.mockClear();
    await expect(
      tiktokPublisher.publish({ ...base, platform:'tiktok', options:{}, media:{ url:'https://m/i.jpg', contentType:'image/jpeg', sizeBytes:1 } } as any)
    ).rejects.toMatchObject({ retryable: false, code: 'tiktok_video_required' });
    expect(fetchMock).not.toHaveBeenCalled();
    
  });

  it('marks retryable vs terminal failures', async () => {
    stubFetch(mock(async () => jsonRes({ error: { code: 500 } }, 500)));
    await expect(facebookPublisher.publish({ ...base, platform:'facebook', media:null } as any)).rejects.toMatchObject({ retryable: true });
    stubFetch(mock(async () => jsonRes({ error: { code: 100 } }, 400)));
    await expect(facebookPublisher.publish({ ...base, platform:'facebook', media:null } as any)).rejects.toMatchObject({ retryable: false });
  });

  it('threads publishes text post', async () => {
    const calls: string[] = [];
    stubFetch(mock(async (url: string) => {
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
    useImmediateTimers();
    stubFetch(mock(async (url: string) => {
      const u = String(url);
      if (u.includes('/threads_publish')) return jsonRes({ id: 'th-img-1' });
      if (u.includes('/threads') && !u.includes('threads_publish') && !u.includes('fields=status')) return jsonRes({ id: 'thc-img' });
      if (u.includes('fields=status')) return jsonRes({ status: 'FINISHED' });
      return jsonRes({}, 404);
    }));
    const p = threadsPublisher.publish({ ...base, platform:'threads', options:{}, media:{ url:'https://m/i.jpg', contentType:'image/jpeg', sizeBytes:1 } } as any);
    
    const r = await p;
    expect(r.externalPostId).toBe('th-img-1');
    
  });

  it('threads surfaces container error and missing publish id', async () => {
    useImmediateTimers();
    stubFetch(mock(async (url: string) => {
      const u = String(url);
      if (u.includes('fields=status')) return jsonRes({ status: 'ERROR', error_message: 'bad media' });
      if (u.includes('/threads')) return jsonRes({ id: 'thc1' });
      return jsonRes({}, 404);
    }));
    const p = threadsPublisher.publish({ ...base, platform:'threads', options:{}, media:{ url:'https://m/v.mp4', contentType:'video/mp4', sizeBytes:1 } } as any);
    const assertion = expect(p).rejects.toMatchObject({ retryable: false, code: 'container_error' });
    
    await assertion;
    

    stubFetch(mock(async (url: string) => {
      const u = String(url);
      if (u.includes('/threads_publish')) return jsonRes({});
      if (u.endsWith('/threads')) return jsonRes({ id: 'thc2' });
      return jsonRes({}, 404);
    }));
    await expect(threadsPublisher.publish({ ...base, platform:'threads', options:{}, media:null } as any)).rejects.toMatchObject({ code: 'invalid_response' });
  });

  it('threads classifies auth/rate-limit/transient errors', async () => {
    stubFetch(mock(async () => jsonRes({ error: { message: 'expired', code: 190 } }, 401)));
    await expect(threadsPublisher.publish({ ...base, platform:'threads', options:{}, media:null } as any)).rejects.toMatchObject({ retryable: false });

    stubFetch(mock(async () => jsonRes({ error: { message: 'rate', code: 613 } }, 429)));
    await expect(threadsPublisher.publish({ ...base, platform:'threads', options:{}, media:null } as any)).rejects.toMatchObject({ retryable: true });
  });

  it('pinterest creates image pin with board/link', async () => {
    const calls: any[] = [];
    stubFetch(mock(async (url: string, init: any) => {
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
    stubFetch(mock(async () => jsonRes({ id: 'pin-x' }, 201)));
    await expect(pinterestPublisher.publish({ ...base, platform:'pinterest', options:{ link:'https://postinger.id' }, media:{ url:'https://m/i.jpg', contentType:'image/jpeg', sizeBytes:1 } } as any)).rejects.toMatchObject({ retryable: false, code: 'missing_board' });
    await expect(pinterestPublisher.publish({ ...base, platform:'pinterest', options:{ boardId:'b1' }, media:{ url:'https://m/i.jpg', contentType:'image/jpeg', sizeBytes:1 } } as any)).rejects.toMatchObject({ retryable: false, code: 'missing_link' });
    await expect(pinterestPublisher.publish({ ...base, platform:'pinterest', options:{ boardId:'b1', link:'https://x.com' }, media:null } as any)).rejects.toMatchObject({ retryable: false, code: 'missing_media' });

    stubFetch(mock(async () => jsonRes({}, 201)));
    await expect(pinterestPublisher.publish({ ...base, platform:'pinterest', options:{ boardId:'b1', link:'https://x.com' }, media:{ url:'https://m/i.jpg', contentType:'image/jpeg', sizeBytes:1 } } as any)).rejects.toMatchObject({ code: 'invalid_response' });
  });

  it('pinterest video upload/register flow publishes pin', async () => {
    useImmediateTimers();
    const calls: string[] = [];
    stubFetch(mock(async (url: string, init: any) => {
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
    
    const r = await p;
    expect(r.externalPostId).toBe('pin-video-1');
    expect(calls).toContain('https://upload.pinterest/video');
    
  });

  it('pinterest classifies 401/429/5xx/4xx errors', async () => {
    stubFetch(mock(async () => jsonRes({ message: 'unauthorized', code: 3 }, 401)));
    await expect(pinterestPublisher.publish({ ...base, platform:'pinterest', options:{ boardId:'b1', link:'https://x.com' }, media:{ url:'https://m/i.jpg', contentType:'image/jpeg', sizeBytes:1 } } as any)).rejects.toMatchObject({ retryable: false });
    stubFetch(mock(async () => jsonRes({ message: 'rate' }, 429)));
    await expect(pinterestPublisher.publish({ ...base, platform:'pinterest', options:{ boardId:'b1', link:'https://x.com' }, media:{ url:'https://m/i.jpg', contentType:'image/jpeg', sizeBytes:1 } } as any)).rejects.toMatchObject({ retryable: true });
    stubFetch(mock(async () => jsonRes({ message: 'bad' }, 400)));
    await expect(pinterestPublisher.publish({ ...base, platform:'pinterest', options:{ boardId:'b1', link:'https://x.com' }, media:{ url:'https://m/i.jpg', contentType:'image/jpeg', sizeBytes:1 } } as any)).rejects.toMatchObject({ retryable: false });
  });

  it('uses captionOverride across all publishers', async () => {
    // instagram
    const igCalls: any[] = [];
    stubFetch(mock(async (url: string, init: any) => {
      igCalls.push({ url: String(url), init });
      if (String(url).includes('media_publish')) return jsonRes({ id: 'ig1' });
      if (String(url).endsWith('/media') || String(url).includes('/media?')) return jsonRes({ id: 'c1' });
      return jsonRes({ status_code: 'FINISHED' });
    }));
    await instagramPublisher.publish({ ...base, platform:'instagram', caption:'base', options:{ captionOverride:'ig override' }, media:{ url:'https://m/i.jpg', contentType:'image/jpeg', sizeBytes:1 } } as any);
    expect(String(igCalls[0].init.body)).toContain('ig+override');

    // facebook
    const fbCalls: any[] = [];
    stubFetch(mock(async (url: string, init: any) => { fbCalls.push({ url: String(url), init }); return jsonRes({ id: 'fb1' }); }));
    await facebookPublisher.publish({ ...base, platform:'facebook', caption:'base', options:{ captionOverride:'fb override' }, media:null } as any);
    expect(String(fbCalls[0].init.body)).toContain('fb+override');

    // threads
    const thCalls: any[] = [];
    stubFetch(mock(async (url: string, init: any) => {
      thCalls.push({ url: String(url), init });
      if (String(url).includes('/threads_publish')) return jsonRes({ id: 'th-pub-1' });
      if (String(url).endsWith('/threads')) return jsonRes({ id: 'th-container-1' });
      return jsonRes({}, 404);
    }));
    await threadsPublisher.publish({ ...base, platform:'threads', caption:'base', options:{ captionOverride:'th override' }, media:null } as any);
    expect(String(thCalls[0].init.body)).toContain('th+override');

    // pinterest
    const pinCalls: any[] = [];
    stubFetch(mock(async (url: string, init: any) => { pinCalls.push({ url: String(url), init }); return jsonRes({ id: 'pin-1' }, 201); }));
    await pinterestPublisher.publish({ ...base, platform:'pinterest', caption:'base', options:{ boardId:'b1', link:'https://postinger.id', captionOverride:'pin override' }, media:{ url:'https://m/i.jpg', contentType:'image/jpeg', sizeBytes:1 } } as any);
    expect(JSON.parse(pinCalls[0].init.body).description).toBe('pin override');

    // youtube
    const ytCalls: any[] = [];
    stubFetch(mock(async (url: string, init: any) => {
      ytCalls.push({ url: String(url), init });
      if (String(url).includes('uploadType=resumable')) return jsonRes({}, 200, { location: 'https://upload/y' });
      if (String(url) === 'https://media/x.mp4') return new Response('data', { status: 200 });
      if (String(url).startsWith('https://upload/y')) return jsonRes({ id: 'vid-1' }, 200);
      return jsonRes({}, 404);
    }));
    await youtubePublisher.publish({ ...base, caption:'base', options:{ title:'T', privacyStatus:'private', description:'yt override' }, media:{ url:'https://media/x.mp4', contentType:'video/mp4', sizeBytes:100 } } as any);
    const ytInit = JSON.parse(ytCalls[0].init.body);
    expect(ytInit.snippet.description).toBe('yt override');

    // tiktok
    useImmediateTimers();
    const tkCalls: any[] = [];
    stubFetch(mock(async (url: string, init: any) => {
      tkCalls.push({ url: String(url), init });
      if (String(url).includes('/publish/video/init/')) return jsonRes({ error: { code: 'ok' }, data: { publish_id: 'pub1' } });
      if (String(url).includes('/status/fetch/')) return jsonRes({ data: { status: 'PUBLISH_COMPLETE', publicaly_available_post_id: ['tt1'] } });
      return jsonRes({}, 404);
    }));
    const p = tiktokPublisher.publish({ ...base, platform:'tiktok', caption:'base', options:{ privacyLevel:'SELF_ONLY', captionOverride:'tk override', musicConsent:true, commercialContent:'none' }, media:{ url:'https://m/v.mp4', contentType:'video/mp4', sizeBytes:1 } } as any);
    await p;
    const tkInit = JSON.parse(tkCalls[0].init.body);
    expect(tkInit.post_info.title).toBe('tk override');
  });

  it('maps platform compliance fields', async () => {
    // instagram alt_text
    const igCalls: any[] = [];
    stubFetch(mock(async (url: string, init: any) => {
      igCalls.push({ url: String(url), init });
      if (String(url).includes('media_publish')) return jsonRes({ id: 'ig1' });
      if (String(url).endsWith('/media') || String(url).includes('/media?')) return jsonRes({ id: 'c1' });
      return jsonRes({ status_code: 'FINISHED' });
    }));
    await instagramPublisher.publish({ ...base, platform:'instagram', options:{ altText:'desc' }, media:{ url:'https://m/i.jpg', contentType:'image/jpeg', sizeBytes:1 } } as any);
    expect(String(igCalls[0].init.body)).toContain('alt_text');

    // tiktok commercial toggles and no raw internal keys
    useImmediateTimers();
    const tkCalls: any[] = [];
    stubFetch(mock(async (url: string, init: any) => {
      tkCalls.push({ url: String(url), init });
      if (String(url).includes('/publish/video/init/')) return jsonRes({ error: { code: 'ok' }, data: { publish_id: 'pub1' } });
      if (String(url).includes('/status/fetch/')) return jsonRes({ data: { status: 'PUBLISH_COMPLETE', publicaly_available_post_id: ['tt1'] } });
      return jsonRes({}, 404);
    }));
    await tiktokPublisher.publish({ ...base, platform:'tiktok', options:{ privacyLevel:'PUBLIC_TO_EVERYONE', commercialContent:'both', musicConsent:true, captionOverride:'cap' }, media:{ url:'https://m/v.mp4', contentType:'video/mp4', sizeBytes:1 } } as any);
    const tkInit = JSON.parse(tkCalls[0].init.body);
    expect(tkInit.post_info.brand_organic_toggle).toBe(true);
    expect(tkInit.post_info.brand_content_toggle).toBe(true);
    expect(tkInit.post_info.captionOverride).toBeUndefined();
    expect(tkInit.post_info.musicConsent).toBeUndefined();
    expect(tkInit.post_info.commercialContent).toBeUndefined();

    // youtube kids/tags
    const ytCalls: any[] = [];
    stubFetch(mock(async (url: string, init: any) => {
      ytCalls.push({ url: String(url), init });
      if (String(url).includes('uploadType=resumable')) return jsonRes({}, 200, { location: 'https://upload/y' });
      if (String(url) === 'https://media/x.mp4') return new Response('data', { status: 200 });
      if (String(url).startsWith('https://upload/y')) return jsonRes({ id: 'vid-1' }, 200);
      return jsonRes({}, 404);
    }));
    await youtubePublisher.publish({ ...base, options:{ title:'T', privacyStatus:'private', selfDeclaredMadeForKids:true, tags:['a','b'] }, media:{ url:'https://media/x.mp4', contentType:'video/mp4', sizeBytes:100 } } as any);
    const ytInit = JSON.parse(ytCalls[0].init.body);
    expect(ytInit.status.selfDeclaredMadeForKids).toBe(true);
    expect(ytInit.snippet.tags).toEqual(['a','b']);

    // threads reply/alt/topic
    const thCalls: any[] = [];
    stubFetch(mock(async (url: string, init: any) => {
      thCalls.push({ url: String(url), init });
      if (String(url).includes('/threads_publish')) return jsonRes({ id: 'th-pub-1' });
      if (String(url).endsWith('/threads')) return jsonRes({ id: 'th-container-1' });
      return jsonRes({}, 404);
    }));
    await threadsPublisher.publish({ ...base, platform:'threads', options:{ replyControl:'mentioned_only', altText:'alt', topicTag:'AI' }, media:null } as any);
    const thParams = String(thCalls[0].init.body);
    expect(thParams).toContain('reply_control');
    expect(thParams).toContain('alt_text');
    expect(thParams).toContain('topic_tag');

    // pinterest alt_text
    const pinCalls: any[] = [];
    stubFetch(mock(async (url: string, init: any) => { pinCalls.push({ url: String(url), init }); return jsonRes({ id: 'pin-1' }, 201); }));
    await pinterestPublisher.publish({ ...base, platform:'pinterest', options:{ boardId:'b1', link:'https://postinger.id', altText:'pin alt' }, media:{ url:'https://m/i.jpg', contentType:'image/jpeg', sizeBytes:1 } } as any);
    expect(JSON.parse(pinCalls[0].init.body).alt_text).toBe('pin alt');
  });

  it('publishes Instagram carousel with mixed image and video children', async () => {
    useImmediateTimers();
    const calls: Array<{ url: string; body: string }> = [];
    let containerSeq = 0;
    stubFetch(mock(async (url: string, init: any) => {
      const urlStr = String(url);
      calls.push({ url: urlStr, body: String(init?.body ?? '') });
      if (urlStr.includes('media_publish')) return jsonRes({ id: 'ig-carousel-post' });
      if (urlStr.endsWith('/media')) return jsonRes({ id: `c-${++containerSeq}` });
      return jsonRes({ status_code: 'FINISHED' });
    }));

    const res = await instagramPublisher.publish({
      ...base,
      platform: 'instagram',
      caption: 'Carousel IG',
      options: {},
      media: { url: 'https://m/1.jpg', contentType: 'image/jpeg', sizeBytes: 10 },
      mediaItems: [
        { url: 'https://m/1.jpg', contentType: 'image/jpeg', sizeBytes: 10 },
        { url: 'https://m/2.mp4', contentType: 'video/mp4', sizeBytes: 20 },
      ],
    });
    expect(res.externalPostId).toBe('ig-carousel-post');
    expect(calls[0]!.body).toContain('is_carousel_item=true');
    expect(calls[0]!.body).toContain('image_url=https%3A%2F%2Fm%2F1.jpg');
    expect(calls[1]!.body).toContain('is_carousel_item=true');
    expect(calls[1]!.body).toContain('media_type=VIDEO');
    // Video child polled, then parent CAROUSEL container created, then media_publish
    expect(calls.some((c) => c.body.includes('media_type=CAROUSEL') && c.body.includes('children=c-1%2Cc-2'))).toBe(true);
  });

  it('publishes Pinterest carousel with multiple_image_urls and rejects video in carousel', async () => {
    const pinCalls: any[] = [];
    stubFetch(mock(async (url: string, init: any) => {
      pinCalls.push({ url: String(url), body: JSON.parse(String(init.body)) });
      return jsonRes({ id: 'pin-carousel-1' }, 201);
    }));

    const res = await pinterestPublisher.publish({
      ...base,
      platform: 'pinterest',
      caption: 'Carousel Pin',
      options: { boardId: 'b1', link: 'https://postinger.id' },
      media: { url: 'https://m/1.jpg', contentType: 'image/jpeg', sizeBytes: 10 },
      mediaItems: [
        { url: 'https://m/1.jpg', contentType: 'image/jpeg', sizeBytes: 10 },
        { url: 'https://m/2.png', contentType: 'image/png', sizeBytes: 12 },
      ],
    });
    expect(res.externalPostId).toBe('pin-carousel-1');
    expect(pinCalls[0].body.media_source).toEqual({
      source_type: 'multiple_image_urls',
      items: [{ url: 'https://m/1.jpg' }, { url: 'https://m/2.png' }],
    });

    await expect(pinterestPublisher.publish({
      ...base,
      platform: 'pinterest',
      caption: 'Bad',
      options: { boardId: 'b1', link: 'https://postinger.id' },
      media: { url: 'https://m/1.jpg', contentType: 'image/jpeg', sizeBytes: 10 },
      mediaItems: [
        { url: 'https://m/1.jpg', contentType: 'image/jpeg', sizeBytes: 10 },
        { url: 'https://m/2.mp4', contentType: 'video/mp4', sizeBytes: 20 },
      ],
    })).rejects.toMatchObject({ retryable: false, code: 'unsupported_media' });
  });
});
