import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@postinger/db';
import * as tigrisModule from '../lib/tigris';
import { FREE_TIER_QUOTAS, MESSAGES_ID } from '@postinger/shared';
import { app } from '../index';
import { TEST_ENV, USER_ID, createBuilder } from '../test/helpers';

const mockGetUser = mock();
const mockFrom = mock();
const auth = { Authorization: 'Bearer jwt', 'Content-Type': 'application/json' };
const ACC = '22222222-2222-4222-8222-222222222222';
const ASSET = '33333333-3333-4333-8333-333333333333';

describe('posts task5', () => {
  beforeEach(() => {
    mockGetUser.mockReset();
    mockFrom.mockReset();
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation((() => ({ auth: { getUser: mockGetUser }, from: mockFrom })) as any);
    spyOn(dbModule, 'createSupabaseUser').mockImplementation((() => ({ from: mockFrom })) as any);
    spyOn(tigrisModule, 'headTigrisObject').mockImplementation(async () => true);
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID, email: 'u@test.id' } }, error: null });
  });

  afterEach(() => {
    mock.restore();
  });

  function baseMocks(overrides: Record<string, any> = {}) {
    mockFrom.mockImplementation((table: string) => {
      if (overrides[table]) return overrides[table](table);
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'posts') return createBuilder({ data: { id: 'p1', status: 'scheduled', caption: 'c', scheduled_at: '2026-12-15T10:00:00Z', media_asset_ids: [], created_at:'',updated_at:'' }, error: null, count: 0 });
      if (table === 'social_accounts') return createBuilder({ data: [{ id: ACC, platform: 'facebook', status: 'connected' }], error: null });
      if (table === 'post_targets') return createBuilder({ data: [{ id: 't1', post_id:'p1', social_account_id:ACC, platform:'facebook', status:'pending', platform_options:{}, created_at:'' }], error: null });
      if (table === 'media_assets') return createBuilder({ data: { id: ASSET, user_id: USER_ID, object_key:'k', content_type:'video/mp4', status:'pending' }, error: null });
      return createBuilder({ data: null, error: null });
    });
  }

  it('rejects YouTube target without title', async () => {
    baseMocks({ social_accounts: () => createBuilder({ data: [{ id: ACC, platform: 'youtube', status: 'connected' }], error: null }) });
    const res = await app.request('http://localhost/v1/posts', { method:'POST', headers: auth, body: JSON.stringify({ caption:'c', scheduledAt:'2026-12-15T10:00:00Z', targetAccountIds:[ACC], platformOptions:{} }) }, TEST_ENV);
    expect(res.status).toBe(400);
    expect((await res.json() as any).error).toBe(MESSAGES_ID.PLATFORM_OPTIONS_REQUIRED);
  });

  it('rejects TikTok target without privacyLevel', async () => {
    baseMocks({ social_accounts: () => createBuilder({ data: [{ id: ACC, platform: 'tiktok', status: 'connected' }], error: null }) });
    const res = await app.request('http://localhost/v1/posts', { method:'POST', headers: auth, body: JSON.stringify({ caption:'c', scheduledAt:'2026-12-15T10:00:00Z', targetAccountIds:[ACC], platformOptions:{ tiktok:{} } }) }, TEST_ENV);
    expect(res.status).toBe(400);
  });

  it('rejects YouTube with image (no supported image-post path)', async () => {
    baseMocks({
      social_accounts: () => createBuilder({ data: [{ id: ACC, platform: 'youtube', status: 'connected' }], error: null }),
      media_assets: () => createBuilder({ data: { id: ASSET, user_id: USER_ID, object_key:'k', content_type:'image/jpeg', status:'pending' }, error: null }),
    });
    const res = await app.request('http://localhost/v1/posts', { method:'POST', headers: auth, body: JSON.stringify({ caption:'c', scheduledAt:'2026-12-15T10:00:00Z', targetAccountIds:[ACC], mediaAssetIds:[ASSET], platformOptions:{ youtube:{ title:'T', privacyStatus:'private' } } }) }, TEST_ENV);
    expect(res.status).toBe(400);
    expect((await res.json() as any).error).toBe(MESSAGES_ID.YOUTUBE_IMAGE_NOT_SUPPORTED);
  });

  it('rejects TikTok with image before publication', async () => {
    baseMocks({
      social_accounts: () => createBuilder({ data: [{ id: ACC, platform: 'tiktok', status: 'connected' }], error: null }),
      media_assets: () => createBuilder({ data: { id: ASSET, user_id: USER_ID, object_key:'k', content_type:'image/jpeg', status:'pending' }, error: null }),
    });
    const res = await app.request('http://localhost/v1/posts', { method:'POST', headers: auth, body: JSON.stringify({ caption:'c', scheduledAt:'2026-12-15T10:00:00Z', targetAccountIds:[ACC], mediaAssetIds:[ASSET], platformOptions:{ tiktok:{ privacyLevel:'SELF_ONLY' } } }) }, TEST_ENV);
    expect(res.status).toBe(400);
    expect((await res.json() as any).error).toBe(MESSAGES_ID.TIKTOK_VIDEO_REQUIRED);
  });

  it('rejects mixed YouTube+Instagram selection with an image', async () => {
    const ACC2 = '22222222-2222-4222-8222-222222222223';
    baseMocks({
      social_accounts: () => createBuilder({ data: [
        { id: ACC, platform: 'youtube', status: 'connected' },
        { id: ACC2, platform: 'instagram', status: 'connected' },
      ], error: null }),
      media_assets: () => createBuilder({ data: { id: ASSET, user_id: USER_ID, object_key:'k', content_type:'image/png', status:'pending' }, error: null }),
    });
    const res = await app.request('http://localhost/v1/posts', { method:'POST', headers: auth, body: JSON.stringify({ caption:'c', scheduledAt:'2026-12-15T10:00:00Z', targetAccountIds:[ACC, ACC2], mediaAssetIds:[ASSET], platformOptions:{ youtube:{ title:'T', privacyStatus:'private' } } }) }, TEST_ENV);
    expect(res.status).toBe(400);
    expect((await res.json() as any).error).toBe(MESSAGES_ID.YOUTUBE_IMAGE_NOT_SUPPORTED);
  });

  it('rejects Pinterest target without boardId/link and invalid link', async () => {
    baseMocks({
      social_accounts: () => createBuilder({ data: [{ id: ACC, platform: 'pinterest', status: 'connected' }], error: null }),
      media_assets: () => createBuilder({ data: { id: ASSET, user_id: USER_ID, object_key:'k', content_type:'image/jpeg', status:'pending' }, error: null }),
    });
    const bodyBase = { caption:'c', scheduledAt:'2026-12-15T10:00:00Z', targetAccountIds:[ACC], mediaAssetIds:[ASSET] };
    let res = await app.request('http://localhost/v1/posts', { method:'POST', headers: auth, body: JSON.stringify({ ...bodyBase, platformOptions:{ pinterest:{ link:'https://postinger.id' } } }) }, TEST_ENV);
    expect(res.status).toBe(400);
    res = await app.request('http://localhost/v1/posts', { method:'POST', headers: auth, body: JSON.stringify({ ...bodyBase, platformOptions:{ pinterest:{ boardId:'b1' } } }) }, TEST_ENV);
    expect(res.status).toBe(400);
    res = await app.request('http://localhost/v1/posts', { method:'POST', headers: auth, body: JSON.stringify({ ...bodyBase, platformOptions:{ pinterest:{ boardId:'b1', link:'http://postinger.id' } } }) }, TEST_ENV);
    expect(res.status).toBe(400);
  });

  it('allows Threads text post without media', async () => {
    baseMocks({
      social_accounts: () => createBuilder({ data: [{ id: ACC, platform: 'threads', status: 'connected' }], error: null }),
      posts: () => createBuilder({ data: { id: 'p1', status: 'scheduled', caption: 'c', scheduled_at: '2026-12-15T10:00:00Z', media_asset_ids: [], created_at:'',updated_at:'' }, error: null, count: 0 }),
      post_targets: () => createBuilder({ data: [{ id: 't1', post_id:'p1', social_account_id:ACC, platform:'threads', status:'pending', platform_options:{}, created_at:'' }], error: null }),
    });
    const res = await app.request('http://localhost/v1/posts', { method:'POST', headers: auth, body: JSON.stringify({ caption:'c', scheduledAt:'2026-12-15T10:00:00Z', targetAccountIds:[ACC], platformOptions:{ threads:{} } }) }, TEST_ENV);
    expect(res.status).toBe(201);
  });

  it('allows Facebook with no media', async () => {
    baseMocks();
    const res = await app.request('http://localhost/v1/posts', { method:'POST', headers: auth, body: JSON.stringify({ caption:'c', scheduledAt:'2026-12-15T10:00:00Z', targetAccountIds:[ACC] }) }, TEST_ENV);
    expect(res.status).toBe(201);
  });

  it('allows creating scheduled posts without a monthly quota limit', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'posts') return createBuilder({ data: { id: 'p1', status: 'scheduled', caption: 'c', scheduled_at: '2026-12-15T10:00:00Z', media_asset_ids: [], created_at:'',updated_at:'' }, error: null, count: 999 });
      if (table === 'social_accounts') return createBuilder({ data: [{ id: ACC, platform: 'facebook', status: 'connected' }], error: null });
      if (table === 'post_targets') return createBuilder({ data: [{ id: 't1', post_id: 'p1', social_account_id: ACC, platform: 'facebook', status: 'pending', platform_options: {} }], error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost/v1/posts', { method:'POST', headers: auth, body: JSON.stringify({ caption:'c', scheduledAt:'2026-12-15T10:00:00Z', targetAccountIds:[ACC] }) }, TEST_ENV);
    expect(res.status).toBe(201);
  });

  it('rejects asset status != pending', async () => {
    baseMocks({
      media_assets: () => createBuilder({ data: { id: ASSET, user_id: USER_ID, object_key:'k', content_type:'image/jpeg', status:'attached' }, error: null }),
    });
    const res = await app.request('http://localhost/v1/posts', { method:'POST', headers: auth, body: JSON.stringify({ caption:'c', scheduledAt:'2026-12-15T10:00:00Z', targetAccountIds:[ACC], mediaAssetIds:[ASSET] }) }, TEST_ENV);
    expect(res.status).toBe(409);
  });

  it('DELETE processing with in-flight target returns 409', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'posts') return createBuilder({ data: { id: 'p1', status: 'processing', finalized_at: null }, error: null });
      if (table === 'post_targets') return createBuilder({ data: [{ id: 't1', status: 'processing' }], error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost/v1/posts/p1', { method:'DELETE', headers: { Authorization: 'Bearer jwt' } }, TEST_ENV);
    expect(res.status).toBe(409);
    expect((await res.json() as any).error).toBe(MESSAGES_ID.POST_IN_PROGRESS);
  });

  it('DELETE published returns 409 POST_NOT_CANCELLABLE', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'posts') return createBuilder({ data: { id: 'p1', status: 'published', finalized_at: 'x' }, error: null });
      if (table === 'post_targets') return createBuilder({ data: [{ id: 't1', status: 'published' }], error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost/v1/posts/p1', { method:'DELETE', headers: { Authorization: 'Bearer jwt' } }, TEST_ENV);
    expect(res.status).toBe(409);
    expect((await res.json() as any).error).toBe(MESSAGES_ID.POST_NOT_CANCELLABLE);
  });
});
