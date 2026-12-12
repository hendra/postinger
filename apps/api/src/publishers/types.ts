import type { Platform } from '@postinger/shared';

export interface PublishMediaItem {
  url: string;
  contentType: string;
  sizeBytes: number;
}

export interface PublishInput {
  platform: Platform;
  accessToken: string;
  platformAccountId: string;
  caption: string;
  options: Record<string, unknown>;
  media: PublishMediaItem | null;
  mediaItems?: PublishMediaItem[];
}

export interface PublishResult { externalPostId: string; }

export type ProviderErrorCategory =
  | 'authentication'
  | 'authorization'
  | 'validation'
  | 'rate_limit'
  | 'quota_exceeded'
  | 'media_processing'
  | 'network'
  | 'timeout'
  | 'provider_unavailable'
  | 'unknown';

export class PublisherError extends Error {
  retryable: boolean;
  status?: number;
  code?: string;
  deferral?: 'youtube_quota';
  providerCode?: string;
  providerSubcode?: string;
  providerType?: string;
  providerTraceId?: string;
  providerRequestId?: string;
  errorCategory?: ProviderErrorCategory;
  constructor(message: string, opts: {
    retryable: boolean;
    status?: number;
    code?: string;
    deferral?: 'youtube_quota';
    providerCode?: string;
    providerSubcode?: string;
    providerType?: string;
    providerTraceId?: string;
    providerRequestId?: string;
    errorCategory?: ProviderErrorCategory;
  }) {
    super(message);
    this.name = 'PublisherError';
    this.retryable = opts.retryable;
    this.status = opts.status;
    this.code = opts.code;
    this.deferral = opts.deferral;
    this.providerCode = opts.providerCode;
    this.providerSubcode = opts.providerSubcode;
    this.providerType = opts.providerType;
    this.providerTraceId = opts.providerTraceId;
    this.providerRequestId = opts.providerRequestId;
    this.errorCategory = opts.errorCategory;
  }
}

export interface SocialPublisher {
  publish(input: PublishInput): Promise<PublishResult>;
}
