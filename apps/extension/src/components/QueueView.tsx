import { REJECTION_REASON_MAX_LENGTH } from '@postinger/shared';
import { useEffect, useState } from 'preact/hooks';
import type { ApprovePostResponse, ScheduledPostItem, ScheduledPostsPage } from '../lib/api-client';
import {
  canApproveOrRejectExtensionPost,
  canDeleteOrCancelExtensionPost,
  canDirectScheduleOrPublish,
  canEditExtensionPost,
  canSubmitExtensionPost,
  canWithdrawExtensionPost,
  formatScheduleLabel,
  getSchedulePresets,
  resolveApprovalScheduleDefault,
  toLocalDateTimeInputValue,
} from '../lib/composer';
import type { ExtensionMessage, ExtensionState } from '../lib/messages';

export type QueueSubTab = 'scheduled' | 'drafts' | 'approvals';

export interface QueueViewProps {
  state: ExtensionState;
  activeSubTab: QueueSubTab;
  onSubTabChange: (tab: QueueSubTab) => void;
  sendMessage: <T>(message: ExtensionMessage) => Promise<T>;
  onQueueUpdated: () => Promise<void>;
  onEditPost: (post: ScheduledPostItem) => void;
}

type ApproveMode = 'in_1_hour' | 'tomorrow_9am' | 'custom' | 'publish_now';

function tabToApiStatus(tab: QueueSubTab): string {
  if (tab === 'drafts') return 'draft';
  if (tab === 'approvals') return 'pending_approval';
  return 'scheduled';
}

