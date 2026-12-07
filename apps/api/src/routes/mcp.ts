import { Hono } from 'hono';
import { z } from 'zod';
import { MESSAGES_ID, AnalyticsRangeSchema, POST_STATUSES, type Platform } from '@postinger/shared';
import type { AppEnv, AgentTokenScope, WorkspaceRole } from '../types';
import { agentTokenAuthMiddleware } from '../middleware/agent-token-auth';
import { keyRateLimitMiddleware } from '../middleware/key-rate-limit';
import { recordWorkspaceAudit } from '../lib/audit';
import { generateCaptionWithGroq } from '../lib/ai-caption';
import { createDraftPost, createScheduledPost, validatePublishablePost } from '../lib/post-creation';
import { hasWorkspaceRole } from '../lib/workspace';
import { importWorkspaceMediaFromUrl } from '../services/media';
import {
  approveWorkspacePost,
  rejectWorkspacePost,
  submitWorkspacePost,
  updateWorkspacePost,
  withdrawWorkspacePost,
  type PostServiceError,
} from '../services/posts';

export const mcpRoutes = new Hono<AppEnv>();
mcpRoutes.use('*', agentTokenAuthMiddleware);
mcpRoutes.use('*', keyRateLimitMiddleware());

type JsonRpcReq = { jsonrpc?: unknown; id?: string | number | null; method?: unknown; params?: any };

const SUPPORTED_PROTOCOLS = new Set(['2025-03-26', '2025-06-18']);
const PREFERRED_PROTOCOL = '2025-06-18';

function jsonRpcResult(id: JsonRpcReq['id'], result: unknown) {
  return { jsonrpc: '2.0', id: id ?? null, result };
}
function jsonRpcError(id: JsonRpcReq['id'], code: number, message: string, data?: unknown) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data !== undefined ? { data } : {}) } };
}

const PLATFORM_OPTIONS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    youtube: {
      type: 'object',
      additionalProperties: false,
      properties: { title: { type: 'string' } },
    },
    tiktok: {
      type: 'object',
      additionalProperties: false,
      properties: {
        privacyLevel: { type: 'string' },
        disableComment: { type: 'boolean' },
        disableDuet: { type: 'boolean' },
        disableStitch: { type: 'boolean' },
        brandContentToggle: { type: 'boolean' },
        brandOrganicToggle: { type: 'boolean' },
        isAigc: { type: 'boolean' },
      },
    },
    instagram: { type: 'object', additionalProperties: false, properties: {} },
    facebook: { type: 'object', additionalProperties: false, properties: {} },
    threads: {
      type: 'object',
      additionalProperties: false,
      properties: { replyControl: { type: 'string' } },
    },
    pinterest: {
      type: 'object',
      additionalProperties: false,
      properties: {
        boardId: { type: 'string' },
        link: { type: 'string' },
        coverImageKeyFrameTime: { type: 'integer' },
      },
    },
  },
} as const;

const PLACEHOLDER_TOOL_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    caption: { type: 'string' },
    targetAccountIds: { type: 'array', items: { type: 'string' }, minItems: 1 },
    mediaAssetIds: { type: 'array', items: { type: 'string' }, maxItems: 10 },
    platformOptions: PLATFORM_OPTIONS_SCHEMA,
  },
  required: ['caption', 'targetAccountIds'],
  additionalProperties: false,
} as const;

const CREATE_DRAFT_TOOL_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    caption: { type: 'string' },
    scheduledAt: { type: 'string', description: 'Optional ISO datetime with offset' },
    targetAccountIds: { type: 'array', items: { type: 'string' } },
    mediaAssetIds: { type: 'array', items: { type: 'string' }, maxItems: 10 },
    platformOptions: PLATFORM_OPTIONS_SCHEMA,
  },
  additionalProperties: false,
} as const;

const DRAFT_TOOL_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

