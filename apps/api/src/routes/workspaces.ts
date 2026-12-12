import { Hono } from 'hono';
import { z } from 'zod';
import { MESSAGES_ID, getPlanDefinition, resolveEffectivePlan } from '@jadwaloka/shared';
import { authMiddleware } from '../middleware/auth';
import { generateAgentToken, hashAgentToken, normalizeScopes } from '../lib/agent-tokens';
import { recordWorkspaceAudit } from '../lib/audit';
import {
  WorkspaceNotFoundError,
  countActiveApiKeys,
  countActiveWorkspaceMembers,
  countWorkspaceSeats,
  getWorkspaceUsageSummary,
  loadWorkspacePlanLimits,
  normalizeTrialUsedPlans,
  resolveWorkspacePlanFields,
} from '../lib/plans';
import type { AppEnv } from '../types';

export const workspaceRoutes = new Hono<AppEnv>();

workspaceRoutes.use('*', authMiddleware);

// List workspaces for current user
workspaceRoutes.get('/', async (c) => {
  const user = c.get('user');
  const supabaseAdmin = c.get('supabaseAdmin');
  const { data, error } = await supabaseAdmin
    .from('workspace_members')
    .select(
      'role, workspace_id, workspaces!inner(id, name, is_personal, owner_user_id, billing_account_id, created_at, plan, plan_status, trial_started_at, trial_ends_at, plan_expires_at, trial_used_plans)'
    )
    .eq('user_id', user.id)
    .eq('status', 'active')
    .order('created_at', { ascending: true });
  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);

  const billingIds = Array.from(new Set((data ?? []).map((r: any) => r.workspaces?.billing_account_id).filter(Boolean)));
  const billingById = new Map<string, any>();
  if (billingIds.length > 0) {
    const { data: bas } = await supabaseAdmin
      .from('billing_accounts')
      .select('id, plan, plan_status, trial_started_at, trial_ends_at, plan_expires_at, trial_used_plans')
      .in('id', billingIds);
    for (const ba of (bas ?? []) as any[]) billingById.set(ba.id, ba);
  }

  const items = (data ?? []).map((row: any) => {
    const ba = row.workspaces?.billing_account_id ? billingById.get(row.workspaces.billing_account_id) : null;
    return {
      id: row.workspaces.id,
      name: row.workspaces.name,
      isPersonal: row.workspaces.is_personal,
      ownerUserId: row.workspaces.owner_user_id,
      role: row.role,
      ...resolveWorkspacePlanFields(ba ?? row.workspaces),
    };
  });
  return c.json({ workspaces: items });
});

workspaceRoutes.post('/', async (c) => {
  const user = c.get('user');
  const supabaseAdmin = c.get('supabaseAdmin');
  const body = await c.req.json().catch(() => null);
  const parsed = z.object({ name: z.string().trim().min(1).max(80) }).safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT }, 400);

  const { data: ownedWorkspaces, error: ownedError } = await supabaseAdmin
    .from('workspaces')
    .select('id, billing_account_id, plan, plan_status, trial_ends_at, plan_expires_at')
    .eq('owner_user_id', user.id);
  if (ownedError) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  const ownedList = Array.isArray(ownedWorkspaces) ? ownedWorkspaces : [];
  if (ownedList.length === 0) {
    return c.json({ error: MESSAGES_ID.QUOTA_WORKSPACES_EXCEEDED }, 403);
  }
  // Resolve plan from billing account (shared entitlement source of truth).
  const billingAccountId = (ownedList[0] as any)?.billing_account_id ?? null;
  let planSource: any = ownedList[0];
  if (billingAccountId) {
    const { data: ba } = await supabaseAdmin
      .from('billing_accounts')
      .select('id, plan, plan_status, trial_started_at, trial_ends_at, plan_expires_at, trial_used_plans')
      .eq('id', billingAccountId)
      .maybeSingle();
    if (ba) planSource = ba;
  }
  const now = new Date();
  const effective = resolveEffectivePlan(planSource, now);
  const limits = getPlanDefinition(effective.planId);
  const maxWs = limits.maxOwnedWorkspaces ?? 1;
  if (ownedList.length >= maxWs) {
    return c.json({ error: MESSAGES_ID.QUOTA_WORKSPACES_EXCEEDED }, 403);
  }

  const name = parsed.data.name;
  const slug = `ws-${crypto.randomUUID().slice(0, 8)}`;
  const { data: ws, error } = await supabaseAdmin
    .from('workspaces')
    .insert({ name, slug, owner_user_id: user.id, is_personal: false })
    .select('id, name, is_personal, owner_user_id')
    .single();
  if (error || !ws) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  const { error: mErr } = await supabaseAdmin.from('workspace_members').insert({
    workspace_id: (ws as any).id,
    user_id: user.id,
    role: 'owner',
    status: 'active',
  });
  if (mErr) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  return c.json({ workspace: { id: (ws as any).id, name: (ws as any).name, isPersonal: (ws as any).is_personal, role: 'owner' } }, 201);
});

