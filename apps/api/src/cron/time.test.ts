import { describe, expect, it } from 'bun:test';
import { nextPacificMidnight } from './time';

describe('nextPacificMidnight', () => {
  it('returns the next midnight Pacific in UTC', () => {
    expect(nextPacificMidnight(new Date('2026-12-03T12:00:00Z'))).toBe('2026-12-04T08:00:00.000Z');
  });
});
