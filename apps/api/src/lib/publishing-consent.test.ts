import { describe, expect, it } from 'bun:test';
import { computePublishingConsentFingerprint, validatePublishingConsentPayload } from './publishing-consent';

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
});
