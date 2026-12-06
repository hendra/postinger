import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@postinger/db';
import * as tigrisModule from '../lib/tigris';
import * as cryptoModule from '../lib/crypto';
import * as rateLimitModule from '../lib/rate-limit';
import * as tiktokCreatorModule from '../lib/tiktok-creator-info';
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
    spyOn(rateLimitModule, 'checkRateLimit').mockImplementation((_key, limit) => ({ ok: true, remaining: limit, resetAt: Date.now() + 60_000 }));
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
    const res = await app.request('http://localhost/v1/posts', { method:'POST', headers: auth, body: JSON.stringify({ caption:'c', scheduledAt:'2026-12-15T10:00:00Z', targetAccountIds:[ACC], mediaAssetIds:[ASSET], platformOptions:{ tiktok:{ privacyLevel:'SELF_ONLY', musicConsent: true } } }) }, TEST_ENV);
    expect(res.status).toBe(400);
    expect((await res.json() as any).error).toBe(MESSAGES_ID.TIKTOK_VIDEO_REQUIRED);
  });

  it('rejects TikTok privacy level not allowed by creator_info (server-side)', async () => {
    const cryptoMod = await import('../lib/crypto');
    spyOn(cryptoMod, 'decryptToken').mockImplementation((async () => 'tok') as any);
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      if (String(url).includes('creator_info/query')) {
        return new Response(JSON.stringify({ error: { code: 'ok' }, data: { privacy_level_options: ['PUBLIC_TO_EVERYONE'], comment_disabled: false, duet_disabled: false, stitch_disabled: false, max_video_post_duration_sec: 600 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('not found', { status: 404 });
    }) as any;
    try {
      baseMocks({
        social_accounts: () => createBuilder({ data: [{ id: ACC, platform: 'tiktok', status: 'connected', encrypted_access_token: 'enc' }], error: null }),
        media_assets: () => createBuilder({ data: { id: ASSET, user_id: USER_ID, object_key: 'k', content_type: 'video/mp4', size_bytes: 1000, status: 'pending' }, error: null }),
      });
      const res = await app.request('http://localhost/v1/posts', { method: 'POST', headers: auth, body: JSON.stringify({ caption: 'c', scheduledAt: '2026-12-15T10:00:00Z', targetAccountIds: [ACC], mediaAssetIds: [ASSET], platformOptions: { tiktok: { privacyLevel: 'SELF_ONLY', musicConsent: true } }, mediaMetadata: { durationSeconds: 10 } }) }, TEST_ENV);
      expect(res.status).toBe(400);
      expect((await res.json() as any).error).toBe(MESSAGES_ID.TIKTOK_PRIVACY_REQUIRED);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('rejects TikTok duration/interaction disabled by creator_info (server-side)', async () => {
    const cryptoMod = await import('../lib/crypto');
    spyOn(cryptoMod, 'decryptToken').mockImplementation((async () => 'tok') as any);
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      if (String(url).includes('creator_info/query')) {
        return new Response(JSON.stringify({ error: { code: 'ok' }, data: { privacy_level_options: ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'], comment_disabled: true, duet_disabled: false, stitch_disabled: false, max_video_post_duration_sec: 60 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('not found', { status: 404 });
    }) as any;
    try {
      baseMocks({
        social_accounts: () => createBuilder({ data: [{ id: ACC, platform: 'tiktok', status: 'connected', encrypted_access_token: 'enc' }], error: null }),
        media_assets: () => createBuilder({ data: { id: ASSET, user_id: USER_ID, object_key: 'k', content_type: 'video/mp4', size_bytes: 1000, status: 'pending' }, error: null }),
      });

      // Duration exceeds creator max
      const resDuration = await app.request('http://localhost/v1/posts', { method: 'POST', headers: auth, body: JSON.stringify({ caption: 'c', scheduledAt: '2026-12-15T10:00:00Z', targetAccountIds: [ACC], mediaAssetIds: [ASSET], platformOptions: { tiktok: { privacyLevel: 'SELF_ONLY', musicConsent: true, disableComment: true } }, mediaMetadata: { durationSeconds: 120 } }) }, TEST_ENV);
      expect(resDuration.status).toBe(400);
      expect((await resDuration.json() as any).error).toBe(MESSAGES_ID.TIKTOK_VIDEO_DURATION_INVALID);

      // Interaction setting disallowed (comments disabled by creator but request leaves them enabled)
      const resInteraction = await app.request('http://localhost/v1/posts', { method: 'POST', headers: auth, body: JSON.stringify({ caption: 'c', scheduledAt: '2026-12-15T10:00:00Z', targetAccountIds: [ACC], mediaAssetIds: [ASSET], platformOptions: { tiktok: { privacyLevel: 'SELF_ONLY', musicConsent: true, disableComment: false } }, mediaMetadata: { durationSeconds: 10 } }) }, TEST_ENV);
      expect(resInteraction.status).toBe(400);
      expect((await resInteraction.json() as any).error).toBe(MESSAGES_ID.INVALID_INPUT);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('fails closed when TikTok creator_info cannot be queried', async () => {
    const cryptoMod = await import('../lib/crypto');
    spyOn(cryptoMod, 'decryptToken').mockImplementation((async () => 'tok') as any);
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: { code: 'bad' } }), { status: 500, headers: { 'Content-Type': 'application/json' } })) as any;
    try {
      baseMocks({
        social_accounts: () => createBuilder({ data: [{ id: ACC, platform: 'tiktok', status: 'connected', encrypted_access_token: 'enc' }], error: null }),
        media_assets: () => createBuilder({ data: { id: ASSET, user_id: USER_ID, object_key: 'k', content_type: 'video/mp4', size_bytes: 1000, status: 'pending' }, error: null }),
      });
      const res = await app.request('http://localhost/v1/posts', { method: 'POST', headers: auth, body: JSON.stringify({ caption: 'c', scheduledAt: '2026-12-15T10:00:00Z', targetAccountIds: [ACC], mediaAssetIds: [ASSET], platformOptions: { tiktok: { privacyLevel: 'SELF_ONLY', musicConsent: true } }, mediaMetadata: { durationSeconds: 10 } }) }, TEST_ENV);
      expect(res.status).toBe(502);
      expect((await res.json() as any).error).toBe(MESSAGES_ID.OAUTH_FAILED);
    } finally {
      globalThis.fetch = originalFetch;
    }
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

  it('rejects long caption for threads without captionOverride but accepts with override', async () => {
    baseMocks({
      social_accounts: () => createBuilder({ data: [{ id: ACC, platform: 'threads', status: 'connected' }], error: null }),
      posts: () => createBuilder({ data: { id: 'p1', status: 'scheduled', caption: 'c', scheduled_at: '2026-12-15T10:00:00Z', media_asset_ids: [], created_at:'',updated_at:'' }, error: null, count: 0 }),
      post_targets: () => createBuilder({ data: [{ id: 't1', post_id:'p1', social_account_id:ACC, platform:'threads', status:'pending', platform_options:{}, created_at:'' }], error: null }),
    });
    const longCaption = 'a'.repeat(600);
    const res = await app.request('http://localhost/v1/posts', { method:'POST', headers: auth, body: JSON.stringify({ caption: longCaption, scheduledAt:'2026-12-15T10:00:00Z', targetAccountIds:[ACC], platformOptions:{ threads:{} } }) }, TEST_ENV);
    expect(res.status).toBe(400);
    expect((await res.json() as any).error).toBe(MESSAGES_ID.THREADS_CAPTION_TOO_LONG);

    baseMocks({
      social_accounts: () => createBuilder({ data: [{ id: ACC, platform: 'threads', status: 'connected' }], error: null }),
      posts: () => createBuilder({ data: { id: 'p1', status: 'scheduled', caption: 'c', scheduled_at: '2026-12-15T10:00:00Z', media_asset_ids: [], created_at:'',updated_at:'' }, error: null, count: 0 }),
      post_targets: () => createBuilder({ data: [{ id: 't1', post_id:'p1', social_account_id:ACC, platform:'threads', status:'pending', platform_options:{ captionOverride: 'short' }, created_at:'' }], error: null }),
    });
    const res2 = await app.request('http://localhost/v1/posts', { method:'POST', headers: auth, body: JSON.stringify({ caption: longCaption, scheduledAt:'2026-12-15T10:00:00Z', targetAccountIds:[ACC], platformOptions:{ threads:{ captionOverride: 'short' } } }) }, TEST_ENV);
    expect(res2.status).toBe(201);
  });

  it('rejects mediaMetadata violating Instagram aspect ratio', async () => {
    baseMocks({
      social_accounts: () => createBuilder({ data: [{ id: ACC, platform: 'instagram', status: 'connected' }], error: null }),
      media_assets: () => createBuilder({ data: { id: ASSET, user_id: USER_ID, object_key:'k', content_type:'image/jpeg', size_bytes: 1000, status:'pending' }, error: null }),
    });
    const res = await app.request('http://localhost/v1/posts', { method:'POST', headers: auth, body: JSON.stringify({ caption:'c', scheduledAt:'2026-12-15T10:00:00Z', targetAccountIds:[ACC], mediaAssetIds:[ASSET], mediaMetadata: { width: 1000, height: 2000 } }) }, TEST_ENV);
    expect(res.status).toBe(400);
    expect((await res.json() as any).error).toBe(MESSAGES_ID.INSTAGRAM_ASPECT_RATIO_INVALID);
  });

  it('PATCH rejects platformOptions for platforms not targeted by the post', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'posts') return createBuilder({ data: { id: 'p1', status: 'scheduled', caption: 'old', scheduled_at: '2026-12-15T10:00:00Z', media_asset_ids: [] }, error: null });
      if (table === 'post_targets') return createBuilder({ data: [{ platform: 'facebook', platform_options: {} }], error: null });
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request('http://localhost/v1/posts/p1', {
      method: 'PATCH',
      headers: auth,
      body: JSON.stringify({ platformOptions: { youtube: { title: 'T', privacyStatus: 'private', selfDeclaredMadeForKids: false } } }),
    }, TEST_ENV);
    expect(res.status).toBe(400);
    expect((await res.json() as any).error).toBe(MESSAGES_ID.INVALID_INPUT);
  });

  it('PATCH fails closed when target discovery query errors', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'posts') return createBuilder({ data: { id: 'p1', status: 'scheduled', caption: 'old', scheduled_at: '2026-12-15T10:00:00Z', media_asset_ids: [] }, error: null });
      if (table === 'post_targets') return createBuilder({ data: null, error: { code: 'db_err', message: 'select failed' } });
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request('http://localhost/v1/posts/p1', {
      method: 'PATCH',
      headers: auth,
      body: JSON.stringify({ caption: 'new' }),
    }, TEST_ENV);
    expect(res.status).toBe(500);
    expect((await res.json() as any).error).toBe(MESSAGES_ID.INTERNAL_ERROR);
  });

  it('PATCH surfaces target-option persistence failures (no false success)', async () => {
    let postTargetsCall = 0;
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'posts') {
        const b: any = createBuilder({ data: { id: 'p1', status: 'scheduled', caption: 'old', scheduled_at: '2026-12-15T10:00:00Z', media_asset_ids: [] }, error: null });
        // update().eq()...select().single() returns updated post
        b.single = mock().mockResolvedValue({ data: { id: 'p1', caption: 'new', scheduled_at: '2026-12-15T10:00:00Z', status: 'scheduled', updated_at: '2026-12-15T10:00:00Z' }, error: null });
        b.maybeSingle = mock().mockResolvedValue({ data: { id: 'p1', status: 'scheduled', caption: 'old', scheduled_at: '2026-12-15T10:00:00Z', media_asset_ids: [] }, error: null });
        return b;
      }
      if (table === 'post_targets') {
        postTargetsCall++;
        if (postTargetsCall === 1) {
          // select targets
          return createBuilder({ data: [{ platform: 'facebook', platform_options: {} }], error: null });
        }
        // update fails
        const b: any = createBuilder({ data: null, error: { code: 'db_err', message: 'update failed' } });
        return b;
      }
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request('http://localhost/v1/posts/p1', {
      method: 'PATCH',
      headers: auth,
      body: JSON.stringify({ caption: 'new', platformOptions: { facebook: { captionOverride: 'fb' } } }),
    }, TEST_ENV);
    expect(res.status).toBe(500);
    expect((await res.json() as any).error).toBe(MESSAGES_ID.INTERNAL_ERROR);
  });

  it('PATCH rolls back post and earlier targets when a later target update fails', async () => {
    let postTargetsCall = 0;
    const targetUpdates: any[] = [];
    const postUpdates: any[] = [];
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'posts') {
        const b: any = createBuilder({ data: { id: 'p1', status: 'scheduled', caption: 'old', scheduled_at: '2026-12-15T10:00:00Z', media_asset_ids: [] }, error: null });
        b.update = mock((payload: any) => { postUpdates.push(payload); return b; });
        b.maybeSingle = mock().mockResolvedValue({ data: { id: 'p1', status: 'scheduled', caption: 'old', scheduled_at: '2026-12-15T10:00:00Z', media_asset_ids: [] }, error: null });
        b.single = mock().mockResolvedValue({ data: { id: 'p1', caption: 'new', scheduled_at: '2026-12-15T10:00:00Z', status: 'scheduled', updated_at: '2026-12-15T10:00:00Z' }, error: null });
        return b;
      }
      if (table === 'post_targets') {
        postTargetsCall++;
        if (postTargetsCall === 1) {
          // select targets
          return createBuilder({ data: [
            { platform: 'facebook', platform_options: { captionOverride: 'fb-old' } },
            { platform: 'instagram', platform_options: { altText: 'ig-old' } },
          ], error: null });
        }
        // subsequent calls are updates: first target update succeeds, second fails, then rollback updates
        const callIndex = postTargetsCall - 1; // 1-based update call
        const b: any = createBuilder({ data: null, error: callIndex === 2 ? { code: 'db_err', message: 'update failed' } : null });
        b.update = mock((payload: any) => { targetUpdates.push(payload); return b; });
        b.eq = mock(() => b);
        b.then = (resolve: any) => Promise.resolve({ data: null, error: callIndex === 2 ? { code: 'db_err', message: 'update failed' } : null }).then(resolve);
        return b;
      }
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request('http://localhost/v1/posts/p1', {
      method: 'PATCH',
      headers: auth,
      body: JSON.stringify({ caption: 'new', platformOptions: { facebook: { captionOverride: 'fb-new' }, instagram: { altText: 'ig-new' } } }),
    }, TEST_ENV);

    expect(res.status).toBe(500);
    expect((await res.json() as any).error).toBe(MESSAGES_ID.INTERNAL_ERROR);
    // First target was updated to new value, then rolled back to original.
    expect(targetUpdates.some((u) => u.platform_options?.captionOverride === 'fb-new')).toBe(true);
    expect(targetUpdates.some((u) => u.platform_options?.captionOverride === 'fb-old')).toBe(true);
    // Post was updated then rolled back.
    expect(postUpdates.some((u) => u.caption === 'new')).toBe(true);
    expect(postUpdates.some((u) => u.caption === 'old' && u.scheduled_at === '2026-12-15T10:00:00Z')).toBe(true);
  });

  it('POST rejects Instagram non-JPEG image even when mediaMetadata is omitted', async () => {
    baseMocks({
      social_accounts: () => createBuilder({ data: [{ id: ACC, platform: 'instagram', status: 'connected' }], error: null }),
      media_assets: () => createBuilder({ data: { id: ASSET, user_id: USER_ID, object_key: 'k.png', content_type: 'image/png', size_bytes: 1024, status: 'pending' }, error: null }),
    });

    const res = await app.request('http://localhost/v1/posts', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        caption: 'test ig png',
        scheduledAt: '2026-12-15T10:00:00Z',
        targetAccountIds: [ACC],
        mediaAssetIds: [ASSET],
      }),
    }, TEST_ENV);

    expect(res.status).toBe(400);
    expect((await res.json() as any).error).toBe(MESSAGES_ID.INSTAGRAM_IMAGE_JPEG_ONLY);
  });

  it('PATCH rejects TikTok platformOptions violating creator constraints', async () => {
    spyOn(cryptoModule, 'decryptToken').mockResolvedValue('tt-token');
    spyOn(tiktokCreatorModule, 'fetchTikTokCreatorInfo').mockResolvedValue({
      creatorNickname: 'creator',
      privacyLevelOptions: ['PUBLIC_TO_EVERYONE'],
      commentDisabled: true,
      duetDisabled: false,
      stitchDisabled: false,
      maxVideoPostDurationSec: 60,
    });

    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'posts') return createBuilder({ data: { id: 'p1', status: 'scheduled', caption: 'old', scheduled_at: '2026-12-15T10:00:00Z', media_asset_ids: [] }, error: null });
      if (table === 'post_targets') return createBuilder({ data: [{ id: 't1', social_account_id: ACC, platform: 'tiktok', platform_options: { privacyLevel: 'PUBLIC_TO_EVERYONE', disableComment: true, musicConsent: true } }], error: null });
      if (table === 'social_accounts') return createBuilder({ data: [{ id: ACC, encrypted_access_token: 'enc' }], error: null });
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request('http://localhost/v1/posts/p1', {
      method: 'PATCH',
      headers: auth,
      body: JSON.stringify({
        platformOptions: {
          tiktok: { privacyLevel: 'SELF_ONLY', disableComment: true, disableDuet: false, disableStitch: false, musicConsent: true },
        },
      }),
    }, TEST_ENV);

    expect(res.status).toBe(400);
    expect((await res.json() as any).error).toBe(MESSAGES_ID.TIKTOK_PRIVACY_REQUIRED);
  });
});
