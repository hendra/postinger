import { PublisherError, type PublishInput, type PublishResult, type SocialPublisher } from './types';
import { readJson } from './http';
import { resolvePlatformCaption } from '@jadwaloka/shared';
import { formatProviderDiagnostic, normalizeGoogleError } from '@jadwaloka/observability';

function youtubeError(body: unknown, status: number, operation: string, fallback: string): PublisherError {
  const normalized = normalizeGoogleError(body, status);
  const reason = (body as any)?.error?.errors?.[0]?.reason;
  const isQuota = reason === 'quotaExceeded' || normalized.providerErrorCode === 'quotaExceeded';
  return new PublisherError(
    formatProviderDiagnostic({
      platform: 'youtube',
      operation,
      httpStatus: normalized.httpStatus,
      code: normalized.providerErrorCode,
      type: normalized.providerErrorType,
      category: isQuota ? 'quota_exceeded' : normalized.category,
      message: isQuota ? 'YouTube quota exceeded' : (normalized.message || fallback),
    }),
    {
      retryable: isQuota ? false : normalized.retryable,
      status: normalized.httpStatus,
      code: normalized.providerErrorCode ?? String(status),
      deferral: isQuota ? 'youtube_quota' : undefined,
      providerCode: normalized.providerErrorCode,
      providerType: normalized.providerErrorType,
      errorCategory: isQuota ? 'quota_exceeded' : normalized.category,
    }
  );
}

export const youtubePublisher: SocialPublisher = {
  async publish(input: PublishInput): Promise<PublishResult> {
    if (!input.media) throw new PublisherError('Media required', { retryable: false, errorCategory: 'validation' });
    if (!input.media.contentType.startsWith('video/')) {
      throw new PublisherError('YouTube image posts are not supported', {
        retryable: false,
        code: 'youtube_image_not_supported',
        errorCategory: 'validation',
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
    if (!initRes.ok) throw youtubeError(initBody, initRes.status, 'youtube.upload.init', 'YouTube init failed');

    const location = initRes.headers.get('location');
    if (!location) throw new PublisherError('YouTube upload session missing location header', { retryable: true, status: initRes.status, errorCategory: 'provider_unavailable' });

    const mediaRes = await fetch(input.media.url);
    if (!mediaRes.ok || !mediaRes.body) throw new PublisherError(`Media fetch failed (HTTP ${mediaRes.status})`, { retryable: true, status: mediaRes.status, errorCategory: 'network' });

    const uploadRes = await fetch(location, {
      method: 'PUT',
      headers: { 'Content-Type': input.media.contentType, 'Content-Length': String(input.media.sizeBytes) },
      body: mediaRes.body,
    });
    const uploadBody = await readJson(uploadRes);
    if (!uploadRes.ok) throw youtubeError(uploadBody, uploadRes.status, 'youtube.upload.put', 'YouTube upload failed');
    return { externalPostId: String(uploadBody.id) };
  },
};