// Switch active workspace
workspaceRoutes.post('/:id/activate', async (c) => {
  const user = c.get('user');
  const supabaseAdmin = c.get('supabaseAdmin');
  const workspaceId = c.req.param('id');
  const { data: member } = await supabaseAdmin
    .from('workspace_members')
    .select('role')
    .eq('workspace_id', workspaceId)
    .eq('user_id', user.id)
    .eq('status', 'active')
    .maybeSingle();
  if (!member) return c.json({ error: MESSAGES_ID.FORBIDDEN }, 403);
  await supabaseAdmin.from('profiles').update({ active_workspace_id: workspaceId, updated_at: new Date().toISOString() }).eq('id', user.id);
  return c.json({ ok: true });
});

// Members (requires workspace context via header or active)
workspaceRoutes.get('/:id/members', async (c) => {
  const user = c.get('user');
  const supabaseAdmin = c.get('supabaseAdmin');
  const workspaceId = c.req.param('id');
  const { data: me } = await supabaseAdmin.from('workspace_members').select('role').eq('workspace_id', workspaceId).eq('user_id', user.id).eq('status', 'active').maybeSingle();
  if (!me) return c.json({ error: MESSAGES_ID.FORBIDDEN }, 403);
  const { data, error } = await supabaseAdmin
    .from('workspace_members')
    .select('user_id, role, status, created_at, profiles!inner(email, full_name)')
    .eq('workspace_id', workspaceId)
    .eq('status', 'active')
    .order('created_at', { ascending: true });
  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  const members = (data ?? []).map((r: any) => ({ userId: r.user_id, role: r.role, status: r.status, email: r.profiles?.email ?? null, fullName: r.profiles?.full_name ?? null, createdAt: r.created_at }));
  return c.json({ members });
});

workspaceRoutes.post('/:id/invitations', async (c) => {
  const user = c.get('user');
  const supabaseAdmin = c.get('supabaseAdmin');
  const workspaceId = c.req.param('id');
  const { data: me } = await supabaseAdmin.from('workspace_members').select('role').eq('workspace_id', workspaceId).eq('user_id', user.id).eq('status', 'active').maybeSingle();
  if (!me || !['owner','admin'].includes((me as any).role)) return c.json({ error: MESSAGES_ID.FORBIDDEN }, 403);
  const body = await c.req.json().catch(() => null);
  const parsed = z.object({ email: z.string().trim().email(), role: z.enum(['admin','member']).default('member') }).safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT }, 400);

  const now = new Date();
  const planResult = await loadWorkspacePlanLimits(supabaseAdmin, workspaceId, now);
  if (!planResult.ok) return c.json({ error: planResult.error }, planResult.status);
  let seats: Awaited<ReturnType<typeof countWorkspaceSeats>>;
  try {
    seats = await countWorkspaceSeats(supabaseAdmin, workspaceId, now, planResult.billingAccountId);
  } catch {
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }
  if (seats.total >= planResult.limits.maxUsers) {
    const status = planResult.limits.maxUsers === 1 ? 403 : 409;
    return c.json({ error: MESSAGES_ID.QUOTA_USERS_EXCEEDED }, status);
  }

  const rawToken = crypto.randomUUID() + crypto.randomUUID();
  const tokenHash = await hashAgentToken(rawToken); // reuse sha256 helper
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabaseAdmin.from('workspace_invitations').insert({
    workspace_id: workspaceId,
    email: parsed.data.email.toLowerCase(),
    role: parsed.data.role,
    token_hash: tokenHash,
    invited_by: user.id,
    status: 'pending',
    expires_at: expiresAt,
  }).select('id, email, role, status, expires_at, created_at').single();
  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  // Return invite token once (for acceptance link/manual use). Not a secret like provider creds.
  return c.json({ invitation: data, inviteToken: rawToken }, 201);
});

