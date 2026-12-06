import { PublisherError, type PublishInput, type PublishResult, type SocialPublisher } from './types';
import { readJson } from './http';
import { resolvePlatformCaption } from '@postinger/shared';

const GRAPH = 'https://graph.facebook.com/v21.0';

async function pollContainer(containerId: string, token: string): Promise<void> {
  for (let i = 0; i < 24; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    const res = await fetch(`${GRAPH}/${containerId}?fields=status_code,status&access_token=${encodeURIComponent(token)}`);
    const body = await readJson(res);
    if (!res.ok) throw new PublisherError('IG status check failed', { retryable: res.status >= 500 || res.status === 429, status: res.status });
    if (body.status_code === 'FINISHED') return;
    if (body.status_code === 'ERROR') throw new PublisherError('IG container error', { retryable: false, status: 400, code: String(body.status) });
  }
  throw new PublisherError('IG container timeout', { retryable: true });
}

export const instagramPublisher: SocialPublisher = {
  async publish(input: PublishInput): Promise<PublishResult> {
    if (!input.media) throw new PublisherError('Media required', { retryable: false });
    const isVideo = input.media.contentType.startsWith('video/');
    const caption = resolvePlatformCaption(input.caption, input.options as any);
    const params = new URLSearchParams({ access_token: input.accessToken, caption });
    if (isVideo) { params.set('media_type', 'REELS'); params.set('video_url', input.media.url); }
    else { params.set('image_url', input.media.url); }
    const altText = typeof (input.options as any)?.altText === 'string' ? (input.options as any).altText.trim() : '';
    if (!isVideo && altText) params.set('alt_text', altText);

    const createRes = await fetch(`${GRAPH}/${input.platformAccountId}/media`, { method: 'POST', body: params });
    const createBody = await readJson(createRes);
    if (!createRes.ok) {
      const code = createBody?.error?.code;
      const retryable = [4,17,32,613].includes(Number(code)) || createRes.status >= 500 || createRes.status === 429;
      throw new PublisherError('IG create failed', { retryable, status: createRes.status, code: String(code ?? '') });
    }

    const containerId = String(createBody.id);
    if (isVideo) await pollContainer(containerId, input.accessToken);

    const pubRes = await fetch(`${GRAPH}/${input.platformAccountId}/media_publish`, {
      method: 'POST', body: new URLSearchParams({ creation_id: containerId, access_token: input.accessToken }),
    });
    const pubBody = await readJson(pubRes);
    if (!pubRes.ok) {
      const code = pubBody?.error?.code;
      const retryable = [4,17,32,613].includes(Number(code)) || pubRes.status >= 500 || pubRes.status === 429;
      throw new PublisherError('IG publish failed', { retryable, status: pubRes.status, code: String(code ?? '') });
    }
    return { externalPostId: String(pubBody.id) };
  },
};
