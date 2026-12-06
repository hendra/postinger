import { PublisherError, type PublishInput, type PublishResult, type SocialPublisher } from './types';
import { readJson } from './http';
import { resolvePlatformCaption } from '@postinger/shared';

const GRAPH = 'https://graph.facebook.com/v21.0';

export const facebookPublisher: SocialPublisher = {
  async publish(input: PublishInput): Promise<PublishResult> {
    let endpoint = `${GRAPH}/${input.platformAccountId}/feed`;
    const params = new URLSearchParams({ access_token: input.accessToken });
    const caption = resolvePlatformCaption(input.caption, input.options as any);

    if (!input.media) {
      params.set('message', caption);
    } else if (input.media.contentType.startsWith('image/')) {
      endpoint = `${GRAPH}/${input.platformAccountId}/photos`;
      params.set('url', input.media.url);
      params.set('message', caption);
    } else {
      endpoint = `${GRAPH}/${input.platformAccountId}/videos`;
      params.set('file_url', input.media.url);
      params.set('description', caption);
    }

    const res = await fetch(endpoint, { method: 'POST', body: params });
    const body = await readJson(res);
    if (!res.ok) {
      const code = body?.error?.code;
      const retryable = [4,17,32,613].includes(Number(code)) || res.status >= 500 || res.status === 429;
      throw new PublisherError('Facebook publish failed', { retryable, status: res.status, code: String(code ?? '') });
    }
    return { externalPostId: String(body.id ?? body.post_id) };
  },
};