workspaceRoutes.get('/:id/invitations', async (c) => {
  const user = c.get('user');
  const supabaseAdmin = c.get('supabaseAdmin');
  const workspaceId = c.req.param('id');
  const { data: me } = await supabaseAdmin.from('workspace_members').select('role').eq('workspace_id', workspaceId).eq('user_id', user.id).eq('status', 'active').maybeSingle();
  if (!me || !['owner','admin'].includes((me as any).role)) return c.json({ error: MESSAGES_ID.FORBIDDEN }, 403);
  const { data, error } = await supabaseAdmin.from('workspace_invitations').select('id, email, role, status, expires_at, created_at, accepted_at').eq('workspace_id', workspaceId).order('created_at', { ascending: false }).limit(50);
  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  return c.json({ invitations: data ?? [] });
});

workspaceRoutes.post('/invitations/accept', async (c) => {
  const user = c.get('user');
  const supabaseAdmin = c.get('supabaseAdmin');
  const body = await c.req.json().catch(() => null);
  const parsed = z.object({ token: z.string().min(10) }).safeParse(body);
  if (!parsed.success) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);
  const tokenHash = await hashAgentToken(parsed.data.token);
  const { data: inv } = await supabaseAdmin.from('workspace_invitations').select('*').eq('token_hash', tokenHash).maybeSingle();
  if (!inv) return c.json({ error: 'Undangan tidak valid.' }, 404);
  const row = inv as any;
  if (row.status !== 'pending') return c.json({ error: 'Undangan sudah tidak aktif.' }, 409);
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    await supabaseAdmin.from('workspace_invitations').update({ status: 'expired', updated_at: new Date().toISOString() }).eq('id', row.id);
    return c.json({ error: 'Undangan kedaluwarsa.' }, 410);
  }
  if (String(row.email).toLowerCase() !== String(user.email).toLowerCase()) {
    return c.json({ error: MESSAGES_ID.FORBIDDEN }, 403);
  }

  const now = new Date();
  const planResult = await loadWorkspacePlanLimits(supabaseAdmin, row.workspace_id, now);
  if (!planResult.ok) return c.json({ error: planResult.error }, planResult.status);
  let members: Awaited<ReturnType<typeof countActiveWorkspaceMembers>>;
  try {
    members = await countActiveWorkspaceMembers(supabaseAdmin, row.workspace_id, planResult.billingAccountId);
  } catch {
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }
  const alreadyActiveMember = members.userIds.includes(user.id);
  if (!alreadyActiveMember && members.count >= planResult.limits.maxUsers) {
    return c.json({ error: MESSAGES_ID.QUOTA_USERS_EXCEEDED }, 409);
  }

  const { error: mErr } = await supabaseAdmin.from('workspace_members').upsert({ workspace_id: row.workspace_id, user_id: user.id, role: row.role, status: 'active', updated_at: new Date().toISOString() }, { onConflict: 'workspace_id,user_id' });
  if (mErr) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  await supabaseAdmin.from('workspace_invitations').update({ status: 'accepted', accepted_by: user.id, accepted_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', row.id);
  return c.json({ ok: true, workspaceId: row.workspace_id });
});

workspaceRoutes.delete('/:id/members/:userId', async (c) => {
  const user = c.get('user');
  const supabaseAdmin = c.get('supabaseAdmin');
  const workspaceId = c.req.param('id');
  const targetUserId = c.req.param('userId');
  const { data: me } = await supabaseAdmin.from('workspace_members').select('role').eq('workspace_id', workspaceId).eq('user_id', user.id).eq('status', 'active').maybeSingle();
  if (!me || !['owner','admin'].includes((me as any).role)) return c.json({ error: MESSAGES_ID.FORBIDDEN }, 403);
  // don't remove owner
  const { data: target } = await supabaseAdmin.from('workspace_members').select('role').eq('workspace_id', workspaceId).eq('user_id', targetUserId).maybeSingle();
  if (!target) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 404);
  if ((target as any).role === 'owner') return c.json({ error: MESSAGES_ID.FORBIDDEN }, 403);
  await supabaseAdmin.from('workspace_members').delete().eq('workspace_id', workspaceId).eq('user_id', targetUserId);
  return c.json({ ok: true });
});

