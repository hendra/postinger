import { PublisherError, type PublishInput, type PublishResult, type SocialPublisher } from './types';
import { readJson } from './http';
import { resolvePlatformCaption } from '@jadwaloka/shared';
import { META_GRAPH_API } from '../lib/oauth';
import { formatProviderDiagnostic, normalizeMetaError } from '@jadwaloka/observability';

const GRAPH = META_GRAPH_API;

function igError(body: unknown, status: number, operation: string, fallback: string): PublisherError {
  const normalized = normalizeMetaError(body, status);
  return new PublisherError(
    formatProviderDiagnostic({
      platform: 'instagram',
      operation,
      httpStatus: normalized.httpStatus,
      code: normalized.providerErrorCode,
      subcode: normalized.providerErrorSubcode,
      type: normalized.providerErrorType,
      traceId: normalized.providerTraceId,
      category: normalized.category,
      message: normalized.message || fallback,
    }),
    {
      retryable: normalized.retryable,
      status: normalized.httpStatus,
      code: normalized.providerErrorCode ?? String(status),
      providerCode: normalized.providerErrorCode,
      providerSubcode: normalized.providerErrorSubcode,
      providerType: normalized.providerErrorType,
      providerTraceId: normalized.providerTraceId,
      errorCategory: normalized.category,
    }
  );
}

async function pollContainer(containerId: string, token: string): Promise<void> {
  for (let i = 0; i < 24; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    const res = await fetch(`${GRAPH}/${containerId}?fields=status_code,status&access_token=${encodeURIComponent(token)}`);
    const body = await readJson(res);
    if (!res.ok) throw igError(body, res.status, 'instagram.container.status', 'IG status check failed');
    if (body.status_code === 'FINISHED') return;
    if (body.status_code === 'ERROR') {
      const statusText = typeof body.status === 'string' ? body.status : 'IG container error';
      throw new PublisherError(statusText, { retryable: false, status: 400, code: String(body.status_code ?? 'container_error'), errorCategory: 'media_processing' });
    }
  }
  throw new PublisherError('IG container timeout', { retryable: true, errorCategory: 'timeout' });
}

async function createIgMediaContainer(
  platformAccountId: string,
  params: URLSearchParams,
): Promise<string> {
  const createRes = await fetch(`${GRAPH}/${platformAccountId}/media`, { method: 'POST', body: params });
  const createBody = await readJson(createRes);
  if (!createRes.ok) throw igError(createBody, createRes.status, 'instagram.media.create', 'IG create failed');
  return String(createBody.id);
}

async function publishIgContainer(
  platformAccountId: string,
  containerId: string,
  accessToken: string,
): Promise<string> {
  const pubRes = await fetch(`${GRAPH}/${platformAccountId}/media_publish`, {
    method: 'POST',
    body: new URLSearchParams({ creation_id: containerId, access_token: accessToken }),
  });
  const pubBody = await readJson(pubRes);
  if (!pubRes.ok) throw igError(pubBody, pubRes.status, 'instagram.media.publish', 'IG publish failed');
  return String(pubBody.id);
}

export const instagramPublisher: SocialPublisher = {
  async publish(input: PublishInput): Promise<PublishResult> {
    const items = input.mediaItems && input.mediaItems.length > 0
      ? input.mediaItems
      : input.media
        ? [input.media]
        : [];
    if (items.length === 0) throw new PublisherError('Media required', { retryable: false, errorCategory: 'validation' });

    const caption = resolvePlatformCaption(input.caption, input.options as any);
    const altText = typeof (input.options as any)?.altText === 'string' ? (input.options as any).altText.trim() : '';
    const mode = (input.options as any)?.mode as string | undefined;

    if (mode === 'story') {
      if (items.length !== 1) {
        throw new PublisherError('IG Story requires exactly one item', { retryable: false, errorCategory: 'validation' });
      }
      const single = items[0]!;
      const isVideo = single.contentType.startsWith('video/');
      const storyParams = new URLSearchParams({ access_token: input.accessToken, media_type: 'STORIES' });
      if (isVideo) storyParams.set('video_url', single.url);
      else storyParams.set('image_url', single.url);
      if (caption) storyParams.set('caption', caption);
      const storyContainer = await createIgMediaContainer(input.platformAccountId, storyParams);
      if (isVideo) await pollContainer(storyContainer, input.accessToken);
      const storyId = await publishIgContainer(input.platformAccountId, storyContainer, input.accessToken);
      return { externalPostId: storyId };
    }

    if (items.length > 1) {
      if (items.length < 2 || items.length > 10) {
        throw new PublisherError('IG carousel requires 2 to 10 items', { retryable: false, errorCategory: 'validation' });
      }
      const childIds: string[] = [];
      for (const item of items) {
        const isVideo = item.contentType.startsWith('video/');
        const childParams = new URLSearchParams({
          access_token: input.accessToken,
          is_carousel_item: 'true',
        });
        if (isVideo) {
          childParams.set('media_type', 'VIDEO');
          childParams.set('video_url', item.url);
        } else {
          childParams.set('image_url', item.url);
          if (altText) childParams.set('alt_text', altText);
        }
        const childId = await createIgMediaContainer(input.platformAccountId, childParams);
        if (isVideo) await pollContainer(childId, input.accessToken);
        childIds.push(childId);
      }

      const parentParams = new URLSearchParams({
        access_token: input.accessToken,
        media_type: 'CAROUSEL',
        children: childIds.join(','),
        caption,
      });
      const parentId = await createIgMediaContainer(input.platformAccountId, parentParams);
      const externalPostId = await publishIgContainer(input.platformAccountId, parentId, input.accessToken);
      return { externalPostId };
    }

    const single = items[0]!;
    const isVideo = single.contentType.startsWith('video/');
    const params = new URLSearchParams({ access_token: input.accessToken, caption });
    if (isVideo) { params.set('media_type', 'REELS'); params.set('video_url', single.url); }
    else { params.set('image_url', single.url); }
    if (!isVideo && altText) params.set('alt_text', altText);

    const containerId = await createIgMediaContainer(input.platformAccountId, params);
    if (isVideo) await pollContainer(containerId, input.accessToken);

    const externalPostId = await publishIgContainer(input.platformAccountId, containerId, input.accessToken);
    return { externalPostId };
  },
};
