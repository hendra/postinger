import type { Platform } from '@postinger/shared';

export interface PublishInput {
  platform: Platform;
  accessToken: string;
  platformAccountId: string;
  caption: string;
  options: Record<string, unknown>;
  media: { url: string; contentType: string; sizeBytes: number } | null;
}

export interface PublishResult { externalPostId: string; }

export class PublisherError extends Error {
  retryable: boolean;
  status?: number;
  code?: string;
  deferral?: 'youtube_quota';
  constructor(message: string, opts: { retryable: boolean; status?: number; code?: string; deferral?: 'youtube_quota' }) {
    super(message);
    this.name = 'PublisherError';
    this.retryable = opts.retryable;
    this.status = opts.status;
    this.code = opts.code;
    this.deferral = opts.deferral;
  }
}

export interface SocialPublisher {
  publish(input: PublishInput): Promise<PublishResult>;
}
