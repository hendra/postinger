import type { Platform } from '@postinger/shared';
import { headTigrisObject } from './tigris';

export type ConsentNoticeVersion = 'tiktok-content-posting-v1' | 'youtube-upload-v1';

export type PlatformConsentInput = {
  accepted?: boolean;
  noticeVersion?: string;
  declaredAt?: string;
};

export type PublishingConsentMap = Partial<Record<Platform, PlatformConsentInput>>;

const REQUIRED_NOTICE: Partial<Record<Platform, ConsentNoticeVersion>> = {
  tiktok: 'tiktok-content-posting-v1',
  youtube: 'youtube-upload-v1',
};

export function platformsRequiringPublishingConsent(platforms: Platform[]): Platform[] {
  return platforms.filter((p) => REQUIRED_NOTICE[p]);
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(obj[k])).join(',')}}`;
}

export function normalizeScheduledAtForConsent(value: string | null | undefined): string | null {
  if (value == null) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

export async function computePublishingConsentFingerprint(params: {
  workspaceId: string;
  platform: Platform;
  socialAccountId: string;
  caption: string;
  mediaAssetIds: string[];
  mediaVersions: string[];
  platformOptions: unknown;
  scheduledAt: string | null;
}): Promise<string> {
  return sha256Hex(canonicalJson({
    v: 2,
    workspaceId: params.workspaceId,
    platform: params.platform,
    socialAccountId: params.socialAccountId,
    caption: params.caption,
    mediaAssetIds: params.mediaAssetIds,
    mediaVersions: params.mediaVersions,
    platformOptions: params.platformOptions ?? {},
    scheduledAt: normalizeScheduledAtForConsent(params.scheduledAt),
  }));
}

/** Read the stored object identity immediately before authorization or publishing. */
export async function readConsentMediaVersions(params: {
  assets: Array<{ id: string; object_key: string }>;
  mediaAssetIds: string[];
  storage: {
    TIGRIS_ACCESS_KEY_ID: string;
    TIGRIS_SECRET_ACCESS_KEY: string;
    TIGRIS_BUCKET: string;
    TIGRIS_ENDPOINT?: string;
    TIGRIS_REGION?: string;
  };
}): Promise<string[] | null> {
  const byId = new Map(params.assets.map((asset) => [asset.id, asset]));
  const versions: string[] = [];
  for (const id of params.mediaAssetIds) {
    const asset = byId.get(id);
    if (!asset) return null;
    const head = await headTigrisObject({
      accessKeyId: params.storage.TIGRIS_ACCESS_KEY_ID,
      secretAccessKey: params.storage.TIGRIS_SECRET_ACCESS_KEY,
      bucket: params.storage.TIGRIS_BUCKET,
      endpoint: params.storage.TIGRIS_ENDPOINT,
      region: params.storage.TIGRIS_REGION,
      objectKey: asset.object_key,
    }, { withMetadata: true });
    if (typeof head === 'boolean' || !head.exists || !head.etag || head.contentLength === null) return null;
    versions.push(`${head.etag}:${head.contentLength}`);
  }
  return versions;
}

export type PublishingConsentFailureReason =
  | 'missing_consent_actor'
  | 'missing_consent_fingerprint'
  | 'missing_consent_accepted_at'
  | 'media_identity_verification_failed'
  | 'fingerprint_mismatch';

export function getPublishingConsentFailureReason(params: {
  consentUserId: unknown;
  consentFingerprint: unknown;
  consentAcceptedAt: unknown;
  mediaIdentityVerified: boolean;
  expectedFingerprint: string | null;
}): PublishingConsentFailureReason | null {
  if (!params.consentUserId) return 'missing_consent_actor';
  if (!params.consentFingerprint) return 'missing_consent_fingerprint';
  if (!params.consentAcceptedAt) return 'missing_consent_accepted_at';
  if (!params.mediaIdentityVerified || !params.expectedFingerprint) return 'media_identity_verification_failed';
  if (params.consentFingerprint !== params.expectedFingerprint) return 'fingerprint_mismatch';
  return null;
}

export function validatePublishingConsentPayload(params: {
  platforms: Platform[];
  consent: unknown;
}): { ok: true; normalized: PublishingConsentMap } | { ok: false; error: string } {
  const required = platformsRequiringPublishingConsent(params.platforms);
  if (required.length === 0) return { ok: true, normalized: {} };
  if (!params.consent || typeof params.consent !== 'object' || Array.isArray(params.consent)) {
    return { ok: false, error: 'Persetujuan publikasi platform wajib diberikan sebelum menjadwalkan/mempublikasikan konten ini.' };
  }
  const consent = params.consent as Record<string, unknown>;
  const normalized: PublishingConsentMap = {};
  for (const platform of required) {
    const item = consent[platform];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: `Persetujuan publikasi untuk ${platform} wajib diberikan.` };
    }
    const rec = item as Record<string, unknown>;
    const expectedVersion = REQUIRED_NOTICE[platform];
    if (rec.accepted !== true) {
      return { ok: false, error: `Persetujuan publikasi untuk ${platform} wajib dikonfirmasi.` };
    }
    if (rec.noticeVersion !== expectedVersion) {
      return { ok: false, error: `Versi pemberitahuan persetujuan ${platform} tidak valid.` };
    }
    normalized[platform] = { accepted: true, noticeVersion: String(rec.noticeVersion) };
  }
  return { ok: true, normalized };
}