// Agent tokens
workspaceRoutes.get('/:id/agent-tokens', async (c) => {
  const user = c.get('user');
  const supabaseAdmin = c.get('supabaseAdmin');
  const workspaceId = c.req.param('id');
  const { data: me } = await supabaseAdmin.from('workspace_members').select('role').eq('workspace_id', workspaceId).eq('user_id', user.id).eq('status', 'active').maybeSingle();
  if (!me || !['owner','admin'].includes((me as any).role)) return c.json({ error: MESSAGES_ID.FORBIDDEN }, 403);
  const { data, error } = await supabaseAdmin.from('workspace_agent_tokens')
    .select('id, name, token_prefix, scopes, last_used_at, expires_at, revoked_at, created_at, created_by')
    .eq('workspace_id', workspaceId)
    .order('created_at', { ascending: false });
  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  return c.json({ tokens: data ?? [] });
});

workspaceRoutes.post('/:id/agent-tokens', async (c) => {
  const user = c.get('user');
  const supabaseAdmin = c.get('supabaseAdmin');
  const workspaceId = c.req.param('id');
  const { data: me } = await supabaseAdmin.from('workspace_members').select('role').eq('workspace_id', workspaceId).eq('user_id', user.id).eq('status', 'active').maybeSingle();
  if (!me || !['owner','admin'].includes((me as any).role)) return c.json({ error: MESSAGES_ID.FORBIDDEN }, 403);
  const body = await c.req.json().catch(() => null);
  const parsed = z.object({
    name: z.string().trim().min(1).max(80),
    scopes: z.array(z.enum(['read', 'draft', 'schedule', 'publish'])).min(1),
    expiresAt: z.string().datetime({ offset: true }).optional(),
  }).safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT }, 400);
  const scopes = normalizeScopes(parsed.data.scopes);
  if (!scopes) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 400);

  const now = new Date();
  const planResult = await loadWorkspacePlanLimits(supabaseAdmin, workspaceId, now);
  if (!planResult.ok) return c.json({ error: planResult.error }, planResult.status);
  let activeApiKeys: number;
  try {
    activeApiKeys = await countActiveApiKeys(supabaseAdmin, workspaceId, now, planResult.billingAccountId);
  } catch {
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }
  if (activeApiKeys >= planResult.limits.maxApiKeys) {
    return c.json({ error: MESSAGES_ID.QUOTA_API_KEYS_EXCEEDED }, 409);
  }

  const { raw, prefix } = generateAgentToken();
  const tokenHash = await hashAgentToken(raw);
  const { data, error } = await supabaseAdmin.from('workspace_agent_tokens').insert({
    workspace_id: workspaceId,
    created_by: user.id,
    name: parsed.data.name,
    token_hash: tokenHash,
    token_prefix: prefix,
    scopes,
    expires_at: parsed.data.expiresAt ?? null,
  }).select('id, name, token_prefix, scopes, expires_at, created_at').single();
  if ((error as any)?.code === 'PT409') {
    return c.json({ error: MESSAGES_ID.QUOTA_API_KEYS_EXCEEDED }, 409);
  }
  if (error || !data) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  return c.json({ token: data, rawToken: raw }, 201);
});

