import { PublisherError, type PublishInput, type PublishResult, type SocialPublisher } from './types';
import { readJson } from './http';
import { resolvePlatformCaption } from '@postinger/shared';

const API = 'https://api.pinterest.com/v5';
const POLL_INTERVAL_MS = 2000;
const MAX_POLLS = 30;

function isVideo(contentType: string | undefined): boolean {
  return typeof contentType === 'string' && contentType.startsWith('video/');
}

function isImage(contentType: string | undefined): boolean {
  return typeof contentType === 'string' && contentType.startsWith('image/');
}

function classifyPinterestError(status: number, body: any): PublisherError {
  const code = body?.code ?? body?.error?.code;
  const message = String(body?.message ?? body?.error?.message ?? 'Pinterest publish failed');
  if (status === 401 || status === 403) {
    return new PublisherError(message, { retryable: false, status, code: code != null ? String(code) : undefined });
  }
  if (status === 429) {
    return new PublisherError(message, { retryable: true, status, code: code != null ? String(code) : undefined });
  }
  if (status >= 500) {
    return new PublisherError(message, { retryable: true, status, code: code != null ? String(code) : undefined });
  }
  // 4xx validation/permission - not retryable
  if (status >= 400) {
    return new PublisherError(message, { retryable: false, status, code: code != null ? String(code) : undefined });
  }
  return new PublisherError(message, { retryable: true, status, code: code != null ? String(code) : undefined });
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function getBoardId(options: Record<string, unknown>): string {
  const id = options.boardId;
  if (typeof id === 'string' && id.trim()) return id.trim();
  throw new PublisherError('Missing Pinterest board id', { retryable: false, code: 'missing_board' });
}

function getLink(options: Record<string, unknown>): string {
  const link = options.link;
  if (typeof link === 'string' && link.trim()) return link.trim();
  throw new PublisherError('Missing Pinterest destination link', { retryable: false, code: 'missing_link' });
}

async function createImagePin(input: PublishInput): Promise<string> {
  const boardId = getBoardId(input.options);
  const link = getLink(input.options);
  const opts = (input.options ?? {}) as any;
  const description = resolvePlatformCaption(input.caption, opts);
  const body: Record<string, unknown> = {
    board_id: boardId,
    media_source: { source_type: 'image_url', url: input.media!.url },
    description,
    link,
    ...(typeof opts.title === 'string' && opts.title.trim() ? { title: opts.title.trim() } : {}),
  };
  if (typeof opts.altText === 'string' && opts.altText.trim()) body.alt_text = opts.altText.trim();
  const res = await fetch(`${API}/pins`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${input.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await readJson(res);
  if (!res.ok) throw classifyPinterestError(res.status, json);
  const id = json?.id;
  if (typeof id !== 'string' || !id) {
    throw new PublisherError('Pinterest pin response missing id', { retryable: true, status: res.status, code: 'invalid_response' });
  }
  return id;
}

async function registerVideoMedia(accessToken: string): Promise<{ mediaId: string; uploadUrl: string; uploadParameters: Record<string, string> }> {
  const res = await fetch(`${API}/media`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ media_type: 'video' }),
  });
  const json = await readJson(res);
  if (!res.ok) throw classifyPinterestError(res.status, json);
  const mediaId = json?.media_id;
  const uploadUrl = json?.upload_url;
  const uploadParameters = json?.upload_parameters;
  if (typeof mediaId !== 'string' || !mediaId || typeof uploadUrl !== 'string' || !uploadUrl || typeof uploadParameters !== 'object' || uploadParameters === null) {
    throw new PublisherError('Pinterest media registration response invalid', { retryable: true, status: res.status, code: 'invalid_response' });
  }
  const params: Record<string, string> = {};
  for (const [k, v] of Object.entries(uploadParameters as Record<string, unknown>)) {
    if (typeof v === 'string') params[k] = v;
  }
  return { mediaId, uploadUrl, uploadParameters: params };
}

async function uploadVideoToPinterest(uploadUrl: string, uploadParameters: Record<string, string>, mediaUrl: string): Promise<void> {
  // Fetch the source video (public Tigris URL). Then upload as multipart/form-data.
  const source = await fetch(mediaUrl);
  if (!source.ok) {
    throw new PublisherError('Failed to fetch source video for Pinterest upload', { retryable: true, status: source.status, code: 'media_fetch_failed' });
  }
  const blob = await source.blob();
  const form = new FormData();
  for (const [k, v] of Object.entries(uploadParameters)) {
    form.append(k, v);
  }
  // Pinterest expects the file field last.
  form.append('file', blob, 'video.mp4');
  const res = await fetch(uploadUrl, { method: 'POST', body: form });
  if (!res.ok) {
    const json = await readJson(res);
    throw classifyPinterestError(res.status, json);
  }
}

