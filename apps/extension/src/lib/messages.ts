import type { CreateDraftInput, UpdateDraftInput } from '@jadwaloka/shared';
import type {
  CreatePostPayload,
  ScheduledPostItem,
  SocialAccount,
  WorkspaceRole,
  WorkspaceSummary,
} from './api-client';

export type CaptureSource =
  | 'toolbar'
  | 'shortcut'
  | 'context_page'
  | 'context_quote'
  | 'context_image'
  | 'popup';

export interface PageContext {
  title: string;
  url: string;
  description?: string;
  selectionText?: string;
  ogImage?: string;
  images: string[];
  initialImageUrl?: string;
  source: CaptureSource;
}

export interface ExtensionState {
  authenticated: boolean;
  userId: string | null;
  userEmail: string | null;
  workspaces: WorkspaceSummary[];
  activeWorkspaceId: string | null;
  activeWorkspaceRole: WorkspaceRole | null;
  accounts: SocialAccount[];
  scheduledPosts: ScheduledPostItem[];
  draftPosts: ScheduledPostItem[];
  pendingApprovalPosts: ScheduledPostItem[];
}

export type ExtensionMessage =
  | { type: 'GET_STATE' }
  | { type: 'GET_ME' }
  | { type: 'SIGN_IN_EMAIL'; email: string; password: string }
  | { type: 'START_GOOGLE_AUTH' }
  | { type: 'SIGN_OUT' }
  | { type: 'SWITCH_WORKSPACE'; workspaceId: string }
  | { type: 'GET_PINTEREST_BOARDS'; accountId: string }
  | { type: 'LIST_MEDIA' }
  | { type: 'IMPORT_MEDIA_URL'; url: string }
  | { type: 'LIST_POSTS'; status?: string; limit?: number; cursor?: string }
  | { type: 'GET_POST'; postId: string }
  | { type: 'CREATE_POST'; input: CreatePostPayload }
  | { type: 'CREATE_DRAFT'; input: CreateDraftInput }
  | { type: 'UPDATE_POST'; postId: string; input: UpdateDraftInput }
  | { type: 'SUBMIT_POST'; postId: string; scheduledAt?: string | null }
  | { type: 'SUBMIT_POST'; input: CreatePostPayload }
  | { type: 'WITHDRAW_POST'; postId: string }
  | { type: 'APPROVE_POST'; postId: string; scheduledAt?: string; publishNow?: boolean }
  | { type: 'REJECT_POST'; postId: string; reason?: string }
  | { type: 'RESCHEDULE_POST'; postId: string; scheduledAt: string }
  | { type: 'CANCEL_POST'; postId: string }
  | { type: 'DELETE_POST'; postId: string }
  | { type: 'OPEN_MODAL_WITH_CONTEXT'; context: PageContext };

export type ExtensionResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string; status?: number };
