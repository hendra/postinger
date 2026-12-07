import type { CreatePostInput } from '@postinger/shared';
import type { ScheduledPostItem, SocialAccount, WorkspaceSummary } from './api-client';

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
  userEmail: string | null;
  workspaces: WorkspaceSummary[];
  activeWorkspaceId: string | null;
  accounts: SocialAccount[];
  scheduledPosts: ScheduledPostItem[];
}

export type ExtensionMessage =
  | { type: 'GET_STATE' }
  | { type: 'SIGN_IN_EMAIL'; email: string; password: string }
  | { type: 'START_GOOGLE_AUTH' }
  | { type: 'SIGN_OUT' }
  | { type: 'SWITCH_WORKSPACE'; workspaceId: string }
  | { type: 'GET_PINTEREST_BOARDS'; accountId: string }
  | { type: 'IMPORT_MEDIA_URL'; url: string }
  | { type: 'SUBMIT_POST'; input: CreatePostInput }
  | { type: 'RESCHEDULE_POST'; postId: string; scheduledAt: string }
  | { type: 'CANCEL_POST'; postId: string }
  | { type: 'OPEN_MODAL_WITH_CONTEXT'; context: PageContext };

export type ExtensionResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string; status?: number };