async function waitForPinterestMedia(mediaId: string, accessToken: string): Promise<void> {
  for (let i = 0; i < MAX_POLLS; i++) {
    const res = await fetch(`${API}/media/${encodeURIComponent(mediaId)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const json = await readJson(res);
    if (!res.ok) throw classifyPinterestError(res.status, json);
    const status = String(json?.status ?? '');
    if (status === 'succeeded') return;
    if (status === 'failed') {
      throw new PublisherError('Pinterest video processing failed', { retryable: false, status: res.status, code: 'media_failed' });
    }
    await sleep(POLL_INTERVAL_MS);
  }
  throw new PublisherError('Pinterest video processing timed out', { retryable: true, code: 'media_timeout' });
}

async function createVideoPin(input: PublishInput, mediaId: string): Promise<string> {
  const boardId = getBoardId(input.options);
  const link = getLink(input.options);
  const opts = (input.options ?? {}) as any;
  const description = resolvePlatformCaption(input.caption, opts);
  const body: Record<string, unknown> = {
    board_id: boardId,
    media_source: { source_type: 'video_id', media_id: mediaId },
    description,
    link,
    ...(typeof opts.title === 'string' && opts.title.trim() ? { title: opts.title.trim() } : {}),
  };
  if (typeof opts.altText === 'string' && opts.altText.trim()) body.alt_text = opts.altText.trim();
  const res = await fetch(`${API}/pins`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${input.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await readJson(res);
  if (!res.ok) throw classifyPinterestError(res.status, json);
  const id = json?.id;
  if (typeof id !== 'string' || !id) {
    throw new PublisherError('Pinterest pin response missing id', { retryable: true, status: res.status, code: 'invalid_response' });
  }
  return id;
}

async function createCarouselPin(
  input: PublishInput,
  items: NonNullable<PublishInput['mediaItems']>,
): Promise<string> {
  if (items.length < 2 || items.length > 5) {
    throw new PublisherError('Pinterest carousel requires 2 to 5 images', { retryable: false, code: 'invalid_carousel_count' });
  }
  if (items.some((item) => !isImage(item.contentType))) {
    throw new PublisherError('Pinterest carousel supports images only', { retryable: false, code: 'unsupported_media' });
  }
  const boardId = getBoardId(input.options);
  const link = getLink(input.options);
  const opts = (input.options ?? {}) as any;
  const description = resolvePlatformCaption(input.caption, opts);
  const body: Record<string, unknown> = {
    board_id: boardId,
    media_source: {
      source_type: 'multiple_image_urls',
      items: items.map((m) => ({ url: m.url })),
    },
    description,
    link,
    ...(typeof opts.title === 'string' && opts.title.trim() ? { title: opts.title.trim() } : {}),
  };
  if (typeof opts.altText === 'string' && opts.altText.trim()) body.alt_text = opts.altText.trim();
  const res = await fetch(`${API}/pins`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${input.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await readJson(res);
  if (!res.ok) throw classifyPinterestError(res.status, json);
  const id = json?.id;
  if (typeof id !== 'string' || !id) {
    throw new PublisherError('Pinterest pin response missing id', { retryable: true, status: res.status, code: 'invalid_response' });
  }
  return id;
}

export const pinterestPublisher: SocialPublisher = {
  async publish(input: PublishInput): Promise<PublishResult> {
    const items = input.mediaItems && input.mediaItems.length > 0
      ? input.mediaItems
      : input.media
        ? [input.media]
        : [];
    if (items.length === 0) {
      throw new PublisherError('Pinterest requires media', { retryable: false, code: 'missing_media' });
    }
    if (items.length > 1) {
      const externalPostId = await createCarouselPin(input, items);
      return { externalPostId };
    }
    const single = items[0]!;
    if (isImage(single.contentType)) {
      const externalPostId = await createImagePin({ ...input, media: single });
      return { externalPostId };
    }
    if (isVideo(single.contentType)) {
      const { mediaId, uploadUrl, uploadParameters } = await registerVideoMedia(input.accessToken);
      await uploadVideoToPinterest(uploadUrl, uploadParameters, single.url);
      await waitForPinterestMedia(mediaId, input.accessToken);
      const externalPostId = await createVideoPin(input, mediaId);
      return { externalPostId };
    }
    throw new PublisherError('Unsupported Pinterest media type', { retryable: false, code: 'unsupported_media' });
  },
};
