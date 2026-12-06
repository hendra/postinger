import { describe, expect, it } from 'bun:test';
import { createMediaPickGuard } from './media-metadata';

describe('createMediaPickGuard', () => {
  it('ignores stale metadata resolution when a newer file is picked', async () => {
    const guard = createMediaPickGuard();
    const first = guard.next();
    const second = guard.next();

    let applied: string | null = null;
    const resolvers: Array<(value: string) => void> = [];
    const read = () => new Promise<string>((resolve) => { resolvers.push(resolve); });

    const firstRead = read().then((meta) => {
      if (guard.isCurrent(first)) applied = meta;
    });
    const secondRead = read().then((meta) => {
      if (guard.isCurrent(second)) applied = meta;
    });

    // Resolve out of order: stale first result arrives after a newer pick.
    resolvers[0]('stale-meta');
    await firstRead;
    resolvers[1]('fresh-meta');
    await secondRead;

    expect(applied as string | null).toBe('fresh-meta');
  });

  it('invalidate marks in-flight picks stale', () => {
    const guard = createMediaPickGuard();
    const pick = guard.next();
    guard.invalidate();
    expect(guard.isCurrent(pick)).toBe(false);
  });
});
