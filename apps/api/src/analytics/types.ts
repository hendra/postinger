import type { NormalizedPostMetrics, Platform } from '@postinger/shared';

export interface AnalyticsFetchInput {
  platform: Platform;
  accessToken: string;
  platformAccountId: string;
  externalPostId: string;
  publishedAt: string | null;
}

export interface AnalyticsFetchResult {
  metrics: NormalizedPostMetrics;
  raw: Record<string, unknown>;
}

export type AnalyticsFetchErrorCode = 'permission_required' | 'unavailable' | 'rate_limited' | 'provider_error';

export class AnalyticsFetchError extends Error {
  readonly code: AnalyticsFetchErrorCode;
  readonly retryable: boolean;
  readonly status?: number;

  constructor(message: string, opts: { code: AnalyticsFetchErrorCode; retryable: boolean; status?: number }) {
    super(message);
    this.name = 'AnalyticsFetchError';
    this.code = opts.code;
    this.retryable = opts.retryable;
    this.status = opts.status;
  }
}

export type AnalyticsFetcher = (input: AnalyticsFetchInput) => Promise<AnalyticsFetchResult>;

export const emptyMetrics = (): NormalizedPostMetrics => ({
  views: null,
  impressions: null,
  reach: null,
  likes: null,
  comments: null,
  shares: null,
  saves: null,
});
