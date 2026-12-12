import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as publisherModule from './cron/publisher';
import * as dbModule from '@jadwaloka/db';
import worker from './index';
import { TEST_ENV } from './test/helpers';

const messageBody = {
  version: 1 as const,
  postId: '44444444-4444-4444-8444-444444444444',
  correlationId: 'corr-publish-now',
  acceptedAt: new Date().toISOString(),
};

function fakeMessage(id: string) {
  return { id, body: messageBody, ack: mock(), retry: mock() };
}

describe('publishing queue consumer', () => {
  afterEach(() => mock.restore());

  it('acknowledges at-least-once queue deliveries after the atomic publisher returns', async () => {
    const runPublisher = spyOn(publisherModule, 'runScheduledPublisher').mockResolvedValue({
      claimed: 1, published: 1, failed: 0, deferred: 0, cleaned: 0, runId: 'run-1',
    });
    const first = fakeMessage('message-1');
    const redelivery = fakeMessage('message-1');
    const waitUntil = mock((promise: Promise<unknown>) => { void promise; });

    await worker.queue!({ messages: [first, redelivery] } as any, TEST_ENV, { waitUntil } as any);

    expect(runPublisher).toHaveBeenCalledTimes(2);
    expect(runPublisher.mock.calls[0]?.[1]).toMatchObject({ correlationId: messageBody.correlationId, maintenance: false });
    expect(first.ack).toHaveBeenCalledTimes(1);
    expect(redelivery.ack).toHaveBeenCalledTimes(1);
    expect(first.retry).not.toHaveBeenCalled();
  });

  it('retries a queue message when publisher execution fails', async () => {
    spyOn(publisherModule, 'runScheduledPublisher').mockRejectedValue(new Error('database unavailable'));
    const message = fakeMessage('message-failed');
    const waitUntil = mock((promise: Promise<unknown>) => { void promise; });

    await worker.queue!({ messages: [message] } as any, TEST_ENV, { waitUntil } as any);

    expect(message.retry).toHaveBeenCalledTimes(1);
    expect(message.ack).not.toHaveBeenCalled();
  });

  it('claims a second bounded batch before acknowledging a post with more than 20 deliveries', async () => {
    const runPublisher = spyOn(publisherModule, 'runScheduledPublisher');
    runPublisher.mockResolvedValueOnce({ claimed: 20, published: 20, failed: 0, deferred: 0, cleaned: 0, runId: 'first' });
    runPublisher.mockResolvedValueOnce({ claimed: 5, published: 5, failed: 0, deferred: 0, cleaned: 0, runId: 'second' });
    const message = fakeMessage('message-many-targets');

    await worker.queue!({ messages: [message] } as any, TEST_ENV, { waitUntil: mock() } as any);

    expect(runPublisher).toHaveBeenCalledTimes(2);
    expect(message.ack).toHaveBeenCalledTimes(1);
  });

  it('retries a provider confirmation without invoking the publisher again', async () => {
    const rpc = mock(async (name: string) => ({ data: name === 'confirm_published_target', error: null }));
    const maybeSingle = mock(async () => ({ data: { status: 'published' }, error: null }));
    const from = mock(() => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle }) }) }) }));
    spyOn(dbModule, 'createSupabaseAdmin').mockReturnValue({ rpc, from } as any);
    const runPublisher = spyOn(publisherModule, 'runScheduledPublisher');
    const message = {
      id: 'confirmation-1',
      body: { ...messageBody, kind: 'confirmation', targetId: '55555555-5555-4555-8555-555555555555', lockedAt: new Date().toISOString(), externalPostId: 'provider-1' },
      ack: mock(), retry: mock(),
    };

    await worker.queue!({ messages: [message] } as any, TEST_ENV, { waitUntil: mock() } as any);

    expect(rpc).toHaveBeenCalledWith('confirm_published_target', expect.objectContaining({ p_external_post_id: 'provider-1' }));
    expect(runPublisher).not.toHaveBeenCalled();
    expect(message.ack).toHaveBeenCalledTimes(1);
    expect(message.retry).not.toHaveBeenCalled();
  });
});
