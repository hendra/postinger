import { Hono } from 'hono';
import { z } from 'zod';
import { authMiddleware } from '../middleware/auth';
import { workspaceMiddleware } from '../lib/workspace';
import { buildWorkspacePlanSummary } from '../lib/plans';
import { MESSAGES_ID, TIMEZONE_IDS, type TimezoneId } from '@postinger/shared';
import type { AppEnv } from '../types';

export const meRoutes = new Hono<AppEnv>();
meRoutes.use('*', authMiddleware);
meRoutes.use('*', workspaceMiddleware);

const UpdateMeSchema = z.object({
  full_name: z.string().trim().max(120).optional(),
  timezone: z.enum(TIMEZONE_IDS as [TimezoneId, ...TimezoneId[]]).optional(),
}).refine((v) => v.full_name !== undefined || v.timezone !== undefined, {
  message: MESSAGES_ID.INVALID_INPUT,
});

meRoutes.get('/', async (c) => {
  const user = c.get('user');
  const supabaseUser = c.get('supabaseUser');
  const { data, error } = await supabaseUser
    .from('profiles')
    .select('id, email, full_name, role, timezone, created_at, updated_at')
    .eq('id', user.id)
    .maybeSingle();
  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  if (!data) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 404);
  const workspace = c.get('workspace');
  return c.json({
    profile: data,
    workspace: { id: workspace.id, name: workspace.name, role: workspace.role, isReadOnly: Boolean(workspace.isReadOnly) },
    plan: buildWorkspacePlanSummary(workspace),
  });
});

meRoutes.patch('/', async (c) => {
  const user = c.get('user');
  const supabaseUser = c.get('supabaseUser');
  const raw = await c.req.json().catch(() => null);
  const parsed = UpdateMeSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT }, 400);
  }

  const patch: { updated_at: string; full_name?: string | null; timezone?: string } = {
    updated_at: new Date().toISOString(),
  };
  if (parsed.data.full_name !== undefined) patch.full_name = parsed.data.full_name || null;
  if (parsed.data.timezone !== undefined) patch.timezone = parsed.data.timezone;

  const { data, error } = await supabaseUser
    .from('profiles')
    .update(patch)
    .eq('id', user.id)
    .select('id, email, full_name, role, timezone, created_at, updated_at')
    .maybeSingle();
  if (error) return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  if (!data) return c.json({ error: MESSAGES_ID.INVALID_INPUT }, 404);
  const workspace = c.get('workspace');
  return c.json({
    profile: data,
    workspace: { id: workspace.id, name: workspace.name, role: workspace.role, isReadOnly: Boolean(workspace.isReadOnly) },
    plan: buildWorkspacePlanSummary(workspace),
  });
});
