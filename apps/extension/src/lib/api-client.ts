import type { CreatePostInput, Phase1Platform } from '@postinger/shared';

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  isPersonal: boolean;
  ownerUserId: string;
  role: string;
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
  sizeBytes?: number;
  publicUrl?: string;
  objectKey?: string;
}

export interface ScheduledPostTarget {
  id?: string;
  post_id?: string;
  social_account_id?: string;
  platform?: Phase1Platform;
  status?: string;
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
  caption: string;
  scheduled_at: string;
  status: string;
  post_targets?: ScheduledPostTarget[];
}

export interface ScheduledPostsPage {
  items: ScheduledPostItem[];
  nextCursor: string | null;
}

export interface CreatePostResponse {
  post: ScheduledPostItem;
  targets: unknown[];
  dispatch: 'scheduled' | 'immediate' | 'fallback';
}

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface ApiClientDeps {
  baseUrl: string;
  getAccessToken: () => Promise<string | null>;
  getWorkspaceId: () => Promise<string | null>;
  fetchImpl?: FetchLike;
}

export interface ExtensionApiClient {
  listWorkspaces(): Promise<WorkspaceSummary[]>;
  listAccounts(): Promise<SocialAccount[]>;
  listPinterestBoards(accountId: string): Promise<PinterestBoard[]>;
  listScheduledPosts(limit?: number): Promise<ScheduledPostsPage>;
  importMediaFromUrl(url: string): Promise<MediaAsset>;
  createPost(input: CreatePostInput): Promise<CreatePostResponse>;
  reschedulePost(postId: string, scheduledAt: string): Promise<ScheduledPostItem>;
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

  return {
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

    async listScheduledPosts(limit = 20) {
      return request<ScheduledPostsPage>(`/v1/posts?status=scheduled&limit=${limit}`);
    },

    async importMediaFromUrl(url: string) {
      const data = await request<{ asset: MediaAsset }>('/v1/uploads/from-url', {
        method: 'POST',
        body: { url },
      });
      return data.asset;
    },

    async createPost(input: CreatePostInput) {
      return request<CreatePostResponse>('/v1/posts', {
        method: 'POST',
        body: input,
      });
    },

    async reschedulePost(postId: string, scheduledAt: string) {
      const data = await request<{ post: ScheduledPostItem }>(
        `/v1/posts/${encodeURIComponent(postId)}`,
        {
          method: 'PATCH',
          body: { scheduledAt },
        }
      );
      return data.post;
    },

    async cancelPost(postId: string) {
      await request<{ ok: boolean }>(`/v1/posts/${encodeURIComponent(postId)}`, {
        method: 'DELETE',
      });
    },
  };
}
