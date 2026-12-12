import { describe, expect, it } from 'bun:test';
import { SHARE_TARGET_TTL_MS, formatSharedCaption, isSharePayloadFresh } from './share-target';

describe('share-target helpers', () => {
  it('joins title, text, and url cleanly without duplicate url and respects maxLength', () => {
    expect(formatSharedCaption({
      title: 'Promo Akhir Tahun',
      text: 'Cek katalog baru kami',
      url: 'https://jadwaloka.id/promo',
    })).toBe('Promo Akhir Tahun\n\nCek katalog baru kami\n\nhttps://jadwaloka.id/promo');

    expect(formatSharedCaption({
      text: 'Lihat https://jadwaloka.id/promo',
      url: 'https://jadwaloka.id/promo',
    })).toBe('Lihat https://jadwaloka.id/promo');

    expect(formatSharedCaption({ text: 'a'.repeat(50) }, 10)).toBe('a'.repeat(10));
  });

  it('expires payloads older than 15 minutes', () => {
    const now = 1_000_000_000;
    expect(isSharePayloadFresh(now - SHARE_TARGET_TTL_MS + 1, now)).toBe(true);
    expect(isSharePayloadFresh(now - SHARE_TARGET_TTL_MS - 1, now)).toBe(false);
  });
});