workspaceRoutes.post('/:id/agent-tokens/:tokenId/revoke', async (c) => {
  const user = c.get('user');
  const supabaseAdmin = c.get('supabaseAdmin');
  const workspaceId = c.req.param('id');
  const tokenId = c.req.param('tokenId');
  const { data: me } = await supabaseAdmin.from('workspace_members').select('role').eq('workspace_id', workspaceId).eq('user_id', user.id).eq('status', 'active').maybeSingle();
  if (!me || !['owner','admin'].includes((me as any).role)) return c.json({ error: MESSAGES_ID.FORBIDDEN }, 403);
  const { data } = await supabaseAdmin.from('workspace_agent_tokens').update({ revoked_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', tokenId).eq('workspace_id', workspaceId).is('revoked_at', null).select('id').maybeSingle();
  if (!data) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 404);
  return c.json({ ok: true });
});

// OAuth grants
workspaceRoutes.get('/:id/oauth-grants', async (c) => {
  const user = c.get('user');
  const supabaseAdmin = c.get('supabaseAdmin');
  const workspaceId = c.req.param('id');
  const { data: me } = await supabaseAdmin
    .from('workspace_members')
    .select('role')
    .eq('workspace_id', workspaceId)
    .eq('user_id', user.id)
    .eq('status', 'active')
    .maybeSingle();
  if (!me || !['owner', 'admin'].includes((me as any).role)) {
    return c.json({ error: MESSAGES_ID.FORBIDDEN }, 403);
  }
  const { data, error } = await supabaseAdmin
    .from('mcp_oauth_grants')
    .select('id, client_id, user_id, scopes, last_used_at, revoked_at, created_at, mcp_oauth_clients!inner(client_name)')
    .eq('workspace_id', workspaceId)
    .order('created_at', { ascending: false });
  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  const grants = (data ?? []).map((row: any) => ({
    id: row.id,
    client_id: row.client_id,
    client_name: row.mcp_oauth_clients?.client_name ?? '',
    scopes: row.scopes ?? [],
    created_by: row.user_id,
    last_used_at: row.last_used_at ?? null,
    revoked_at: row.revoked_at ?? null,
    created_at: row.created_at,
  }));
  return c.json({ grants });
});

workspaceRoutes.post('/:id/oauth-grants/:grantId/revoke', async (c) => {
  const user = c.get('user');
  const supabaseAdmin = c.get('supabaseAdmin');
  const workspaceId = c.req.param('id');
  const grantId = c.req.param('grantId');
  const { data: me } = await supabaseAdmin
    .from('workspace_members')
    .select('role')
    .eq('workspace_id', workspaceId)
    .eq('user_id', user.id)
    .eq('status', 'active')
    .maybeSingle();
  if (!me || !['owner', 'admin'].includes((me as any).role)) {
    return c.json({ error: MESSAGES_ID.FORBIDDEN }, 403);
  }

  const now = new Date().toISOString();
  const { data: revokedGrant, error } = await supabaseAdmin
    .from('mcp_oauth_grants')
    .update({ revoked_at: now })
    .eq('id', grantId)
    .eq('workspace_id', workspaceId)
    .is('revoked_at', null)
    .select('id, client_id')
    .maybeSingle();
  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  if (!revokedGrant) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 404);

  await supabaseAdmin
    .from('mcp_oauth_tokens')
    .update({ revoked_at: now })
    .eq('grant_id', grantId)
    .is('revoked_at', null);

  c.set('workspace', { id: workspaceId, name: '', role: (me as any).role });
  await recordWorkspaceAudit(c, {
    action: 'oauth.revoke',
    targetType: 'mcp_oauth_grant',
    targetId: grantId,
    status: 'success',
    metadata: {
      clientId: (revokedGrant as any).client_id,
    },
  });

  return c.json({ ok: true });
});

// Workspace plan & usage summary
workspaceRoutes.get('/:id/usage', async (c) => {
  const user = c.get('user');
  const supabaseAdmin = c.get('supabaseAdmin');
  const workspaceId = c.req.param('id');

  const { data: me, error: meError } = await supabaseAdmin
    .from('workspace_members')
    .select('role')
    .eq('workspace_id', workspaceId)
    .eq('user_id', user.id)
    .eq('status', 'active')
    .maybeSingle();

  if (meError) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  if (!me) return c.json({ error: MESSAGES_ID.FORBIDDEN }, 403);

  try {
    const summary = await getWorkspaceUsageSummary(supabaseAdmin, workspaceId);
    return c.json(summary);
  } catch (err) {
    if (err instanceof WorkspaceNotFoundError) {
      return c.json({ error: 'Workspace tidak ditemukan.' }, 404);
    }
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }
});

// Start 14-day trial for Plus or Pro (owner-only)
const StartTrialSchema = z.object({
  plan: z.enum(['plus', 'standard', 'pro']),
});

