import type {
  CreateDraftInput,
  CreatePostInput,
  Phase1Platform,
  PlatformOptions,
  PostStatus,
  RejectPostInput,
  SubmitForApprovalInput,
  UpdateDraftInput,
} from '@jadwaloka/shared';

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export type WorkspaceRole = 'owner' | 'admin' | 'member';

export interface WorkspaceSummary {
  id: string;
  name: string;
  isPersonal: boolean;
  ownerUserId: string;
  role: WorkspaceRole;
}

export interface MeProfile {
  id: string;
  email?: string;
  full_name?: string | null;
  role?: string;
  timezone?: string;
}

export interface MeWorkspace {
  id: string;
  name: string;
  role: WorkspaceRole;
}

export interface MeResponse {
  profile: MeProfile;
  workspace?: MeWorkspace;
}

export interface SocialAccount {
  id: string;
  platform: Phase1Platform;
  platform_account_id?: string;
  account_name?: string | null;
  avatar_url?: string | null;
  status: string;
}

export interface PinterestBoard {
  id: string;
  name: string;
  description?: string | null;
}

export interface MediaAsset {
  id: string;
  contentType?: string;
  content_type?: string;
  sizeBytes?: number;
  size_bytes?: number;
  publicUrl?: string;
  previewUrl?: string | null;
  preview_url?: string | null;
  objectKey?: string;
  object_key?: string;
  status?: string;
  attached_post_id?: string | null;
}

export interface ScheduledPostTarget {
  id?: string;
  post_id?: string;
  social_account_id?: string;
  platform?: Phase1Platform;
  status?: string;
  platform_options?: Record<string, unknown>;
  social_accounts?: {
    id?: string;
    platform?: Phase1Platform;
    platform_account_id?: string;
    account_name?: string | null;
    avatar_url?: string | null;
    status?: string;
  } | null;
}

export interface ScheduledPostItem {
  id: string;
  user_id?: string;
  caption: string;
  media_asset_ids?: string[];
  scheduled_at: string | null;
  status: PostStatus | string;
  platform_options?: PlatformOptions;
  submitted_by?: string | null;
  submitted_at?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  rejection_reason?: string | null;
  created_at?: string;
  updated_at?: string;
  post_targets?: ScheduledPostTarget[];
}

export type PostItem = ScheduledPostItem;

export interface ScheduledPostsPage {
  items: ScheduledPostItem[];
  nextCursor: string | null;
}

export type PostDispatchMode =
  | 'scheduled'
  | 'immediate'
  | 'fallback'
  | 'draft'
  | 'pending_approval';

export interface CreatePostResponse {
  post: ScheduledPostItem;
  targets: unknown[];
  dispatch: PostDispatchMode;
}

export interface ApprovePostPayload {
  scheduledAt?: string;
  publishNow?: boolean;
}

export interface ApprovePostResponse {
  post: ScheduledPostItem;
  dispatch: 'scheduled' | 'immediate' | 'fallback';
}

export interface DeletePostResponse {
  ok: boolean;
  id?: string;
  action?: 'deleted' | 'cancelled';
}

export type CreatePostPayload =
  | CreatePostInput
  | (CreateDraftInput & {
      status?: 'draft' | 'pending_approval';
      saveAsDraft?: boolean;
    });

