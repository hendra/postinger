import { describe, expect, it, vi, beforeEach } from 'vitest';
import { youtubePublisher } from './youtube';
import { instagramPublisher } from './instagram';
import { facebookPublisher } from './facebook';
import { tiktokPublisher } from './tiktok';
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
});
