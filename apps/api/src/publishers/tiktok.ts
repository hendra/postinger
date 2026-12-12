import { PublisherError, type PublishInput, type PublishResult, type SocialPublisher } from './types';
import { readJson } from './http';
import { resolvePlatformCaption } from '@postinger/shared';
import { formatProviderDiagnostic, normalizeTikTokError } from '@postinger/observability';

function tiktokError(body: unknown, status: number, operation: string, fallback: string): PublisherError {
  const normalized = normalizeTikTokError(body, status);
  return new PublisherError(
    formatProviderDiagnostic({
      platform: 'tiktok',
      operation,
      httpStatus: normalized.httpStatus,
      code: normalized.providerErrorCode,
      traceId: normalized.providerTraceId,
      category: normalized.category,
      message: normalized.message || fallback,
    }),
    {
      retryable: normalized.retryable,
      status: normalized.httpStatus,
      code: normalized.providerErrorCode ?? String(status),
      providerCode: normalized.providerErrorCode,
      providerTraceId: normalized.providerTraceId,
      errorCategory: normalized.category,
    }
  );
}

export const tiktokPublisher: SocialPublisher = {
  async publish(input: PublishInput): Promise<PublishResult> {
    if (!input.media) throw new PublisherError('Media required', { retryable: false, errorCategory: 'validation' });
    if (!input.media.contentType.startsWith('video/')) {
      throw new PublisherError('TikTok requires a video file', { retryable: false, code: 'tiktok_video_required', errorCategory: 'validation' });
    }
    const opts = (input.options ?? {}) as any;
    const caption = resolvePlatformCaption(input.caption, opts);
    const postInfo: Record<string, unknown> = {
      title: caption.slice(0, 2200),
      privacy_level: opts.privacyLevel ?? opts.privacy_level,
      disable_comment: Boolean(opts.disableComment ?? opts.disable_comment),
      disable_duet: Boolean(opts.disableDuet ?? opts.disable_duet),
      disable_stitch: Boolean(opts.disableStitch ?? opts.disable_stitch),
    };
    const commercial = opts.commercialContent;
    if (commercial === 'your_brand' || commercial === 'both') postInfo.brand_organic_toggle = true;
    if (commercial === 'branded_content' || commercial === 'both') postInfo.brand_content_toggle = true;

    const initRes = await fetch('https://open.tiktokapis.com/v2/post/publish/video/init/', {
      method: 'POST',
      headers: { Authorization: `Bearer ${input.accessToken}`, 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({
        post_info: postInfo,
        source_info: { source: 'PULL_FROM_URL', video_url: input.media.url },
      }),
    });
    const initBody = await readJson(initRes);
    if (!initRes.ok || initBody?.error?.code !== 'ok') {
      throw tiktokError(initBody, initRes.status, 'tiktok.publish.init', 'TikTok init failed');
    }

    const publishId = initBody?.data?.publish_id;
    for (let i = 0; i < 24; i++) {
      await new Promise((r) => setTimeout(r, 5000));
      const stRes = await fetch('https://open.tiktokapis.com/v2/post/publish/status/fetch/', {
        method: 'POST',
        headers: { Authorization: `Bearer ${input.accessToken}`, 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify({ publish_id: publishId }),
      });
      const stBody = await readJson(stRes);
      if (stRes.ok && stBody?.data?.status === 'PUBLISH_COMPLETE') {
        return { externalPostId: String(stBody.data.publicaly_available_post_id?.[0] ?? publishId) };
      }
      if (stBody?.data?.status === 'FAILED') {
        const failReason = stBody?.data?.fail_reason;
        throw new PublisherError(
          formatProviderDiagnostic({
            platform: 'tiktok',
            operation: 'tiktok.publish.status',
            httpStatus: stRes.status,
            code: String(failReason ?? 'failed'),
            category: 'provider_unavailable',
            message: typeof failReason === 'string' ? `TikTok publish failed: ${failReason}` : 'TikTok publish failed',
          }),
          { retryable: false, status: 400, code: String(failReason ?? 'failed'), providerCode: String(failReason ?? 'failed'), errorCategory: 'provider_unavailable' }
        );
      }
    }
    throw new PublisherError('TikTok publish timeout', { retryable: true, errorCategory: 'timeout' });
  },
};
