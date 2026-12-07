import { useState } from 'preact/hooks';
import type { ScheduledPostItem } from '../lib/api-client';
import type { ExtensionMessage } from '../lib/messages';

export interface QueueViewProps {
  posts: ScheduledPostItem[];
  sendMessage: <T>(message: ExtensionMessage) => Promise<T>;
  onQueueUpdated: () => Promise<void>;
}

function toLocalDateTimeInputValue(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatScheduledAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function QueueView({ posts, sendMessage, onQueueUpdated }: QueueViewProps) {
  const [reschedulingPostId, setReschedulingPostId] = useState<string | null>(null);
  const [rescheduleValue, setRescheduleValue] = useState('');
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);
  const [busyPostId, setBusyPostId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function startReschedule(post: ScheduledPostItem) {
    setError(null);
    setConfirmCancelId(null);
    setReschedulingPostId(post.id);
    setRescheduleValue(toLocalDateTimeInputValue(post.scheduled_at));
  }

  async function saveReschedule(postId: string) {
    if (busyPostId) return;
    const parsed = new Date(rescheduleValue);
    if (Number.isNaN(parsed.getTime())) {
      setError('Please enter a valid date and time.');
      return;
    }

    setError(null);
    setBusyPostId(postId);
    try {
      await sendMessage<ScheduledPostItem>({
        type: 'RESCHEDULE_POST',
        postId,
        scheduledAt: parsed.toISOString(),
      });
      setReschedulingPostId(null);
      await onQueueUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reschedule post.');
    } finally {
      setBusyPostId(null);
    }
  }

  async function confirmCancel(postId: string) {
    if (busyPostId) return;
    setError(null);
    setBusyPostId(postId);
    try {
      await sendMessage<{ cancelled: boolean }>({
        type: 'CANCEL_POST',
        postId,
      });
      setConfirmCancelId(null);
      await onQueueUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel post.');
    } finally {
      setBusyPostId(null);
    }
  }

  return (
    <div class="postinger-body">
      {error ? (
        <div class="postinger-alert postinger-alert-error" role="alert">
          {error}
        </div>
      ) : null}

      {posts.length === 0 ? (
        <div class="postinger-empty">
          No scheduled posts in this workspace yet.
        </div>
      ) : (
        <div class="postinger-queue-list">
          {posts.map((post) => {
            const isBusy = busyPostId === post.id;
            const isRescheduling = reschedulingPostId === post.id;
            const isConfirmingCancel = confirmCancelId === post.id;
            const platforms = Array.from(
              new Set(
                (post.post_targets ?? [])
                  .map((t) => t.platform)
                  .filter((p): p is NonNullable<typeof p> => Boolean(p))
              )
            );

            return (
              <div key={post.id} class="postinger-queue-item">
                <p class="postinger-queue-caption">{post.caption}</p>

                <div class="postinger-queue-meta">
                  <span>{formatScheduledAt(post.scheduled_at)}</span>
                  {platforms.length > 0 ? <span>{platforms.join(', ')}</span> : null}
                </div>

                {isRescheduling ? (
                  <div class="postinger-section">
                    <input
                      type="datetime-local"
                      class="postinger-input"
                      value={rescheduleValue}
                      onInput={(e) => setRescheduleValue((e.target as HTMLInputElement).value)}
                      disabled={isBusy}
                    />
                    <div class="postinger-queue-actions">
                      <button
                        type="button"
                        class="postinger-btn postinger-btn-primary postinger-btn-sm"
                        disabled={isBusy}
                        onClick={() => void saveReschedule(post.id)}
                      >
                        {isBusy ? 'Saving...' : 'Save'}
                      </button>
                      <button
                        type="button"
                        class="postinger-btn postinger-btn-secondary postinger-btn-sm"
                        disabled={isBusy}
                        onClick={() => setReschedulingPostId(null)}
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                ) : (
                  <div class="postinger-queue-actions">
                    <button
                      type="button"
                      class="postinger-btn postinger-btn-secondary postinger-btn-sm"
                      disabled={isBusy}
                      onClick={() => startReschedule(post)}
                    >
                      Reschedule
                    </button>

                    {isConfirmingCancel ? (
                      <>
                        <button
                          type="button"
                          class="postinger-btn postinger-btn-danger postinger-btn-sm"
                          disabled={isBusy}
                          onClick={() => void confirmCancel(post.id)}
                        >
                          {isBusy ? 'Cancelling...' : 'Confirm cancel'}
                        </button>
                        <button
                          type="button"
                          class="postinger-btn postinger-btn-secondary postinger-btn-sm"
                          disabled={isBusy}
                          onClick={() => setConfirmCancelId(null)}
                        >
                          Keep
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        class="postinger-btn postinger-btn-danger postinger-btn-sm"
                        disabled={isBusy}
                        onClick={() => {
                          setReschedulingPostId(null);
                          setConfirmCancelId(post.id);
                        }}
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
