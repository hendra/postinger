import { Hono } from 'hono';
import { CaptionTemplateSchema, MESSAGES_ID } from '@postinger/shared';
import { authMiddleware } from '../middleware/auth';
import { workspaceMiddleware } from '../lib/workspace';
import { userRateLimit } from '../middleware/rate-limit';
import type { AppEnv } from '../types';

export const templateRoutes = new Hono<AppEnv>();
templateRoutes.use('*', authMiddleware);
templateRoutes.use('*', workspaceMiddleware);

const TEMPLATE_SELECT = 'id, user_id, title, caption, hashtags, created_at, updated_at';

templateRoutes.get('/', async (c) => {
  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');
  const { data, error } = await supabaseUser
    .from('caption_templates')
    .select(TEMPLATE_SELECT)
    .eq('workspace_id', workspace.id)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) {
    console.error('GET /v1/templates failed:', error);
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }
  return c.json({ items: data ?? [] }, 200);
});

templateRoutes.post('/', userRateLimit('templates:create', 30, 60_000), async (c) => {
  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');
  const raw = await c.req.json().catch(() => null);
  const parsed = CaptionTemplateSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT }, 400);
  }
  const { data, error } = await supabaseUser
    .from('caption_templates')
    .insert({
      user_id: user.id,
      workspace_id: workspace.id,
      title: parsed.data.title,
      caption: parsed.data.caption,
      hashtags: parsed.data.hashtags ?? null,
    })
    .select(TEMPLATE_SELECT)
    .single();
  if (error) {
    console.error('POST /v1/templates failed:', error);
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }
  return c.json({ template: data }, 201);
});

templateRoutes.patch('/:id', userRateLimit('templates:update', 60, 60_000), async (c) => {
  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');
  const id = c.req.param('id');
  const raw = await c.req.json().catch(() => null);
  const parsed = CaptionTemplateSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message ?? MESSAGES_ID.INVALID_INPUT }, 400);
  }
  const { data, error } = await supabaseUser
    .from('caption_templates')
    .update({
      title: parsed.data.title,
      caption: parsed.data.caption,
      hashtags: parsed.data.hashtags ?? null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .eq('workspace_id', workspace.id)
    .select(TEMPLATE_SELECT)
    .maybeSingle();
  if (error) {
    console.error('PATCH /v1/templates failed:', error);
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }
  if (!data) return c.json({ error: 'Template tidak ditemukan.' }, 404);
  return c.json({ template: data }, 200);
});

templateRoutes.delete('/:id', async (c) => {
  const user = c.get('user');
  const workspace = c.get('workspace');
  const supabaseUser = c.get('supabaseUser');
  const id = c.req.param('id');
  const { data, error } = await supabaseUser
    .from('caption_templates')
    .delete()
    .eq('id', id)
    .eq('workspace_id', workspace.id)
    .select('id')
    .maybeSingle();
  if (error) {
    console.error('DELETE /v1/templates failed:', error);
    return c.json({ error: MESSAGES_ID.INTERNAL_ERROR }, 500);
  }
  if (!data) return c.json({ error: 'Template tidak ditemukan.' }, 404);
  return c.json({ ok: true }, 200);
});