workspaceRoutes.post('/:id/trial', async (c) => {
  const user = c.get('user');
  const supabaseAdmin = c.get('supabaseAdmin');
  const workspaceId = c.req.param('id');

  const { data: me, error: meError } = await supabaseAdmin
    .from('workspace_members')
    .select('role')
    .eq('workspace_id', workspaceId)
    .eq('user_id', user.id)
    .eq('status', 'active')
    .maybeSingle();

  if (meError) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  if (!me || (me as any).role !== 'owner') {
    return c.json({ error: MESSAGES_ID.FORBIDDEN }, 403);
  }

  const rawBody = await c.req.json().catch(() => null);
  const parsed = StartTrialSchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT }, 400);
  }

  const requestedPlan = parsed.data.plan === 'standard' ? 'plus' : parsed.data.plan;

  const { data: ws, error: wsError } = await supabaseAdmin
    .from('workspaces')
    .select(
      'id, name, owner_user_id, billing_account_id, plan, plan_status, trial_started_at, trial_ends_at, plan_expires_at, trial_used_plans, updated_at'
    )
    .eq('id', workspaceId)
    .maybeSingle();

  if (wsError) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  if (!ws) return c.json({ error: 'Workspace tidak ditemukan.' }, 404);

  const wsRow = ws as any;
  const ownerId: string = wsRow.owner_user_id ?? user.id;
  const billingAccountId: string | null = wsRow.billing_account_id ?? null;

  const { data: ownerProfile, error: profileError } = await supabaseAdmin
    .from('profiles')
    .select('id, trial_used_plans, updated_at')
    .eq('id', ownerId)
    .maybeSingle();

  if (profileError) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  if (!ownerProfile) return c.json({ error: 'Profil pemilik workspace tidak ditemukan.' }, 404);
  const ownerProfileRow = ownerProfile as any;

  let billingRow: any = null;
  if (billingAccountId) {
    const { data: ba } = await supabaseAdmin
      .from('billing_accounts')
      .select('id, plan, plan_status, trial_started_at, trial_ends_at, plan_expires_at, trial_used_plans, updated_at')
      .eq('id', billingAccountId)
      .maybeSingle();
    billingRow = ba as any;
  }

  const now = new Date();
  const sourcePlanRow = billingRow ?? wsRow;
  const effective = resolveEffectivePlan(sourcePlanRow, now);
  if (effective.planId !== 'free') {
    return c.json({ error: MESSAGES_ID.TRIAL_ALREADY_ACTIVE }, 409);
  }

  const sourceUsed = normalizeTrialUsedPlans(sourcePlanRow.trial_used_plans);
  const profileUsed = normalizeTrialUsedPlans(ownerProfileRow.trial_used_plans);
  if (sourceUsed.includes(requestedPlan) || profileUsed.includes(requestedPlan)) {
    return c.json({ error: MESSAGES_ID.TRIAL_NOT_ELIGIBLE }, 409);
  }

  const planDef = getPlanDefinition(requestedPlan);
  const trialStartedAt = now.toISOString();
  const trialEndsAt = new Date(
    now.getTime() + planDef.trialDays * 24 * 60 * 60 * 1000
  ).toISOString();
  const nextUsed = Array.from(new Set([...sourceUsed, requestedPlan]));
  const nextProfileUsed = Array.from(new Set([...profileUsed, requestedPlan]));

  // Primary: update billing account (shared entitlement source of truth).
  if (billingAccountId) {
    let baUpdate = supabaseAdmin
      .from('billing_accounts')
      .update({
        plan: requestedPlan,
        plan_status: 'trialing',
        trial_started_at: trialStartedAt,
        trial_ends_at: trialEndsAt,
        plan_expires_at: null,
        trial_used_plans: nextUsed,
        updated_at: trialStartedAt,
      })
      .eq('id', billingAccountId)
      .eq('plan', (billingRow?.plan ?? 'free'))
      .eq('plan_status', (billingRow?.plan_status ?? 'active'));
    if (billingRow?.updated_at) baUpdate = baUpdate.eq('updated_at', billingRow.updated_at);
    const { data: updatedBa, error: baErr } = await baUpdate.select('id').maybeSingle();
    if (baErr) {
      if ((baErr as { code?: string }).code === 'PT409') return c.json({ error: MESSAGES_ID.TRIAL_NOT_ELIGIBLE }, 409);
      return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
    }
    if (!updatedBa) return c.json({ error: MESSAGES_ID.TRIAL_ALREADY_ACTIVE }, 409);

    // Mirror to owner workspaces for backward compatibility.
    await supabaseAdmin
      .from('workspaces')
      .update({
        plan: requestedPlan,
        plan_status: 'trialing',
        trial_started_at: trialStartedAt,
        trial_ends_at: trialEndsAt,
        plan_expires_at: null,
        trial_used_plans: nextUsed,
        updated_at: trialStartedAt,
      })
      .eq('billing_account_id', billingAccountId);
  } else {
    // Legacy fallback (no billing account row yet).
    let wsUpdateQuery = supabaseAdmin
      .from('workspaces')
      .update({
        plan: requestedPlan,
        plan_status: 'trialing',
        trial_started_at: trialStartedAt,
        trial_ends_at: trialEndsAt,
        plan_expires_at: null,
        trial_used_plans: nextUsed,
        updated_at: trialStartedAt,
      })
      .eq('id', workspaceId)
      .eq('plan', wsRow.plan ?? 'free')
      .eq('plan_status', wsRow.plan_status ?? 'active');
    if (wsRow.updated_at) wsUpdateQuery = wsUpdateQuery.eq('updated_at', wsRow.updated_at);
    const { data: updatedWs, error: updateWsError } = await wsUpdateQuery.select('id').maybeSingle();
    if (updateWsError) {
      if ((updateWsError as { code?: string }).code === 'PT409') return c.json({ error: MESSAGES_ID.TRIAL_NOT_ELIGIBLE }, 409);
      return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
    }
    if (!updatedWs) return c.json({ error: MESSAGES_ID.TRIAL_ALREADY_ACTIVE }, 409);
  }

  let profileUpdateQuery = supabaseAdmin
    .from('profiles')
    .update({
      trial_used_plans: nextProfileUsed,
      updated_at: trialStartedAt,
    })
    .eq('id', ownerId);

  if (ownerProfileRow.updated_at) {
    profileUpdateQuery = profileUpdateQuery.eq('updated_at', ownerProfileRow.updated_at);
  }

  const { data: updatedProfile, error: updateProfileError } = await profileUpdateQuery
    .select('id')
    .maybeSingle();

  if (updateProfileError || !updatedProfile) {
    // Best-effort rollback
    if (billingAccountId) {
      await supabaseAdmin
        .from('billing_accounts')
        .update({
          plan: (billingRow?.plan ?? 'free'),
          plan_status: (billingRow?.plan_status ?? 'active'),
          trial_started_at: billingRow?.trial_started_at ?? null,
          trial_ends_at: billingRow?.trial_ends_at ?? null,
          plan_expires_at: billingRow?.plan_expires_at ?? null,
          trial_used_plans: sourceUsed,
          updated_at: new Date().toISOString(),
        })
        .eq('id', billingAccountId);
      await supabaseAdmin
        .from('workspaces')
        .update({
          plan: (billingRow?.plan ?? wsRow.plan ?? 'free'),
          plan_status: (billingRow?.plan_status ?? wsRow.plan_status ?? 'active'),
          trial_started_at: billingRow?.trial_started_at ?? wsRow.trial_started_at ?? null,
          trial_ends_at: billingRow?.trial_ends_at ?? wsRow.trial_ends_at ?? null,
          plan_expires_at: billingRow?.plan_expires_at ?? wsRow.plan_expires_at ?? null,
          trial_used_plans: sourceUsed,
          updated_at: new Date().toISOString(),
        })
        .eq('billing_account_id', billingAccountId);
    } else {
      await supabaseAdmin
        .from('workspaces')
        .update({
          plan: wsRow.plan ?? 'free',
          plan_status: wsRow.plan_status ?? 'active',
          trial_started_at: wsRow.trial_started_at ?? null,
          trial_ends_at: wsRow.trial_ends_at ?? null,
          plan_expires_at: wsRow.plan_expires_at ?? null,
          trial_used_plans: sourceUsed,
          updated_at: new Date().toISOString(),
        })
        .eq('id', workspaceId)
        .eq('updated_at', trialStartedAt);
    }

    if (updateProfileError) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
    return c.json({ error: MESSAGES_ID.TRIAL_NOT_ELIGIBLE }, 409);
  }

  c.set('workspace', {
    id: workspaceId,
    name: wsRow.name ?? '',
    role: 'owner',
    billingAccountId,
    plan: requestedPlan,
    rawPlan: requestedPlan,
    planStatus: 'trialing',
    trialEndsAt,
    planExpiresAt: null,
    trialUsedPlans: nextUsed,
  });
  await recordWorkspaceAudit(c, {
    action: 'workspace.trial.start',
    targetType: 'workspace',
    targetId: workspaceId,
    status: 'success',
    metadata: {
      plan: requestedPlan,
      trialEndsAt,
    },
  });

  return c.json({
    ok: true,
    workspace: {
      id: workspaceId,
      plan: requestedPlan,
      rawPlan: requestedPlan,
      planStatus: 'trialing' as const,
      trialStartedAt,
      trialEndsAt,
      planExpiresAt: null,
      trialUsedPlans: nextUsed,
    },
    limits: planDef,
  });
});
