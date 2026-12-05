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
