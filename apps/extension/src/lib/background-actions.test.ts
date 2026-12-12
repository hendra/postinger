import { describe, expect, it, mock } from 'bun:test';
import type { ExtensionApiClient } from './api-client';
import {
  buildWorkspaceExtensionState,
  dispatchApiExtensionMessage,
} from './background-actions';

function createMockApiClient(overrides: Partial<ExtensionApiClient> = {}): ExtensionApiClient {
  return {
    getMe: mock(async () => ({
      profile: { id: 'user-1', email: 'member@jadwaloka.id' },
      workspace: { id: 'ws-team', name: 'Team WS', role: 'member' as const },
    })),
    listWorkspaces: mock(async () => [
      {
        id: 'ws-personal',
        name: 'Personal',
        isPersonal: true,
        ownerUserId: 'user-1',
        role: 'owner' as const,
      },
      {
        id: 'ws-team',
        name: 'Team WS',
        isPersonal: false,
        ownerUserId: 'user-owner',
        role: 'member' as const,
      },
    ]),
    listAccounts: mock(async () => [
      { id: 'acc-1', platform: 'facebook' as const, status: 'connected' },
    ]),
    listPinterestBoards: mock(async () => []),
    listMedia: mock(async () => []),
    listPosts: mock(async ({ status } = {}) => {
      if (status === 'scheduled') {
        return {
          items: [
            {
              id: 'p-sched',
              caption: 'Scheduled',
              scheduled_at: '2026-12-08T09:00:00.000Z',
              status: 'scheduled',
            },
          ],
          nextCursor: null,
        };
      }
      return {
        items: [
          {
            id: 'p-draft',
            user_id: 'user-1',
            caption: 'Draft idea',
            scheduled_at: null,
            status: 'draft',
            rejection_reason: 'Need clearer CTA',
          },
          {
            id: 'p-pending',
            user_id: 'user-1',
            caption: 'Ready for review',
            scheduled_at: null,
            status: 'pending_approval',
          },
        ],
        nextCursor: null,
      };
    }),
    listScheduledPosts: mock(async () => ({ items: [], nextCursor: null })),
    getPost: mock(async () => ({
      id: 'p-draft',
      caption: 'Draft idea',
      scheduled_at: null,
      status: 'draft',
    })),
    importMediaFromUrl: mock(async () => ({ id: 'asset-1' })),
    createPost: mock(async () => ({
      post: { id: 'p-new', caption: 'New', scheduled_at: null, status: 'pending_approval' },
      targets: [],
      dispatch: 'pending_approval' as const,
    })),
    createDraft: mock(async () => ({
      post: { id: 'p-draft', caption: 'Draft', scheduled_at: null, status: 'draft' },
      targets: [],
      dispatch: 'draft' as const,
    })),
    updatePost: mock(async () => ({
      id: 'p-draft',
      caption: 'Updated',
      scheduled_at: null,
      status: 'draft',
    })),
    submitPost: mock(async () => ({
      id: 'p-draft',
      caption: 'Updated',
      scheduled_at: null,
      status: 'pending_approval',
    })),
    withdrawPost: mock(async () => ({
      id: 'p-pending',
      caption: 'Ready for review',
      scheduled_at: null,
      status: 'draft',
    })),
    approvePost: mock(async () => ({
      post: {
        id: 'p-pending',
        caption: 'Ready for review',
        scheduled_at: '2026-12-09T09:00:00.000Z',
        status: 'scheduled',
      },
      dispatch: 'scheduled' as const,
    })),
    rejectPost: mock(async () => ({
      id: 'p-pending',
      caption: 'Ready for review',
      scheduled_at: null,
      status: 'draft',
      rejection_reason: 'Fix typo',
    })),
    reschedulePost: mock(async () => ({
      id: 'p-sched',
      caption: 'Scheduled',
      scheduled_at: '2026-12-10T09:00:00.000Z',
      status: 'scheduled',
    })),
    deletePost: mock(async () => ({ ok: true, id: 'p-draft', action: 'deleted' as const })),
    cancelPost: mock(async () => {}),
    ...overrides,
  };
}

