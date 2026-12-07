import { describe, expect, it } from 'bun:test';
import {
  canApprovePost,
  canCancelPost,
  canDeletePost,
  canEditPost,
  canRejectPost,
  canSubmitPost,
  canWithdrawPost,
  captionPreview,
  draftCompletenessHints,
  filterPosts,
  formatScheduleDisplay,
  mediaSummary,
  parseQueueFilter,
  resolveApproveScheduleDefaults,
  summarizePosts,
  targetDisplayName,
} from './queue';
import type { Post } from './types';

const basePost: Post = {
  id: 'p1',
  user_id: 'u1',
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
      { ...basePost, id: '0', status: 'draft', scheduled_at: null },
      { ...basePost, id: '0b', status: 'pending_approval', scheduled_at: null },
      { ...basePost, id: '1', status: 'scheduled' },
      { ...basePost, id: '2', status: 'processing' },
      { ...basePost, id: '3', status: 'published' },
      { ...basePost, id: '4', status: 'failed' },
      { ...basePost, id: '5', status: 'partial_failed' },
      { ...basePost, id: '6', status: 'cancelled' },
    ];
    expect(filterPosts(posts, 'all').map((p) => p.id)).toEqual(['0', '0b', '1', '2', '3', '4', '5', '6']);
    expect(filterPosts(posts, 'draft').map((p) => p.id)).toEqual(['0']);
    expect(filterPosts(posts, 'pending_approval').map((p) => p.id)).toEqual(['0b']);
    expect(filterPosts(posts, 'scheduled').map((p) => p.id)).toEqual(['1']);
    expect(filterPosts(posts, 'processing').map((p) => p.id)).toEqual(['2']);
    expect(filterPosts(posts, 'published').map((p) => p.id)).toEqual(['3']);
    expect(filterPosts(posts, 'failed').map((p) => p.id)).toEqual(['4', '5']);
    expect(filterPosts(posts, 'cancelled').map((p) => p.id)).toEqual(['6']);
  });

  it('summarizes only the loaded items', () => {
    const summary = summarizePosts([
      { ...basePost, id: '0', status: 'draft', scheduled_at: null },
      { ...basePost, id: '0b', status: 'pending_approval', scheduled_at: null },
      { ...basePost, id: '1', status: 'scheduled' },
      { ...basePost, id: '2', status: 'processing' },
      { ...basePost, id: '3', status: 'published' },
      { ...basePost, id: '4', status: 'partial_failed' },
    ]);
    expect(summary).toEqual({
      total: 6,
      draft: 1,
      pending_approval: 1,
      scheduled: 1,
      processing: 1,
      published: 1,
      failed: 1,
      cancelled: 0,
    });
  });

  it('only allows cancellation for scheduled or processing posts by approvers', () => {
    expect(canCancelPost({ status: 'scheduled' })).toBe(true);
    expect(canCancelPost({ status: 'processing' })).toBe(true);
    expect(canCancelPost({ status: 'scheduled' }, 'member')).toBe(false);
    expect(canCancelPost({ status: 'scheduled' }, 'admin')).toBe(true);
    expect(canCancelPost({ status: 'draft' })).toBe(false);
    expect(canCancelPost({ status: 'pending_approval' })).toBe(false);
    expect(canCancelPost({ status: 'published' })).toBe(false);
    expect(canCancelPost({ status: 'failed' })).toBe(false);
    expect(canCancelPost({ status: 'cancelled' })).toBe(false);
  });

  it('enforces workspace role and ownership rules for draft and approval actions', () => {
    const ownDraft = { status: 'draft' as const, user_id: 'u1' };
    const otherDraft = { status: 'draft' as const, user_id: 'u2' };
    const ownPending = { status: 'pending_approval' as const, user_id: 'u1' };
    const otherPending = { status: 'pending_approval' as const, user_id: 'u2' };

    // Member can edit/submit/delete own draft, withdraw/delete own pending, cannot edit pending or approve/reject
    expect(canEditPost(ownDraft, 'member', 'u1')).toBe(true);
    expect(canEditPost(otherDraft, 'member', 'u1')).toBe(false);
    expect(canEditPost(ownPending, 'member', 'u1')).toBe(false);
    expect(canSubmitPost(ownDraft, 'member', 'u1')).toBe(true);
    expect(canSubmitPost(otherDraft, 'member', 'u1')).toBe(false);
    expect(canWithdrawPost(ownPending, 'member', 'u1')).toBe(true);
    expect(canWithdrawPost(otherPending, 'member', 'u1')).toBe(false);
    expect(canDeletePost(ownDraft, 'member', 'u1')).toBe(true);
    expect(canDeletePost(ownPending, 'member', 'u1')).toBe(true);
    expect(canDeletePost(otherPending, 'member', 'u1')).toBe(false);
    expect(canApprovePost(ownPending, 'member')).toBe(false);
    expect(canRejectPost(ownPending, 'member')).toBe(false);

    // Owner/admin can edit/submit/withdraw/delete/approve/reject across workspace
    for (const approver of ['owner', 'admin'] as const) {
      expect(canEditPost(otherDraft, approver, 'u1')).toBe(true);
      expect(canEditPost(otherPending, approver, 'u1')).toBe(true);
      expect(canSubmitPost(otherDraft, approver, 'u1')).toBe(true);
      expect(canWithdrawPost(otherPending, approver, 'u1')).toBe(true);
      expect(canDeletePost(otherDraft, approver, 'u1')).toBe(true);
      expect(canApprovePost(otherPending, approver)).toBe(true);
      expect(canRejectPost(otherPending, approver)).toBe(true);
    }
  });

  it('parses filter query strings and renders nullable schedule labels and draft hints', () => {
    expect(parseQueueFilter('draft')).toBe('draft');
    expect(parseQueueFilter('pending_approval')).toBe('pending_approval');
    expect(parseQueueFilter('unknown')).toBe('all');
    expect(formatScheduleDisplay(null, 'Asia/Jakarta')).toBe('Belum dijadwalkan');
    expect(formatScheduleDisplay('2026-12-10T03:00:00.000Z', 'Asia/Jakarta')).toContain('WIB');
    expect(draftCompletenessHints({ status: 'draft', scheduled_at: null, post_targets: [] })).toEqual([
      'Belum ada akun dipilih',
      'Belum dijadwalkan',
    ]);
  });

  it('computes approve modal min/initial schedule without rejecting 1-5 minute future timestamps', () => {
    const from = new Date('2026-12-10T03:00:30.000Z'); // 10:00:30 WIB
    // Pre-filled 2 minutes in the future (10:02 WIB): initialLocal must be >= minLocal
    const nearFuture = resolveApproveScheduleDefaults('2026-12-10T03:02:30.000Z', 'Asia/Jakarta', from);
    expect(nearFuture).toEqual({
      minLocal: '2026-12-10T10:00',
      initialLocal: '2026-12-10T10:02',
    });
    expect(nearFuture.initialLocal >= nearFuture.minLocal).toBe(true);

    // Past or null scheduled_at falls back to default now + 5m
    const past = resolveApproveScheduleDefaults('2026-12-10T02:50:00.000Z', 'Asia/Jakarta', from);
    expect(past).toEqual({
      minLocal: '2026-12-10T10:00',
      initialLocal: '2026-12-10T10:05',
    });

    const unscheduled = resolveApproveScheduleDefaults(null, 'Asia/Jakarta', from);
    expect(unscheduled).toEqual({
      minLocal: '2026-12-10T10:00',
      initialLocal: '2026-12-10T10:05',
    });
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
