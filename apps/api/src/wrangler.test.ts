import { describe, expect, it } from 'bun:test';

describe('publishing Worker configuration', () => {
  it('runs only production publishing every minute and binds its durable queue only in production', async () => {
    const config = await Bun.file(new URL('../wrangler.toml', import.meta.url)).text();

    expect(config).toContain('crons = ["* * * * *"]');
    expect(config).not.toMatch(/\[env\.staging\.triggers\][\s\S]*?crons\s*=/);
    expect(config).toContain('[[env.production.queues.producers]]');
    expect(config).toContain('[[env.production.queues.consumers]]');
    expect(config).toContain('max_retries = 24');
    expect(config).toContain('retry_delay = 60');
    expect(config).not.toMatch(/\[\[env\.staging\.queues\.(?:producers|consumers)\]\]/);
  });
});
