import type {
  ApprovePostInput,
  Platform,
  PresignUploadInput,
  RejectPostInput,
  RestCreatePostInput,
  RestUpdatePostInput,
  SubmitForApprovalInput,
} from '@postinger/shared';
import { loadCredentials, saveCredentials } from './config';
import { EXIT_CODES, type FieldError, type ResolvedAuth } from './types';

export type FetchFn = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface RefreshedTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: string;
}

export interface PostingerClientOptions {
  auth: ResolvedAuth;
  fetchFn?: FetchFn;
  onTokenRefresh?: (tokens: RefreshedTokens, auth: ResolvedAuth) => Promise<void> | void;
  configPath?: string;
  now?: () => number;
}

export interface RequestOptions {
  query?: Record<string, string | number | undefined>;
  body?: unknown;
  idempotencyKey?: string;
}

export interface PaginationMeta {
  limit: number;
  nextCursor: string | null;
  hasMore: boolean;
}

export interface PaginatedResponse<T> {
  data: T[];
  pagination: PaginationMeta;
}

export interface WhoamiResponse {
  workspace: {
    id: string;
    name: string;
    role: string;
  };
  user: {
    id: string;
    email: string;
  };
  auth: {
    type: 'oauth' | 'static';
    tokenId: string;
    label: string | null;
    scopes: string[];
  };
}

export interface SocialAccountItem {
  id: string;
  platform: Platform;
  platform_account_id: string;
  account_name: string;
  avatar_url: string | null;
  status: string;
  token_expires_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MediaAssetItem {
  id: string;
  user_id: string;
  object_key: string;
  content_type: string;
  size_bytes: number;
  status: string;
  attached_post_id?: string | null;
  created_at: string;
  previewUrl?: string | null;
}

export interface PresignUploadResponse {
  asset: MediaAssetItem;
  uploadUrl: string;
  publicUrl: string;
  expiresIn: number;
}

export interface DeleteMediaResponse {
  id: string;
  deleted: boolean;
}

export interface PostTargetItem {
  id: string;
  post_id: string;
  social_account_id: string;
  platform: Platform;
  status: string;
  attempts?: number;
  next_retry_at?: string | null;
  external_post_id?: string | null;
  last_error?: string | null;
  published_at?: string | null;
  social_accounts?: {
    id: string;
    platform: Platform;
    platform_account_id: string;
    account_name: string;
    avatar_url: string | null;
    status: string;
  } | null;
}

export interface PostItem {
  id: string;
  user_id?: string;
  caption: string;
  media_asset_ids?: string[];
  scheduled_at: string | null;
  status: string;
  platform_options?: Record<string, unknown>;
  submitted_by?: string | null;
  submitted_at?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  rejection_reason?: string | null;
  created_at: string;
  updated_at?: string;
  post_targets?: PostTargetItem[];
}

export type CreatePostRequest = Omit<
  RestCreatePostInput,
  'caption' | 'targetAccountIds' | 'mediaAssetIds' | 'platformOptions' | 'publishNow'
> &
  Partial<
    Pick<
      RestCreatePostInput,
      'caption' | 'targetAccountIds' | 'mediaAssetIds' | 'platformOptions' | 'publishNow'
    >
  >;

export interface CreatePostResponse {
  post: PostItem;
  targets: PostTargetItem[];
  dispatch: 'scheduled' | 'immediate' | 'fallback' | 'draft' | 'pending_approval';
}

export interface ApprovePostResponse {
  post: PostItem;
  dispatch: 'immediate' | 'fallback' | 'scheduled';
}

export interface PublishPostResponse {
  post: PostItem;
  dispatch: 'immediate' | 'fallback' | 'scheduled';
}

export interface DeletePostResponse {
  id: string;
  status: string;
}

export interface AnalyticsOverviewResponse {
  range: '7d' | '30d' | '90d';
  from: string;
  to: string;
  totals: {
    publishedPosts: number;
    publishedTargets: number;
    views: number | null;
    impressions: number | null;
    reach: number | null;
    likes: number | null;
    comments: number | null;
    shares: number | null;
    saves: number | null;
    lastSyncedAt: string | null;
  };
  byPlatform: Array<Record<string, number | string | null>>;
  topPosts: Array<Record<string, unknown>>;
  syncHealth: {
    permissionRequired: number;
  };
}

export interface AnalyticsSyncResponse {
  synced: number;
  permissionRequired: number;
  unavailable: number;
  failed: number;
}

export interface ListAccountsQuery {
  platform?: string;
  status?: string;
  limit?: number;
  cursor?: string;
}

export interface ListMediaQuery {
  status?: string;
  limit?: number;
  cursor?: string;
}

export interface ListPostsQuery {
  status?: string;
  from?: string;
  to?: string;
  limit?: number;
  cursor?: string;
}

export interface AnalyticsOverviewQuery {
  range?: string;
  platform?: string;
  accountId?: string;
}

export interface ListAnalyticsPostsQuery extends AnalyticsOverviewQuery {
  limit?: number;
  cursor?: string;
}

export interface CliErrorOptions {
  status?: number;
  code: string;
  exitCode: 1 | 2 | 3;
  errors?: FieldError[];
  retryAfter?: number;
}

export class CliError extends Error {
  readonly status?: number;
  readonly code: string;
  readonly exitCode: 1 | 2 | 3;
  readonly errors?: FieldError[];
  readonly retryAfter?: number;

