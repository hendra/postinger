import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@jadwaloka/db';
import * as tigrisModule from '../lib/tigris';
import * as cryptoModule from '../lib/crypto';
import * as publisherModule from '../cron/publisher';
import * as rateLimitModule from '../lib/rate-limit';
import * as tiktokCreatorModule from '../lib/tiktok-creator-info';
import { FREE_TIER_QUOTAS, MESSAGES_ID } from '@jadwaloka/shared';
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
    let res = await app.request('http://localhost/v1/posts', { method:'POST', headers: auth, body: JSON.stringify({ ...bodyBase, platformOptions:{ pinterest:{ link:'https://jadwaloka.id' } } }) }, TEST_ENV);
    expect(res.status).toBe(400);
    res = await app.request('http://localhost/v1/posts', { method:'POST', headers: auth, body: JSON.stringify({ ...bodyBase, platformOptions:{ pinterest:{ boardId:'b1' } } }) }, TEST_ENV);
    expect(res.status).toBe(400);
    res = await app.request('http://localhost/v1/posts', { method:'POST', headers: auth, body: JSON.stringify({ ...bodyBase, platformOptions:{ pinterest:{ boardId:'b1', link:'http://jadwaloka.id' } } }) }, TEST_ENV);
    expect(res.status).toBe(400);
  });

  it('blocks publishing to a disabled platform', async () => {
    baseMocks({
      social_accounts: () => createBuilder({ data: [{ id: ACC, platform: 'pinterest', status: 'connected' }], error: null }),
      media_assets: () => createBuilder({ data: { id: ASSET, user_id: USER_ID, object_key:'k', content_type:'image/jpeg', status:'pending' }, error: null }),
    });
    const body = { caption:'c', scheduledAt:'2026-12-15T10:00:00Z', targetAccountIds:[ACC], mediaAssetIds:[ASSET], platformOptions:{ pinterest:{ boardId:'b1', link:'https://jadwaloka.id' } } };
    const res = await app.request('http://localhost/v1/posts', { method:'POST', headers: auth, body: JSON.stringify(body) }, TEST_ENV);
    expect(res.status).toBe(409);
    expect((await res.json() as any).error).toBe(MESSAGES_ID.PLATFORM_UNAVAILABLE);
    const immediate = await app.request('http://localhost/v1/posts', { method:'POST', headers: auth, body: JSON.stringify({ ...body, publishNow: true }) }, TEST_ENV);
    expect(immediate.status).toBe(409);
    expect((await immediate.json() as any).error).toBe(MESSAGES_ID.PLATFORM_UNAVAILABLE);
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

  it('allows reusing an attached media asset in the same workspace', async () => {
    baseMocks({
      media_assets: () => createBuilder({ data: { id: ASSET, user_id: USER_ID, object_key:'k', content_type:'image/jpeg', status:'attached', attached_post_id: 'old-post' }, error: null }),
    });
    const res = await app.request('http://localhost/v1/posts', { method:'POST', headers: auth, body: JSON.stringify({ caption:'c', scheduledAt:'2026-12-15T10:00:00Z', targetAccountIds:[ACC], mediaAssetIds:[ASSET] }) }, TEST_ENV);
    expect(res.status).toBe(201);
  });

  it('rejects deleting media asset', async () => {
    baseMocks({
      media_assets: () => createBuilder({ data: { id: ASSET, user_id: USER_ID, object_key:'k', content_type:'image/jpeg', status:'deleting' }, error: null }),
    });
    const res = await app.request('http://localhost/v1/posts', { method:'POST', headers: auth, body: JSON.stringify({ caption:'c', scheduledAt:'2026-12-15T10:00:00Z', targetAccountIds:[ACC], mediaAssetIds:[ASSET] }) }, TEST_ENV);
    expect(res.status).toBe(409);
  });

  it('DELETE processing with in-flight target returns 409', async () => {
    const pid = '44444444-4444-4444-8444-444444444444';
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'posts') return createBuilder({ data: { id: pid, status: 'processing', finalized_at: null }, error: null });
      if (table === 'post_targets') return createBuilder({ data: [{ id: 't1', status: 'processing' }], error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request(`http://localhost/v1/posts/${pid}`, { method:'DELETE', headers: { Authorization: 'Bearer jwt' } }, TEST_ENV);
    expect(res.status).toBe(409);
    expect((await res.json() as any).error).toBe(MESSAGES_ID.POST_IN_PROGRESS);
  });

  it('DELETE published returns 409 POST_NOT_CANCELLABLE', async () => {
    const pid = '44444444-4444-4444-8444-444444444444';
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'posts') return createBuilder({ data: { id: pid, status: 'published', finalized_at: 'x' }, error: null });
      if (table === 'post_targets') return createBuilder({ data: [{ id: 't1', status: 'published' }], error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request(`http://localhost/v1/posts/${pid}`, { method:'DELETE', headers: { Authorization: 'Bearer jwt' } }, TEST_ENV);
    expect(res.status).toBe(409);
    expect((await res.json() as any).error).toBe(MESSAGES_ID.POST_NOT_CANCELLABLE);
  });

  it('enforces Threads caption limit and blocks disabled platform even with valid options', async () => {
    baseMocks({
      social_accounts: () => createBuilder({ data: [{ id: ACC, platform: 'threads', status: 'connected' }], error: null }),
    });
    const longCaption = 'a'.repeat(600);
    const res = await app.request('http://localhost/v1/posts', { method:'POST', headers: auth, body: JSON.stringify({ caption: longCaption, scheduledAt:'2026-12-15T10:00:00Z', targetAccountIds:[ACC], platformOptions:{ threads:{} } }) }, TEST_ENV);
    expect(res.status).toBe(400);
    expect((await res.json() as any).error).toContain('500');

    baseMocks({
      social_accounts: () => createBuilder({ data: [{ id: ACC, platform: 'pinterest', status: 'connected' }], error: null }),
      media_assets: () => createBuilder({ data: { id: ASSET, user_id: USER_ID, object_key:'k', content_type:'image/jpeg', status:'pending' }, error: null }),
    });
    const res2 = await app.request('http://localhost/v1/posts', { method:'POST', headers: auth, body: JSON.stringify({ caption: 'short', scheduledAt:'2026-12-15T10:00:00Z', targetAccountIds:[ACC], mediaAssetIds:[ASSET], platformOptions:{ pinterest:{ boardId:'b1', link:'https://jadwaloka.id' } } }) }, TEST_ENV);
    expect(res2.status).toBe(409);
    expect((await res2.json() as any).error).toBe(MESSAGES_ID.PLATFORM_UNAVAILABLE);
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
    const pid = '44444444-4444-4444-8444-444444444444';
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'posts') return createBuilder({ data: { id: pid, status: 'scheduled', caption: 'old', scheduled_at: '2026-12-15T10:00:00Z', media_asset_ids: [] }, error: null });
      if (table === 'post_targets') return createBuilder({ data: [{ platform: 'facebook', platform_options: {} }], error: null });
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request(`http://localhost/v1/posts/${pid}`, {
      method: 'PATCH',
      headers: auth,
      body: JSON.stringify({ platformOptions: { youtube: { title: 'T', privacyStatus: 'private', selfDeclaredMadeForKids: false } } }),
    }, TEST_ENV);
    expect(res.status).toBe(400);
    expect((await res.json() as any).error).toBe(MESSAGES_ID.INVALID_INPUT);
  });

  it('PATCH fails closed when target discovery query errors', async () => {
    const pid = '44444444-4444-4444-8444-444444444444';
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'posts') return createBuilder({ data: { id: pid, status: 'scheduled', caption: 'old', scheduled_at: '2026-12-15T10:00:00Z', media_asset_ids: [] }, error: null });
      if (table === 'post_targets') return createBuilder({ data: null, error: { code: 'db_err', message: 'select failed' } });
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request(`http://localhost/v1/posts/${pid}`, {
      method: 'PATCH',
      headers: auth,
      body: JSON.stringify({ caption: 'new' }),
    }, TEST_ENV);
    expect(res.status).toBe(500);
    expect((await res.json() as any).error).toBe(MESSAGES_ID.INTERNAL_ERROR);
  });

  it('PATCH surfaces target-option persistence failures (no false success)', async () => {
    const pid = '44444444-4444-4444-8444-444444444444';
    let postTargetsCall = 0;
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'posts') {
        const b: any = createBuilder({ data: { id: pid, status: 'scheduled', caption: 'old', scheduled_at: '2026-12-15T10:00:00Z', media_asset_ids: [] }, error: null });
        // update().eq()...select().single() returns updated post
        b.single = mock().mockResolvedValue({ data: { id: pid, caption: 'new', scheduled_at: '2026-12-15T10:00:00Z', status: 'scheduled', updated_at: '2026-12-15T10:00:00Z' }, error: null });
        b.maybeSingle = mock().mockResolvedValue({ data: { id: pid, status: 'scheduled', caption: 'old', scheduled_at: '2026-12-15T10:00:00Z', media_asset_ids: [] }, error: null });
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

    const res = await app.request(`http://localhost/v1/posts/${pid}`, {
      method: 'PATCH',
      headers: auth,
      body: JSON.stringify({ caption: 'new', platformOptions: { facebook: { captionOverride: 'fb' } } }),
    }, TEST_ENV);
    expect(res.status).toBe(500);
    expect((await res.json() as any).error).toBe(MESSAGES_ID.INTERNAL_ERROR);
  });

  it('PATCH rolls back post and earlier targets when a later target update fails', async () => {
    const pid = '44444444-4444-4444-8444-444444444444';
    let postTargetsCall = 0;
    const targetUpdates: any[] = [];
    const postUpdates: any[] = [];
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'posts') {
        const b: any = createBuilder({ data: { id: pid, status: 'scheduled', caption: 'old', scheduled_at: '2026-12-15T10:00:00Z', media_asset_ids: [] }, error: null });
        b.update = mock((payload: any) => { postUpdates.push(payload); return b; });
        b.maybeSingle = mock().mockResolvedValue({ data: { id: pid, status: 'scheduled', caption: 'old', scheduled_at: '2026-12-15T10:00:00Z', media_asset_ids: [] }, error: null });
        b.single = mock().mockResolvedValue({ data: { id: pid, caption: 'new', scheduled_at: '2026-12-15T10:00:00Z', status: 'scheduled', updated_at: '2026-12-15T10:00:00Z' }, error: null });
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

    const res = await app.request(`http://localhost/v1/posts/${pid}`, {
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
    const pid = '44444444-4444-4444-8444-444444444444';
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
      if (table === 'posts') return createBuilder({ data: { id: pid, status: 'scheduled', caption: 'old', scheduled_at: '2026-12-15T10:00:00Z', media_asset_ids: [] }, error: null });
      if (table === 'post_targets') return createBuilder({ data: [{ id: 't1', social_account_id: ACC, platform: 'tiktok', platform_options: { privacyLevel: 'PUBLIC_TO_EVERYONE', disableComment: true, musicConsent: true } }], error: null });
      if (table === 'social_accounts') return createBuilder({ data: [{ id: ACC, encrypted_access_token: 'enc' }], error: null });
      return createBuilder({ data: null, error: null });
    });

    const res = await app.request(`http://localhost/v1/posts/${pid}`, {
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

const OTHER_USER_ID = '99999999-9999-4999-8999-999999999999';
const WORKSPACE_ID = 'ws-test';
const POST_1_ID = '44444444-4444-4444-8444-444444444444';
const MEDIA_1_ID = '33333333-3333-4333-8333-333333333333';

function createRouteInMemoryDb(options: {
  actorUserId?: string;
  actorRole?: 'owner' | 'admin' | 'member';
  posts?: any[];
  postTargets?: any[];
  socialAccounts?: any[];
  mediaAssets?: any[];
}) {
  const actorUserId = options.actorUserId ?? USER_ID;
  const actorRole = options.actorRole ?? 'owner';
  let seq = 1;
  const state = {
    posts: (options.posts ?? []).map((p) => ({ ...p })),
    postTargets: (options.postTargets ?? []).map((t) => ({ ...t })),
    socialAccounts: (options.socialAccounts ?? []).map((a) => ({ ...a })),
    mediaAssets: (options.mediaAssets ?? []).map((m) => ({ ...m })),
  };

  function getRows(table: string): any[] {
    if (table === 'posts') return state.posts;
    if (table === 'post_targets') return state.postTargets;
    if (table === 'social_accounts') return state.socialAccounts;
    if (table === 'media_assets') return state.mediaAssets;
    if (table === 'profiles') return [{ id: actorUserId, role: 'user' }];
    if (table === 'workspace_members') {
      return [
        {
          role: actorRole,
          user_id: actorUserId,
          workspace_id: WORKSPACE_ID,
          status: 'active',
          workspaces: {
            id: WORKSPACE_ID,
            name: 'Team WS',
            is_personal: false,
            created_at: '2026-01-01T00:00:00Z',
          },
        },
      ];
    }
    if (table === 'workspaces') {
      return [{ id: WORKSPACE_ID, name: 'Team WS', is_personal: false }];
    }
    return [];
  }

  function applyFilters(rows: any[], filters: Array<(r: any) => boolean>): any[] {
    return rows.filter((r) => filters.every((fn) => fn(r)));
  }

  function makeQuery(table: string) {
    let op: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let payload: any = null;
    let isSingle = false;
    let isMaybeSingle = false;
    const filters: Array<(r: any) => boolean> = [];

    const builder: any = {
      select: () => builder,
      insert: (v: any) => {
        op = 'insert';
        payload = v;
        return builder;
      },
      update: (v: any) => {
        op = 'update';
        payload = v;
        return builder;
      },
      delete: () => {
        op = 'delete';
        return builder;
      },
      eq: (col: string, val: any) => {
        if (col === 'workspaces.id') return builder;
        filters.push((r) => r[col] === val);
        return builder;
      },
      neq: (col: string, val: any) => {
        filters.push((r) => r[col] !== val);
        return builder;
      },
      gte: (col: string, val: any) => {
        filters.push((r) => r[col] >= val);
        return builder;
      },
      lt: (col: string, val: any) => {
        filters.push((r) => r[col] < val);
        return builder;
      },
      in: (col: string, vals: any[]) => {
        filters.push((r) => vals.includes(r[col]));
        return builder;
      },
      or: (expr: string) => {
        const matches = [...expr.matchAll(/media_asset_ids\.cs\.\{([^}]+)\}/g)].map((m) => m[1]);
        if (matches.length > 0) {
          filters.push((r) => Array.isArray(r.media_asset_ids) && matches.some((id) => r.media_asset_ids.includes(id)));
        }
        return builder;
      },
      order: () => builder,
      limit: () => builder,
      single: () => {
        isSingle = true;
        return builder;
      },
      maybeSingle: () => {
        isMaybeSingle = true;
        return builder;
      },
      then: (resolve: (res: any) => any) => Promise.resolve(execute()).then(resolve),
    };

    function execute() {
      const tableRows = getRows(table);

      if (op === 'insert') {
        const items = Array.isArray(payload) ? payload : [payload];
        const inserted = items.map((item) => {
          const row = {
            id: item.id ?? `00000000-0000-4000-8000-${String(seq++).padStart(12, '0')}`,
            created_at: '2026-12-07T00:00:00.000Z',
            updated_at: '2026-12-07T00:00:00.000Z',
            ...item,
          };
          tableRows.push(row);
          return { ...row };
        });
        const data = isSingle || !Array.isArray(payload) ? inserted[0] : inserted;
        return { data, error: null };
      }

      if (op === 'update') {
        const matched = applyFilters(tableRows, filters);
        if (matched.length === 0) {
          if (isSingle) return { data: null, error: { code: 'PGRST116' } };
          if (isMaybeSingle) return { data: null, error: null };
          return { data: [], error: null };
        }
        for (const row of matched) {
          Object.assign(row, payload);
        }
        const data = isSingle || isMaybeSingle ? { ...matched[0] } : matched.map((r) => ({ ...r }));
        return { data, error: null };
      }

      if (op === 'delete') {
        const matched = applyFilters(tableRows, filters);
        const matchedSet = new Set(matched);
        const kept = tableRows.filter((r) => !matchedSet.has(r));
        tableRows.length = 0;
        tableRows.push(...kept);
        if (table === 'posts' && matched.length > 0) {
          const deletedIds = new Set(matched.map((r) => r.id));
          state.postTargets = state.postTargets.filter((t) => !deletedIds.has(t.post_id));
        }
        const data = isSingle || isMaybeSingle ? (matched[0] ? { ...matched[0] } : null) : matched.map((r) => ({ ...r }));
        return { data, error: null };
      }

      const matched = applyFilters(tableRows, filters).map((r) => ({ ...r }));
      if (isSingle || isMaybeSingle) {
        return { data: matched[0] ?? null, error: null };
      }
      return { data: matched, error: null, count: matched.length };
    }

    return builder;
  }

  return {
    state,
    from: (table: string) => makeQuery(table),
  };
}

describe('posts draft & approval routes', () => {
  const mockRunPublisher = mock(async () => ({
    claimed: 1,
    published: 1,
    failed: 0,
    deferred: 0,
    cleaned: 0,
  }));

  beforeEach(() => {
    mockGetUser.mockReset();
    mockFrom.mockReset();
    mockRunPublisher.mockClear();
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation((() => ({ auth: { getUser: mockGetUser }, from: mockFrom })) as any);
    spyOn(dbModule, 'createSupabaseUser').mockImplementation((() => ({ from: mockFrom })) as any);
    spyOn(tigrisModule, 'headTigrisObject').mockImplementation(async () => true);
    spyOn(rateLimitModule, 'checkRateLimit').mockImplementation((_key, limit) => ({ ok: true, remaining: limit, resetAt: Date.now() + 60_000 }));
    spyOn(publisherModule, 'runScheduledPublisher').mockImplementation((...args: any[]) => (mockRunPublisher as any)(...args));
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID, email: 'u@test.id' } }, error: null });
  });

  afterEach(() => {
    mock.restore();
  });

  function useDb(db: ReturnType<typeof createRouteInMemoryDb>) {
    mockFrom.mockImplementation((table: string) => db.from(table));
  }

  it('POST /v1/posts with saveAsDraft: true creates draft without targets or schedule for member and owner', async () => {
    for (const role of ['member', 'owner'] as const) {
      const db = createRouteInMemoryDb({ actorRole: role });
      useDb(db);

      const res = await app.request(
        'http://localhost/v1/posts',
        {
          method: 'POST',
          headers: auth,
          body: JSON.stringify({ caption: `Draft by ${role}`, saveAsDraft: true }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(201);
      const body = (await res.json()) as { post: any; targets: any[]; dispatch: string };
      expect(body.post.status).toBe('draft');
      expect(body.post.scheduled_at).toBeNull();
      expect(body.targets).toHaveLength(0);
      expect(body.dispatch).toBe('draft');
    }
  });

  it('POST /v1/posts with status: "draft" allows media-only draft for member and rejects empty draft', async () => {
    const db = createRouteInMemoryDb({
      actorRole: 'member',
      mediaAssets: [
        {
          id: MEDIA_1_ID,
          workspace_id: WORKSPACE_ID,
          user_id: USER_ID,
          object_key: 'img.jpg',
          content_type: 'image/jpeg',
          size_bytes: 1024,
          status: 'pending',
          attached_post_id: null,
        },
      ],
    });
    useDb(db);

    const okRes = await app.request(
      'http://localhost/v1/posts',
      {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ status: 'draft', mediaAssetIds: [MEDIA_1_ID] }),
      },
      TEST_ENV
    );
    expect(okRes.status).toBe(201);
    const okBody = (await okRes.json()) as { post: any };
    expect(okBody.post.status).toBe('draft');
    expect(db.state.mediaAssets[0].status).toBe('attached');

    const emptyRes = await app.request(
      'http://localhost/v1/posts',
      {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ status: 'draft', caption: '   ', mediaAssetIds: [] }),
      },
      TEST_ENV
    );
    expect(emptyRes.status).toBe(400);
    expect(((await emptyRes.json()) as any).error).toBe(MESSAGES_ID.DRAFT_EMPTY);

    const conflictRes = await app.request(
      'http://localhost/v1/posts',
      {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ caption: 'x', saveAsDraft: true, publishNow: true }),
      },
      TEST_ENV
    );
    expect(conflictRes.status).toBe(400);
  });

  it('POST /v1/posts with status: "pending_approval" creates and submits for member and cleans up on validation failure', async () => {
    const db = createRouteInMemoryDb({
      actorRole: 'member',
      socialAccounts: [{ id: ACC, workspace_id: WORKSPACE_ID, platform: 'facebook', status: 'connected' }],
    });
    useDb(db);

    const okRes = await app.request(
      'http://localhost/v1/posts',
      {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          caption: 'Ready for review',
          targetAccountIds: [ACC],
          status: 'pending_approval',
        }),
      },
      TEST_ENV
    );
    expect(okRes.status).toBe(201);
    const okBody = (await okRes.json()) as { post: any; targets: any[]; dispatch: string };
    expect(okBody.post.status).toBe('pending_approval');
    expect(okBody.post.submitted_by).toBe(USER_ID);
    expect(okBody.targets).toHaveLength(1);
    expect(okBody.dispatch).toBe('pending_approval');

    const failRes = await app.request(
      'http://localhost/v1/posts',
      {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          caption: 'Missing targets',
          targetAccountIds: [],
          status: 'pending_approval',
        }),
      },
      TEST_ENV
    );
    expect(failRes.status).toBe(400);
    expect(db.state.posts).toHaveLength(1);
  });

  it('POST /v1/posts rejects member trying to schedule or publishNow with 403, allows owner and admin', async () => {
    const memberDb = createRouteInMemoryDb({
      actorRole: 'member',
      socialAccounts: [{ id: ACC, workspace_id: WORKSPACE_ID, platform: 'facebook', status: 'connected' }],
    });
    useDb(memberDb);

    const memberScheduleRes = await app.request(
      'http://localhost/v1/posts',
      {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          caption: 'Scheduled by member',
          scheduledAt: '2026-12-15T10:00:00Z',
          targetAccountIds: [ACC],
        }),
      },
      TEST_ENV
    );
    expect(memberScheduleRes.status).toBe(403);
    expect(((await memberScheduleRes.json()) as any).error).toBe(MESSAGES_ID.APPROVAL_REQUIRED);

    const memberPublishNowRes = await app.request(
      'http://localhost/v1/posts',
      {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          caption: 'Publish now by member',
          scheduledAt: '2026-12-15T10:00:00Z',
          targetAccountIds: [ACC],
          publishNow: true,
        }),
      },
      TEST_ENV
    );
    expect(memberPublishNowRes.status).toBe(403);
    expect(((await memberPublishNowRes.json()) as any).error).toBe(MESSAGES_ID.APPROVAL_REQUIRED);
    expect(memberDb.state.posts).toHaveLength(0);

    for (const role of ['owner', 'admin'] as const) {
      const approverDb = createRouteInMemoryDb({
        actorRole: role,
        socialAccounts: [{ id: ACC, workspace_id: WORKSPACE_ID, platform: 'facebook', status: 'connected' }],
      });
      useDb(approverDb);

      const res = await app.request(
        'http://localhost/v1/posts',
        {
          method: 'POST',
          headers: auth,
          body: JSON.stringify({
            caption: `Scheduled by ${role}`,
            scheduledAt: '2026-12-15T10:00:00Z',
            targetAccountIds: [ACC],
          }),
        },
        TEST_ENV
      );
      expect(res.status).toBe(201);
      expect(((await res.json()) as any).post.status).toBe('scheduled');
    }
  });

  it('PATCH /v1/posts/:id enforces ownership and role rules across draft, pending_approval, and scheduled', async () => {
    const db = createRouteInMemoryDb({
      actorRole: 'member',
      posts: [
        { id: POST_1_ID, workspace_id: WORKSPACE_ID, user_id: USER_ID, status: 'draft', caption: 'own', scheduled_at: null, media_asset_ids: [], platform_options: {} },
        { id: '44444444-4444-4444-8444-444444444445', workspace_id: WORKSPACE_ID, user_id: OTHER_USER_ID, status: 'draft', caption: 'other', scheduled_at: null, media_asset_ids: [], platform_options: {} },
        { id: '44444444-4444-4444-8444-444444444446', workspace_id: WORKSPACE_ID, user_id: USER_ID, status: 'pending_approval', caption: 'pending', scheduled_at: null, media_asset_ids: [], platform_options: {} },
      ],
    });
    useDb(db);

    const ownRes = await app.request(
      `http://localhost/v1/posts/${POST_1_ID}`,
      { method: 'PATCH', headers: auth, body: JSON.stringify({ caption: 'updated own' }) },
      TEST_ENV
    );
    expect(ownRes.status).toBe(200);
    expect(((await ownRes.json()) as any).post.caption).toBe('updated own');

    const otherRes = await app.request(
      'http://localhost/v1/posts/44444444-4444-4444-8444-444444444445',
      { method: 'PATCH', headers: auth, body: JSON.stringify({ caption: 'tamper' }) },
      TEST_ENV
    );
    expect(otherRes.status).toBe(403);

    const pendingRes = await app.request(
      'http://localhost/v1/posts/44444444-4444-4444-8444-444444444446',
      { method: 'PATCH', headers: auth, body: JSON.stringify({ caption: 'edit pending' }) },
      TEST_ENV
    );
    expect(pendingRes.status).toBe(403);
  });

  it('POST /v1/posts/:id/submit and /withdraw enforce ownership, validation, and transitions', async () => {
    const db = createRouteInMemoryDb({
      actorRole: 'member',
      socialAccounts: [{ id: ACC, workspace_id: WORKSPACE_ID, platform: 'facebook', status: 'connected' }],
      posts: [
        { id: POST_1_ID, workspace_id: WORKSPACE_ID, user_id: USER_ID, status: 'draft', caption: 'ready', scheduled_at: null, media_asset_ids: [], platform_options: {}, rejection_reason: 'Fix typo' },
        { id: '44444444-4444-4444-8444-444444444445', workspace_id: WORKSPACE_ID, user_id: OTHER_USER_ID, status: 'draft', caption: 'other', scheduled_at: null, media_asset_ids: [], platform_options: {} },
      ],
      postTargets: [
        { id: 't1', post_id: POST_1_ID, workspace_id: WORKSPACE_ID, social_account_id: ACC, platform: 'facebook', status: 'pending', platform_options: {} },
      ],
    });
    useDb(db);

    const otherSubmit = await app.request(
      'http://localhost/v1/posts/44444444-4444-4444-8444-444444444445/submit',
      { method: 'POST', headers: { Authorization: 'Bearer jwt' } },
      TEST_ENV
    );
    expect(otherSubmit.status).toBe(403);

    const submitRes = await app.request(
      `http://localhost/v1/posts/${POST_1_ID}/submit`,
      { method: 'POST', headers: { Authorization: 'Bearer jwt' } },
      TEST_ENV
    );
    expect(submitRes.status).toBe(200);
    const submitBody = (await submitRes.json()) as { post: any };
    expect(submitBody.post.status).toBe('pending_approval');
    expect(submitBody.post.rejection_reason).toBeNull();

    const withdrawRes = await app.request(
      `http://localhost/v1/posts/${POST_1_ID}/withdraw`,
      { method: 'POST', headers: { Authorization: 'Bearer jwt' } },
      TEST_ENV
    );
    expect(withdrawRes.status).toBe(200);
    expect(((await withdrawRes.json()) as any).post.status).toBe('draft');
  });

  it('POST /v1/posts/:id/approve and /reject enforce approver roles and dispatch immediate publish', async () => {
    const memberDb = createRouteInMemoryDb({
      actorRole: 'member',
      posts: [{ id: POST_1_ID, workspace_id: WORKSPACE_ID, user_id: USER_ID, status: 'pending_approval', caption: 'c', scheduled_at: '2030-01-01T10:00:00Z', media_asset_ids: [], platform_options: {} }],
    });
    useDb(memberDb);

    expect((await app.request(`http://localhost/v1/posts/${POST_1_ID}/approve`, { method: 'POST', headers: auth, body: '{}' }, TEST_ENV)).status).toBe(403);
    expect((await app.request(`http://localhost/v1/posts/${POST_1_ID}/reject`, { method: 'POST', headers: auth, body: JSON.stringify({ reason: 'no' }) }, TEST_ENV)).status).toBe(403);

    const adminDb = createRouteInMemoryDb({
      actorRole: 'admin',
      socialAccounts: [{ id: ACC, workspace_id: WORKSPACE_ID, platform: 'facebook', status: 'connected' }],
      posts: [
        { id: POST_1_ID, workspace_id: WORKSPACE_ID, user_id: OTHER_USER_ID, status: 'pending_approval', caption: 'c', scheduled_at: null, media_asset_ids: [], platform_options: {} },
        { id: '44444444-4444-4444-8444-444444444445', workspace_id: WORKSPACE_ID, user_id: OTHER_USER_ID, status: 'pending_approval', caption: 'c2', scheduled_at: null, media_asset_ids: [], platform_options: {} },
      ],
      postTargets: [
        { id: 't1', post_id: POST_1_ID, workspace_id: WORKSPACE_ID, social_account_id: ACC, platform: 'facebook', status: 'pending', platform_options: {} },
        { id: 't2', post_id: '44444444-4444-4444-8444-444444444445', workspace_id: WORKSPACE_ID, social_account_id: ACC, platform: 'facebook', status: 'pending', platform_options: {} },
      ],
    });
    useDb(adminDb);

    const badJsonRes = await app.request(
      `http://localhost/v1/posts/${POST_1_ID}/approve`,
      { method: 'POST', headers: auth, body: '{bad' },
      TEST_ENV
    );
    expect(badJsonRes.status).toBe(400);

    const waitUntil = mock<(p: Promise<unknown>) => void>();
    const ctx = { waitUntil, passThroughOnException: mock() } as unknown as ExecutionContext;
    const approveNowRes = await app.request(
      `http://localhost/v1/posts/${POST_1_ID}/approve`,
      { method: 'POST', headers: auth, body: JSON.stringify({ publishNow: true }) },
      TEST_ENV,
      ctx
    );
    expect(approveNowRes.status).toBe(200);
    const approveNowBody = (await approveNowRes.json()) as { post: any; dispatch: string };
    expect(approveNowBody.post.status).toBe('scheduled');
    expect(approveNowBody.dispatch).toBe('immediate');
    expect(waitUntil).toHaveBeenCalledTimes(1);
    expect(mockRunPublisher).toHaveBeenCalledTimes(1);

    const rejectRes = await app.request(
      'http://localhost/v1/posts/44444444-4444-4444-8444-444444444445/reject',
      { method: 'POST', headers: auth, body: JSON.stringify({ reason: 'Add hashtag' }) },
      TEST_ENV
    );
    expect(rejectRes.status).toBe(200);
    const rejectBody = (await rejectRes.json()) as { post: any };
    expect(rejectBody.post.status).toBe('draft');
    expect(rejectBody.post.rejection_reason).toBe('Add hashtag');
    expect(rejectBody.post.reviewed_by).toBe(USER_ID);
  });

  it('DELETE /v1/posts/:id enforces ownership and role rules and detaches unreferenced media', async () => {
    const memberDb = createRouteInMemoryDb({
      actorRole: 'member',
      posts: [
        { id: POST_1_ID, workspace_id: WORKSPACE_ID, user_id: USER_ID, status: 'draft', media_asset_ids: [MEDIA_1_ID], finalized_at: null },
        { id: '44444444-4444-4444-8444-444444444445', workspace_id: WORKSPACE_ID, user_id: OTHER_USER_ID, status: 'draft', media_asset_ids: [], finalized_at: null },
        { id: '44444444-4444-4444-8444-444444444446', workspace_id: WORKSPACE_ID, user_id: USER_ID, status: 'scheduled', media_asset_ids: [], finalized_at: null },
      ],
      mediaAssets: [
        { id: MEDIA_1_ID, workspace_id: WORKSPACE_ID, status: 'attached', attached_post_id: POST_1_ID },
      ],
    });
    useDb(memberDb);

    expect((await app.request('http://localhost/v1/posts/44444444-4444-4444-8444-444444444445', { method: 'DELETE', headers: { Authorization: 'Bearer jwt' } }, TEST_ENV)).status).toBe(403);
    expect((await app.request('http://localhost/v1/posts/44444444-4444-4444-8444-444444444446', { method: 'DELETE', headers: { Authorization: 'Bearer jwt' } }, TEST_ENV)).status).toBe(403);

    const deleteOwnRes = await app.request(
      `http://localhost/v1/posts/${POST_1_ID}`,
      { method: 'DELETE', headers: { Authorization: 'Bearer jwt' } },
      TEST_ENV
    );
    expect(deleteOwnRes.status).toBe(200);
    const deleteBody = (await deleteOwnRes.json()) as { ok: boolean; action?: string };
    expect(deleteBody.ok).toBe(true);
    expect(deleteBody.action).toBe('deleted');
    expect(memberDb.state.mediaAssets[0].status).toBe('pending');
    expect(memberDb.state.mediaAssets[0].attached_post_id).toBeNull();
  });

  it('GET /v1/posts/:id returns a workspace post, 404 when missing, and 400 for invalid UUID', async () => {
    const db = createRouteInMemoryDb({
      actorRole: 'member',
      posts: [
        {
          id: POST_1_ID,
          workspace_id: WORKSPACE_ID,
          user_id: USER_ID,
          status: 'draft',
          caption: 'Rejected draft',
          scheduled_at: null,
          media_asset_ids: [],
          platform_options: { youtube: { title: 'Video Draft' } },
          rejection_reason: 'Tambahkan CTA',
        },
        {
          id: '44444444-4444-4444-8444-444444444499',
          workspace_id: 'ws-other',
          user_id: OTHER_USER_ID,
          status: 'draft',
          caption: 'Other workspace post',
          scheduled_at: null,
          media_asset_ids: [],
          platform_options: {},
        },
      ],
    });
    useDb(db);

    const okRes = await app.request(
      `http://localhost/v1/posts/${POST_1_ID}`,
      { method: 'GET', headers: { Authorization: 'Bearer jwt' } },
      TEST_ENV
    );
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as { post: any };
    expect(okBody.post.id).toBe(POST_1_ID);
    expect(okBody.post.status).toBe('draft');
    expect(okBody.post.scheduled_at).toBeNull();
    expect(okBody.post.rejection_reason).toBe('Tambahkan CTA');
    expect(okBody.post.platform_options).toEqual({ youtube: { title: 'Video Draft' } });

    const notFoundRes = await app.request(
      'http://localhost/v1/posts/44444444-4444-4444-8444-444444444499',
      { method: 'GET', headers: { Authorization: 'Bearer jwt' } },
      TEST_ENV
    );
    expect(notFoundRes.status).toBe(404);

    const invalidRes = await app.request(
      'http://localhost/v1/posts/not-a-uuid',
      { method: 'GET', headers: { Authorization: 'Bearer jwt' } },
      TEST_ENV
    );
    expect(invalidRes.status).toBe(400);
  });

  it('rejects non-UUID postId with 400 INVALID_INPUT before querying posts across mutation endpoints', async () => {
    const db = createRouteInMemoryDb({ actorRole: 'owner' });
    const queriedTables: string[] = [];
    mockFrom.mockImplementation((table: string) => {
      queriedTables.push(table);
      return (db.from as any)(table);
    });

    const endpoints: Array<{ method: string; path: string; body?: string }> = [
      { method: 'PATCH', path: '/v1/posts/not-a-uuid', body: JSON.stringify({ caption: 'x' }) },
      { method: 'POST', path: '/v1/posts/not-a-uuid/submit', body: JSON.stringify({}) },
      { method: 'POST', path: '/v1/posts/not-a-uuid/withdraw' },
      { method: 'POST', path: '/v1/posts/not-a-uuid/approve', body: JSON.stringify({ publishNow: true }) },
      { method: 'POST', path: '/v1/posts/not-a-uuid/reject', body: JSON.stringify({ reason: 'no' }) },
      { method: 'DELETE', path: '/v1/posts/not-a-uuid' },
    ];

    for (const ep of endpoints) {
      const res = await app.request(
        `http://localhost${ep.path}`,
        {
          method: ep.method,
          headers: ep.body
            ? { Authorization: 'Bearer jwt', 'Content-Type': 'application/json' }
            : { Authorization: 'Bearer jwt' },
          body: ep.body,
        },
        TEST_ENV
      );
      expect(res.status).toBe(400);
      expect(((await res.json()) as any).error).toBe(MESSAGES_ID.INVALID_INPUT);
    }

    expect(queriedTables).not.toContain('posts');
  });
});
