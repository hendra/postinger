import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@jadwaloka/db';
import { CAPTION_MAX_LENGTH, MESSAGES_ID } from '@jadwaloka/shared';
import { app } from '../index';
import { TEST_ENV, USER_ID, createBuilder } from '../test/helpers';

const mockGetUser = mock();
const mockFrom = mock();
const auth = { Authorization: 'Bearer jwt', 'Content-Type': 'application/json' };
const TPL_ID = '44444444-4444-4444-8444-444444444444';

describe('caption templates', () => {
  beforeEach(() => {
    mockGetUser.mockReset();
    mockFrom.mockReset();
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation((() => ({ auth: { getUser: mockGetUser }, from: mockFrom })) as any);
    spyOn(dbModule, 'createSupabaseUser').mockImplementation((() => ({ from: mockFrom })) as any);
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID, email: 'u@test.id' } }, error: null });
  });

  afterEach(() => {
    mock.restore();
  });

  it('lists templates for the authenticated user', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'caption_templates') return createBuilder({ data: [{ id: TPL_ID, user_id: USER_ID, title: 'Promo', caption: 'Halo', hashtags: '#hi', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }], error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost/v1/templates', { headers: auth }, TEST_ENV);
    expect(res.status).toBe(200);
    const body = await res.json() as any;
    expect(body.items).toHaveLength(1);
    expect(body.items[0].title).toBe('Promo');
  });

  it('rejects invalid template payload', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost/v1/templates', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ title: '', caption: '', hashtags: '' }),
    }, TEST_ENV);
    expect(res.status).toBe(400);
  });

  it('rejects caption over max length', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost/v1/templates', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ title: 'T', caption: 'x'.repeat(CAPTION_MAX_LENGTH + 1), hashtags: null }),
    }, TEST_ENV);
    expect(res.status).toBe(400);
    const body = await res.json() as any;
    expect(body.error).toBe(`Caption maksimal ${CAPTION_MAX_LENGTH} karakter.`);
  });

  it('creates a template', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'caption_templates') return createBuilder({ data: { id: TPL_ID, user_id: USER_ID, title: 'Promo', caption: 'Halo', hashtags: '#hi', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }, error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request('http://localhost/v1/templates', {
      method: 'POST', headers: auth,
      body: JSON.stringify({ title: 'Promo', caption: 'Halo', hashtags: '#hi' }),
    }, TEST_ENV);
    expect(res.status).toBe(201);
    const body = await res.json() as any;
    expect(body.template.title).toBe('Promo');
  });

  it('returns 404 when updating missing template', async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === 'profiles') return createBuilder({ data: { id: USER_ID, role: 'user' }, error: null });
      if (table === 'workspace_members') return createBuilder({ data: { role: 'owner', workspace_id: 'ws-test', workspaces: { id: 'ws-test', name: 'Personal', is_personal: true, created_at: '2026-01-01T00:00:00Z' } }, error: null });
      if (table === 'workspaces') return createBuilder({ data: { id: 'ws-test', name: 'Personal', is_personal: true }, error: null });
      if (table === 'caption_templates') return createBuilder({ data: null, error: null });
      return createBuilder({ data: null, error: null });
    });
    const res = await app.request(`http://localhost/v1/templates/${TPL_ID}`, {
      method: 'PATCH', headers: auth,
      body: JSON.stringify({ title: 'Promo', caption: 'Halo', hashtags: null }),
    }, TEST_ENV);
    expect(res.status).toBe(404);
  });
});
