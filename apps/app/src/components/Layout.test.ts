import { describe, expect, it } from 'bun:test';
import { publishingNav } from './navigation';

describe('dashboard navigation', () => {
  it('includes bulk import as a first-class publishing destination', () => {
    expect(publishingNav.some((item) => item.href === '/bulk')).toBe(true);
  });
});