  constructor(message: string, opts: CliErrorOptions) {
    super(message);
    this.name = 'CliError';
    this.status = opts.status;
    this.code = opts.code;
    this.exitCode = opts.exitCode;
    if (opts.errors && opts.errors.length > 0) {
      this.errors = opts.errors;
    }
    if (opts.retryAfter !== undefined) {
      this.retryAfter = opts.retryAfter;
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function statusToDefaultCode(status: number): string {
  if (status === 400) return 'VALIDATION_ERROR';
  if (status === 401) return 'UNAUTHORIZED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409) return 'CONFLICT';
  if (status === 422) return 'UNPROCESSABLE_ENTITY';
  if (status === 429) return 'RATE_LIMIT_EXCEEDED';
  if (status >= 500) return 'INTERNAL_ERROR';
  return 'API_ERROR';
}

function parseFieldErrors(raw: unknown): FieldError[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }

  const parsed: FieldError[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.message !== 'string') {
      continue;
    }
    const entry: FieldError = { message: item.message };
    if (typeof item.field === 'string' && item.field.length > 0) {
      entry.field = item.field;
    }
    parsed.push(entry);
  }

  return parsed.length > 0 ? parsed : undefined;
}

function parseRetryAfter(res: Response): number | undefined {
  const header = res.headers.get('Retry-After');
  if (!header) {
    return undefined;
  }
  const seconds = Number(header.trim());
  if (Number.isFinite(seconds) && seconds >= 0) {
    return seconds;
  }
  return undefined;
}

function tryParseJson(rawText: string): unknown {
  if (!rawText) {
    return null;
  }
  try {
    return JSON.parse(rawText) as unknown;
  } catch {
    return null;
  }
}

async function parseErrorResponse(
  res: Response,
  overrideExitCode?: 1 | 2 | 3
): Promise<CliError> {
  const rawText = await res.text().catch(() => '');
  const parsed = tryParseJson(rawText);
  const body = isRecord(parsed) ? parsed : null;

  const status = res.status;
  const exitCode: 1 | 2 | 3 =
    overrideExitCode ??
    (status === 401 || status === 403 ? EXIT_CODES.AUTH : EXIT_CODES.ERROR);

  const code =
    (body && typeof body.code === 'string' && body.code) ||
    (body && typeof body.error === 'string' && body.error) ||
    statusToDefaultCode(status);

  const message =
    (body && typeof body.detail === 'string' && body.detail) ||
    (body && typeof body.error_description === 'string' && body.error_description) ||
    (body && typeof body.message === 'string' && body.message) ||
    (body && typeof body.title === 'string' && body.title) ||
    rawText.trim() ||
    `HTTP ${status} ${res.statusText || 'Error'}`.trim();

  const errors = body ? parseFieldErrors(body.errors) : undefined;
  const retryAfter = status === 429 ? parseRetryAfter(res) : undefined;

  return new CliError(message, {
    status,
    code,
    exitCode,
    errors,
    retryAfter,
  });
}

async function persistRefreshedProfile(
  profileName: string,
  tokens: RefreshedTokens,
  configPath?: string
): Promise<void> {
  const creds = await loadCredentials(configPath);
  const existing = creds.profiles[profileName];
  if (!existing) {
    return;
  }

  creds.profiles[profileName] = {
    ...existing,
    accessToken: tokens.accessToken,
    ...(tokens.refreshToken !== undefined ? { refreshToken: tokens.refreshToken } : {}),
    ...(tokens.expiresAt !== undefined ? { expiresAt: tokens.expiresAt } : {}),
  };

  await saveCredentials(creds, configPath);
}

export class PostingerClient {
  private auth: ResolvedAuth;
  private readonly fetchFn: FetchFn;
  private readonly onTokenRefresh?: (
    tokens: RefreshedTokens,
    auth: ResolvedAuth
  ) => Promise<void> | void;
  private readonly configPath?: string;
  private readonly now: () => number;
  private refreshPromise: Promise<void> | null = null;

