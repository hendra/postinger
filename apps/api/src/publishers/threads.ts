import { PublisherError, type PublishInput, type PublishResult, type SocialPublisher } from './types';
import { readJson } from './http';
import { resolvePlatformCaption } from '@jadwaloka/shared';
import { formatProviderDiagnostic, normalizeThreadsError } from '@jadwaloka/observability';

const GRAPH = 'https://graph.threads.net/v1.0';
const POLL_INTERVAL_MS = 2000;
const MAX_POLLS = 30; // ~60s max

function isVideo(contentType: string | undefined): boolean {
  return typeof contentType === 'string' && contentType.startsWith('video/');
}

function isImage(contentType: string | undefined): boolean {
  return typeof contentType === 'string' && contentType.startsWith('image/');
}

function classifyThreadsError(status: number, body: any): PublisherError {
  const normalized = normalizeThreadsError(body, status);
  const err = body?.error ?? {};
  const code = err.code ?? body?.error_code;
  const subcode = err.error_subcode;
  const retryable =
    normalized.retryable ||
    Number(code) === 1 ||
    Number(code) === 2 ||
    Number(subcode) === 2207027;
  const message = formatProviderDiagnostic({
    platform: 'threads',
    operation: 'threads.publish',
    httpStatus: normalized.httpStatus,
    code: normalized.providerErrorCode,
    subcode: normalized.providerErrorSubcode,
    type: normalized.providerErrorType,
    traceId: normalized.providerTraceId,
    category: normalized.category,
    message: normalized.message || 'Threads publish failed',
  });
  return new PublisherError(message, {
    retryable,
    status,
    code: normalized.providerErrorCode ?? (code != null ? String(code) : undefined),
    providerCode: normalized.providerErrorCode,
    providerSubcode: normalized.providerErrorSubcode,
    providerType: normalized.providerErrorType,
    providerTraceId: normalized.providerTraceId,
    errorCategory: normalized.category,
  });
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function createContainer(input: PublishInput): Promise<string> {
  const params = new URLSearchParams();
  params.set('access_token', input.accessToken);
  const opts = (input.options ?? {}) as any;
  const caption = resolvePlatformCaption(input.caption, opts);
  if (!input.media) {
    params.set('media_type', 'TEXT');
    params.set('text', caption);
  } else if (isImage(input.media.contentType)) {
    params.set('media_type', 'IMAGE');
    params.set('image_url', input.media.url);
    params.set('text', caption);
    if (typeof opts.altText === 'string' && opts.altText.trim()) params.set('alt_text', opts.altText.trim());
  } else if (isVideo(input.media.contentType)) {
    params.set('media_type', 'VIDEO');
    params.set('video_url', input.media.url);
    params.set('text', caption);
    if (typeof opts.altText === 'string' && opts.altText.trim()) params.set('alt_text', opts.altText.trim());
  } else {
    throw new PublisherError('Unsupported Threads media type', { retryable: false, code: 'unsupported_media' });
  }
  if (typeof opts.replyControl === 'string' && opts.replyControl) params.set('reply_control', opts.replyControl);
  if (typeof opts.altText === 'string' && opts.altText.trim()) params.set('alt_text', opts.altText.trim());
  if (typeof opts.topicTag === 'string' && opts.topicTag.trim()) params.set('topic_tag', opts.topicTag.trim());

  const res = await fetch(`${GRAPH}/${encodeURIComponent(input.platformAccountId)}/threads`, {
    method: 'POST',
    body: params,
  });
  const body = await readJson(res);
  if (!res.ok) throw classifyThreadsError(res.status, body);
  const id = body?.id;
  if (typeof id !== 'string' || !id) {
    throw new PublisherError('Threads container response missing id', { retryable: true, status: res.status, code: 'invalid_response' });
  }
  return id;
}

async function waitForContainer(containerId: string, accessToken: string): Promise<void> {
  for (let i = 0; i < MAX_POLLS; i++) {
    const url = `${GRAPH}/${encodeURIComponent(containerId)}?fields=status,error_message&access_token=${encodeURIComponent(accessToken)}`;
    const res = await fetch(url);
    const body = await readJson(res);
    if (!res.ok) throw classifyThreadsError(res.status, body);
    const status = String(body?.status ?? '');
    if (status === 'FINISHED') return;
    if (status === 'ERROR') {
      const msg = typeof body?.error_message === 'string' && body.error_message ? body.error_message : 'Threads media processing failed';
      throw new PublisherError(msg, { retryable: false, status: res.status, code: 'container_error' });
    }
    // IN_PROGRESS or unknown - wait
    await sleep(POLL_INTERVAL_MS);
  }
  throw new PublisherError('Threads media processing timed out', { retryable: true, code: 'container_timeout' });
}

async function publishContainer(userId: string, creationId: string, accessToken: string): Promise<string> {
  const params = new URLSearchParams();
  params.set('creation_id', creationId);
  params.set('access_token', accessToken);
  const res = await fetch(`${GRAPH}/${encodeURIComponent(userId)}/threads_publish`, { method: 'POST', body: params });
  const body = await readJson(res);
  if (!res.ok) throw classifyThreadsError(res.status, body);
  const id = body?.id;
  if (typeof id !== 'string' || !id) {
    throw new PublisherError('Threads publish response missing id', { retryable: true, status: res.status, code: 'invalid_response' });
  }
  return id;
}

export const threadsPublisher: SocialPublisher = {
  async publish(input: PublishInput): Promise<PublishResult> {
    if (!input.platformAccountId) {
      throw new PublisherError('Missing Threads account id', { retryable: false, code: 'invalid_account' });
    }
    const containerId = await createContainer(input);
    // Threads recommends polling for video; safe for image/text too.
    if (input.media) {
      await waitForContainer(containerId, input.accessToken);
    }
    const externalPostId = await publishContainer(input.platformAccountId, containerId, input.accessToken);
    return { externalPostId };
  },
};