export function QueueView({
  state,
  activeSubTab,
  onSubTabChange,
  sendMessage,
  onQueueUpdated,
  onEditPost,
}: QueueViewProps) {
  const role = state.activeWorkspaceRole;
  const userId = state.userId;
  const isApprover = canDirectScheduleOrPublish(role);

  const [tabOverrides, setTabOverrides] = useState<
    Partial<Record<QueueSubTab, ScheduledPostItem[]>>
  >({});
  const [loadingTab, setLoadingTab] = useState<QueueSubTab | null>(null);

  const [reschedulingPostId, setReschedulingPostId] = useState<string | null>(null);
  const [rescheduleValue, setRescheduleValue] = useState('');

  const [approvingPostId, setApprovingPostId] = useState<string | null>(null);
  const [approveMode, setApproveMode] = useState<ApproveMode>('in_1_hour');
  const [approveCustomLocal, setApproveCustomLocal] = useState('');

  const [rejectingPostId, setRejectingPostId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyPostId, setBusyPostId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Clear local list overrides whenever fresh ExtensionState arrives.
  useEffect(() => {
    setTabOverrides({});
  }, [state]);

  // Refresh the active sub-tab via LIST_POSTS when switching tabs or workspace.
  useEffect(() => {
    let cancelled = false;
    setLoadingTab(activeSubTab);

    void sendMessage<ScheduledPostsPage>({
      type: 'LIST_POSTS',
      status: tabToApiStatus(activeSubTab),
      limit: 50,
    })
      .then((page) => {
        if (cancelled) return;
        setTabOverrides((prev) => ({
          ...prev,
          [activeSubTab]: page.items,
        }));
      })
      .catch(() => {
        // Keep ExtensionState fallback items when background refresh fails.
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingTab((curr) => (curr === activeSubTab ? null : curr));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeSubTab, state.activeWorkspaceId, sendMessage]);

  const scheduledItems = tabOverrides.scheduled ?? state.scheduledPosts;
  const draftItems = tabOverrides.drafts ?? state.draftPosts;
  const approvalItems = tabOverrides.approvals ?? state.pendingApprovalPosts;

  const visiblePosts =
    activeSubTab === 'drafts'
      ? draftItems
      : activeSubTab === 'approvals'
        ? approvalItems
        : scheduledItems;

  function clearInlineEditors() {
    setReschedulingPostId(null);
    setApprovingPostId(null);
    setRejectingPostId(null);
    setConfirmDeleteId(null);
  }

  function startReschedule(post: ScheduledPostItem) {
    setError(null);
    setNotice(null);
    clearInlineEditors();
    setReschedulingPostId(post.id);
    setRescheduleValue(
      post.scheduled_at
        ? toLocalDateTimeInputValue(new Date(post.scheduled_at))
        : toLocalDateTimeInputValue(new Date(Date.now() + 60 * 60 * 1000))
    );
  }

  function startApprove(post: ScheduledPostItem) {
    setError(null);
    setNotice(null);
    clearInlineEditors();
    const defaults = resolveApprovalScheduleDefault(post.scheduled_at);
    setApprovingPostId(post.id);
    setApproveMode(defaults.mode);
    setApproveCustomLocal(defaults.localValue);
  }

  function startReject(post: ScheduledPostItem) {
    setError(null);
    setNotice(null);
    clearInlineEditors();
    setRejectingPostId(post.id);
    setRejectReason('');
  }

  async function saveReschedule(postId: string) {
    if (busyPostId) return;
    const parsed = new Date(rescheduleValue);
    if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
      setError('Please enter a valid future date and time.');
      return;
    }

    setError(null);
    setNotice(null);
    setBusyPostId(postId);
    try {
      await sendMessage<ScheduledPostItem>({
        type: 'RESCHEDULE_POST',
        postId,
        scheduledAt: parsed.toISOString(),
      });
      setReschedulingPostId(null);
      setNotice('Post rescheduled.');
      await onQueueUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reschedule post.');
    } finally {
      setBusyPostId(null);
    }
  }

  async function handleSubmitDraft(post: ScheduledPostItem) {
    if (busyPostId) return;
    setError(null);
    setNotice(null);
    clearInlineEditors();
    setBusyPostId(post.id);
    try {
      await sendMessage<ScheduledPostItem>({
        type: 'SUBMIT_POST',
        postId: post.id,
      });
      setNotice('Submitted for approval.');
      await onQueueUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit draft.');
    } finally {
      setBusyPostId(null);
    }
  }

  async function handleWithdraw(postId: string) {
    if (busyPostId) return;
    setError(null);
    setNotice(null);
    clearInlineEditors();
    setBusyPostId(postId);
    try {
      await sendMessage<ScheduledPostItem>({
        type: 'WITHDRAW_POST',
        postId,
      });
      setNotice('Withdrawn back to drafts.');
      await onQueueUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to withdraw post.');
    } finally {
      setBusyPostId(null);
    }
  }

  async function confirmApprove(postId: string) {
    if (busyPostId) return;
    setError(null);
    setNotice(null);

    let payload: { publishNow?: boolean; scheduledAt?: string } = {};
    if (approveMode === 'publish_now') {
      payload = { publishNow: true };
    } else {
      let iso: string;
      const presets = getSchedulePresets();
      if (approveMode === 'in_1_hour') {
        iso = presets[0]!.iso;
      } else if (approveMode === 'tomorrow_9am') {
        iso = presets[1]!.iso;
      } else {
        const parsed = new Date(approveCustomLocal);
        if (Number.isNaN(parsed.getTime())) {
          setError('Please enter a valid schedule date and time.');
          return;
        }
        iso = parsed.toISOString();
      }
      if (Date.parse(iso) <= Date.now()) {
        setError('Approval schedule time must be in the future.');
        return;
      }
      payload = { scheduledAt: iso };
    }

    setBusyPostId(postId);
    try {
      await sendMessage<ApprovePostResponse>({
        type: 'APPROVE_POST',
        postId,
        ...payload,
      });
      setApprovingPostId(null);
      setNotice(
        approveMode === 'publish_now'
          ? 'Post approved and publishing now.'
          : 'Post approved and scheduled.'
      );
      await onQueueUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to approve post.');
    } finally {
      setBusyPostId(null);
    }
  }

  async function confirmReject(postId: string) {
    if (busyPostId) return;
    const trimmed = rejectReason.trim();
    if (trimmed.length > REJECTION_REASON_MAX_LENGTH) {
      setError(`Rejection reason must be at most ${REJECTION_REASON_MAX_LENGTH} characters.`);
      return;
    }

    setError(null);
    setNotice(null);
    setBusyPostId(postId);
    try {
      await sendMessage<ScheduledPostItem>({
        type: 'REJECT_POST',
        postId,
        ...(trimmed ? { reason: trimmed } : {}),
      });
      setRejectingPostId(null);
      setRejectReason('');
      setNotice('Post rejected and returned to drafts.');
      await onQueueUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reject post.');
    } finally {
      setBusyPostId(null);
    }
  }

  async function confirmDeleteOrCancel(post: ScheduledPostItem) {
    if (busyPostId) return;
    setError(null);
    setNotice(null);
    setBusyPostId(post.id);
    try {
      const isDraftOrPending =
        post.status === 'draft' || post.status === 'pending_approval';
      await sendMessage({
        type: 'DELETE_POST',
        postId: post.id,
      });
      setConfirmDeleteId(null);
      setNotice(isDraftOrPending ? 'Post deleted.' : 'Scheduled post cancelled.');
      await onQueueUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove post.');
    } finally {
      setBusyPostId(null);
    }
  }

  function switchSubTab(tab: QueueSubTab) {
    clearInlineEditors();
    setError(null);
    setNotice(null);
    onSubTabChange(tab);
  }

  const subTabs: Array<{ id: QueueSubTab; label: string; count: number }> = [
    { id: 'scheduled', label: 'Scheduled', count: scheduledItems.length },
    { id: 'drafts', label: 'Drafts', count: draftItems.length },
    { id: 'approvals', label: 'Approvals', count: approvalItems.length },
  ];

  return (
    <div class="postinger-body">
      <div class="postinger-subtabs" role="tablist" aria-label="Queue sections">
        {subTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeSubTab === tab.id}
            class={`postinger-subtab${activeSubTab === tab.id ? ' is-active' : ''}`}
            onClick={() => switchSubTab(tab.id)}
          >
            {tab.label}
            {tab.count > 0 ? ` (${tab.count})` : ''}
          </button>
        ))}
      </div>

      {notice ? (
        <div class="postinger-alert postinger-alert-success" role="status">
          {notice}
        </div>
      ) : null}

      {error ? (
        <div class="postinger-alert postinger-alert-error" role="alert">
          {error}
        </div>
      ) : null}

      {visiblePosts.length === 0 ? (
        <div class="postinger-empty">
          {loadingTab === activeSubTab
            ? 'Loading...'
            : activeSubTab === 'drafts'
              ? 'No drafts in this workspace yet.'
              : activeSubTab === 'approvals'
                ? 'No posts awaiting approval.'
                : 'No scheduled posts in this workspace yet.'}
        </div>
      ) : (
        <div class="postinger-queue-list">
          {visiblePosts.map((post) => {
            const isBusy = busyPostId === post.id;
            const isRescheduling = reschedulingPostId === post.id;
            const isApproving = approvingPostId === post.id;
            const isRejecting = rejectingPostId === post.id;
            const isConfirmingDelete = confirmDeleteId === post.id;
            const isDraftOrPending =
              post.status === 'draft' || post.status === 'pending_approval';

            const platforms = Array.from(
              new Set(
                (post.post_targets ?? [])
                  .map((t) => t.platform)
                  .filter((p): p is NonNullable<typeof p> => Boolean(p))
              )
            );
            const mediaCount = post.media_asset_ids?.length ?? 0;

            const allowEdit = canEditExtensionPost(post, role, userId);
            const allowSubmit = canSubmitExtensionPost(post, role, userId);
            const allowWithdraw = canWithdrawExtensionPost(post, role, userId);
            const allowApproveReject = canApproveOrRejectExtensionPost(post, role);
            const allowDeleteCancel = canDeleteOrCancelExtensionPost(post, role, userId);

            return (
              <div key={post.id} class="postinger-queue-item">
                <p class="postinger-queue-caption">
                  {post.caption.trim() || '(No caption)'}
                </p>

                <div class="postinger-queue-meta">
                  <span>{formatScheduleLabel(post.scheduled_at)}</span>
                  <div class="postinger-queue-badges">
                    {mediaCount > 0 ? (
                      <span class="postinger-queue-badge">
                        {mediaCount} media
                      </span>
                    ) : null}
                    {platforms.length > 0 ? (
                      <span>{platforms.join(', ')}</span>
                    ) : post.status === 'draft' ? (
                      <span class="postinger-queue-badge">No accounts</span>
                    ) : null}
                  </div>
                </div>

                {post.rejection_reason ? (
                  <div class="postinger-rejection-note" role="status">
                    <strong>Rejected:</strong> {post.rejection_reason}
                  </div>
                ) : null}

                {isRescheduling ? (
                  <div class="postinger-inline-panel">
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
                ) : isApproving ? (
                  <div class="postinger-inline-panel">
                    <div class="postinger-schedule-presets">
                      <button
                        type="button"
                        class={`postinger-preset-btn${approveMode === 'in_1_hour' ? ' is-active' : ''}`}
                        onClick={() => setApproveMode('in_1_hour')}
                        disabled={isBusy}
                      >
                        In 1 hr
                      </button>
                      <button
                        type="button"
                        class={`postinger-preset-btn${approveMode === 'tomorrow_9am' ? ' is-active' : ''}`}
                        onClick={() => setApproveMode('tomorrow_9am')}
                        disabled={isBusy}
                      >
                        9am
                      </button>
                      <button
                        type="button"
                        class={`postinger-preset-btn${approveMode === 'custom' ? ' is-active' : ''}`}
                        onClick={() => setApproveMode('custom')}
                        disabled={isBusy}
                      >
                        Custom
                      </button>
                      <button
                        type="button"
                        class={`postinger-preset-btn${approveMode === 'publish_now' ? ' is-active' : ''}`}
                        onClick={() => setApproveMode('publish_now')}
                        disabled={isBusy}
                      >
                        Now
                      </button>
                    </div>
                    {approveMode === 'custom' ? (
                      <input
                        type="datetime-local"
                        class="postinger-input"
                        value={approveCustomLocal}
                        onInput={(e) => setApproveCustomLocal((e.target as HTMLInputElement).value)}
                        disabled={isBusy}
                      />
                    ) : null}
                    <div class="postinger-queue-actions">
                      <button
                        type="button"
                        class="postinger-btn postinger-btn-primary postinger-btn-sm"
                        disabled={isBusy}
                        onClick={() => void confirmApprove(post.id)}
                      >
                        {isBusy
                          ? 'Approving...'
                          : approveMode === 'publish_now'
                            ? 'Approve & Publish'
                            : 'Approve & Schedule'}
                      </button>
                      <button
                        type="button"
                        class="postinger-btn postinger-btn-secondary postinger-btn-sm"
                        disabled={isBusy}
                        onClick={() => setApprovingPostId(null)}
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                ) : isRejecting ? (
                  <div class="postinger-inline-panel">
                    <textarea
                      class="postinger-textarea"
                      style={{ minHeight: '64px' }}
                      maxLength={REJECTION_REASON_MAX_LENGTH}
                      placeholder="Optional rejection reason..."
                      value={rejectReason}
                      onInput={(e) => setRejectReason((e.target as HTMLTextAreaElement).value)}
                      disabled={isBusy}
                    />
                    <div class="postinger-queue-actions">
                      <button
                        type="button"
                        class="postinger-btn postinger-btn-danger postinger-btn-sm"
                        disabled={isBusy}
                        onClick={() => void confirmReject(post.id)}
                      >
                        {isBusy ? 'Rejecting...' : 'Confirm reject'}
                      </button>
                      <button
                        type="button"
                        class="postinger-btn postinger-btn-secondary postinger-btn-sm"
                        disabled={isBusy}
                        onClick={() => setRejectingPostId(null)}
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                ) : (
                  <div class="postinger-queue-actions">
                    {allowEdit ? (
                      <button
                        type="button"
                        class="postinger-btn postinger-btn-secondary postinger-btn-sm"
                        disabled={isBusy}
                        onClick={() => onEditPost(post)}
                      >
                        Edit
                      </button>
                    ) : null}

                    {activeSubTab === 'scheduled' && isApprover ? (
                      <button
                        type="button"
                        class="postinger-btn postinger-btn-secondary postinger-btn-sm"
                        disabled={isBusy}
                        onClick={() => startReschedule(post)}
                      >
                        Reschedule
                      </button>
                    ) : null}

                    {allowSubmit ? (
                      <button
                        type="button"
                        class="postinger-btn postinger-btn-primary postinger-btn-sm"
                        disabled={isBusy}
                        onClick={() => void handleSubmitDraft(post)}
                      >
                        {isBusy ? 'Submitting...' : 'Submit'}
                      </button>
                    ) : null}

                    {allowApproveReject ? (
                      <>
                        <button
                          type="button"
                          class="postinger-btn postinger-btn-primary postinger-btn-sm"
                          disabled={isBusy}
                          onClick={() => startApprove(post)}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          class="postinger-btn postinger-btn-danger postinger-btn-sm"
                          disabled={isBusy}
                          onClick={() => startReject(post)}
                        >
                          Reject
                        </button>
                      </>
                    ) : null}

                    {allowWithdraw ? (
                      <button
                        type="button"
                        class="postinger-btn postinger-btn-secondary postinger-btn-sm"
                        disabled={isBusy}
                        onClick={() => void handleWithdraw(post.id)}
                      >
                        {isBusy ? 'Withdrawing...' : 'Withdraw'}
                      </button>
                    ) : null}

                    {allowDeleteCancel ? (
                      isConfirmingDelete ? (
                        <>
                          <button
                            type="button"
                            class="postinger-btn postinger-btn-danger postinger-btn-sm"
                            disabled={isBusy}
                            onClick={() => void confirmDeleteOrCancel(post)}
                          >
                            {isBusy
                              ? isDraftOrPending
                                ? 'Deleting...'
                                : 'Cancelling...'
                              : isDraftOrPending
                                ? 'Confirm delete'
                                : 'Confirm cancel'}
                          </button>
                          <button
                            type="button"
                            class="postinger-btn postinger-btn-secondary postinger-btn-sm"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteId(null)}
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
                            clearInlineEditors();
                            setConfirmDeleteId(post.id);
                          }}
                        >
                          {isDraftOrPending ? 'Delete' : 'Cancel'}
                        </button>
                      )
                    ) : null}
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
