import { describe, expect, it } from 'bun:test';
import { canCancelPost, captionPreview, filterPosts, mediaSummary, summarizePosts, targetDisplayName } from './queue';
import type { Post } from './types';

const basePost: Post = {
  id: 'p1',
  caption: 'Halo dunia',
  media_asset_ids: [],
  scheduled_at: '2026-12-10T03:00:00.000Z',
  status: 'scheduled',
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
  post_targets: [],
};

describe('queue helpers', () => {
  it('filters posts by the requested status bucket', () => {
    const posts: Post[] = [
      { ...basePost, id: '1', status: 'scheduled' },
      { ...basePost, id: '2', status: 'processing' },
      { ...basePost, id: '3', status: 'published' },
      { ...basePost, id: '4', status: 'failed' },
      { ...basePost, id: '5', status: 'partial_failed' },
      { ...basePost, id: '6', status: 'cancelled' },
    ];
    expect(filterPosts(posts, 'all').map((p) => p.id)).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(filterPosts(posts, 'scheduled').map((p) => p.id)).toEqual(['1']);
    expect(filterPosts(posts, 'processing').map((p) => p.id)).toEqual(['2']);
    expect(filterPosts(posts, 'published').map((p) => p.id)).toEqual(['3']);
    expect(filterPosts(posts, 'failed').map((p) => p.id)).toEqual(['4', '5']);
    expect(filterPosts(posts, 'cancelled').map((p) => p.id)).toEqual(['6']);
  });

  it('summarizes only the loaded items', () => {
    const summary = summarizePosts([
      { ...basePost, id: '1', status: 'scheduled' },
      { ...basePost, id: '2', status: 'processing' },
      { ...basePost, id: '3', status: 'published' },
      { ...basePost, id: '4', status: 'partial_failed' },
    ]);
    expect(summary).toEqual({ total: 4, scheduled: 1, processing: 1, published: 1, failed: 1, cancelled: 0 });
  });

  it('only allows cancellation for scheduled or processing posts', () => {
    expect(canCancelPost({ status: 'scheduled' })).toBe(true);
    expect(canCancelPost({ status: 'processing' })).toBe(true);
    expect(canCancelPost({ status: 'published' })).toBe(false);
    expect(canCancelPost({ status: 'failed' })).toBe(false);
    expect(canCancelPost({ status: 'cancelled' })).toBe(false);
  });

  it('builds a safe caption preview without dropping empty captions', () => {
    expect(captionPreview('  hello   world  ', 20)).toEqual({ text: 'hello world', truncated: false });
    expect(captionPreview('kata '.repeat(50), 20).truncated).toBe(true);
    expect(captionPreview('   ')).toEqual({ text: '(Tanpa caption)', truncated: false });
  });

  it('describes media presence without inventing URLs', () => {
    expect(mediaSummary({ media_asset_ids: [] })).toEqual({ hasMedia: false, label: 'Tanpa media' });
    expect(mediaSummary({ media_asset_ids: ['m1'] })).toEqual({ hasMedia: true, label: 'Ada 1 media' });
  });

  it('names targets from the embedded account when available', () => {
    expect(
      targetDisplayName({
        id: 't1', post_id: 'p1', social_account_id: 'a1', platform: 'instagram', status: 'published',
        attempts: 1, next_retry_at: null, external_post_id: null, last_error: null, published_at: null,
        social_accounts: { id: 'a1', platform: 'instagram', platform_account_id: 'ig1', account_name: 'Toko A', avatar_url: null, status: 'connected', token_expires_at: null },
      })
    ).toBe('Instagram · Toko A');
  });
});
