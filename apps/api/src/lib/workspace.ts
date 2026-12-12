import type { MiddlewareHandler } from 'hono';
import { MESSAGES_ID } from '@jadwaloka/shared';
import { resolveWorkspacePlanFields } from './plans';
import type { AppEnv, WorkspaceContext, WorkspaceRole } from '../types';

const WORKSPACE_SELECT_FIELDS =
  'id, name, billing_account_id, is_read_only, plan, plan_status, trial_started_at, trial_ends_at, plan_expires_at, trial_used_plans';

function buildWorkspaceContext(ws: any, role: WorkspaceRole, billingAccount?: any): WorkspaceContext {
  const planSource = billingAccount ?? ws;
  const planFields = resolveWorkspacePlanFields(planSource);
  return {
    id: ws.id,
    name: ws.name,
    role,
    billingAccountId: ws.billing_account_id ?? billingAccount?.id ?? null,
    isReadOnly: Boolean(ws.is_read_only),
    ...planFields,
  };
}

export function hasWorkspaceRole(role: WorkspaceRole, allowed: WorkspaceRole[]): boolean {
  return allowed.includes(role);
}

async function loadBillingAccountForWorkspace(
  supabaseAdmin: AppEnv['Variables']['supabaseAdmin'],
  ws: any
): Promise<any | null> {
  const billingAccountId = ws?.billing_account_id;
  if (!billingAccountId || typeof supabaseAdmin?.from !== 'function') return null;
  try {
    const { data } = await supabaseAdmin
      .from('billing_accounts')
      .select('id, owner_user_id, plan, plan_status, trial_started_at, trial_ends_at, plan_expires_at, trial_used_plans')
      .eq('id', billingAccountId)
      .maybeSingle();
    return data ?? null;
  } catch {
    return null;
  }
}

export async function resolveWorkspaceForUser(
  c: { get: (k: 'supabaseAdmin') => AppEnv['Variables']['supabaseAdmin']; req: { header: (name: string) => string | undefined } },
  userId: string
): Promise<WorkspaceContext | null> {
  const supabaseAdmin = c.get('supabaseAdmin');
  const requested = c.req.header('x-workspace-id')?.trim();

  async function resolveFromWorkspaceRow(ws: any, role: WorkspaceRole): Promise<WorkspaceContext> {
    const billingAccount = await loadBillingAccountForWorkspace(supabaseAdmin, ws);
    return buildWorkspaceContext(ws, role, billingAccount);
  }

  if (requested) {
    const { data } = await supabaseAdmin
      .from('workspace_members')
      .select(`role, workspaces!inner(${WORKSPACE_SELECT_FIELDS})`)
      .eq('workspace_id', requested)
      .eq('user_id', userId)
      .eq('status', 'active')
      .maybeSingle();
    if (data) {
      const ws = (data as any).workspaces;
      return resolveFromWorkspaceRow(ws, (data as any).role as WorkspaceRole);
    }
    return null;
  }

  // Prefer profile.active_workspace_id
  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('active_workspace_id')
    .eq('id', userId)
    .maybeSingle();
  const activeId = (profile as any)?.active_workspace_id as string | null | undefined;
  if (activeId) {
    const { data } = await supabaseAdmin
      .from('workspace_members')
      .select(`role, workspaces!inner(${WORKSPACE_SELECT_FIELDS})`)
      .eq('workspace_id', activeId)
      .eq('user_id', userId)
      .eq('status', 'active')
      .maybeSingle();
    if (data) {
      const ws = (data as any).workspaces;
      return resolveFromWorkspaceRow(ws, (data as any).role as WorkspaceRole);
    }
  }

  // Fallback: first active membership (personal preferred)
  const { data: memberships } = await supabaseAdmin
    .from('workspace_members')
    .select(`role, workspace_id, workspaces!inner(${WORKSPACE_SELECT_FIELDS}, is_personal, created_at)`)
    .eq('user_id', userId)
    .eq('status', 'active')
    .limit(20);
  const raw = memberships as any;
  const list: any[] = Array.isArray(raw) ? raw : (raw ? [raw] : []);
  if (list.length === 0) return null;
  list.sort((a, b) => {
    const ap = a.workspaces?.is_personal ? 1 : 0;
    const bp = b.workspaces?.is_personal ? 1 : 0;
    if (ap !== bp) return bp - ap;
    return String(a.workspaces?.created_at ?? '').localeCompare(String(b.workspaces?.created_at ?? ''));
  });
  const best = list[0];
  return resolveFromWorkspaceRow(best.workspaces, best.role as WorkspaceRole);
}

/**
 * Requires authMiddleware first. Resolves active workspace and sets c.var.workspace.
 */
export const workspaceMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = c.get('user');
  if (!user) return c.json({ error: MESSAGES_ID.UNAUTHORIZED }, 401);
  const workspace = await resolveWorkspaceForUser(c, user.id);
  if (!workspace) {
    return c.json({ error: 'Workspace tidak ditemukan atau kamu tidak punya akses.' }, 403);
  }

  if (workspace.isReadOnly && isReadOnlyBlocked(c.req.method, c.req.path)) {
    return c.json({ error: MESSAGES_ID.WORKSPACE_READ_ONLY }, 403);
  }

  c.set('workspace', workspace);
  await next();
};

const READ_ONLY_ALLOWED_WRITE_PREFIXES = [
  '/v1/billing',
  '/v1/workspaces',
  '/v1/me',
  '/v1/subscribe',
  '/v1/social-accounts',
];

function isReadOnlyBlocked(method: string, path: string): boolean {
  const verb = method.toUpperCase();
  if (verb === 'GET' || verb === 'HEAD' || verb === 'OPTIONS') return false;
  if (READ_ONLY_ALLOWED_WRITE_PREFIXES.some((prefix) => path.startsWith(prefix))) return false;
  // Allow removing excess resources to reduce usage.
  if (verb === 'DELETE' && path.startsWith('/v1/media')) return false;
  if (verb === 'DELETE' && path === '/v1/uploads/pending') return false;
  return true;
}

export function requireWorkspaceRole(allowed: WorkspaceRole[]): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const ws = c.get('workspace');
    if (!ws || !hasWorkspaceRole(ws.role, allowed)) {
      return c.json({ error: MESSAGES_ID.FORBIDDEN }, 403);
    }
    await next();
  };
}
