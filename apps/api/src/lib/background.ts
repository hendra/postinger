import type { ServerObservability } from '@jadwaloka/observability/server';
import type { Env, PublishingDispatchMessage } from '../types';

/**
 * Minimal seam over the Worker execution context so a request can hand work to
 * the runtime without blocking the HTTP response.
 *
 * Hono throws when a handler reads `c.executionCtx` outside a Worker request
 * (for example in unit tests or a plain `app.request()`), so callers pass a
 * getter and treat a missing context as "could not dispatch".
 */
export interface BackgroundDispatcher {
  waitUntil(promise: Promise<unknown>): void;
}

export async function dispatchImmediatePublishing(params: {
  env: Env;
  postId: string;
  correlationId: string;
  observability?: ServerObservability;
  getDispatcher: () => BackgroundDispatcher | null | undefined;
  runPublisher: () => Promise<unknown>;
}): Promise<'immediate' | 'fallback'> {
  const acceptedAt = new Date().toISOString();
  const correlationId = /^[A-Za-z0-9._:-]{1,128}$/.test(params.correlationId)
    ? params.correlationId
    : crypto.randomUUID();
  const message: PublishingDispatchMessage = {
    version: 1,
    postId: params.postId,
    correlationId,
    acceptedAt,
  };

  if (params.env.PUBLISHING_QUEUE) {
    try {
      await params.env.PUBLISHING_QUEUE.send(message);
      console.log(JSON.stringify({
        event: 'publisher.dispatch.accepted',
        dispatch: 'queue',
        postId: params.postId,
        correlationId,
        acceptedAt,
        dispatchedAt: new Date().toISOString(),
      }));
      return 'immediate';
    } catch (error) {
      console.error(JSON.stringify({
        event: 'publisher.dispatch.failed',
        dispatch: 'queue',
        postId: params.postId,
        correlationId,
        error: error instanceof Error ? error.message : String(error),
      }));
      try {
        params.observability?.captureException(error, {
          service: 'jadwaloka-publisher',
          operation: 'publisher.dispatch.queue_send',
          postId: params.postId,
          correlationId,
          errorCategory: 'unknown',
        });
      } catch {
        // Observability failure must not change the persisted job's recovery path.
      }
      return 'fallback';
    }
  }

  // Production and staging rely on the persisted scheduled delivery plus cron
  // recovery. waitUntil remains a local development convenience only.
  if (params.env.API_PUBLIC_URL && !params.env.API_PUBLIC_URL.includes('localhost')) {
    console.error(JSON.stringify({
      event: 'publisher.dispatch.unavailable',
      postId: params.postId,
      correlationId: params.correlationId,
      recoverable: true,
    }));
    try {
      params.observability?.captureException(new Error('Publishing queue binding is unavailable'), {
        service: 'jadwaloka-publisher',
        operation: 'publisher.dispatch.queue_missing',
        postId: params.postId,
        correlationId,
        errorCategory: 'unknown',
      });
    } catch {
      // Observability failure must not change the persisted job's recovery path.
    }
    return 'fallback';
  }

  return dispatchInBackground(params.getDispatcher, params.runPublisher)
    ? 'immediate'
    : 'fallback';
}

/**
 * Schedule `task` on the execution context. Returns `true` when the runtime
 * accepted the work, `false` when no execution context is available.
 */
export function dispatchInBackground(
  getDispatcher: () => BackgroundDispatcher | null | undefined,
  task: () => Promise<unknown>
): boolean {
  let dispatcher: BackgroundDispatcher | null | undefined;
  try {
    dispatcher = getDispatcher();
  } catch {
    return false;
  }
  if (!dispatcher) return false;

  try {
    dispatcher.waitUntil(
      task().catch((error) => {
        // The response is already sent; the cron pass retries pending targets.
        console.error('Background task failed:', error);
      })
    );
  } catch (error) {
    console.error('Could not dispatch background task:', error);
    return false;
  }
  return true;
}
