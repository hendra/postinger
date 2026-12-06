import { PublisherError, type PublishInput, type PublishResult, type SocialPublisher } from './types';
import { readJson } from './http';
import { resolvePlatformCaption } from '@postinger/shared';

export const tiktokPublisher: SocialPublisher = {
  async publish(input: PublishInput): Promise<PublishResult> {
    if (!input.media) throw new PublisherError('Media required', { retryable: false });
    if (!input.media.contentType.startsWith('video/')) {
      throw new PublisherError('TikTok requires a video file', { retryable: false, code: 'tiktok_video_required' });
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
      const code = initBody?.error?.code ?? initBody?.data?.error_code;
      const retryable = ['rate_limit_exceeded', 'internal_error'].includes(String(code)) || initRes.status >= 500 || initRes.status === 429;
      throw new PublisherError('TikTok init failed', { retryable, status: initRes.status, code: String(code ?? '') });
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
        throw new PublisherError('TikTok publish failed', { retryable: false, status: 400, code: String(stBody?.data?.fail_reason ?? 'failed') });
      }
    }
    throw new PublisherError('TikTok publish timeout', { retryable: true });
  },
};
