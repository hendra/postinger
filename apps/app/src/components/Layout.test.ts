import { describe, expect, it } from 'bun:test';
import { mobileMoreNav, mobilePrimaryNav, publishingNav } from './navigation';

describe('dashboard navigation', () => {
  it('includes bulk import as a first-class publishing destination', () => {
    expect(publishingNav.some((item) => item.href === '/bulk')).toBe(true);
  });

  it('splits mobile navigation into primary tabs and overflow sheet items', () => {
    expect(mobilePrimaryNav.map((i) => i.href)).toEqual(['/', '/calendar', '/analytics']);
    expect(mobileMoreNav.map((i) => i.href)).toEqual(['/bulk', '/media', '/accounts', '/settings']);
  });
});
