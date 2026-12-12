import { AwsClient } from 'aws4fetch';

export interface TigrisConfig {
  endpoint?: string;
  region?: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

export interface PresignPutParams extends TigrisConfig {
  objectKey: string;
  contentType: string;
  expiresIn?: number;
}

export interface DeleteObjectParams extends TigrisConfig {
  objectKey: string;
}

function createTigrisClient(config: TigrisConfig): AwsClient {
  return new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    service: 's3',
    region: config.region ?? 'auto',
  });
}

function buildObjectUrl(config: TigrisConfig, objectKey: string): string {
  const base = (config.endpoint ?? 'https://fly.storage.tigris.dev').replace(/\/$/, '');
  const cleanKey = objectKey.replace(/^\/+/, '');
  return `${base}/${config.bucket}/${cleanKey}`;
}

/**
 * Generates a short-lived S3 presigned PUT URL for direct browser-to-Tigris uploads.
 */
export async function createPresignedPutUrl(params: PresignPutParams): Promise<string> {
  const expiresIn = params.expiresIn ?? 300;
  const client = createTigrisClient(params);
  const url = `${buildObjectUrl(params, params.objectKey)}?X-Amz-Expires=${expiresIn}`;

  const signed = await client.sign(
    new Request(url, {
      method: 'PUT',
      headers: {
        'Content-Type': params.contentType,
      },
    }),
    { aws: { signQuery: true } }
  );

  return signed.url;
}

/**
 * Deletes an object from Tigris S3 storage (idempotent on 404).
 */
export async function deleteTigrisObject(params: DeleteObjectParams): Promise<void> {
  const client = createTigrisClient(params);
  const res = await client.fetch(buildObjectUrl(params, params.objectKey), {
    method: 'DELETE',
  });

  if (!res.ok && res.status !== 404) {
    throw new Error(`Tigris DELETE failed with status ${res.status}`);
  }
}

/**
 * Object existence/metadata returned by {@link headTigrisObject} when
 * `withMetadata` is requested.
 */
export interface TigrisObjectMetadata {
  exists: boolean;
  contentLength: number | null;
  contentType: string | null;
  etag: string | null;
}

export async function headTigrisObject(
  params: DeleteObjectParams,
  options?: { withMetadata?: boolean }
): Promise<boolean | TigrisObjectMetadata> {
  const withMetadata = options?.withMetadata === true;
  const notFound = () => (withMetadata ? { exists: false, contentLength: null, contentType: null, etag: null } : false);
  const found = (contentLength: number | null, contentType: string | null, etag: string | null) =>
    withMetadata ? { exists: true, contentLength, contentType, etag } : true;

  const client = createTigrisClient(params);
  const url = buildObjectUrl(params, params.objectKey);
  const res = await client.fetch(url, { method: 'HEAD' });
  if (res.status === 404) return notFound();
  // Some Tigris credentials/bucket policies reject HEAD while allowing object
  // reads. Probe a single byte with a signed GET before reporting failure.
  if (res.status === 403 || res.status === 405 || res.status === 501) {
    const probe = await client.fetch(url, {
      method: 'GET',
      headers: { Range: 'bytes=0-0' },
    });
    if (probe.body) await probe.body.cancel().catch(() => undefined);
    if (probe.status === 404) return notFound();
    if (!probe.ok) throw new Error(`Tigris GET probe failed with status ${probe.status}`);
    const range = probe.headers?.get?.('content-range') ?? '';
    const total = Number(range.split('/')[1]);
    return found(Number.isFinite(total) ? total : null, probe.headers?.get?.('content-type') ?? null, probe.headers?.get?.('etag') ?? null);
  }
  if (!res.ok) throw new Error(`Tigris HEAD failed with status ${res.status}`);
  const length = Number(res.headers?.get?.('content-length'));
  return found(Number.isFinite(length) && length >= 0 ? length : null, res.headers?.get?.('content-type') ?? null, res.headers?.get?.('etag') ?? null);
}

/**
 * Generates a short-lived S3 presigned GET URL for publisher media fetch.
 */
export async function createPresignedGetUrl(
  params: PresignPutParams,
  expiresIn = 3600,
  options?: { responseCacheControl?: string }
): Promise<string> {
  const client = createTigrisClient(params);
  const url = new URL(`${buildObjectUrl(params, params.objectKey)}?X-Amz-Expires=${expiresIn}`);
  if (options?.responseCacheControl) {
    url.searchParams.set('response-cache-control', options.responseCacheControl);
  }
  const signed = await client.sign(new Request(url.toString(), { method: 'GET' }), { aws: { signQuery: true } });
  return signed.url;
}

export async function putTigrisObject(params: {
  endpoint?: string;
  region?: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  objectKey: string;
  contentType: string;
  body: ArrayBuffer | Uint8Array;
}): Promise<void> {
  const client = createTigrisClient(params);
  const res = await client.fetch(buildObjectUrl(params, params.objectKey), {
    method: 'PUT',
    headers: { 'Content-Type': params.contentType },
    body: params.body,
  });
  if (!res.ok) {
    throw new Error(`Tigris PUT failed with status ${res.status}`);
  }
}
