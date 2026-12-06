import { PublisherError, type PublishInput, type PublishResult, type SocialPublisher } from './types';
import { readJson } from './http';
import { resolvePlatformCaption } from '@postinger/shared';

export const youtubePublisher: SocialPublisher = {
  async publish(input: PublishInput): Promise<PublishResult> {
    if (!input.media) throw new PublisherError('Media required', { retryable: false });
    if (!input.media.contentType.startsWith('video/')) {
      // The YouTube Data API videos.insert path only accepts video uploads.
      // There is no supported image-post path in this product; validation must
      // reject this earlier, so this is a defensive non-retryable guard.
      throw new PublisherError('YouTube image posts are not supported', {
        retryable: false,
        code: 'youtube_image_not_supported',
      });
    }
    const opts = (input.options ?? {}) as any;
    const title = String(opts.title ?? 'Video');
    const description = typeof opts.description === 'string' && opts.description.trim()
      ? String(opts.description)
      : resolvePlatformCaption(input.caption, opts);
    const privacyStatus = String(opts.privacyStatus ?? 'private');
    const snippet: Record<string, unknown> = { title, description, categoryId: '22' };
    if (Array.isArray(opts.tags) && opts.tags.length > 0) snippet.tags = opts.tags;
    const status: Record<string, unknown> = { privacyStatus };
    if (typeof opts.selfDeclaredMadeForKids === 'boolean') {
      status.selfDeclaredMadeForKids = opts.selfDeclaredMadeForKids;
    }

    const initRes = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': input.media.contentType,
        'X-Upload-Content-Length': String(input.media.sizeBytes),
      },
      body: JSON.stringify({ snippet, status }),
    });
    const initBody = await readJson(initRes);
    if (!initRes.ok) {
      const reason = initBody?.error?.errors?.[0]?.reason;
      if (reason === 'quotaExceeded') throw new PublisherError('YouTube quota exceeded', { retryable: false, status: initRes.status, code: 'quotaExceeded', deferral: 'youtube_quota' });
      const retryable = initRes.status === 429 || initRes.status >= 500;
      throw new PublisherError('YouTube init failed', { retryable, status: initRes.status, code: String(reason ?? initRes.status) });
    }

    const location = initRes.headers.get('location');
    if (!location) throw new PublisherError('Missing upload location', { retryable: true, status: initRes.status });

    const mediaRes = await fetch(input.media.url);
    if (!mediaRes.ok || !mediaRes.body) throw new PublisherError('Media fetch failed', { retryable: true, status: mediaRes.status });

    const uploadRes = await fetch(location, {
      method: 'PUT',
      headers: { 'Content-Type': input.media.contentType, 'Content-Length': String(input.media.sizeBytes) },
      body: mediaRes.body,
    });
    const uploadBody = await readJson(uploadRes);
    if (!uploadRes.ok) {
      const reason = uploadBody?.error?.errors?.[0]?.reason;
      if (reason === 'quotaExceeded') throw new PublisherError('YouTube quota exceeded', { retryable: false, status: uploadRes.status, code: 'quotaExceeded', deferral: 'youtube_quota' });
      const retryable = uploadRes.status === 429 || uploadRes.status >= 500;
      throw new PublisherError('YouTube upload failed', { retryable, status: uploadRes.status, code: String(reason ?? uploadRes.status) });
    }
    return { externalPostId: String(uploadBody.id) };
  },
};
