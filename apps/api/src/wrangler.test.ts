import { describe, expect, it } from 'bun:test';

describe('publishing Worker configuration', () => {
  it('runs publishing every minute and binds its durable queue in staging and production', async () => {
    const config = await Bun.file(new URL('../wrangler.toml', import.meta.url)).text();

    expect(config).toContain('[env.staging.triggers]');
    expect(config).toContain('[env.production.triggers]');
    expect(config).toContain('queue = "jadwaloka-publishing-staging"');
    expect(config).toContain('queue = "jadwaloka-publishing"');
    expect(config).toContain('[[env.staging.queues.producers]]');
    expect(config).toContain('[[env.staging.queues.consumers]]');
    expect(config).toContain('[[env.production.queues.producers]]');
    expect(config).toContain('[[env.production.queues.consumers]]');
    expect(config).toContain('max_retries = 24');
    expect(config).toContain('retry_delay = 60');
  });
});
