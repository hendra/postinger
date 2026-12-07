import type { ExtensionApiClient } from './api-client';
import type { ExtensionMessage, ExtensionState } from './messages';

export function createUnauthenticatedExtensionState(): ExtensionState {
  return {
    authenticated: false,
    userId: null,
    userEmail: null,
    workspaces: [],
    activeWorkspaceId: null,
    activeWorkspaceRole: null,
    accounts: [],
    scheduledPosts: [],
    draftPosts: [],
    pendingApprovalPosts: [],
  };
}

export async function buildWorkspaceExtensionState(params: {
  apiClient: ExtensionApiClient;
  userId: string | null;
  userEmail: string | null;
  getStoredWorkspaceId: () => Promise<string | null>;
  setStoredWorkspaceId: (workspaceId: string | null) => Promise<void>;
}): Promise<ExtensionState> {
  const { apiClient, userId, userEmail, getStoredWorkspaceId, setStoredWorkspaceId } = params;
  const workspaces = await apiClient.listWorkspaces();
  const storedWorkspaceId = await getStoredWorkspaceId();
  const validStored = workspaces.some((ws) => ws.id === storedWorkspaceId);
  const activeWorkspaceId = validStored
    ? storedWorkspaceId
    : (workspaces.find((ws) => ws.isPersonal)?.id ?? workspaces[0]?.id ?? null);

  if (activeWorkspaceId !== storedWorkspaceId) {
    await setStoredWorkspaceId(activeWorkspaceId);
  }

  if (!activeWorkspaceId) {
    return {
      authenticated: true,
      userId,
      userEmail,
      workspaces,
      activeWorkspaceId: null,
      activeWorkspaceRole: null,
      accounts: [],
      scheduledPosts: [],
      draftPosts: [],
      pendingApprovalPosts: [],
    };
  }

  const [me, accounts, scheduledPage, draftAndPendingPage] = await Promise.all([
    apiClient.getMe(),
    apiClient.listAccounts(),
    apiClient.listPosts({ status: 'scheduled', limit: 20 }),
    apiClient.listPosts({ status: 'draft,pending_approval', limit: 50 }),
  ]);

  const workspaceFromList = workspaces.find((ws) => ws.id === activeWorkspaceId);
  const activeWorkspaceRole = me.workspace?.role ?? workspaceFromList?.role ?? null;
  const resolvedUserId = me.profile?.id ?? userId;
  const draftPosts = draftAndPendingPage.items.filter((post) => post.status === 'draft');
  const pendingApprovalPosts = draftAndPendingPage.items.filter(
    (post) => post.status === 'pending_approval'
  );

  return {
    authenticated: true,
    userId: resolvedUserId,
    userEmail: me.profile?.email ?? userEmail,
    workspaces,
    activeWorkspaceId,
    activeWorkspaceRole,
    accounts,
    scheduledPosts: scheduledPage.items,
    draftPosts,
    pendingApprovalPosts,
  };
}

export type ApiRoutableMessage = Extract<
  ExtensionMessage,
  {
    type:
      | 'GET_ME'
      | 'GET_PINTEREST_BOARDS'
      | 'LIST_MEDIA'
      | 'IMPORT_MEDIA_URL'
      | 'LIST_POSTS'
      | 'GET_POST'
      | 'CREATE_POST'
      | 'CREATE_DRAFT'
      | 'UPDATE_POST'
      | 'SUBMIT_POST'
      | 'WITHDRAW_POST'
      | 'APPROVE_POST'
      | 'REJECT_POST'
      | 'RESCHEDULE_POST'
      | 'CANCEL_POST'
      | 'DELETE_POST';
  }
>;

export async function dispatchApiExtensionMessage(
  apiClient: ExtensionApiClient,
  message: ApiRoutableMessage
): Promise<unknown> {
  switch (message.type) {
    case 'GET_ME':
      return apiClient.getMe();

    case 'GET_PINTEREST_BOARDS':
      return apiClient.listPinterestBoards(message.accountId);

    case 'LIST_MEDIA':
      return apiClient.listMedia();

    case 'IMPORT_MEDIA_URL':
      return apiClient.importMediaFromUrl(message.url);

    case 'LIST_POSTS':
      return apiClient.listPosts({
        status: message.status,
        limit: message.limit,
        cursor: message.cursor,
      });

    case 'GET_POST':
      return apiClient.getPost(message.postId);

    case 'CREATE_POST':
      return apiClient.createPost(message.input);

    case 'CREATE_DRAFT':
      return apiClient.createDraft(message.input);

    case 'UPDATE_POST':
      return apiClient.updatePost(message.postId, message.input);

    case 'SUBMIT_POST':
      if ('postId' in message) {
        return apiClient.submitPost(
          message.postId,
          message.scheduledAt !== undefined ? { scheduledAt: message.scheduledAt } : {}
        );
      }
      return apiClient.createPost(message.input);

    case 'WITHDRAW_POST':
      return apiClient.withdrawPost(message.postId);

    case 'APPROVE_POST':
      return apiClient.approvePost(message.postId, {
        ...(message.scheduledAt !== undefined ? { scheduledAt: message.scheduledAt } : {}),
        ...(message.publishNow !== undefined ? { publishNow: message.publishNow } : {}),
      });

    case 'REJECT_POST': {
      const reason = message.reason?.trim();
      return apiClient.rejectPost(message.postId, reason ? { reason } : {});
    }

    case 'RESCHEDULE_POST':
      return apiClient.reschedulePost(message.postId, message.scheduledAt);

    case 'DELETE_POST':
      return apiClient.deletePost(message.postId);

    case 'CANCEL_POST':
      await apiClient.deletePost(message.postId);
      return { cancelled: true };
  }
}
