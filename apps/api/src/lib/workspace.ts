import type { MiddlewareHandler } from 'hono';
import { MESSAGES_ID } from '@postinger/shared';
import { resolveWorkspacePlanFields } from './plans';
import type { AppEnv, WorkspaceContext, WorkspaceRole } from '../types';

const WORKSPACE_SELECT_FIELDS =
  'id, name, plan, plan_status, trial_started_at, trial_ends_at, plan_expires_at, trial_used_plans';

function buildWorkspaceContext(ws: any, role: WorkspaceRole): WorkspaceContext {
  const planFields = resolveWorkspacePlanFields(ws);
  return {
    id: ws.id,
    name: ws.name,
    role,
    ...planFields,
  };
}

export function hasWorkspaceRole(role: WorkspaceRole, allowed: WorkspaceRole[]): boolean {
  return allowed.includes(role);
}

export async function resolveWorkspaceForUser(
  c: { get: (k: 'supabaseAdmin') => AppEnv['Variables']['supabaseAdmin']; req: { header: (name: string) => string | undefined } },
  userId: string
): Promise<WorkspaceContext | null> {
  const supabaseAdmin = c.get('supabaseAdmin');
  const requested = c.req.header('x-workspace-id')?.trim();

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
      return buildWorkspaceContext(ws, (data as any).role as WorkspaceRole);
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
      return buildWorkspaceContext(ws, (data as any).role as WorkspaceRole);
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
  return buildWorkspaceContext(best.workspaces, best.role as WorkspaceRole);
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
  c.set('workspace', workspace);
  await next();
};

export function requireWorkspaceRole(allowed: WorkspaceRole[]): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const ws = c.get('workspace');
    if (!ws || !hasWorkspaceRole(ws.role, allowed)) {
      return c.json({ error: MESSAGES_ID.FORBIDDEN }, 403);
    }
    await next();
  };
}
