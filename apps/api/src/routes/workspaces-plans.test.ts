import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import * as dbModule from '@postinger/db';
import { MESSAGES_ID } from '@postinger/shared';
import { app } from '../index';
import { hashAgentToken } from '../lib/agent-tokens';
import { TEST_ENV, USER_ID, createBuilder } from '../test/helpers';

const WS_ID = '33333333-3333-4333-8333-333333333333';
const INVITEE_ID = '44444444-4444-4444-8444-444444444444';

const mockGetUser = mock();
const mockFrom = mock();

function authHeaders(extra?: Record<string, string>) {
  return {
    Authorization: 'Bearer jwt-test',
    'Content-Type': 'application/json',
    ...extra,
  };
}

describe('workspace plan enforcement routes', () => {
  beforeEach(() => {
    mockGetUser.mockReset();
    mockFrom.mockReset();
    spyOn(dbModule, 'createSupabaseAdmin').mockImplementation(
      (() => ({ auth: { getUser: mockGetUser }, from: mockFrom })) as any
    );
    spyOn(dbModule, 'createSupabaseUser').mockImplementation((() => ({ from: mockFrom })) as any);
    mockGetUser.mockResolvedValue({
      data: { user: { id: USER_ID, email: 'owner@postinger.id' } },
      error: null,
    });
  });

  afterEach(() => {
    mock.restore();
  });

  describe('POST /v1/workspaces (workspace creation limit)', () => {
    it('blocks a Free user who already owns 1 workspace from creating a 2nd workspace (403)', async () => {
      let inserted = false;
      mockFrom.mockImplementation((table: string) => {
        if (table === 'workspaces') {
          const b: any = createBuilder({
            data: [{ id: WS_ID, plan: 'free', plan_status: 'active' }],
            error: null,
          });
          b.insert = mock(() => {
            inserted = true;
            return b;
          });
          return b;
        }
        return createBuilder({ data: null, error: null });
      });

      const res = await app.request(
        'http://localhost/v1/workspaces',
        {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ name: 'Second Workspace' }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(403);
      const body = (await res.json()) as any;
      expect(body.error).toBe(MESSAGES_ID.QUOTA_WORKSPACES_EXCEEDED);
      expect(inserted).toBe(false);
    });

    it('blocks a user whose only owned Standard/Pro trial has expired (403)', async () => {
      const expiredAt = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      mockFrom.mockImplementation((table: string) => {
        if (table === 'workspaces') {
          return createBuilder({
            data: [
              {
                id: WS_ID,
                plan: 'standard',
                plan_status: 'trialing',
                trial_ends_at: expiredAt,
              },
            ],
            error: null,
          });
        }
        return createBuilder({ data: null, error: null });
      });

      const res = await app.request(
        'http://localhost/v1/workspaces',
        {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ name: 'Second Workspace' }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(403);
      const body = (await res.json()) as any;
      expect(body.error).toBe(MESSAGES_ID.QUOTA_WORKSPACES_EXCEEDED);
    });

    it('blocks a Free user with 0 owned workspaces from creating a non-personal workspace (403)', async () => {
      let wsCall = 0;
      mockFrom.mockImplementation((table: string) => {
        if (table === 'workspaces') {
          wsCall += 1;
          if (wsCall === 1) {
            return createBuilder({ data: [], error: null });
          }
          return createBuilder({
            data: { id: 'ws-new', name: 'First Workspace', is_personal: false, owner_user_id: USER_ID },
            error: null,
          });
        }
        if (table === 'workspace_members') {
          return createBuilder({ data: null, error: null });
        }
        return createBuilder({ data: null, error: null });
      });

      const res = await app.request(
        'http://localhost/v1/workspaces',
        {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ name: 'First Workspace' }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(403);
      const body = (await res.json()) as any;
      expect(body.error).toBe(MESSAGES_ID.QUOTA_WORKSPACES_EXCEEDED);
    });

    it('allows a Plus billing account on trial to create a 2nd workspace (201)', async () => {
      const futureTrialEnd = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      let wsCall = 0;
      mockFrom.mockImplementation((table: string) => {
        if (table === 'workspaces') {
          wsCall += 1;
          if (wsCall === 1) {
            return createBuilder({
              data: [{ id: WS_ID, billing_account_id: 'ba-test', plan: 'plus', plan_status: 'trialing', trial_ends_at: futureTrialEnd }],
              error: null,
            });
          }
          return createBuilder({
            data: { id: 'ws-second', name: 'Agency Client', is_personal: false, owner_user_id: USER_ID },
            error: null,
          });
        }
        if (table === 'billing_accounts') {
          return createBuilder({
            data: { id: 'ba-test', plan: 'plus', plan_status: 'trialing', trial_ends_at: futureTrialEnd },
            error: null,
          });
        }
        if (table === 'workspace_members') {
          return createBuilder({ data: null, error: null });
        }
        return createBuilder({ data: null, error: null });
      });

      const res = await app.request(
        'http://localhost/v1/workspaces',
        {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ name: 'Agency Client' }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(201);
      const body = (await res.json()) as any;
      expect(body.workspace).toEqual({
        id: 'ws-second',
        name: 'Agency Client',
        isPersonal: false,
        role: 'owner',
      });
    });

    it('allows a Pro active user to create a 2nd workspace (201)', async () => {
      let wsCall = 0;
      mockFrom.mockImplementation((table: string) => {
        if (table === 'workspaces') {
          wsCall += 1;
          if (wsCall === 1) {
            return createBuilder({
              data: [{ id: WS_ID, plan: 'pro', plan_status: 'active', plan_expires_at: null }],
              error: null,
            });
          }
          return createBuilder({
            data: { id: 'ws-pro-2', name: 'Pro Brand 2', is_personal: false, owner_user_id: USER_ID },
            error: null,
          });
        }
        if (table === 'workspace_members') {
          return createBuilder({ data: null, error: null });
        }
        return createBuilder({ data: null, error: null });
      });

      const res = await app.request(
        'http://localhost/v1/workspaces',
        {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ name: 'Pro Brand 2' }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(201);
    });

    it('fails closed (500) if loading owned workspaces fails', async () => {
      mockFrom.mockImplementation((table: string) => {
        if (table === 'workspaces') {
          return createBuilder({ data: null, error: { message: 'db down' } });
        }
        return createBuilder({ data: null, error: null });
      });

      const res = await app.request(
        'http://localhost/v1/workspaces',
        {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ name: 'Second Workspace' }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(500);
    });
  });

  describe('POST /v1/workspaces/:id/invitations (team seat limits)', () => {
    it('blocks a Free workspace from inviting a member (403)', async () => {
      let inviteInserted = false;
      mockFrom.mockImplementation((table: string) => {
        if (table === 'workspace_members') {
          const b: any = createBuilder({ data: [{ user_id: USER_ID }], count: 1, error: null });
          b.maybeSingle = mock().mockResolvedValue({ data: { role: 'owner' }, error: null });
          return b;
        }
        if (table === 'workspaces') {
          return createBuilder({
            data: { id: WS_ID, plan: 'free', plan_status: 'active' },
            error: null,
          });
        }
        if (table === 'workspace_invitations') {
          const b: any = createBuilder({ data: [], count: 0, error: null });
          b.insert = mock(() => {
            inviteInserted = true;
            return b;
          });
          return b;
        }
        return createBuilder({ data: null, error: null });
      });

      const res = await app.request(
        `http://localhost/v1/workspaces/${WS_ID}/invitations`,
        {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ email: 'teammate@postinger.id', role: 'member' }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(403);
      const body = (await res.json()) as any;
      expect(body.error).toBe(MESSAGES_ID.QUOTA_USERS_EXCEEDED);
      expect(inviteInserted).toBe(false);
    });

    it('allows a Standard workspace to invite up to the 3rd seat (owner + 1 active + 1 pending)', async () => {
      const futureExpiry = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
      const pastExpiry = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
      let inviteCall = 0;

      mockFrom.mockImplementation((table: string) => {
        if (table === 'workspace_members') {
          const b: any = createBuilder({
            data: [{ user_id: USER_ID }, { user_id: 'u-2' }],
            count: 2,
            error: null,
          });
          b.maybeSingle = mock().mockResolvedValue({ data: { role: 'owner' }, error: null });
          return b;
        }
        if (table === 'workspaces') {
          return createBuilder({
            data: { id: WS_ID, plan: 'standard', plan_status: 'active' },
            error: null,
          });
        }
        if (table === 'workspace_invitations') {
          inviteCall += 1;
          if (inviteCall === 1) {
            // Only expired pending invite exists -> 2 active + 0 non-expired pending = 2 < 3
            return createBuilder({
              data: [{ id: 'inv-old', status: 'pending', expires_at: pastExpiry }],
              count: 1,
              error: null,
            });
          }
          return createBuilder({
            data: {
              id: 'inv-new',
              email: 'third@postinger.id',
              role: 'member',
              status: 'pending',
              expires_at: futureExpiry,
              created_at: new Date().toISOString(),
            },
            error: null,
          });
        }
        return createBuilder({ data: null, error: null });
      });

      const res = await app.request(
        `http://localhost/v1/workspaces/${WS_ID}/invitations`,
        {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ email: 'third@postinger.id', role: 'member' }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(201);
      const body = (await res.json()) as any;
      expect(body.invitation.id).toBe('inv-new');
      expect(typeof body.inviteToken).toBe('string');
    });

    it('blocks a Standard workspace from creating a 4th seat when active + non-expired pending == 3 (409)', async () => {
      const futureExpiry = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
      mockFrom.mockImplementation((table: string) => {
        if (table === 'workspace_members') {
          const b: any = createBuilder({
            data: [{ user_id: USER_ID }, { user_id: 'u-2' }],
            count: 2,
            error: null,
          });
          b.maybeSingle = mock().mockResolvedValue({ data: { role: 'owner' }, error: null });
          return b;
        }
        if (table === 'workspaces') {
          return createBuilder({
            data: { id: WS_ID, plan: 'standard', plan_status: 'active' },
            error: null,
          });
        }
        if (table === 'workspace_invitations') {
          return createBuilder({
            data: [{ id: 'inv-1', status: 'pending', expires_at: futureExpiry }],
            count: 1,
            error: null,
          });
        }
        return createBuilder({ data: null, error: null });
      });

      const res = await app.request(
        `http://localhost/v1/workspaces/${WS_ID}/invitations`,
        {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ email: 'fourth@postinger.id', role: 'member' }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(409);
      const body = (await res.json()) as any;
      expect(body.error).toBe(MESSAGES_ID.QUOTA_USERS_EXCEEDED);
    });

    it('blocks a workspace with an expired Standard trial as Free (403)', async () => {
      const expiredTrial = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      mockFrom.mockImplementation((table: string) => {
        if (table === 'workspace_members') {
          const b: any = createBuilder({ data: [{ user_id: USER_ID }], count: 1, error: null });
          b.maybeSingle = mock().mockResolvedValue({ data: { role: 'owner' }, error: null });
          return b;
        }
        if (table === 'workspaces') {
          return createBuilder({
            data: { id: WS_ID, plan: 'standard', plan_status: 'trialing', trial_ends_at: expiredTrial },
            error: null,
          });
        }
        if (table === 'workspace_invitations') {
          return createBuilder({ data: [], count: 0, error: null });
        }
        return createBuilder({ data: null, error: null });
      });

      const res = await app.request(
        `http://localhost/v1/workspaces/${WS_ID}/invitations`,
        {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ email: 'teammate@postinger.id', role: 'member' }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(403);
      const body = (await res.json()) as any;
      expect(body.error).toBe(MESSAGES_ID.QUOTA_USERS_EXCEEDED);
    });

    it('enforces max 10 seats on Pro (blocks 11th with 409)', async () => {
      const futureExpiry = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
      mockFrom.mockImplementation((table: string) => {
        if (table === 'workspace_members') {
          const b: any = createBuilder({
            data: Array.from({ length: 8 }, (_, i) => ({ user_id: i === 0 ? USER_ID : `u-${i + 1}` })),
            count: 8,
            error: null,
          });
          b.maybeSingle = mock().mockResolvedValue({ data: { role: 'owner' }, error: null });
          return b;
        }
        if (table === 'workspaces') {
          return createBuilder({
            data: { id: WS_ID, plan: 'pro', plan_status: 'active' },
            error: null,
          });
        }
        if (table === 'workspace_invitations') {
          return createBuilder({
            data: [
              { id: 'inv-1', status: 'pending', expires_at: futureExpiry },
              { id: 'inv-2', status: 'pending', expires_at: futureExpiry },
            ],
            count: 2,
            error: null,
          });
        }
        return createBuilder({ data: null, error: null });
      });

      const res = await app.request(
        `http://localhost/v1/workspaces/${WS_ID}/invitations`,
        {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ email: 'sixth@postinger.id', role: 'member' }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(409);
      const body = (await res.json()) as any;
      expect(body.error).toBe(MESSAGES_ID.QUOTA_USERS_EXCEEDED);
    });
  });

  describe('POST /v1/workspaces/invitations/accept (seat limit at acceptance)', () => {
    it('allows accepting an invite when activeMembers < maxUsers even if total seats including pending == maxUsers', async () => {
      const rawToken = 'valid-invite-token-123456';
      const tokenHash = await hashAgentToken(rawToken);
      const futureExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

      mockGetUser.mockResolvedValue({
        data: { user: { id: INVITEE_ID, email: 'invitee@postinger.id' } },
        error: null,
      });

      let invCall = 0;
      let memberCall = 0;
      mockFrom.mockImplementation((table: string) => {
        if (table === 'workspace_invitations') {
          invCall += 1;
          if (invCall === 1) {
            return createBuilder({
              data: {
                id: 'inv-1',
                workspace_id: WS_ID,
                email: 'invitee@postinger.id',
                role: 'member',
                token_hash: tokenHash,
                status: 'pending',
                expires_at: futureExpiry,
              },
              error: null,
            });
          }
          return createBuilder({ data: null, error: null });
        }
        if (table === 'workspaces') {
          return createBuilder({
            data: { id: WS_ID, plan: 'standard', plan_status: 'active' },
            error: null,
          });
        }
        if (table === 'workspace_members') {
          memberCall += 1;
          if (memberCall === 1) {
            // 2 active members (< 3 on Standard); pending invite should not block itself
            return createBuilder({
              data: [{ user_id: USER_ID }, { user_id: 'u-2' }],
              count: 2,
              error: null,
            });
          }
          return createBuilder({ data: null, error: null });
        }
        return createBuilder({ data: null, error: null });
      });

      const res = await app.request(
        'http://localhost/v1/workspaces/invitations/accept',
        {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ token: rawToken }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as any;
      expect(body).toEqual({ ok: true, workspaceId: WS_ID });
    });

    it('blocks accepting an invite when activeMembers already reached maxUsers (409)', async () => {
      const rawToken = 'valid-invite-token-123456';
      const tokenHash = await hashAgentToken(rawToken);
      const futureExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

      mockGetUser.mockResolvedValue({
        data: { user: { id: INVITEE_ID, email: 'invitee@postinger.id' } },
        error: null,
      });

      mockFrom.mockImplementation((table: string) => {
        if (table === 'workspace_invitations') {
          return createBuilder({
            data: {
              id: 'inv-1',
              workspace_id: WS_ID,
              email: 'invitee@postinger.id',
              role: 'member',
              token_hash: tokenHash,
              status: 'pending',
              expires_at: futureExpiry,
            },
            error: null,
          });
        }
        if (table === 'workspaces') {
          return createBuilder({
            data: { id: WS_ID, plan: 'standard', plan_status: 'active' },
            error: null,
          });
        }
        if (table === 'workspace_members') {
          return createBuilder({
            data: [{ user_id: USER_ID }, { user_id: 'u-2' }, { user_id: 'u-3' }],
            count: 3,
            error: null,
          });
        }
        return createBuilder({ data: null, error: null });
      });

      const res = await app.request(
        'http://localhost/v1/workspaces/invitations/accept',
        {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ token: rawToken }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(409);
      const body = (await res.json()) as any;
      expect(body.error).toBe(MESSAGES_ID.QUOTA_USERS_EXCEEDED);
    });

    it('blocks accepting an invite when workspace trial expired to Free (409)', async () => {
      const rawToken = 'valid-invite-token-123456';
      const tokenHash = await hashAgentToken(rawToken);
      const futureExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const pastTrial = new Date(Date.now() - 60 * 60 * 1000).toISOString();

      mockGetUser.mockResolvedValue({
        data: { user: { id: INVITEE_ID, email: 'invitee@postinger.id' } },
        error: null,
      });

      mockFrom.mockImplementation((table: string) => {
        if (table === 'workspace_invitations') {
          return createBuilder({
            data: {
              id: 'inv-1',
              workspace_id: WS_ID,
              email: 'invitee@postinger.id',
              role: 'member',
              token_hash: tokenHash,
              status: 'pending',
              expires_at: futureExpiry,
            },
            error: null,
          });
        }
        if (table === 'workspaces') {
          return createBuilder({
            data: { id: WS_ID, plan: 'standard', plan_status: 'trialing', trial_ends_at: pastTrial },
            error: null,
          });
        }
        if (table === 'workspace_members') {
          return createBuilder({
            data: [{ user_id: USER_ID }],
            count: 1,
            error: null,
          });
        }
        return createBuilder({ data: null, error: null });
      });

      const res = await app.request(
        'http://localhost/v1/workspaces/invitations/accept',
        {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ token: rawToken }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(409);
      const body = (await res.json()) as any;
      expect(body.error).toBe(MESSAGES_ID.QUOTA_USERS_EXCEEDED);
    });

    it('allows an existing active member to accept an invite even at seat capacity (200)', async () => {
      const rawToken = 'valid-invite-token-123456';
      const tokenHash = await hashAgentToken(rawToken);
      const futureExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

      mockGetUser.mockResolvedValue({
        data: { user: { id: INVITEE_ID, email: 'invitee@postinger.id' } },
        error: null,
      });

      let invCall = 0;
      let memberCall = 0;
      mockFrom.mockImplementation((table: string) => {
        if (table === 'workspace_invitations') {
          invCall += 1;
          if (invCall === 1) {
            return createBuilder({
              data: {
                id: 'inv-1',
                workspace_id: WS_ID,
                email: 'invitee@postinger.id',
                role: 'admin',
                token_hash: tokenHash,
                status: 'pending',
                expires_at: futureExpiry,
              },
              error: null,
            });
          }
          return createBuilder({ data: null, error: null });
        }
        if (table === 'workspaces') {
          return createBuilder({
            data: { id: WS_ID, plan: 'standard', plan_status: 'active' },
            error: null,
          });
        }
        if (table === 'workspace_members') {
          memberCall += 1;
          if (memberCall === 1) {
            return createBuilder({
              data: [{ user_id: USER_ID }, { user_id: 'u-2' }, { user_id: INVITEE_ID }],
              count: 3,
              error: null,
            });
          }
          return createBuilder({ data: null, error: null });
        }
        return createBuilder({ data: null, error: null });
      });

      const res = await app.request(
        'http://localhost/v1/workspaces/invitations/accept',
        {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ token: rawToken }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as any;
      expect(body).toEqual({ ok: true, workspaceId: WS_ID });
    });
  });

  describe('POST /v1/workspaces/:id/agent-tokens (API key count limit)', () => {
    it('maps an atomic database token-limit rejection to the quota response (409)', async () => {
      let tokenQuery = 0;
      mockFrom.mockImplementation((table: string) => {
        if (table === 'workspace_members') return createBuilder({ data: { role: 'owner' }, error: null });
        if (table === 'workspaces') return createBuilder({ data: { id: WS_ID, plan: 'free', plan_status: 'active' }, error: null });
        if (table === 'workspace_agent_tokens') {
          tokenQuery += 1;
          return tokenQuery === 1
            ? createBuilder({ data: [], count: 0, error: null })
            : createBuilder({ data: null, error: { code: 'PT409', message: 'API token limit exceeded' } });
        }
        return createBuilder({ data: null, error: null });
      });

      const res = await app.request(`http://localhost/v1/workspaces/${WS_ID}/agent-tokens`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ name: 'Concurrent token', scopes: ['read'] }),
      }, TEST_ENV);

      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: MESSAGES_ID.QUOTA_API_KEYS_EXCEEDED });
    });

    it('blocks creating an 11th active API key on Pro (409)', async () => {
      const futureExpiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      let tokenInserted = false;

      mockFrom.mockImplementation((table: string) => {
        if (table === 'workspace_members') {
          return createBuilder({ data: { role: 'owner' }, error: null });
        }
        if (table === 'workspaces') {
          return createBuilder({
            data: { id: WS_ID, plan: 'pro', plan_status: 'active' },
            error: null,
          });
        }
        if (table === 'workspace_agent_tokens') {
          const b: any = createBuilder({
            data: [
              ...Array.from({ length: 10 }, (_, i) => ({ id: `t${i + 1}`, expires_at: i === 1 ? futureExpiry : null, revoked_at: null })),
            ],
            count: 10,
            error: null,
          });
          b.insert = mock(() => {
            tokenInserted = true;
            return b;
          });
          return b;
        }
        return createBuilder({ data: null, error: null });
      });

      const res = await app.request(
        `http://localhost/v1/workspaces/${WS_ID}/agent-tokens`,
        {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ name: 'Key 6', scopes: ['read'] }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(409);
      const body = (await res.json()) as any;
      expect(body.error).toBe(MESSAGES_ID.QUOTA_API_KEYS_EXCEEDED);
      expect(tokenInserted).toBe(false);
    });

    it('ignores revoked and expired tokens when counting active API keys (201)', async () => {
      const pastExpiry = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const futureExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      let tokenCall = 0;

      mockFrom.mockImplementation((table: string) => {
        if (table === 'workspace_members') {
          return createBuilder({ data: { role: 'owner' }, error: null });
        }
        if (table === 'workspaces') {
          return createBuilder({
            data: { id: WS_ID, plan: 'free', plan_status: 'active' },
            error: null,
          });
        }
        if (table === 'workspace_agent_tokens') {
          tokenCall += 1;
          if (tokenCall === 1) {
            return createBuilder({
              data: [
                { id: 't1', expires_at: null, revoked_at: null },
                { id: 't2', expires_at: futureExpiry, revoked_at: null },
                { id: 't3', expires_at: null, revoked_at: null },
                { id: 't4', expires_at: null, revoked_at: null },
                { id: 't-expired', expires_at: pastExpiry, revoked_at: null },
                { id: 't-revoked', expires_at: null, revoked_at: pastExpiry },
              ],
              count: 6,
              error: null,
            });
          }
          return createBuilder({
            data: {
              id: 't5',
              name: 'Key 5',
              token_prefix: 'pst_test',
              scopes: ['read'],
              expires_at: null,
              created_at: new Date().toISOString(),
            },
            error: null,
          });
        }
        return createBuilder({ data: null, error: null });
      });

      const res = await app.request(
        `http://localhost/v1/workspaces/${WS_ID}/agent-tokens`,
        {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ name: 'Key 5', scopes: ['read'] }),
        },
        TEST_ENV
      );

      expect(res.status).toBe(201);
      const body = (await res.json()) as any;
      expect(body.token.id).toBe('t5');
      expect(typeof body.rawToken).toBe('string');
    });
  });
});