const TOOLS = [
  {
    name: 'list_social_accounts',
    description: 'List connected social accounts in the authenticated workspace. Never returns tokens/secrets.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    requiredScope: 'read' as AgentTokenScope,
  },
  {
    name: 'list_posts',
    description: 'List posts in the authenticated workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'Comma-separated statuses: draft,pending_approval,scheduled,processing,published,partial_failed,failed,cancelled' },
        platform: { type: 'string' },
        from: { type: 'string', description: 'ISO datetime (inclusive lower bound)' },
        to: { type: 'string', description: 'ISO datetime (exclusive upper bound)' },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    requiredScope: 'read' as AgentTokenScope,
  },
  {
    name: 'get_content_calendar',
    description: 'Get scheduled posts for a bounded date range in the authenticated workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'ISO datetime start (required)' },
        to: { type: 'string', description: 'ISO datetime end (required, exclusive)' },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
      },
      required: ['from', 'to'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    requiredScope: 'read' as AgentTokenScope,
  },
  {
    name: 'get_post_analytics',
    description: 'Read persisted published-post analytics for the authenticated workspace. Does not trigger a provider sync.',
    inputSchema: {
      type: 'object',
      properties: {
        range: { type: 'string', enum: ['7d', '30d', '90d'], description: 'Snapshot window; defaults to 30d.' },
        platform: { type: 'string', enum: ['youtube', 'instagram', 'facebook', 'tiktok', 'threads', 'pinterest'] },
        accountId: { type: 'string', description: 'Social account UUID.' },
        postId: { type: 'string', description: 'Post UUID for a single-post report.' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    requiredScope: 'read' as AgentTokenScope,
  },
  {
    name: 'generate_caption',
    description: 'Generate caption suggestions using existing Postinger caption generation. Invokes an external Groq-compatible LLM API (external side effect/cost); does not write Postinger records.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        platform: { type: 'string' },
        tone: { type: 'string', enum: ['netral', 'promosi', 'edukatif', 'santai'] },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    requiredScope: 'draft' as AgentTokenScope,
  },
  {
    name: 'create_scheduled_post_placeholder',
    description: 'Create a scheduled placeholder post in the authenticated workspace (owner/admin only). The post is stored as status=scheduled with scheduled_at ~365 days in the future (not a non-publishable draft). It can be rescheduled via schedule_post or PATCH /v1/posts/:id. Does not publish immediately.',
    inputSchema: PLACEHOLDER_TOOL_INPUT_SCHEMA,
    annotations: DRAFT_TOOL_ANNOTATIONS,
    requiredScope: 'draft' as AgentTokenScope,
  },
  {
    name: 'create_draft',
    description: 'Create a real draft post (status=draft) in the authenticated workspace. Supports optional targetAccountIds (0+), mediaAssetIds, scheduledAt, and platformOptions. Does not schedule or publish.',
    inputSchema: CREATE_DRAFT_TOOL_INPUT_SCHEMA,
    annotations: DRAFT_TOOL_ANNOTATIONS,
    requiredScope: 'draft' as AgentTokenScope,
  },
  {
    name: 'schedule_post',
    description: 'Create and schedule a post, promote an existing draft to scheduled, or reschedule an existing scheduled post in the authenticated workspace (owner/admin only). Does not publish immediately.',
    inputSchema: {
      type: 'object',
      properties: {
        postId: { type: 'string', description: 'Existing draft or scheduled post ID to schedule/reschedule (optional)' },
        caption: { type: 'string' },
        scheduledAt: { type: 'string', description: 'ISO datetime with offset' },
        targetAccountIds: { type: 'array', items: { type: 'string' } },
        mediaAssetIds: { type: 'array', items: { type: 'string' }, maxItems: 10 },
        platformOptions: PLATFORM_OPTIONS_SCHEMA,
      },
      required: ['scheduledAt'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    requiredScope: 'schedule' as AgentTokenScope,
  },
  {
    name: 'submit_post_for_approval',
    description: 'Submit an existing draft post for team approval (transitions status from draft to pending_approval). Runs full publishability validation.',
    inputSchema: {
      type: 'object',
      properties: {
        postId: { type: 'string', description: 'Draft post ID to submit for approval' },
        scheduledAt: { type: 'string', description: 'Optional ISO datetime with offset' },
      },
      required: ['postId'],
      additionalProperties: false,
    },
    annotations: DRAFT_TOOL_ANNOTATIONS,
    requiredScope: 'draft' as AgentTokenScope,
  },
  {
    name: 'withdraw_post_approval',
    description: 'Withdraw a pending_approval post back to draft status. Allowed for the post author or workspace owner/admin.',
    inputSchema: {
      type: 'object',
      properties: {
        postId: { type: 'string', description: 'Pending approval post ID to withdraw back to draft' },
      },
      required: ['postId'],
      additionalProperties: false,
    },
    annotations: DRAFT_TOOL_ANNOTATIONS,
    requiredScope: 'draft' as AgentTokenScope,
  },
  {
    name: 'approve_post',
    description: 'Approve a pending_approval post (owner/admin only). Transitions to scheduled using scheduledAt, the post existing scheduled_at, or publishNow=true for immediate publishing.',
    inputSchema: {
      type: 'object',
      properties: {
        postId: { type: 'string', description: 'Pending approval post ID to approve' },
        scheduledAt: { type: 'string', description: 'Optional future ISO datetime with offset' },
        publishNow: { type: 'boolean', description: 'When true, schedules immediately and dispatches background publisher' },
      },
      required: ['postId'],
      additionalProperties: false,
    },
    annotations: DRAFT_TOOL_ANNOTATIONS,
    requiredScope: ['schedule', 'publish'] as readonly AgentTokenScope[],
  },
  {
    name: 'reject_post',
    description: 'Reject a pending_approval post back to draft with an optional reason (owner/admin only).',
    inputSchema: {
      type: 'object',
      properties: {
        postId: { type: 'string', description: 'Pending approval post ID to reject back to draft' },
        reason: { type: 'string', description: 'Optional rejection reason (max 500 chars)' },
      },
      required: ['postId'],
      additionalProperties: false,
    },
    annotations: DRAFT_TOOL_ANNOTATIONS,
    requiredScope: 'schedule' as AgentTokenScope,
  },
  {
    name: 'media_import_url',
    description: 'Import an image or video from a public HTTPS URL into the workspace media library as a pending asset.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Public HTTPS URL to an image or video' },
      },
      required: ['url'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    requiredScope: 'draft' as AgentTokenScope,
  },
] as const;

function toolDef(name: string) {
  return TOOLS.find((t) => t.name === name);
}

function requireScope(scopes: AgentTokenScope[], needed: AgentTokenScope | readonly AgentTokenScope[]) {
  const allowed = Array.isArray(needed) ? needed : [needed];
  if (!allowed.some((s) => scopes.includes(s))) {
    const err: any = new Error('Forbidden: insufficient scope');
    err.code = 'FORBIDDEN_SCOPE';
    throw err;
  }
}

function getEffectiveProtocolVersion(headerValue: string | undefined): { ok: true; version: '2025-03-26' | '2025-06-18' } | { ok: false } {
  if (!headerValue) return { ok: true, version: '2025-03-26' };
  if (SUPPORTED_PROTOCOLS.has(headerValue)) return { ok: true, version: headerValue as '2025-03-26' | '2025-06-18' };
  return { ok: false };
}

type AcceptRange = { type: string; subtype: string; q: number; specificity: number; order: number };

function parseQ(raw: string | undefined): number {
  if (raw === undefined) return 1;
  const v = raw.trim();
  // qvalue = ( "0" [ "." 0*3DIGIT ] ) / ( "1" [ "." 0*3("0") ] ); malformed => treat as 0 (unacceptable).
  if (!/^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(v)) return 0;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 1) return 0;
  return n;
}

function parseAccept(accept: string | undefined): AcceptRange[] {
  if (!accept) return [];
  return accept.split(',').map((part, order) => {
    const pieces = part.trim().split(';').map((s) => s.trim());
    const media = (pieces[0] ?? '').toLowerCase();
    if (!media) return null;
    const [type = '*', subtype = '*'] = media.split('/');
    const qParam = pieces.slice(1).find((p) => p.toLowerCase().startsWith('q='));
    const q = parseQ(qParam?.slice(2));
    let specificity = 0;
    if (type === '*' && subtype === '*') specificity = 1;
    else if (subtype === '*') specificity = 2;
    else specificity = 3;
    return { type, subtype, q, specificity, order } as AcceptRange;
  }).filter((r): r is AcceptRange => !!r && !!r.type && !!r.subtype);
}

// Policy: match by media-range specificity (exact > type/* > */*). When multiple matching
// ranges have equal specificity and represent the same media range, select the maximum valid
// q value (duplicate-range compatibility). A more specific range always wins over a less
// specific one, even if its q is lower.
function qualityForParsed(ranges: AcceptRange[], targetType: string, targetSubtype: string): number {
  let best: AcceptRange | null = null;
  for (const r of ranges) {
    const matches = (r.type === '*' && r.subtype === '*')
      || (r.type === targetType && r.subtype === '*')
      || (r.type === targetType && r.subtype === targetSubtype);
    if (!matches) continue;
    if (!best) { best = r; continue; }
    if (r.specificity > best.specificity) { best = r; continue; }
    if (r.specificity < best.specificity) continue;
    // Equal specificity: same media range => max q (duplicate compatibility). q tie keeps later.
    const sameRange = r.type === best.type && r.subtype === best.subtype;
    if (sameRange) {
      if (r.q > best.q || (r.q === best.q && r.order > best.order)) best = r;
    } else if (r.order > best.order) {
      best = r;
    }
  }
  return best ? best.q : 0;
}

function acceptsJson(accept: string | undefined): boolean {
  if (accept === undefined) return true; // missing Accept => JSON acceptable (existing behavior)
  const ranges = parseAccept(accept);
  if (ranges.length === 0) return true; // empty/whitespace Accept => JSON acceptable (existing behavior)
  return qualityForParsed(ranges, 'application', 'json') > 0;
}

function acceptsSse(accept: string | undefined): boolean {
  if (accept === undefined) return false; // missing Accept => SSE not explicitly accepted (existing behavior)
  const ranges = parseAccept(accept);
  if (ranges.length === 0) return false;
  return qualityForParsed(ranges, 'text', 'event-stream') > 0;
}

function negotiateResponseType(accept: string | undefined): 'json' | 'sse' | 'unsupported' {
  // Preserve existing missing/empty semantics via the helpers.
  const hasJson = acceptsJson(accept);
  const hasSse = acceptsSse(accept);
  if (!hasJson && !hasSse) return 'unsupported';
  if (hasSse && !hasJson) return 'sse';
  if (hasJson && !hasSse) return 'json';
  const ranges = parseAccept(accept);
  const jsonQ = ranges.length === 0 ? 1 : qualityForParsed(ranges, 'application', 'json');
  const sseQ = ranges.length === 0 ? 0 : qualityForParsed(ranges, 'text', 'event-stream');
  return sseQ > jsonQ ? 'sse' : 'json';
}

function sendRpc(c: any, payload: unknown, responseType: 'json' | 'sse') {
  if (responseType === 'sse') {
    const body = `event: message\ndata: ${JSON.stringify(payload)}\n\n`;
    return c.body(body, 200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'private, no-store' });
  }
  return c.json(payload, 200);
}

function asInvalidInput(message: string) {
  return Object.assign(new Error(message), { code: 'INVALID_INPUT' });
}

function requireApproverRole(role: WorkspaceRole, message: string = MESSAGES_ID.APPROVAL_REQUIRED) {
  if (!hasWorkspaceRole(role, ['owner', 'admin'])) {
    throw Object.assign(new Error(message), { code: 'FORBIDDEN' });
  }
}

function mapServiceError(err: PostServiceError): Error {
  const code =
    err.code === 'VALIDATION_ERROR'
      ? 'INVALID_INPUT'
      : err.code === 'FORBIDDEN'
        ? 'FORBIDDEN'
        : err.code === 'NOT_FOUND'
          ? 'NOT_FOUND'
          : err.code === 'INVALID_STATE'
            ? 'INVALID_STATE'
            : 'INTERNAL_ERROR';
  return Object.assign(new Error(err.message), { code });
}

function buildEffectivePlatformOptions(
  postPlatformOptions: unknown,
  targetList: Array<{ platform: Platform; platform_options?: unknown }>,
  platforms: Platform[]
): Record<string, unknown> {
  const postOpts =
    postPlatformOptions && typeof postPlatformOptions === 'object'
      ? (postPlatformOptions as Record<string, unknown>)
      : {};
  const merged: Record<string, unknown> = {};

  for (const platform of platforms) {
    const fromPost = postOpts[platform];
    const targetOpts = Object.assign(
      {},
      ...targetList
        .filter((t) => t.platform === platform)
        .map((t) => (t.platform_options && typeof t.platform_options === 'object' ? t.platform_options : {}))
    );
    const hasPostOpts =
      fromPost && typeof fromPost === 'object' && Object.keys(fromPost as Record<string, unknown>).length > 0;
    const hasTargetOpts = Object.keys(targetOpts).length > 0;
    if (hasPostOpts || hasTargetOpts) {
      merged[platform] = {
        ...(hasPostOpts ? (fromPost as Record<string, unknown>) : {}),
        ...targetOpts,
      };
    }
  }

  return merged;
}

function extractPatchFields(args: any): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  if (args?.caption !== undefined) patch.caption = args.caption;
  if (args?.targetAccountIds !== undefined) patch.targetAccountIds = args.targetAccountIds;
  if (args?.mediaAssetIds !== undefined) patch.mediaAssetIds = args.mediaAssetIds;
  if (args?.platformOptions !== undefined) patch.platformOptions = args.platformOptions;
  return patch;
}

async function handleToolCall(c: any, name: string, args: any) {
  const user = c.get('user');
  const workspace = c.get('workspace');
  const token = c.get('agentToken');
  const scopes = (token?.scopes ?? []) as AgentTokenScope[];
  const def = toolDef(name);
  if (!def) throw Object.assign(new Error('Unknown tool'), { code: 'UNKNOWN_TOOL' });
  requireScope(scopes, def.requiredScope);

  const supabaseAdmin = c.get('supabaseAdmin');

  if (name === 'list_social_accounts') {
    const { data, error } = await supabaseAdmin
      .from('social_accounts')
      .select('id, platform, platform_account_id, account_name, avatar_url, status, token_expires_at, created_at, updated_at')
      .eq('workspace_id', workspace.id)
      .in('status', ['connected', 'expired', 'error'])
      .order('created_at', { ascending: false });
    if (error) throw new Error(MESSAGES_ID.INTERNAL_ERROR);
    return { accounts: data ?? [] };
  }

  if (name === 'list_posts') {
    const rawLimit = args?.limit;
    const limit = Math.min(Math.max(1, Math.trunc(Number(rawLimit ?? 20))), 50);
    let q = supabaseAdmin
      .from('posts')
      .select('id, caption, scheduled_at, status, submitted_by, submitted_at, reviewed_by, reviewed_at, rejection_reason, created_at, updated_at, post_targets(id, platform, status, social_account_id, last_error, published_at)')
      .eq('workspace_id', workspace.id)
      .order('scheduled_at', { ascending: false, nullsFirst: false })
      .order('updated_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limit);
    if (typeof args?.status === 'string' && args.status.trim()) {
      const statuses = args.status.split(',').map((s: string) => s.trim()).filter(Boolean);
      const valid = new Set<string>(POST_STATUSES);
      if (statuses.length === 0 || statuses.some((s: string) => !valid.has(s))) {
        throw asInvalidInput('Invalid status filter');
      }
      q = statuses.length === 1 ? q.eq('status', statuses[0]) : q.in('status', statuses);
    }
    if (typeof args?.from === 'string') q = q.gte('scheduled_at', args.from);
    if (typeof args?.to === 'string') q = q.lt('scheduled_at', args.to);
    const { data, error } = await q;
    if (error) throw new Error(MESSAGES_ID.INTERNAL_ERROR);
    let items = data ?? [];
    if (typeof args?.platform === 'string' && args.platform) {
      items = items.filter((p: any) => (p.post_targets ?? []).some((t: any) => t.platform === args.platform));
    }
    return { items };
  }

  if (name === 'get_content_calendar') {
    const from = typeof args?.from === 'string' ? args.from : null;
    const to = typeof args?.to === 'string' ? args.to : null;
    const dt = z.string().datetime({ offset: true });
    if (!from || !to || !dt.safeParse(from).success || !dt.safeParse(to).success) {
      throw asInvalidInput('from and to must be ISO datetimes');
    }
    if (from > to) throw asInvalidInput('Invalid date range');
    const fromMs = Date.parse(from);
    const toMs = Date.parse(to);
    if (toMs - fromMs > 90 * 24 * 60 * 60 * 1000) {
      throw asInvalidInput('Date range too large (max 90 days)');
    }
    const limit = Math.min(Math.max(1, Math.trunc(Number(args?.limit ?? 100))), 100);
    const { data, error } = await supabaseAdmin
      .from('posts')
      .select('id, caption, scheduled_at, status, created_at, updated_at, post_targets(id, platform, status, social_account_id)')
      .eq('workspace_id', workspace.id)
      .eq('status', 'scheduled')
      .gte('scheduled_at', from)
      .lt('scheduled_at', to)
      .order('scheduled_at', { ascending: true })
      .order('id', { ascending: true })
      .limit(limit);
    if (error) throw new Error(MESSAGES_ID.INTERNAL_ERROR);
    return { items: data ?? [] };
  }

  if (name === 'get_post_analytics') {
    const range = AnalyticsRangeSchema.safeParse(args?.range ?? '30d');
    const supportedPlatforms = new Set(['youtube', 'instagram', 'facebook', 'tiktok', 'threads', 'pinterest']);
    const platform = typeof args?.platform === 'string' ? args.platform : null;
    const accountId = typeof args?.accountId === 'string' ? args.accountId : null;
    const postId = typeof args?.postId === 'string' ? args.postId : null;
    if (!range.success || (platform && !supportedPlatforms.has(platform))) {
      throw asInvalidInput('Invalid analytics filter');
    }
    if ((accountId && !z.string().uuid().safeParse(accountId).success) || (postId && !z.string().uuid().safeParse(postId).success)) {
      throw asInvalidInput('accountId and postId must be UUIDs');
    }
    const days = Number(range.data.slice(0, -1));
    const from = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    let q = supabaseAdmin
      .from('post_target_analytics')
      .select('post_id, platform, social_account_id, views, impressions, reach, likes, comments, shares, saves, sync_status, fetched_at')
      .eq('workspace_id', workspace.id)
      .gte('fetched_at', from);
    if (platform) q = q.eq('platform', platform);
    if (accountId) q = q.eq('social_account_id', accountId);
    if (postId) q = q.eq('post_id', postId);
    const { data, error } = await q;
    if (error) throw new Error(MESSAGES_ID.INTERNAL_ERROR);
    const rows = (data ?? []) as Array<Record<string, unknown>>;
    const metricKeys = ['views', 'impressions', 'reach', 'likes', 'comments', 'shares', 'saves'] as const;
    const totals = { publishedTargets: rows.length, views: 0, impressions: 0, reach: 0, likes: 0, comments: 0, shares: 0, saves: 0, lastSyncedAt: null as string | null };
    for (const row of rows) {
      for (const key of metricKeys) if (row[key] !== null && row[key] !== undefined) totals[key] += Number(row[key]);
      if (typeof row.fetched_at === 'string' && (!totals.lastSyncedAt || row.fetched_at > totals.lastSyncedAt)) totals.lastSyncedAt = row.fetched_at;
    }
    const topPosts = rows
      .map((row) => ({ postId: row.post_id, platform: row.platform, metrics: Object.fromEntries(metricKeys.map((key) => [key, row[key] ?? null])), syncStatus: row.sync_status, fetchedAt: row.fetched_at }))
      .sort((a, b) => metricKeys.reduce((score, key) => score + Number(b.metrics[key] ?? 0) - Number(a.metrics[key] ?? 0), 0))
      .slice(0, 20);
    return { range: range.data, from, to: new Date().toISOString(), totals, topPosts };
  }

  if (name === 'generate_caption') {
    const prompt = typeof args?.prompt === 'string' ? args.prompt.trim() : '';
    if (!prompt) throw asInvalidInput('Prompt is required');
    const platform = typeof args?.platform === 'string' ? args.platform : undefined;
    const toneRaw = typeof args?.tone === 'string' ? args.tone : 'netral';
    const allowedTones = new Set(['netral', 'promosi', 'edukatif', 'santai']);
    if (!allowedTones.has(toneRaw)) throw asInvalidInput('Invalid tone');
    const toneMap: Record<string, 'santai' | 'promosi' | 'informatif'> = {
      netral: 'santai',
      promosi: 'promosi',
      edukatif: 'informatif',
      santai: 'santai',
    };

    const result = await generateCaptionWithGroq(c.env, {
      topic: prompt,
      language: 'id',
      tone: toneMap[toneRaw] ?? 'santai',
      platforms: platform ? [platform] : [],
      keywords: '',
      outputSize: 'medium',
    });

    if (!result.ok) {
      if (!result.configured) return { configured: false, error: result.error };
      throw new Error(result.error);
    }
    return { caption: result.caption };
  }

  if (name === 'create_scheduled_post_placeholder') {
    requireApproverRole(workspace.role);
    const caption = typeof args?.caption === 'string' ? args.caption : '';
    const targetAccountIds = Array.isArray(args?.targetAccountIds) ? args.targetAccountIds : [];
    const mediaAssetIds = Array.isArray(args?.mediaAssetIds) ? args.mediaAssetIds : [];
    const platformOptions = (args?.platformOptions && typeof args.platformOptions === 'object') ? args.platformOptions : undefined;

    const created = await createScheduledPost({
      db: supabaseAdmin,
      adminDb: supabaseAdmin,
      env: c.env,
      workspaceId: workspace.id,
      userId: user.id,
      input: {
        caption,
        scheduledAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
        targetAccountIds,
        mediaAssetIds,
        platformOptions,
        publishNow: false,
      },
    });
    if (!created.ok) {
      const code = created.status === 500 ? 'INTERNAL_ERROR' : 'INVALID_INPUT';
      throw Object.assign(new Error(created.error), { code });
    }

    await recordWorkspaceAudit(c, { action: 'mcp.create_scheduled_post_placeholder', targetType: 'post', targetId: (created.post as any).id, status: 'success' });
    return {
      post: created.post,
      targets: created.targets,
      note: 'Scheduled placeholder created (status=scheduled, scheduled_at ~+365 days). Not a non-publishable draft. Use schedule_post or PATCH /v1/posts/:id to set a real schedule time.',
      tool: name,
    };
  }

  if (name === 'create_draft') {
    const created = await createDraftPost({
      db: supabaseAdmin,
      adminDb: supabaseAdmin,
      env: c.env,
      workspaceId: workspace.id,
      userId: user.id,
      input: {
        caption: args?.caption,
        scheduledAt: args?.scheduledAt,
        targetAccountIds: args?.targetAccountIds,
        mediaAssetIds: args?.mediaAssetIds,
        platformOptions: args?.platformOptions,
      },
    });
    if (!created.ok) {
      const code = created.status === 500 ? 'INTERNAL_ERROR' : 'INVALID_INPUT';
      throw Object.assign(new Error(created.error), { code });
    }

    await recordWorkspaceAudit(c, { action: 'mcp.create_draft', targetType: 'post', targetId: (created.post as any).id, status: 'success' });
    return { post: created.post, targets: created.targets };
  }

  if (name === 'schedule_post') {
    requireApproverRole(workspace.role);
    const scheduledAt = typeof args?.scheduledAt === 'string' ? args.scheduledAt : '';
    const dt = z.string().datetime({ offset: true });
    if (!dt.safeParse(scheduledAt).success) throw asInvalidInput(MESSAGES_ID.INVALID_SCHEDULED_AT);

    if (typeof args?.postId === 'string' && args.postId) {
      const { data: existing, error: findErr } = await supabaseAdmin
        .from('posts')
        .select('id, status, caption, media_asset_ids, platform_options')
        .eq('id', args.postId)
        .eq('workspace_id', workspace.id)
        .maybeSingle();
      if (findErr) throw new Error(MESSAGES_ID.INTERNAL_ERROR);
      if (!existing) throw Object.assign(new Error('Post not found'), { code: 'NOT_FOUND' });

      const status = (existing as any).status as string;
      const patchFields = extractPatchFields(args);
      const hasPatchFields = Object.keys(patchFields).length > 0;

      if (status === 'scheduled') {
        if (hasPatchFields) {
          const upd = await updateWorkspacePost({
            db: supabaseAdmin,
            adminDb: supabaseAdmin,
            env: c.env,
            workspaceId: workspace.id,
            postId: args.postId,
            userId: user.id,
            role: workspace.role,
            input: { ...patchFields, scheduledAt },
          });
          if (!upd.ok) throw mapServiceError(upd);
          await recordWorkspaceAudit(c, { action: 'mcp.schedule_post', targetType: 'post', targetId: args.postId, status: 'success' });
          return { post: upd.post };
        }
        const { data: updated, error } = await supabaseAdmin
          .from('posts')
          .update({ scheduled_at: scheduledAt, updated_at: new Date().toISOString() })
          .eq('id', args.postId)
          .eq('workspace_id', workspace.id)
          .eq('status', 'scheduled')
          .select('id, caption, scheduled_at, status, updated_at')
          .maybeSingle();
        if (error) throw new Error(MESSAGES_ID.INTERNAL_ERROR);
        if (!updated) throw Object.assign(new Error('Only scheduled/draft posts can be rescheduled'), { code: 'INVALID_STATE' });
        await recordWorkspaceAudit(c, { action: 'mcp.schedule_post', targetType: 'post', targetId: args.postId, status: 'success' });
        return { post: updated };
      }

      if (status === 'draft') {
        let draftPost: any = existing;
        if (hasPatchFields) {
          const upd = await updateWorkspacePost({
            db: supabaseAdmin,
            adminDb: supabaseAdmin,
            env: c.env,
            workspaceId: workspace.id,
            postId: args.postId,
            userId: user.id,
            role: workspace.role,
            input: patchFields,
          });
          if (!upd.ok) throw mapServiceError(upd);
          draftPost = upd.post;
        }

        const { data: targets, error: targetsError } = await supabaseAdmin
          .from('post_targets')
          .select('id, social_account_id, platform, platform_options')
          .eq('post_id', args.postId)
          .eq('workspace_id', workspace.id);
        if (targetsError) throw new Error(MESSAGES_ID.INTERNAL_ERROR);

        const targetList = (targets ?? []) as any[];
        const targetAccountIds = targetList.map((t) => t.social_account_id as string).filter(Boolean);
        const platforms = targetList.map((t) => t.platform as Platform);
        const mediaAssetIds: string[] = Array.isArray(draftPost.media_asset_ids) ? draftPost.media_asset_ids : [];
        const effectivePlatformOptions = buildEffectivePlatformOptions(
          draftPost.platform_options,
          targetList,
          platforms
        );

        const validation = await validatePublishablePost({
          db: supabaseAdmin,
          adminDb: supabaseAdmin,
          env: c.env,
          workspaceId: workspace.id,
          caption: String(draftPost.caption ?? ''),
          targetAccountIds,
          mediaAssetIds,
          platformOptions: effectivePlatformOptions,
          existingPostId: args.postId,
          existingMediaIds: mediaAssetIds,
          allowExtraPlatformOptions: false,
          validatePlatformOptionsSchema: true,
        });
        if (!validation.ok) {
          const code = validation.status === 500 ? 'INTERNAL_ERROR' : 'INVALID_INPUT';
          throw Object.assign(new Error(validation.error), { code });
        }

        for (const t of targetList) {
          const nextOpts = (effectivePlatformOptions[t.platform] ?? {}) as Record<string, unknown>;
          const currentOpts =
            t.platform_options && typeof t.platform_options === 'object'
              ? (t.platform_options as Record<string, unknown>)
              : {};
          if (JSON.stringify(currentOpts) !== JSON.stringify(nextOpts) && t.id) {
            await supabaseAdmin
              .from('post_targets')
              .update({ platform_options: nextOpts, updated_at: new Date().toISOString() })
              .eq('id', t.id)
              .eq('post_id', args.postId)
              .eq('workspace_id', workspace.id);
          }
        }

        const { data: updated, error } = await supabaseAdmin
          .from('posts')
          .update({ status: 'scheduled', scheduled_at: scheduledAt, updated_at: new Date().toISOString() })
          .eq('id', args.postId)
          .eq('workspace_id', workspace.id)
          .eq('status', 'draft')
          .select('id, caption, scheduled_at, status, updated_at')
          .maybeSingle();
        if (error) throw new Error(MESSAGES_ID.INTERNAL_ERROR);
        if (!updated) throw Object.assign(new Error('Only scheduled/draft posts can be rescheduled'), { code: 'INVALID_STATE' });
        await recordWorkspaceAudit(c, { action: 'mcp.schedule_post', targetType: 'post', targetId: args.postId, status: 'success' });
        return { post: updated };
      }

      throw Object.assign(new Error('Only scheduled/draft posts can be rescheduled'), { code: 'INVALID_STATE' });
    }

    const created = await createScheduledPost({
      db: supabaseAdmin,
      adminDb: supabaseAdmin,
      env: c.env,
      workspaceId: workspace.id,
      userId: user.id,
      input: {
        caption: typeof args?.caption === 'string' ? args.caption : '',
        scheduledAt,
        targetAccountIds: Array.isArray(args?.targetAccountIds) ? args.targetAccountIds : [],
        mediaAssetIds: Array.isArray(args?.mediaAssetIds) ? args.mediaAssetIds : [],
        platformOptions: (args?.platformOptions && typeof args.platformOptions === 'object') ? args.platformOptions : undefined,
        publishNow: false,
      },
    });
    if (!created.ok) {
      const code = created.status === 500 ? 'INTERNAL_ERROR' : 'INVALID_INPUT';
      throw Object.assign(new Error(created.error), { code });
    }

    await recordWorkspaceAudit(c, { action: 'mcp.schedule_post', targetType: 'post', targetId: (created.post as any).id, status: 'success' });
    return { post: created.post, targets: created.targets };
  }

  if (name === 'submit_post_for_approval') {
    const postId = typeof args?.postId === 'string' ? args.postId.trim() : '';
    if (!postId) throw asInvalidInput('postId is required');
    const input = args?.scheduledAt !== undefined ? { scheduledAt: args.scheduledAt } : {};
    const result = await submitWorkspacePost({
      db: supabaseAdmin,
      adminDb: supabaseAdmin,
      env: c.env,
      workspaceId: workspace.id,
      postId,
      userId: user.id,
      role: workspace.role,
      input,
    });
    if (!result.ok) throw mapServiceError(result);
    await recordWorkspaceAudit(c, { action: 'mcp.submit_post_for_approval', targetType: 'post', targetId: postId, status: 'success' });
    return { post: result.post };
  }

  if (name === 'withdraw_post_approval') {
    const postId = typeof args?.postId === 'string' ? args.postId.trim() : '';
    if (!postId) throw asInvalidInput('postId is required');
    const result = await withdrawWorkspacePost({
      db: supabaseAdmin,
      workspaceId: workspace.id,
      postId,
      userId: user.id,
      role: workspace.role,
    });
    if (!result.ok) throw mapServiceError(result);
    await recordWorkspaceAudit(c, { action: 'mcp.withdraw_post_approval', targetType: 'post', targetId: postId, status: 'success' });
    return { post: result.post };
  }

  if (name === 'approve_post') {
    const postId = typeof args?.postId === 'string' ? args.postId.trim() : '';
    if (!postId) throw asInvalidInput('postId is required');
    const input: Record<string, unknown> = {};
    if (args?.scheduledAt !== undefined) input.scheduledAt = args.scheduledAt;
    if (args?.publishNow !== undefined) input.publishNow = args.publishNow;
    const result = await approveWorkspacePost({
      db: supabaseAdmin,
      adminDb: supabaseAdmin,
      env: c.env,
      workspaceId: workspace.id,
      postId,
      userId: user.id,
      role: workspace.role,
      input,
      getExecutionCtx: () => c.executionCtx,
    });
    if (!result.ok) throw mapServiceError(result);
    await recordWorkspaceAudit(c, { action: 'mcp.approve_post', targetType: 'post', targetId: postId, status: 'success' });
    return { post: result.post, dispatch: result.dispatch };
  }

  if (name === 'reject_post') {
    const postId = typeof args?.postId === 'string' ? args.postId.trim() : '';
    if (!postId) throw asInvalidInput('postId is required');
    const input = args?.reason !== undefined ? { reason: args.reason } : {};
    const result = await rejectWorkspacePost({
      db: supabaseAdmin,
      workspaceId: workspace.id,
      postId,
      userId: user.id,
      role: workspace.role,
      input,
    });
    if (!result.ok) throw mapServiceError(result);
    await recordWorkspaceAudit(c, { action: 'mcp.reject_post', targetType: 'post', targetId: postId, status: 'success' });
    return { post: result.post };
  }

  if (name === 'media_import_url') {
    const imported = await importWorkspaceMediaFromUrl({
      db: supabaseAdmin,
      env: c.env,
      workspaceId: workspace.id,
      userId: user.id,
      input: { url: typeof args?.url === 'string' ? args.url : '' },
    });
    if (!imported.ok) {
      const code = imported.status === 500 ? 'INTERNAL_ERROR' : 'INVALID_INPUT';
      throw Object.assign(new Error(imported.message), { code });
    }
    await recordWorkspaceAudit(c, { action: 'mcp.media_import_url', targetType: 'media_asset', targetId: imported.asset.id, status: 'success' });
    return { asset: imported.asset };
  }

  throw Object.assign(new Error('Unknown tool'), { code: 'UNKNOWN_TOOL' });
}

mcpRoutes.get('/', (c) => {
  return c.body('Method Not Allowed', 405, { Allow: 'POST, OPTIONS' });
});

mcpRoutes.delete('/', (c) => {
  return c.body('Method Not Allowed', 405, { Allow: 'POST, OPTIONS' });
});

mcpRoutes.post('/', async (c) => {
  const protocol = getEffectiveProtocolVersion(c.req.header('MCP-Protocol-Version'));
  if (!protocol.ok) {
    return c.json(jsonRpcError(null, -32600, 'Invalid Request: unsupported MCP-Protocol-Version'), 400);
  }

  const responseType = negotiateResponseType(c.req.header('Accept'));
  if (responseType === 'unsupported') {
    return c.json({ error: 'Not Acceptable' }, 406);
  }

  const rawText = await c.req.text();
  let parsedBody: unknown;
  try {
    parsedBody = rawText.length === 0 ? undefined : JSON.parse(rawText);
  } catch {
    return c.json(jsonRpcError(null, -32700, 'Parse error'), 400);
  }

  if (!parsedBody || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
    return c.json(jsonRpcError(null, -32600, 'Invalid Request'), 400);
  }

  const body = parsedBody as JsonRpcReq;
  if (body.jsonrpc !== '2.0' || typeof body.method !== 'string') {
    return c.json(jsonRpcError((body as any)?.id ?? null, -32600, 'Invalid Request'), 400);
  }

  const id = (body.id ?? null) as JsonRpcReq['id'];
  const method = body.method as string;
  const isNotification = !('id' in body);

  if (method === 'initialize') {
    const requested = (body.params as any)?.protocolVersion;
    const negotiated = typeof requested === 'string' && SUPPORTED_PROTOCOLS.has(requested)
      ? requested
      : PREFERRED_PROTOCOL;
    return sendRpc(c, jsonRpcResult(id ?? null, {
      protocolVersion: negotiated,
      capabilities: { tools: {} },
      serverInfo: { name: 'postinger-mcp', version: '0.1.0' },
    }), responseType);
  }

  if (method === 'notifications/initialized') {
    return c.body(null, 202);
  }

  if (method === 'ping') {
    if (isNotification) return c.body(null, 202);
    return sendRpc(c, jsonRpcResult(id ?? null, {}), responseType);
  }

  if (method === 'tools/list') {
    if (isNotification) return c.body(null, 202);
    return sendRpc(c, jsonRpcResult(id ?? null, {
      tools: TOOLS.map(({ name, description, inputSchema, annotations }) => ({ name, description, inputSchema, annotations })),
    }), responseType);
  }

  if (method === 'tools/call') {
    if (isNotification) return c.body(null, 202);
    const name = (body.params as any)?.name;
    const args = (body.params as any)?.arguments ?? {};
    if (typeof name !== 'string') {
      return sendRpc(c, jsonRpcError(id ?? null, -32602, 'Invalid params: name required'), responseType);
    }
    try {
      const result = await handleToolCall(c, name, args);
      const toolResult: any = {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
      if (protocol.version === '2025-06-18') {
        toolResult.structuredContent = result;
      }
      return sendRpc(c, jsonRpcResult(id ?? null, toolResult), responseType);
    } catch (e: any) {
      const code = e?.code;
      if (code === 'FORBIDDEN_SCOPE') {
        await recordWorkspaceAudit(c, { action: `mcp.${name}`, status: 'failure', errorCategory: 'forbidden_scope' });
        return sendRpc(c, jsonRpcResult(id ?? null, { content: [{ type: 'text', text: 'Forbidden: insufficient scope' }], isError: true }), responseType);
      }
      if (code === 'FORBIDDEN') {
        await recordWorkspaceAudit(c, { action: `mcp.${name}`, status: 'failure', errorCategory: 'forbidden' });
        return sendRpc(c, jsonRpcResult(id ?? null, { content: [{ type: 'text', text: e.message || MESSAGES_ID.FORBIDDEN }], isError: true }), responseType);
      }
      if (code === 'INVALID_INPUT' || code === 'INVALID_STATE' || code === 'NOT_FOUND' || code === 'UNKNOWN_TOOL') {
        await recordWorkspaceAudit(c, { action: `mcp.${typeof name === 'string' ? name : 'unknown'}`, status: 'failure', errorCategory: String(code).toLowerCase() });
        return sendRpc(c, jsonRpcResult(id ?? null, { content: [{ type: 'text', text: e.message || 'Invalid request' }], isError: true }), responseType);
      }
      console.error('MCP tool error:', name, e?.message);
      await recordWorkspaceAudit(c, { action: `mcp.${typeof name === 'string' ? name : 'unknown'}`, status: 'failure', errorCategory: 'internal_error' });
      return sendRpc(c, jsonRpcResult(id ?? null, { content: [{ type: 'text', text: MESSAGES_ID.INTERNAL_ERROR }], isError: true }), responseType);
    }
  }

  if (isNotification) return c.body(null, 202);
  return sendRpc(c, jsonRpcError(id ?? null, -32601, `Method not found: ${method}`), responseType);
});