describe('extension background actions', () => {
  it('builds ExtensionState with activeWorkspaceRole, userId, drafts, and approvals', async () => {
    const apiClient = createMockApiClient();
    let storedWorkspaceId: string | null = 'ws-team';

    const state = await buildWorkspaceExtensionState({
      apiClient,
      userId: null,
      userEmail: 'fallback@jadwaloka.id',
      getStoredWorkspaceId: async () => storedWorkspaceId,
      setStoredWorkspaceId: async (id) => {
        storedWorkspaceId = id;
      },
    });

    expect(state.authenticated).toBe(true);
    expect(state.userId).toBe('user-1');
    expect(state.userEmail).toBe('member@jadwaloka.id');
    expect(state.activeWorkspaceId).toBe('ws-team');
    expect(state.activeWorkspaceRole).toBe('member');
    expect(state.scheduledPosts.map((p) => p.id)).toEqual(['p-sched']);
    expect(state.draftPosts.map((p) => p.id)).toEqual(['p-draft']);
    expect(state.pendingApprovalPosts.map((p) => p.id)).toEqual(['p-pending']);
  });

  it('routes draft, approval, list, and me messages to ExtensionApiClient', async () => {
    const apiClient = createMockApiClient();

    await dispatchApiExtensionMessage(apiClient, { type: 'GET_ME' });
    expect(apiClient.getMe).toHaveBeenCalledTimes(1);

    await dispatchApiExtensionMessage(apiClient, {
      type: 'LIST_POSTS',
      status: 'draft',
      limit: 50,
    });
    expect(apiClient.listPosts).toHaveBeenCalledWith({
      status: 'draft',
      limit: 50,
      cursor: undefined,
    });

    await dispatchApiExtensionMessage(apiClient, {
      type: 'CREATE_DRAFT',
      input: {
        caption: 'Idea',
        targetAccountIds: [],
        mediaAssetIds: [],
        platformOptions: {},
      },
    });
    expect(apiClient.createDraft).toHaveBeenCalledTimes(1);

    await dispatchApiExtensionMessage(apiClient, {
      type: 'UPDATE_POST',
      postId: 'p-draft',
      input: { caption: 'Revised' },
    });
    expect(apiClient.updatePost).toHaveBeenCalledWith('p-draft', { caption: 'Revised' });

    await dispatchApiExtensionMessage(apiClient, {
      type: 'SUBMIT_POST',
      postId: 'p-draft',
      scheduledAt: null,
    });
    expect(apiClient.submitPost).toHaveBeenCalledWith('p-draft', { scheduledAt: null });

    await dispatchApiExtensionMessage(apiClient, {
      type: 'WITHDRAW_POST',
      postId: 'p-pending',
    });
    expect(apiClient.withdrawPost).toHaveBeenCalledWith('p-pending');

    await dispatchApiExtensionMessage(apiClient, {
      type: 'APPROVE_POST',
      postId: 'p-pending',
      publishNow: true,
    });
    expect(apiClient.approvePost).toHaveBeenCalledWith('p-pending', { publishNow: true });

    await dispatchApiExtensionMessage(apiClient, {
      type: 'REJECT_POST',
      postId: 'p-pending',
      reason: '  Fix typo  ',
    });
    expect(apiClient.rejectPost).toHaveBeenCalledWith('p-pending', { reason: 'Fix typo' });

    await dispatchApiExtensionMessage(apiClient, {
      type: 'REJECT_POST',
      postId: 'p-pending',
      reason: '   ',
    });
    expect(apiClient.rejectPost).toHaveBeenLastCalledWith('p-pending', {});

    const delRes = await dispatchApiExtensionMessage(apiClient, {
      type: 'DELETE_POST',
      postId: 'p-draft',
    });
    expect(delRes).toEqual({ ok: true, id: 'p-draft', action: 'deleted' });

    const cancelRes = await dispatchApiExtensionMessage(apiClient, {
      type: 'CANCEL_POST',
      postId: 'p-sched',
    });
    expect(cancelRes).toEqual({ cancelled: true });
  });
});
