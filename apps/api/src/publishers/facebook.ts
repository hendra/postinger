import { PublisherError, type PublishInput, type PublishResult, type SocialPublisher } from './types';
import { readJson } from './http';
import { resolvePlatformCaption } from '@postinger/shared';
import { META_GRAPH_API } from '../lib/oauth';

const GRAPH = META_GRAPH_API;

function isRetryableStatus(status: number): boolean {
  return status >= 500 || status === 429;
}

async function postGraph(endpoint: string, params: URLSearchParams): Promise<any> {
  const res = await fetch(endpoint, { method: 'POST', body: params });
  const body = await readJson(res);
  if (!res.ok) {
    const code = body?.error?.code;
    const retryable = [4, 17, 32, 613].includes(Number(code)) || isRetryableStatus(res.status);
    throw new PublisherError('Facebook publish failed', {
      retryable,
      status: res.status,
      code: String(code ?? ''),
    });
  }
  return body;
}

/**
 * Uploads a remote video through Meta's resumable upload flow used by Reels and
 * video Stories. The product stores media in object storage, so the bytes are
 * streamed from their presigned URL into the provider upload session.
 */
async function uploadVideoFromUrl(
  pageId: string,
  accessToken: string,
  mediaUrl: string,
  sizeBytes: number,
  kind: 'reels' | 'stories'
): Promise<{ videoId: string; endpoint: string }> {
  const endpoint = kind === 'reels'
    ? `${GRAPH}/${pageId}/video_reels`
    : `${GRAPH}/${pageId}/video_stories`;

  const start = await postGraph(endpoint, new URLSearchParams({
    upload_phase: 'start',
    access_token: accessToken,
  }));
  const videoId = String(start.video_id ?? start.id ?? '');
  const uploadUrl = String(start.upload_url ?? '');
  if (!videoId || !uploadUrl) {
    throw new PublisherError('Facebook video upload session missing', { retryable: true, status: 502 });
  }

  const mediaRes = await fetch(mediaUrl);
  if (!mediaRes.ok) {
    throw new PublisherError('Facebook media download failed', { retryable: true, status: 502 });
  }
  const bytes = await mediaRes.arrayBuffer();

  const uploadRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      Authorization: `OAuth ${accessToken}`,
      offset: '0',
      file_size: String(sizeBytes || bytes.byteLength),
    },
    body: bytes,
  });
  if (!uploadRes.ok) {
    throw new PublisherError('Facebook video upload failed', {
      retryable: isRetryableStatus(uploadRes.status),
      status: uploadRes.status,
    });
  }

  return { videoId, endpoint };
}

export const facebookPublisher: SocialPublisher = {
  async publish(input: PublishInput): Promise<PublishResult> {
    const caption = resolvePlatformCaption(input.caption, input.options as any);
    const mode = (input.options as any)?.mode as string | undefined;

    if (mode === 'story') {
      if (!input.media) {
        throw new PublisherError('Facebook Story requires one media item', { retryable: false });
      }
      if (input.media.contentType.startsWith('image/')) {
        // Photo Stories: upload an unpublished photo, then publish it as a story.
        const photo = await postGraph(`${GRAPH}/${input.platformAccountId}/photos`, new URLSearchParams({
          access_token: input.accessToken,
          url: input.media.url,
          published: 'false',
        }));
        const photoId = String(photo.id ?? '');
        if (!photoId) throw new PublisherError('Facebook photo upload failed', { retryable: true, status: 502 });
        const story = await postGraph(`${GRAPH}/${photoId}/photo_stories`, new URLSearchParams({
          access_token: input.accessToken,
        }));
        return { externalPostId: String(story.post_id ?? story.id ?? photoId) };
      }

      const session = await uploadVideoFromUrl(
        input.platformAccountId,
        input.accessToken,
        input.media.url,
        input.media.sizeBytes,
        'stories'
      );
      const finish = await postGraph(session.endpoint, new URLSearchParams({
        upload_phase: 'finish',
        video_id: session.videoId,
        video_state: 'PUBLISHED',
        description: caption,
        access_token: input.accessToken,
      }));
      return { externalPostId: String(finish.post_id ?? finish.id ?? session.videoId) };
    }

    if (mode === 'reel') {
      if (!input.media || !input.media.contentType.startsWith('video/')) {
        throw new PublisherError('Facebook Reel requires one video', { retryable: false });
      }
      const session = await uploadVideoFromUrl(
        input.platformAccountId,
        input.accessToken,
        input.media.url,
        input.media.sizeBytes,
        'reels'
      );
      const finish = await postGraph(session.endpoint, new URLSearchParams({
        upload_phase: 'finish',
        video_id: session.videoId,
        video_state: 'PUBLISHED',
        description: caption,
        access_token: input.accessToken,
      }));
      return { externalPostId: String(finish.post_id ?? finish.id ?? session.videoId) };
    }

    // Standard post: text, link, single image, single video, or image carousel.
    const items = input.mediaItems && input.mediaItems.length > 0
      ? input.mediaItems
      : input.media
        ? [input.media]
        : [];

    if (items.length > 1) {
      const photoIds: string[] = [];
      for (const item of items) {
        if (!item.contentType.startsWith('image/')) {
          throw new PublisherError('Facebook carousel only supports images', { retryable: false });
        }
        const photo = await postGraph(`${GRAPH}/${input.platformAccountId}/photos`, new URLSearchParams({
          access_token: input.accessToken,
          url: item.url,
          published: 'false',
        }));
        const photoId = String(photo.id ?? '');
        if (!photoId) throw new PublisherError('Facebook photo upload failed', { retryable: true, status: 502 });
        photoIds.push(photoId);
      }
      const body = await postGraph(`${GRAPH}/${input.platformAccountId}/feed`, new URLSearchParams({
        access_token: input.accessToken,
        message: caption,
        attached_media: photoIds.map((id) => JSON.stringify({ media_fbid: id })).join(','),
      }));
      return { externalPostId: String(body.id ?? body.post_id) };
    }

    const single = items[0] ?? null;
    if (!single) {
      const body = await postGraph(`${GRAPH}/${input.platformAccountId}/feed`, new URLSearchParams({
        access_token: input.accessToken,
        message: caption,
      }));
      return { externalPostId: String(body.id ?? body.post_id) };
    }

    if (single.contentType.startsWith('image/')) {
      const body = await postGraph(`${GRAPH}/${input.platformAccountId}/photos`, new URLSearchParams({
        access_token: input.accessToken,
        url: single.url,
        message: caption,
      }));
      return { externalPostId: String(body.id ?? body.post_id) };
    }

    const body = await postGraph(`${GRAPH}/${input.platformAccountId}/videos`, new URLSearchParams({
      access_token: input.accessToken,
      file_url: single.url,
      description: caption,
    }));
    return { externalPostId: String(body.id ?? body.post_id) };
  },
};