export interface ListPostsOptions {
  status?: string;
  limit?: number;
  cursor?: string;
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface ApiClientDeps {
  baseUrl: string;
  getAccessToken: () => Promise<string | null>;
  getWorkspaceId: () => Promise<string | null>;
  fetchImpl?: FetchLike;
}

export interface ExtensionApiClient {
  getMe(): Promise<MeResponse>;
  listWorkspaces(): Promise<WorkspaceSummary[]>;
  listAccounts(): Promise<SocialAccount[]>;
  listPinterestBoards(accountId: string): Promise<PinterestBoard[]>;
  listMedia(): Promise<MediaAsset[]>;
  listPosts(options?: ListPostsOptions): Promise<ScheduledPostsPage>;
  listScheduledPosts(limit?: number): Promise<ScheduledPostsPage>;
  getPost(postId: string): Promise<ScheduledPostItem>;
  importMediaFromUrl(url: string): Promise<MediaAsset>;
  createPost(input: CreatePostPayload): Promise<CreatePostResponse>;
  createDraft(input: CreateDraftInput): Promise<CreatePostResponse>;
  updatePost(postId: string, input: UpdateDraftInput): Promise<ScheduledPostItem>;
  submitPost(postId: string, input?: SubmitForApprovalInput): Promise<ScheduledPostItem>;
  withdrawPost(postId: string): Promise<ScheduledPostItem>;
  approvePost(postId: string, input?: ApprovePostPayload): Promise<ApprovePostResponse>;
  rejectPost(postId: string, input?: RejectPostInput): Promise<ScheduledPostItem>;
  reschedulePost(postId: string, scheduledAt: string): Promise<ScheduledPostItem>;
  deletePost(postId: string): Promise<DeletePostResponse>;
  cancelPost(postId: string): Promise<void>;
}

export function createApiClient(deps: ApiClientDeps): ExtensionApiClient {
  const baseUrl = deps.baseUrl.replace(/\/+$/, '');
  const fetchFn = deps.fetchImpl ?? fetch;

  async function request<T>(
    path: string,
    options: {
      method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
      body?: unknown;
      workspaceScoped?: boolean;
    } = {}
  ): Promise<T> {
    const token = await deps.getAccessToken();
    if (!token) {
      throw new ApiError(401, 'Sesi berakhir. Silakan login kembali.');
    }

    const headers = new Headers();
    headers.set('Authorization', `Bearer ${token}`);

    if (options.workspaceScoped !== false) {
      const workspaceId = await deps.getWorkspaceId();
      if (!workspaceId) {
        throw new ApiError(400, 'Workspace aktif belum dipilih.');
      }
      headers.set('X-Workspace-Id', workspaceId);
    }

    let body: string | undefined;
    if (options.body !== undefined) {
      headers.set('Content-Type', 'application/json');
      body = JSON.stringify(options.body);
    }

    const response = await fetchFn(`${baseUrl}${path}`, {
      method: options.method ?? 'GET',
      headers,
      body,
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as
        | { error?: unknown; message?: unknown }
        | null;
      const message =
        (typeof payload?.error === 'string' && payload.error) ||
        (typeof payload?.message === 'string' && payload.message) ||
        `Permintaan gagal (HTTP ${response.status})`;
      throw new ApiError(response.status, message);
    }

    return (await response.json()) as T;
  }

  const client: ExtensionApiClient = {
    async getMe() {
      return request<MeResponse>('/v1/me');
    },

    async listWorkspaces() {
      const data = await request<{ workspaces: WorkspaceSummary[] }>('/v1/workspaces', {
        workspaceScoped: false,
      });
      return data.workspaces;
    },

    async listAccounts() {
      const data = await request<{ accounts: SocialAccount[] }>(
        '/v1/social-accounts?status=connected'
      );
      return data.accounts;
    },

    async listPinterestBoards(accountId: string) {
      const data = await request<{ boards: PinterestBoard[] }>(
        `/v1/social-accounts/${encodeURIComponent(accountId)}/pinterest-boards`
      );
      return data.boards;
    },

    async listMedia() {
      const data = await request<{ items: MediaAsset[] }>('/v1/media');
      return data.items;
    },

    async listPosts(options: ListPostsOptions = {}) {
      const params = new URLSearchParams();
      if (options.status) {
        params.set('status', options.status);
      }
      params.set('limit', String(options.limit ?? 20));
      if (options.cursor) {
        params.set('cursor', options.cursor);
      }
      return request<ScheduledPostsPage>(`/v1/posts?${params.toString()}`);
    },

    async listScheduledPosts(limit = 20) {
      return client.listPosts({ status: 'scheduled', limit });
    },

    async getPost(postId: string) {
      const data = await request<{ post: ScheduledPostItem }>(
        `/v1/posts/${encodeURIComponent(postId)}`
      );
      return data.post;
    },

    async importMediaFromUrl(url: string) {
      const data = await request<{ asset: MediaAsset }>('/v1/uploads/from-url', {
        method: 'POST',
        body: { url },
      });
      return data.asset;
    },

    async createPost(input: CreatePostPayload) {
      return request<CreatePostResponse>('/v1/posts', {
        method: 'POST',
        body: input,
      });
    },

    async createDraft(input: CreateDraftInput) {
      return client.createPost({
        ...input,
        status: 'draft',
        saveAsDraft: true,
      });
    },

    async updatePost(postId: string, input: UpdateDraftInput) {
      const data = await request<{ post: ScheduledPostItem }>(
        `/v1/posts/${encodeURIComponent(postId)}`,
        {
          method: 'PATCH',
          body: input,
        }
      );
      return data.post;
    },

    async submitPost(postId: string, input: SubmitForApprovalInput = {}) {
      const data = await request<{ post: ScheduledPostItem }>(
        `/v1/posts/${encodeURIComponent(postId)}/submit`,
        {
          method: 'POST',
          body: input,
        }
      );
      return data.post;
    },

    async withdrawPost(postId: string) {
      const data = await request<{ post: ScheduledPostItem }>(
        `/v1/posts/${encodeURIComponent(postId)}/withdraw`,
        {
          method: 'POST',
          body: {},
        }
      );
      return data.post;
    },

    async approvePost(postId: string, input: ApprovePostPayload = {}) {
      return request<ApprovePostResponse>(
        `/v1/posts/${encodeURIComponent(postId)}/approve`,
        {
          method: 'POST',
          body: input,
        }
      );
    },

    async rejectPost(postId: string, input: RejectPostInput = {}) {
      const data = await request<{ post: ScheduledPostItem }>(
        `/v1/posts/${encodeURIComponent(postId)}/reject`,
        {
          method: 'POST',
          body: input,
        }
      );
      return data.post;
    },

    async reschedulePost(postId: string, scheduledAt: string) {
      return client.updatePost(postId, { scheduledAt });
    },

    async deletePost(postId: string) {
      return request<DeletePostResponse>(`/v1/posts/${encodeURIComponent(postId)}`, {
        method: 'DELETE',
      });
    },

    async cancelPost(postId: string) {
      await client.deletePost(postId);
    },
  };

  return client;
}
