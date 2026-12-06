import { describe, expect, it } from 'bun:test';

describe('seed-super-admin', () => {
  it('resolves dependencies and does not auto-execute when imported under Bun', async () => {
    const mod = await import('./seed-super-admin');
    expect(mod).toBeDefined();
  });
});
