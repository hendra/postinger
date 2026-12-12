import { describe, expect, it } from 'bun:test';
import {
  computePublishingConsentFingerprint,
  getPublishingConsentFailureReason,
  normalizeScheduledAtForConsent,
  validatePublishingConsentPayload,
} from './publishing-consent';

describe('publishing consent', () => {
  it('rejects missing consent for required platforms', () => {
    const res = validatePublishingConsentPayload({ platforms: ['tiktok'], consent: null });
    expect(res.ok).toBe(false);
  });

  it('rejects wrong notice version', () => {
    const res = validatePublishingConsentPayload({
      platforms: ['youtube'],
      consent: { youtube: { accepted: true, noticeVersion: 'wrong' } },
    });
    expect(res.ok).toBe(false);
  });

  it('accepts valid explicit consent payload shape', () => {
    const res = validatePublishingConsentPayload({
      platforms: ['tiktok', 'youtube'],
      consent: {
        tiktok: { accepted: true, noticeVersion: 'tiktok-content-posting-v1' },
        youtube: { accepted: true, noticeVersion: 'youtube-upload-v1' },
      },
    });
    expect(res.ok).toBe(true);
  });

  it('fingerprint changes when material content changes', async () => {
    const base = {
      workspaceId: 'ws1',
      platform: 'youtube' as const,
      socialAccountId: 'sa1',
      caption: 'hello',
      mediaAssetIds: ['m1'],
      mediaVersions: ['"etag-1":123'],
      platformOptions: { youtube: { title: 'A' } },
      scheduledAt: '2026-12-12T00:00:00.000Z',
    };
    const a = await computePublishingConsentFingerprint(base);
    const b = await computePublishingConsentFingerprint({ ...base, caption: 'changed' });
    const c = await computePublishingConsentFingerprint({ ...base, socialAccountId: 'sa2' });
    const d = await computePublishingConsentFingerprint({ ...base, mediaVersions: ['"etag-2":123'] });
    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
    expect(a).not.toBe(d);
  });

  it('normalizes equivalent scheduledAt representations to the same fingerprint', async () => {
    const base = {
      workspaceId: 'ws1',
      platform: 'youtube' as const,
      socialAccountId: 'sa1',
      caption: 'hello',
      mediaAssetIds: ['m1'],
      mediaVersions: ['"etag-1":123'],
      platformOptions: { youtube: { title: 'A', privacyStatus: 'public' as const } },
    };
    const isoZ = await computePublishingConsentFingerprint({ ...base, scheduledAt: '2026-12-12T00:00:00.000Z' });
    const isoOffset = await computePublishingConsentFingerprint({ ...base, scheduledAt: '2026-12-12T00:00:00+00:00' });
    const pgStyle = await computePublishingConsentFingerprint({ ...base, scheduledAt: '2026-12-12 00:00:00+00' });
    const noMillis = await computePublishingConsentFingerprint({ ...base, scheduledAt: '2026-12-12T00:00:00Z' });
    expect(isoZ).toBe(isoOffset);
    expect(isoZ).toBe(pgStyle);
    expect(isoZ).toBe(noMillis);
  });

  it('treats null/invalid scheduledAt consistently', async () => {
    const base = {
      workspaceId: 'ws1',
      platform: 'tiktok' as const,
      socialAccountId: 'sa1',
      caption: 'hello',
      mediaAssetIds: ['m1'],
      mediaVersions: ['"etag-1":123'],
      platformOptions: {},
    };
    const nullValue = await computePublishingConsentFingerprint({ ...base, scheduledAt: null });
    const invalid = await computePublishingConsentFingerprint({ ...base, scheduledAt: 'not-a-date' });
    expect(nullValue).toBe(invalid);
    expect(normalizeScheduledAtForConsent('2026-12-12T00:00:00+00:00')).toBe('2026-12-12T00:00:00.000Z');
    expect(normalizeScheduledAtForConsent(null)).toBeNull();
  });

  it('reports consent failure reasons in priority order', () => {
    expect(getPublishingConsentFailureReason({
      consentUserId: null,
      consentFingerprint: 'fp',
      consentAcceptedAt: '2026-01-01T00:00:00Z',
      mediaIdentityVerified: true,
      expectedFingerprint: 'fp',
    })).toBe('missing_consent_actor');

    expect(getPublishingConsentFailureReason({
      consentUserId: 'u1',
      consentFingerprint: null,
      consentAcceptedAt: '2026-01-01T00:00:00Z',
      mediaIdentityVerified: true,
      expectedFingerprint: 'fp',
    })).toBe('missing_consent_fingerprint');

    expect(getPublishingConsentFailureReason({
      consentUserId: 'u1',
      consentFingerprint: 'fp',
      consentAcceptedAt: null,
      mediaIdentityVerified: true,
      expectedFingerprint: 'fp',
    })).toBe('missing_consent_accepted_at');

    expect(getPublishingConsentFailureReason({
      consentUserId: 'u1',
      consentFingerprint: 'fp',
      consentAcceptedAt: '2026-01-01T00:00:00Z',
      mediaIdentityVerified: false,
      expectedFingerprint: 'fp',
    })).toBe('media_identity_verification_failed');

    expect(getPublishingConsentFailureReason({
      consentUserId: 'u1',
      consentFingerprint: 'fp-old',
      consentAcceptedAt: '2026-01-01T00:00:00Z',
      mediaIdentityVerified: true,
      expectedFingerprint: 'fp-new',
    })).toBe('fingerprint_mismatch');

    expect(getPublishingConsentFailureReason({
      consentUserId: 'u1',
      consentFingerprint: 'fp',
      consentAcceptedAt: '2026-01-01T00:00:00Z',
      mediaIdentityVerified: true,
      expectedFingerprint: 'fp',
    })).toBeNull();
  });
});