  constructor(opts: PostingerClientOptions) {
    this.auth = { ...opts.auth };
    this.fetchFn = opts.fetchFn ?? globalThis.fetch.bind(globalThis);
    this.onTokenRefresh = opts.onTokenRefresh;
    this.configPath = opts.configPath;
    this.now = opts.now ?? (() => Date.now());
  }

  getAuth(): ResolvedAuth {
    return { ...this.auth };
  }

  private getBaseUrl(): string {
    return this.auth.apiUrl.replace(/\/+$/, '');
  }

  private buildUrl(path: string, query?: Record<string, string | number | undefined>): string {
    const normalizedPath = path.startsWith('/v1/api')
      ? path
      : path.startsWith('/')
        ? `/v1/api${path}`
        : `/v1/api/${path}`;

    const url = new URL(`${this.getBaseUrl()}${normalizedPath}`);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined) {
          url.searchParams.set(key, String(value));
        }
      }
    }
    return url.toString();
  }

  private isOAuthExpired(): boolean {
    if (this.auth.authType !== 'oauth' || !this.auth.expiresAt) {
      return false;
    }
    const expiresAtMs = Date.parse(this.auth.expiresAt);
    return !Number.isNaN(expiresAtMs) && expiresAtMs <= this.now();
  }

  private async refreshOAuthToken(expectedOldToken: string): Promise<void> {
    if (this.auth.token !== expectedOldToken) {
      return;
    }

    if (!this.refreshPromise) {
      this.refreshPromise = this.performTokenRefresh().finally(() => {
        this.refreshPromise = null;
      });
    }

    await this.refreshPromise;
  }

  private async performTokenRefresh(): Promise<void> {
    if (this.auth.authType !== 'oauth') {
      return;
    }

    if (!this.auth.refreshToken) {
      throw new CliError(
        'OAuth access token expired and no refresh token is available. Run "postinger auth login" again.',
        {
          status: 401,
          code: 'UNAUTHORIZED',
          exitCode: EXIT_CODES.AUTH,
        }
      );
    }

    const params = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: this.auth.refreshToken,
    });
    if (this.auth.clientId) {
      params.set('client_id', this.auth.clientId);
    }

    let res: Response;
    try {
      res = await this.fetchFn(`${this.getBaseUrl()}/oauth/token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: params.toString(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error during OAuth refresh';
      throw new CliError(msg, {
        code: 'OAUTH_REFRESH_FAILED',
        exitCode: EXIT_CODES.AUTH,
      });
    }

    if (!res.ok) {
      throw await parseErrorResponse(res, EXIT_CODES.AUTH);
    }

    const rawText = await res.text().catch(() => '');
    const parsed = tryParseJson(rawText);
    if (!isRecord(parsed) || typeof parsed.access_token !== 'string' || !parsed.access_token) {
      throw new CliError('Invalid token response from /oauth/token', {
        status: res.status,
        code: 'OAUTH_REFRESH_FAILED',
        exitCode: EXIT_CODES.AUTH,
      });
    }

    const nextRefreshToken =
      typeof parsed.refresh_token === 'string' && parsed.refresh_token.length > 0
        ? parsed.refresh_token
        : this.auth.refreshToken;

    const nextExpiresAt =
      typeof parsed.expires_in === 'number' && Number.isFinite(parsed.expires_in)
        ? new Date(this.now() + parsed.expires_in * 1000).toISOString()
        : undefined;

    const rotated: RefreshedTokens = {
      accessToken: parsed.access_token,
      ...(nextRefreshToken !== undefined ? { refreshToken: nextRefreshToken } : {}),
      ...(nextExpiresAt !== undefined ? { expiresAt: nextExpiresAt } : {}),
    };

    this.auth = {
      ...this.auth,
      token: rotated.accessToken,
      ...(rotated.refreshToken !== undefined ? { refreshToken: rotated.refreshToken } : {}),
      ...(rotated.expiresAt !== undefined ? { expiresAt: rotated.expiresAt } : {}),
    };

    if (this.onTokenRefresh) {
      await this.onTokenRefresh(rotated, this.getAuth());
    } else if (this.auth.source === 'profile' && this.auth.profileName) {
      await persistRefreshedProfile(this.auth.profileName, rotated, this.configPath);
    }
  }

  private async executeFetch(
    url: string,
    method: string,
    body: unknown,
    idempotencyKey?: string
  ): Promise<{ res: Response; tokenUsed: string }> {
    const tokenUsed = this.auth.token;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${tokenUsed}`,
      Accept: 'application/json, application/problem+json',
    };

    if (idempotencyKey) {
      headers['Idempotency-Key'] = idempotencyKey;
    }

    let serializedBody: string | undefined;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      serializedBody = JSON.stringify(body);
    }

    let res: Response;
    try {
      res = await this.fetchFn(url, {
        method,
        headers,
        body: serializedBody,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network request failed';
      throw new CliError(msg, {
        code: 'NETWORK_ERROR',
        exitCode: EXIT_CODES.ERROR,
      });
    }

    return { res, tokenUsed };
  }

  async request<T>(method: string, path: string, opts?: RequestOptions): Promise<T> {
    const upperMethod = method.toUpperCase();
    const url = this.buildUrl(path, opts?.query);
    const idempotencyKey =
      opts?.idempotencyKey ?? (upperMethod === 'POST' ? crypto.randomUUID() : undefined);

    let refreshedBeforeRequest = false;
    if (this.isOAuthExpired()) {
      await this.refreshOAuthToken(this.auth.token);
      refreshedBeforeRequest = true;
    }

    let { res, tokenUsed } = await this.executeFetch(url, upperMethod, opts?.body, idempotencyKey);

    if (res.status === 401 && this.auth.authType === 'oauth' && !refreshedBeforeRequest) {
      await this.refreshOAuthToken(tokenUsed);
      ({ res } = await this.executeFetch(url, upperMethod, opts?.body, idempotencyKey));
    }

    if (!res.ok) {
      throw await parseErrorResponse(res);
    }

    if (res.status === 204) {
      return undefined as T;
    }

    const rawText = await res.text();
    if (!rawText) {
      return undefined as T;
    }

    const parsed = tryParseJson(rawText);
    if (parsed === null && rawText.trim() !== 'null') {
      throw new CliError('Received non-JSON response from API', {
        status: res.status,
        code: 'INVALID_RESPONSE',
        exitCode: EXIT_CODES.ERROR,
      });
    }

    return parsed as T;
  }

  whoami(): Promise<WhoamiResponse> {
    return this.request<WhoamiResponse>('GET', '/v1/api/whoami');
  }

  listAccounts(query?: ListAccountsQuery): Promise<PaginatedResponse<SocialAccountItem>> {
    return this.request<PaginatedResponse<SocialAccountItem>>('GET', '/v1/api/accounts', {
      query: query ? { ...query } : undefined,
    });
  }

  listMedia(query?: ListMediaQuery): Promise<PaginatedResponse<MediaAssetItem>> {
    return this.request<PaginatedResponse<MediaAssetItem>>('GET', '/v1/api/media', {
      query: query ? { ...query } : undefined,
    });
  }

  getMedia(id: string): Promise<{ asset: MediaAssetItem }> {
    return this.request<{ asset: MediaAssetItem }>(
      'GET',
      `/v1/api/media/${encodeURIComponent(id)}`
    );
  }

  presignUpload(
    input: PresignUploadInput,
    opts?: { idempotencyKey?: string }
  ): Promise<PresignUploadResponse> {
    return this.request<PresignUploadResponse>('POST', '/v1/api/media/uploads', {
      body: input,
      idempotencyKey: opts?.idempotencyKey,
    });
  }

  importMediaFromUrl(url: string): Promise<{ asset: MediaAssetItem }> {
    return this.request<{ asset: MediaAssetItem }>('POST', '/v1/api/media/from-url', {
      body: { url },
    });
  }

  deleteMedia(id: string): Promise<DeleteMediaResponse> {
    return this.request<DeleteMediaResponse>(
      'DELETE',
      `/v1/api/media/${encodeURIComponent(id)}`
    );
  }

  listPosts(query?: ListPostsQuery): Promise<PaginatedResponse<PostItem>> {
    return this.request<PaginatedResponse<PostItem>>('GET', '/v1/api/posts', {
      query: query ? { ...query } : undefined,
    });
  }

  getPost(id: string): Promise<{ post: PostItem }> {
    return this.request<{ post: PostItem }>('GET', `/v1/api/posts/${encodeURIComponent(id)}`);
  }

  createPost(
    input: CreatePostRequest,
    opts?: { idempotencyKey?: string }
  ): Promise<CreatePostResponse> {
    return this.request<CreatePostResponse>('POST', '/v1/api/posts', {
      body: input,
      idempotencyKey: opts?.idempotencyKey,
    });
  }

  updatePost(id: string, input: RestUpdatePostInput): Promise<{ post: PostItem }> {
    return this.request<{ post: PostItem }>('PATCH', `/v1/api/posts/${encodeURIComponent(id)}`, {
      body: input,
    });
  }

  submitPost(
    id: string,
    body?: SubmitForApprovalInput,
    opts?: { idempotencyKey?: string }
  ): Promise<{ post: PostItem }> {
    return this.request<{ post: PostItem }>(
      'POST',
      `/v1/api/posts/${encodeURIComponent(id)}/submit`,
      {
        ...(body !== undefined ? { body } : {}),
        idempotencyKey: opts?.idempotencyKey,
      }
    );
  }

  withdrawPost(id: string, opts?: { idempotencyKey?: string }): Promise<{ post: PostItem }> {
    return this.request<{ post: PostItem }>(
      'POST',
      `/v1/api/posts/${encodeURIComponent(id)}/withdraw`,
      {
        idempotencyKey: opts?.idempotencyKey,
      }
    );
  }

  approvePost(
    id: string,
    body?: Partial<ApprovePostInput>,
    opts?: { idempotencyKey?: string }
  ): Promise<ApprovePostResponse> {
    return this.request<ApprovePostResponse>(
      'POST',
      `/v1/api/posts/${encodeURIComponent(id)}/approve`,
      {
        ...(body !== undefined ? { body } : {}),
        idempotencyKey: opts?.idempotencyKey,
      }
    );
  }

  rejectPost(
    id: string,
    body?: RejectPostInput,
    opts?: { idempotencyKey?: string }
  ): Promise<{ post: PostItem }> {
    return this.request<{ post: PostItem }>(
      'POST',
      `/v1/api/posts/${encodeURIComponent(id)}/reject`,
      {
        ...(body !== undefined ? { body } : {}),
        idempotencyKey: opts?.idempotencyKey,
      }
    );
  }

  publishPost(id: string, opts?: { idempotencyKey?: string }): Promise<PublishPostResponse> {
    return this.request<PublishPostResponse>(
      'POST',
      `/v1/api/posts/${encodeURIComponent(id)}/publish`,
      {
        idempotencyKey: opts?.idempotencyKey,
      }
    );
  }

  deletePost(id: string): Promise<DeletePostResponse> {
    return this.request<DeletePostResponse>('DELETE', `/v1/api/posts/${encodeURIComponent(id)}`);
  }

  getAnalyticsOverview(query?: AnalyticsOverviewQuery): Promise<AnalyticsOverviewResponse> {
    return this.request<AnalyticsOverviewResponse>('GET', '/v1/api/analytics/overview', {
      query: query ? { ...query } : undefined,
    });
  }

  listAnalyticsPosts(
    query?: ListAnalyticsPostsQuery
  ): Promise<PaginatedResponse<Record<string, unknown>>> {
    return this.request<PaginatedResponse<Record<string, unknown>>>(
      'GET',
      '/v1/api/analytics/posts',
      {
        query: query ? { ...query } : undefined,
      }
    );
  }

  syncAnalytics(opts?: { idempotencyKey?: string }): Promise<AnalyticsSyncResponse> {
    return this.request<AnalyticsSyncResponse>('POST', '/v1/api/analytics/sync', {
      idempotencyKey: opts?.idempotencyKey,
    });
  }
}
