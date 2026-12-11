import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { MESSAGES_ID, POST_STATUSES } from '@postinger/shared';
import * as publisherModule from '../cron/publisher';
import * as cryptoModule from '../lib/crypto';
import * as tigrisModule from '../lib/tigris';
import * as tiktokCreatorModule from '../lib/tiktok-creator-info';
import { createDraftPost } from '../lib/post-creation';
import {
  approveWorkspacePost,
  cancelWorkspacePost,
  deleteOrCancelWorkspacePost,
  listWorkspacePosts,
  rejectWorkspacePost,
  scheduleWorkspaceDraft,
  submitWorkspacePost,
  updateWorkspacePost,
  withdrawWorkspacePost,
} from './posts';
import { TEST_ENV } from '../test/helpers';

const WS_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN_ID = '11111111-1111-4111-8111-111111111112';
const MEMBER_A_ID = '11111111-1111-4111-8111-111111111113';
const MEMBER_B_ID = '11111111-1111-4111-8111-111111111114';

const FB_ACC_ID = '22222222-2222-4222-8222-222222222221';
const YT_ACC_ID = '22222222-2222-4222-8222-222222222222';
const TT_ACC_ID = '22222222-2222-4222-8222-222222222223';
const IG_ACC_ID = '22222222-2222-4222-8222-222222222224';

const MEDIA_1_ID = '33333333-3333-4333-8333-333333333331';
const MEDIA_2_ID = '33333333-3333-4333-8333-333333333332';

const POST_1_ID = '44444444-4444-4444-8444-444444444441';
const POST_2_ID = '44444444-4444-4444-8444-444444444442';
const POST_3_ID = '44444444-4444-4444-8444-444444444443';

type Row = Record<string, any>;

function splitTopLevelCommas(expr: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) {
      parts.push(expr.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = expr.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function evalPostgrestCond(row: Row, cond: string): boolean {
  if (cond.startsWith('and(') && cond.endsWith(')')) {
    const inner = cond.slice(4, -1);
    return splitTopLevelCommas(inner).every((sub) => evalPostgrestCond(row, sub));
  }
  if (cond.startsWith('or(') && cond.endsWith(')')) {
    const inner = cond.slice(3, -1);
    return splitTopLevelCommas(inner).some((sub) => evalPostgrestCond(row, sub));
  }

  const dot1 = cond.indexOf('.');
  if (dot1 === -1) return true;
  const col = cond.slice(0, dot1);
  const rest = cond.slice(dot1 + 1);
  const dot2 = rest.indexOf('.');
  if (dot2 === -1) return true;
  const op = rest.slice(0, dot2);
  const rawVal = rest.slice(dot2 + 1);
  const val = row[col];

  if (op === 'is') {
    if (rawVal === 'null') return val === null || val === undefined;
    return String(val) === rawVal;
  }
  if (op === 'eq') return String(val ?? '') === rawVal;
  if (op === 'neq') return String(val ?? '') !== rawVal;
  if (op === 'lt') return val !== null && val !== undefined && String(val) < rawVal;
  if (op === 'lte') return val !== null && val !== undefined && String(val) <= rawVal;
  if (op === 'gt') return val !== null && val !== undefined && String(val) > rawVal;
  if (op === 'gte') return val !== null && val !== undefined && String(val) >= rawVal;
  if (op === 'cs') {
    const inner = rawVal.replace(/^\{|\}$/g, '');
    const items = inner ? inner.split(',') : [];
    const arr = Array.isArray(val) ? val.map(String) : [];
    return items.every((it) => arr.includes(it));
  }
  return true;
}

function createInMemoryDb(seed?: {
  posts?: Row[];
  post_targets?: Row[];
  social_accounts?: Row[];
  media_assets?: Row[];
}) {
  const tables: Record<string, Row[]> = {
    posts: [...(seed?.posts ?? [])],
    post_targets: [...(seed?.post_targets ?? [])],
    social_accounts: [...(seed?.social_accounts ?? [])],
    media_assets: [...(seed?.media_assets ?? [])],
  };
  let seq = 10;

  function nextUuid(prefix: string) {
    seq += 1;
    return `${prefix}000000-0000-4000-8000-${String(seq).padStart(12, '0')}`;
  }

  function makeQuery(table: string) {
    let op: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let payload: any = null;
    const predicates: Array<(row: Row) => boolean> = [];
    const orders: Array<{ col: string; ascending: boolean; nullsFirst?: boolean }> = [];
    let limitCount: number | null = null;
    let mode: 'many' | 'single' | 'maybeSingle' = 'many';
    let selectCols: string | null = null;

    function applyFilter(rows: Row[]) {
      return rows.filter((r) => predicates.every((fn) => fn(r)));
    }

    function applySort(rows: Row[]) {
      if (orders.length === 0) return rows;
      return [...rows].sort((a, b) => {
        for (const ord of orders) {
          const av = a[ord.col];
          const bv = b[ord.col];
          const aNull = av === null || av === undefined;
          const bNull = bv === null || bv === undefined;
          if (aNull && bNull) continue;
          if (aNull || bNull) {
            const nullsFirst = ord.nullsFirst ?? !ord.ascending;
            if (aNull) return nullsFirst ? -1 : 1;
            return nullsFirst ? 1 : -1;
          }
          const cmp = String(av).localeCompare(String(bv));
          if (cmp !== 0) return ord.ascending ? cmp : -cmp;
        }
        return 0;
      });
    }

    function hydrateRelations(row: Row): Row {
      if (table !== 'posts' || !selectCols?.includes('post_targets')) return { ...row };
      const targets = tables.post_targets
        .filter((t) => t.post_id === row.id)
        .map((t) => ({
          ...t,
          social_accounts: tables.social_accounts.find((a) => a.id === t.social_account_id) ?? null,
        }));
      return { ...row, post_targets: targets };
    }

    function execute(): { data: any; error: any } {
      const store = tables[table] ?? [];
      if (op === 'select') {
        let rows = applySort(applyFilter(store)).map(hydrateRelations);
        if (limitCount !== null) rows = rows.slice(0, limitCount);
        if (mode === 'single') {
          if (rows.length !== 1) return { data: null, error: { code: 'PGRST116', message: 'Not single row' } };
          return { data: rows[0], error: null };
        }
        if (mode === 'maybeSingle') {
          return { data: rows[0] ?? null, error: null };
        }
        return { data: rows, error: null };
      }

      if (op === 'insert') {
        const items = Array.isArray(payload) ? payload : [payload];
        const now = new Date().toISOString();
        const staged: Row[] = [];
        for (const item of items) {
          const row: Row = {
            id: item.id ?? nextUuid(table === 'posts' ? '44' : '55'),
            created_at: item.created_at ?? now,
            updated_at: item.updated_at ?? now,
            platform_options: item.platform_options ?? {},
            submitted_by: item.submitted_by ?? null,
            submitted_at: item.submitted_at ?? null,
            reviewed_by: item.reviewed_by ?? null,
            reviewed_at: item.reviewed_at ?? null,
            rejection_reason: item.rejection_reason ?? null,
            finalized_at: item.finalized_at ?? null,
            locked_at: item.locked_at ?? null,
            ...item,
          };
          if (table === 'media_assets' && row.attached_post_id !== null && row.attached_post_id !== undefined) {
            const conflict = [...store, ...staged].some(
              (other) => other.id !== row.id && other.attached_post_id === row.attached_post_id
            );
            if (conflict) {
              return {
                data: null,
                error: {
                  code: '23505',
                  message: 'duplicate key value violates unique constraint "idx_media_assets_attached_post"',
                },
              };
            }
          }
          staged.push(row);
        }
        store.push(...staged);
        const inserted = staged.map((r) => ({ ...r }));
        if (mode === 'single') return { data: inserted[0], error: null };
        if (mode === 'maybeSingle') return { data: inserted[0] ?? null, error: null };
        return { data: inserted, error: null };
      }

      if (op === 'update') {
        const matched = applyFilter(store);
        if (table === 'media_assets' && 'attached_post_id' in (payload ?? {}) && payload.attached_post_id !== null && payload.attached_post_id !== undefined) {
          for (const row of matched) {
            const conflict = store.some(
              (other) => other.id !== row.id && other.attached_post_id === payload.attached_post_id
            );
            if (conflict) {
              return {
                data: null,
                error: {
                  code: '23505',
                  message: 'duplicate key value violates unique constraint "idx_media_assets_attached_post"',
                },
              };
            }
          }
        }
        const updated = matched.map((row) => {
          Object.assign(row, payload);
          return { ...row };
        });
        if (mode === 'single') {
          if (updated.length !== 1) return { data: null, error: { code: 'PGRST116', message: 'Not single row' } };
          return { data: updated[0], error: null };
        }
        if (mode === 'maybeSingle') {
          return { data: updated[0] ?? null, error: null };
        }
        return { data: updated, error: null };
      }

      // delete
      const toDelete = new Set(applyFilter(store));
      tables[table] = store.filter((r) => !toDelete.has(r));
      if (table === 'posts') {
        const deletedIds = new Set([...toDelete].map((r) => r.id));
        tables.post_targets = tables.post_targets.filter((t) => !deletedIds.has(t.post_id));
        for (const asset of tables.media_assets) {
          if (asset.attached_post_id && deletedIds.has(asset.attached_post_id)) {
            asset.attached_post_id = null;
          }
        }
      }
      const deletedRows = [...toDelete].map((r) => ({ ...r }));
      if (mode === 'single') {
        if (deletedRows.length !== 1) return { data: null, error: { code: 'PGRST116', message: 'Not single row' } };
        return { data: deletedRows[0], error: null };
      }
      if (mode === 'maybeSingle') {
        return { data: deletedRows[0] ?? null, error: null };
      }
      return { data: deletedRows, error: null };
    }

    const chain: Record<string, any> = {
      select(cols?: string) {
        selectCols = cols ?? '*';
        return chain;
      },
      insert(val: any) {
        op = 'insert';
        payload = val;
        return chain;
      },
      update(val: any) {
        op = 'update';
        payload = val;
        return chain;
      },
      delete() {
        op = 'delete';
        return chain;
      },
      eq(col: string, val: unknown) {
        predicates.push((r) => r[col] === val);
        return chain;
      },
      neq(col: string, val: unknown) {
        predicates.push((r) => r[col] !== val);
        return chain;
      },
      in(col: string, vals: unknown[]) {
        predicates.push((r) => vals.includes(r[col]));
        return chain;
      },
      is(col: string, val: unknown) {
        predicates.push((r) => (val === null ? r[col] === null || r[col] === undefined : r[col] === val));
        return chain;
      },
      gte(col: string, val: string) {
        predicates.push((r) => r[col] !== null && r[col] !== undefined && String(r[col]) >= val);
        return chain;
      },
      lt(col: string, val: string) {
        predicates.push((r) => r[col] !== null && r[col] !== undefined && String(r[col]) < val);
        return chain;
      },
      or(expr: string) {
        const branches = splitTopLevelCommas(expr);
        predicates.push((r) => branches.some((b) => evalPostgrestCond(r, b)));
        return chain;
      },
      order(col: string, opts?: { ascending?: boolean; nullsFirst?: boolean }) {
        orders.push({ col, ascending: opts?.ascending ?? true, nullsFirst: opts?.nullsFirst });
        return chain;
      },
      limit(n: number) {
        limitCount = n;
        return chain;
      },
      single() {
        mode = 'single';
        return chain;
      },
      maybeSingle() {
        mode = 'maybeSingle';
        return chain;
      },
      then(resolve: (res: { data: any; error: any }) => unknown, reject?: (err: unknown) => unknown) {
        return Promise.resolve(execute()).then(resolve, reject);
      },
    };
    return chain;
  }

  return {
    tables,
    from: (table: string) => makeQuery(table),
  };
}

describe('posts draft and approval service', () => {
  beforeEach(() => {
    spyOn(tigrisModule, 'headTigrisObject').mockResolvedValue(true);
    spyOn(tigrisModule, 'deleteTigrisObject').mockResolvedValue(undefined);
    spyOn(publisherModule, 'runScheduledPublisher').mockResolvedValue({
      claimed: 1,
      published: 1,
      failed: 0,
      deferred: 0,
      cleaned: 0,
      runId: 'run-1',
    });
  });

  afterEach(() => {
    mock.restore();
  });

  describe('createDraftPost', () => {
    it('creates a draft with 0 targets, scheduled_at = null, and platformOptions stored on posts', async () => {
      const db = createInMemoryDb();
      const res = await createDraftPost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        userId: MEMBER_A_ID,
        input: {
          caption: 'Rough YouTube idea',
          scheduledAt: null,
          targetAccountIds: [],
          mediaAssetIds: [],
          platformOptions: {
            youtube: { title: 'Draft Title', privacyStatus: 'private', selfDeclaredMadeForKids: false },
          },
        },
      });

      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.post.status).toBe('draft');
      expect(res.post.scheduled_at).toBeNull();
      expect(res.post.platform_options).toEqual({
        youtube: { title: 'Draft Title', privacyStatus: 'private', selfDeclaredMadeForKids: false },
      });
      expect(res.targets).toEqual([]);
      expect(db.tables.posts).toHaveLength(1);
      expect(db.tables.post_targets).toHaveLength(0);
    });

    it('creates a media-only draft without caption and attaches media_assets', async () => {
      const db = createInMemoryDb({
        media_assets: [
          {
            id: MEDIA_1_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            object_key: 'uploads/1/pic.jpg',
            content_type: 'image/jpeg',
            size_bytes: 1024,
            status: 'pending',
            attached_post_id: null,
          },
        ],
      });

      const res = await createDraftPost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        userId: MEMBER_A_ID,
        input: {
          caption: '',
          mediaAssetIds: [MEDIA_1_ID],
        },
      });

      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.post.status).toBe('draft');
      expect(res.post.media_asset_ids).toEqual([MEDIA_1_ID]);
      expect(db.tables.media_assets[0]?.status).toBe('attached');
      expect(db.tables.media_assets[0]?.attached_post_id).toBe(res.post.id);
    });

    it('rejects completely empty draft with 400 DRAFT_EMPTY', async () => {
      const db = createInMemoryDb();
      const res = await createDraftPost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        userId: MEMBER_A_ID,
        input: { caption: '   ', mediaAssetIds: [] },
      });

      expect(res.ok).toBe(false);
      if (res.ok) return;
      expect(res.status).toBe(400);
      expect(res.error).toBe(MESSAGES_ID.DRAFT_EMPTY);
    });
  });

  describe('role and ownership matrix', () => {
    it('allows member to edit, submit, withdraw, and delete own draft, and rejects other member with 403', async () => {
      const db = createInMemoryDb({
        social_accounts: [
          { id: FB_ACC_ID, workspace_id: WS_ID, platform: 'facebook', status: 'connected' },
        ],
        posts: [
          {
            id: POST_1_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            caption: 'Initial draft',
            media_asset_ids: [],
            scheduled_at: null,
            status: 'draft',
            platform_options: {},
            rejection_reason: 'Fix wording',
            updated_at: '2026-12-07T08:00:00.000Z',
          },
        ],
        post_targets: [],
      });

      // Other member cannot edit
      const otherEdit = await updateWorkspacePost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: MEMBER_B_ID,
        role: 'member',
        input: { caption: 'Hijack' },
      });
      expect(otherEdit.ok).toBe(false);
      if (!otherEdit.ok) expect(otherEdit.status).toBe(403);

      // Author can edit own draft (including attaching targetAccountIds)
      const ownEdit = await updateWorkspacePost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: MEMBER_A_ID,
        role: 'member',
        input: { caption: 'Polished draft', targetAccountIds: [FB_ACC_ID] },
      });
      expect(ownEdit.ok).toBe(true);
      if (ownEdit.ok) expect(ownEdit.post.caption).toBe('Polished draft');
      expect(db.tables.post_targets).toHaveLength(1);

      // Other member cannot submit
      const otherSubmit = await submitWorkspacePost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: MEMBER_B_ID,
        role: 'member',
      });
      expect(otherSubmit.ok).toBe(false);
      if (!otherSubmit.ok) expect(otherSubmit.status).toBe(403);

      // Author submits own draft -> pending_approval (clears rejection_reason)
      const ownSubmit = await submitWorkspacePost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: MEMBER_A_ID,
        role: 'member',
      });
      expect(ownSubmit.ok).toBe(true);
      if (ownSubmit.ok) {
        expect(ownSubmit.post.status).toBe('pending_approval');
        expect(ownSubmit.post.submitted_by).toBe(MEMBER_A_ID);
        expect(ownSubmit.post.submitted_at).toBeTruthy();
        expect(ownSubmit.post.rejection_reason).toBeNull();
      }

      // Other member cannot withdraw
      const otherWithdraw = await withdrawWorkspacePost({
        db,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: MEMBER_B_ID,
        role: 'member',
      });
      expect(otherWithdraw.ok).toBe(false);
      if (!otherWithdraw.ok) expect(otherWithdraw.status).toBe(403);

      // Author can withdraw own pending_approval back to draft
      const ownWithdraw = await withdrawWorkspacePost({
        db,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: MEMBER_A_ID,
        role: 'member',
      });
      expect(ownWithdraw.ok).toBe(true);
      if (ownWithdraw.ok) expect(ownWithdraw.post.status).toBe('draft');

      // Other member cannot delete
      const otherDelete = await deleteOrCancelWorkspacePost({
        db,
        adminDb: db,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: MEMBER_B_ID,
        role: 'member',
      });
      expect(otherDelete.ok).toBe(false);
      if (!otherDelete.ok) expect(otherDelete.status).toBe(403);

      // Author can delete own draft
      const ownDelete = await deleteOrCancelWorkspacePost({
        db,
        adminDb: db,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: MEMBER_A_ID,
        role: 'member',
      });
      expect(ownDelete.ok).toBe(true);
      expect(db.tables.posts).toHaveLength(0);
    });

    it('blocks member from editing pending_approval (403/409) while allowing owner/admin to edit in-place', async () => {
      const db = createInMemoryDb({
        social_accounts: [
          { id: FB_ACC_ID, workspace_id: WS_ID, platform: 'facebook', status: 'connected' },
        ],
        posts: [
          {
            id: POST_1_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            caption: 'Pending review',
            media_asset_ids: [],
            scheduled_at: null,
            status: 'pending_approval',
            platform_options: {},
          },
        ],
        post_targets: [
          {
            id: '55555555-5555-4555-8555-555555555551',
            post_id: POST_1_ID,
            workspace_id: WS_ID,
            social_account_id: FB_ACC_ID,
            platform: 'facebook',
            platform_options: {},
          },
        ],
      });

      const memberEdit = await updateWorkspacePost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: MEMBER_A_ID,
        role: 'member',
        input: { caption: 'Edit while pending' },
      });
      expect(memberEdit.ok).toBe(false);
      if (!memberEdit.ok) expect([403, 409]).toContain(memberEdit.status);

      const adminEdit = await updateWorkspacePost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: ADMIN_ID,
        role: 'admin',
        input: { caption: 'Admin polished caption' },
      });
      expect(adminEdit.ok).toBe(true);
      if (adminEdit.ok) {
        expect(adminEdit.post.caption).toBe('Admin polished caption');
        expect(adminEdit.post.status).toBe('pending_approval');
      }
    });

    it('returns 403 when member tries to approve, reject, edit, or cancel a scheduled post', async () => {
      const future = new Date(Date.now() + 24 * 3600_000).toISOString();
      const db = createInMemoryDb({
        social_accounts: [
          { id: FB_ACC_ID, workspace_id: WS_ID, platform: 'facebook', status: 'connected' },
        ],
        posts: [
          {
            id: POST_1_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            caption: 'Pending',
            media_asset_ids: [],
            scheduled_at: future,
            status: 'pending_approval',
            platform_options: {},
          },
          {
            id: POST_2_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            caption: 'Already scheduled',
            media_asset_ids: [],
            scheduled_at: future,
            status: 'scheduled',
            platform_options: {},
          },
        ],
        post_targets: [
          {
            id: '55555555-5555-4555-8555-555555555551',
            post_id: POST_1_ID,
            workspace_id: WS_ID,
            social_account_id: FB_ACC_ID,
            platform: 'facebook',
            platform_options: {},
          },
          {
            id: '55555555-5555-4555-8555-555555555552',
            post_id: POST_2_ID,
            workspace_id: WS_ID,
            social_account_id: FB_ACC_ID,
            platform: 'facebook',
            platform_options: {},
          },
        ],
      });

      const approveRes = await approveWorkspacePost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: MEMBER_A_ID,
        role: 'member',
        input: {},
      });
      expect(approveRes.ok).toBe(false);
      if (!approveRes.ok) expect(approveRes.status).toBe(403);

      const rejectRes = await rejectWorkspacePost({
        db,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: MEMBER_A_ID,
        role: 'member',
        input: { reason: 'No' },
      });
      expect(rejectRes.ok).toBe(false);
      if (!rejectRes.ok) expect(rejectRes.status).toBe(403);

      const editScheduled = await updateWorkspacePost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        postId: POST_2_ID,
        userId: MEMBER_A_ID,
        role: 'member',
        input: { caption: 'Tamper after approval' },
      });
      expect(editScheduled.ok).toBe(false);
      if (!editScheduled.ok) expect(editScheduled.status).toBe(403);

      const cancelScheduled = await deleteOrCancelWorkspacePost({
        db,
        adminDb: db,
        workspaceId: WS_ID,
        postId: POST_2_ID,
        userId: MEMBER_A_ID,
        role: 'member',
      });
      expect(cancelScheduled.ok).toBe(false);
      if (!cancelScheduled.ok) expect(cancelScheduled.status).toBe(403);
    });
  });

  describe('submit validation gate, approve, and reject', () => {
    it('rejects rescheduling a disabled platform without changing the scheduled time', async () => {
      const original = new Date(Date.now() + 24 * 3600_000).toISOString();
      const changed = new Date(Date.now() + 48 * 3600_000).toISOString();
      const db = createInMemoryDb({
        posts: [{ id: POST_1_ID, workspace_id: WS_ID, user_id: MEMBER_A_ID, caption: 'Ready', media_asset_ids: [], scheduled_at: original, status: 'scheduled', platform_options: {} }],
        post_targets: [{ id: '55555555-5555-4555-8555-555555555563', post_id: POST_1_ID, workspace_id: WS_ID, social_account_id: YT_ACC_ID, platform: 'youtube', platform_options: {} }],
      });
      const result = await updateWorkspacePost({ db, adminDb: db, env: TEST_ENV, workspaceId: WS_ID, postId: POST_1_ID, userId: OWNER_ID, role: 'owner', input: { scheduledAt: changed } });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.message).toBe(MESSAGES_ID.PLATFORM_UNAVAILABLE);
      expect(db.tables.posts[0]?.scheduled_at).toBe(original);
    });

    it('blocks approval and draft scheduling for a disabled platform without changing post status', async () => {
      const future = new Date(Date.now() + 24 * 3600_000).toISOString();
      const db = createInMemoryDb({
        social_accounts: [{ id: TT_ACC_ID, workspace_id: WS_ID, platform: 'threads', status: 'connected' }],
        posts: [
          { id: POST_1_ID, workspace_id: WS_ID, user_id: MEMBER_A_ID, caption: 'Pending review', media_asset_ids: [], scheduled_at: future, status: 'pending_approval', platform_options: { threads: {} } },
          { id: POST_2_ID, workspace_id: WS_ID, user_id: MEMBER_A_ID, caption: 'Draft review', media_asset_ids: [], scheduled_at: null, status: 'draft', platform_options: { threads: {} } },
        ],
        post_targets: [
          { id: '55555555-5555-4555-8555-555555555561', post_id: POST_1_ID, workspace_id: WS_ID, social_account_id: TT_ACC_ID, platform: 'threads', platform_options: {} },
          { id: '55555555-5555-4555-8555-555555555562', post_id: POST_2_ID, workspace_id: WS_ID, social_account_id: TT_ACC_ID, platform: 'threads', platform_options: {} },
        ],
      });
      const approved = await approveWorkspacePost({ db, adminDb: db, env: TEST_ENV, workspaceId: WS_ID, postId: POST_1_ID, userId: OWNER_ID, role: 'owner', input: { scheduledAt: future } });
      expect(approved.ok).toBe(false);
      if (!approved.ok) expect(approved.message).toBe(MESSAGES_ID.PLATFORM_UNAVAILABLE);

      const scheduled = await scheduleWorkspaceDraft({ db, adminDb: db, env: TEST_ENV, workspaceId: WS_ID, postId: POST_2_ID, userId: OWNER_ID, role: 'owner', scheduledAt: future });
      expect(scheduled.ok).toBe(false);
      if (!scheduled.ok) expect(scheduled.message).toBe(MESSAGES_ID.PLATFORM_UNAVAILABLE);
      expect(db.tables.posts.find((post) => post.id === POST_1_ID)?.status).toBe('pending_approval');
      expect(db.tables.posts.find((post) => post.id === POST_2_ID)?.status).toBe('draft');
    });
    it('enforces full target, media, and TikTok creator validation on submitWorkspacePost', async () => {
      spyOn(cryptoModule, 'decryptToken').mockResolvedValue('tok');
      spyOn(tiktokCreatorModule, 'fetchTikTokCreatorInfo').mockResolvedValue({
        creatorNickname: 'creator',
        privacyLevelOptions: ['PUBLIC_TO_EVERYONE'],
        commentDisabled: false,
        duetDisabled: false,
        stitchDisabled: false,
        maxVideoPostDurationSec: 60,
      });

      const db = createInMemoryDb({
        social_accounts: [
          { id: YT_ACC_ID, workspace_id: WS_ID, platform: 'youtube', status: 'connected' },
          { id: TT_ACC_ID, workspace_id: WS_ID, platform: 'tiktok', status: 'connected', encrypted_access_token: 'enc' },
        ],
        media_assets: [
          {
            id: MEDIA_1_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            object_key: 'uploads/1/clip.mp4',
            content_type: 'video/mp4',
            size_bytes: 1024,
            status: 'attached',
            attached_post_id: POST_2_ID,
          },
        ],
        posts: [
          {
            id: POST_1_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            caption: 'No targets yet',
            media_asset_ids: [],
            scheduled_at: null,
            status: 'draft',
            platform_options: {},
          },
          {
            id: POST_2_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            caption: 'TikTok draft',
            media_asset_ids: [MEDIA_1_ID],
            scheduled_at: null,
            status: 'draft',
            platform_options: {
              tiktok: { privacyLevel: 'SELF_ONLY', musicConsent: true },
            },
          },
        ],
        post_targets: [
          {
            id: '55555555-5555-4555-8555-555555555551',
            post_id: POST_2_ID,
            workspace_id: WS_ID,
            social_account_id: TT_ACC_ID,
            platform: 'tiktok',
            platform_options: { privacyLevel: 'SELF_ONLY', musicConsent: true },
          },
        ],
      });

      // 0 targets -> 400
      const noTargets = await submitWorkspacePost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: MEMBER_A_ID,
        role: 'member',
      });
      expect(noTargets.ok).toBe(false);
      if (!noTargets.ok) expect(noTargets.status).toBe(400);

      // TikTok privacy disallowed by creator info -> 400
      const badTikTok = await submitWorkspacePost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        postId: POST_2_ID,
        userId: MEMBER_A_ID,
        role: 'member',
      });
      expect(badTikTok.ok).toBe(false);
      if (!badTikTok.ok) {
        expect(badTikTok.status).toBe(400);
        expect(badTikTok.message).toBe(MESSAGES_ID.TIKTOK_PRIVACY_REQUIRED);
      }
    });

    it('rejects past scheduledAt on approveWorkspacePost with 400 unless publishNow: true, and schedules valid future date', async () => {
      const past = new Date(Date.now() - 10 * 60_000).toISOString();
      const future = new Date(Date.now() + 2 * 3600_000).toISOString();
      const db = createInMemoryDb({
        social_accounts: [
          { id: FB_ACC_ID, workspace_id: WS_ID, platform: 'facebook', status: 'connected' },
        ],
        posts: [
          {
            id: POST_1_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            caption: 'Stale scheduled post',
            media_asset_ids: [],
            scheduled_at: past,
            status: 'pending_approval',
            platform_options: {},
          },
          {
            id: POST_2_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            caption: 'Publish now post',
            media_asset_ids: [],
            scheduled_at: null,
            status: 'pending_approval',
            platform_options: {},
          },
        ],
        post_targets: [
          {
            id: '55555555-5555-4555-8555-555555555551',
            post_id: POST_1_ID,
            workspace_id: WS_ID,
            social_account_id: FB_ACC_ID,
            platform: 'facebook',
            platform_options: {},
          },
          {
            id: '55555555-5555-4555-8555-555555555552',
            post_id: POST_2_ID,
            workspace_id: WS_ID,
            social_account_id: FB_ACC_ID,
            platform: 'facebook',
            platform_options: {},
          },
        ],
      });

      // Stale existing scheduled_at without publishNow -> 400
      const staleExisting = await approveWorkspacePost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: OWNER_ID,
        role: 'owner',
        input: {},
      });
      expect(staleExisting.ok).toBe(false);
      if (!staleExisting.ok) {
        expect(staleExisting.status).toBe(400);
        expect(staleExisting.message).toBe(MESSAGES_ID.INVALID_SCHEDULED_AT);
      }

      // Past scheduledAt in request -> 400
      const staleInput = await approveWorkspacePost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        postId: POST_2_ID,
        userId: OWNER_ID,
        role: 'owner',
        input: { scheduledAt: past },
      });
      expect(staleInput.ok).toBe(false);
      if (!staleInput.ok) {
        expect(staleInput.status).toBe(400);
        expect(staleInput.message).toBe(MESSAGES_ID.INVALID_SCHEDULED_AT);
      }

      // Missing scheduledAt and publishNow false -> 400
      const missingDate = await approveWorkspacePost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        postId: POST_2_ID,
        userId: OWNER_ID,
        role: 'owner',
        input: {},
      });
      expect(missingDate.ok).toBe(false);
      if (!missingDate.ok) {
        expect(missingDate.status).toBe(400);
        expect(missingDate.message).toBe(MESSAGES_ID.INVALID_SCHEDULED_AT);
      }

      // Valid future scheduledAt -> scheduled
      const validFuture = await approveWorkspacePost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: OWNER_ID,
        role: 'owner',
        input: { scheduledAt: future },
      });
      expect(validFuture.ok).toBe(true);
      if (validFuture.ok) {
        expect(validFuture.post.status).toBe('scheduled');
        expect(validFuture.post.scheduled_at).toBe(future);
        expect(validFuture.post.reviewed_by).toBe(OWNER_ID);
        expect(validFuture.post.reviewed_at).toBeTruthy();
        expect(validFuture.dispatch).toBe('scheduled');
      }

      // publishNow: true -> immediate publish dispatch
      const waitUntil = mock((_p: Promise<unknown>) => {});
      const publishNowRes = await approveWorkspacePost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        postId: POST_2_ID,
        userId: ADMIN_ID,
        role: 'admin',
        input: { publishNow: true },
        getExecutionCtx: () => ({ waitUntil }),
      });
      expect(publishNowRes.ok).toBe(true);
      if (publishNowRes.ok) {
        expect(publishNowRes.post.status).toBe('scheduled');
        expect(publishNowRes.post.scheduled_at).toBeTruthy();
        expect(publishNowRes.dispatch).toBe('immediate');
      }
      expect(waitUntil).toHaveBeenCalledTimes(1);
    });

    it('rejectWorkspacePost moves pending_approval back to draft with reviewer metadata and reason', async () => {
      const db = createInMemoryDb({
        posts: [
          {
            id: POST_1_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            caption: 'Needs review',
            media_asset_ids: [],
            scheduled_at: null,
            status: 'pending_approval',
            platform_options: {},
          },
        ],
      });

      // rejectWorkspacePost moves pending_approval back to draft with reviewer metadata and reason
      const res = await rejectWorkspacePost({
        db,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: ADMIN_ID,
        role: 'admin',
        input: { reason: 'Add CTA link' },
      });

      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.post.status).toBe('draft');
      expect(res.post.reviewed_by).toBe(ADMIN_ID);
      expect(res.post.reviewed_at).toBeTruthy();
      expect(res.post.rejection_reason).toBe('Add CTA link');
    });

    it('re-validates account connection and Tigris upload at approveWorkspacePost time and rejects invalid states', async () => {
      const future = new Date(Date.now() + 3600_000).toISOString();
      const db = createInMemoryDb({
        social_accounts: [
          { id: FB_ACC_ID, workspace_id: WS_ID, platform: 'facebook', status: 'expired' },
        ],
        media_assets: [
          {
            id: MEDIA_1_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            object_key: 'uploads/1/pic.jpg',
            content_type: 'image/jpeg',
            size_bytes: 1024,
            status: 'attached',
            attached_post_id: POST_1_ID,
          },
        ],
        posts: [
          {
            id: POST_1_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            caption: 'Pending post',
            media_asset_ids: [MEDIA_1_ID],
            scheduled_at: future,
            status: 'pending_approval',
            platform_options: {},
          },
          {
            id: POST_2_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            caption: 'Still a draft',
            media_asset_ids: [],
            scheduled_at: future,
            status: 'draft',
            platform_options: {},
          },
        ],
        post_targets: [
          {
            id: '55555555-5555-4555-8555-555555555551',
            post_id: POST_1_ID,
            workspace_id: WS_ID,
            social_account_id: FB_ACC_ID,
            platform: 'facebook',
            platform_options: {},
          },
        ],
      });

      // Approving a draft directly returns 409 INVALID_STATE
      const wrongState = await approveWorkspacePost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        postId: POST_2_ID,
        userId: OWNER_ID,
        role: 'owner',
        input: {},
      });
      expect(wrongState.ok).toBe(false);
      if (!wrongState.ok) expect(wrongState.status).toBe(409);

      // Disconnected/expired account fails re-validation on approve
      const expiredAcc = await approveWorkspacePost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: OWNER_ID,
        role: 'owner',
        input: {},
      });
      expect(expiredAcc.ok).toBe(false);
      if (!expiredAcc.ok) expect(expiredAcc.status).toBe(400);

      // Reconnect account, but Tigris object is missing -> 400 MEDIA_UPLOAD_INCOMPLETE
      db.tables.social_accounts[0]!.status = 'connected';
      spyOn(tigrisModule, 'headTigrisObject').mockResolvedValueOnce(false);
      const missingMedia = await approveWorkspacePost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: OWNER_ID,
        role: 'owner',
        input: {},
      });
      expect(missingMedia.ok).toBe(false);
      if (!missingMedia.ok) {
        expect(missingMedia.status).toBe(400);
        expect(missingMedia.message).toBe(MESSAGES_ID.MEDIA_UPLOAD_INCOMPLETE);
      }
    });

    it('syncs draft platform_options to newly attached targets, swaps media safely, and allows admin removing target on pending_approval', async () => {
      const db = createInMemoryDb({
        social_accounts: [
          { id: IG_ACC_ID, workspace_id: WS_ID, platform: 'instagram', status: 'connected' },
          { id: FB_ACC_ID, workspace_id: WS_ID, platform: 'facebook', status: 'connected' },
        ],
        media_assets: [
          {
            id: MEDIA_1_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            object_key: 'uploads/1/old.mp4',
            content_type: 'video/mp4',
            size_bytes: 1024,
            status: 'attached',
            attached_post_id: POST_1_ID,
          },
          {
            id: MEDIA_2_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            object_key: 'uploads/1/new.mp4',
            content_type: 'video/mp4',
            size_bytes: 2048,
            status: 'pending',
            attached_post_id: null,
          },
        ],
        posts: [
          {
            id: POST_1_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            caption: 'Instagram draft',
            media_asset_ids: [MEDIA_1_ID],
            scheduled_at: null,
            status: 'draft',
            platform_options: {
              instagram: { mode: 'reel', altText: 'Saved alt text' },
            },
          },
        ],
        post_targets: [],
      });

      // Add targets & swap media on draft
      const editDraft = await updateWorkspacePost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: MEMBER_A_ID,
        role: 'member',
        input: {
          targetAccountIds: [IG_ACC_ID, FB_ACC_ID],
          mediaAssetIds: [MEDIA_2_ID],
        },
      });
      expect(editDraft.ok).toBe(true);
      expect(db.tables.media_assets.find((m) => m.id === MEDIA_1_ID)?.status).toBe('pending');
      expect(db.tables.media_assets.find((m) => m.id === MEDIA_2_ID)?.status).toBe('attached');
      const igTarget = db.tables.post_targets.find((t) => t.social_account_id === IG_ACC_ID);
      expect(igTarget?.platform_options).toEqual({
        mode: 'reel',
        altText: 'Saved alt text',
      });

      // Submit for approval
      const sub = await submitWorkspacePost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: MEMBER_A_ID,
        role: 'member',
      });
      expect(sub.ok).toBe(true);

      // Admin edits pending_approval to drop Instagram target despite posts.platform_options having instagram
      const adminDropIg = await updateWorkspacePost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: ADMIN_ID,
        role: 'admin',
        input: { targetAccountIds: [FB_ACC_ID] },
      });
      expect(adminDropIg.ok).toBe(true);
      expect(db.tables.post_targets.map((t) => t.social_account_id)).toEqual([FB_ACC_ID]);
    });
  });

  describe('deleteOrCancelWorkspacePost and media cleanup', () => {
    it('hard-deletes draft/pending_approval, reverts unreferenced media to pending, and preserves media referenced by other posts', async () => {
      const db = createInMemoryDb({
        media_assets: [
          {
            id: MEDIA_1_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            object_key: 'uploads/1/unreferenced.jpg',
            content_type: 'image/jpeg',
            size_bytes: 1000,
            status: 'attached',
            attached_post_id: POST_1_ID,
          },
          {
            id: MEDIA_2_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            object_key: 'uploads/1/shared.jpg',
            content_type: 'image/jpeg',
            size_bytes: 1000,
            status: 'attached',
            attached_post_id: POST_2_ID,
          },
        ],
        posts: [
          {
            id: POST_1_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            caption: 'Draft to delete',
            media_asset_ids: [MEDIA_1_ID, MEDIA_2_ID],
            scheduled_at: null,
            status: 'pending_approval',
            platform_options: {},
          },
          {
            id: POST_2_ID,
            workspace_id: WS_ID,
            user_id: OWNER_ID,
            caption: 'Scheduled post sharing MEDIA_2',
            media_asset_ids: [MEDIA_2_ID],
            scheduled_at: '2026-12-20T10:00:00.000Z',
            status: 'scheduled',
            platform_options: {},
          },
        ],
        post_targets: [
          {
            id: '55555555-5555-4555-8555-555555555551',
            post_id: POST_1_ID,
            workspace_id: WS_ID,
            social_account_id: FB_ACC_ID,
            platform: 'facebook',
            status: 'pending',
          },
        ],
      });

      const res = await deleteOrCancelWorkspacePost({
        db,
        adminDb: db,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: MEMBER_A_ID,
        role: 'member',
      });

      expect(res.ok).toBe(true);
      if (res.ok) expect(res.action).toBe('deleted');
      expect(db.tables.posts.map((p) => p.id)).toEqual([POST_2_ID]);
      expect(db.tables.post_targets).toHaveLength(0);

      const m1 = db.tables.media_assets.find((m) => m.id === MEDIA_1_ID);
      const m2 = db.tables.media_assets.find((m) => m.id === MEDIA_2_ID);
      expect(m1?.status).toBe('pending');
      expect(m1?.attached_post_id).toBeNull();
      expect(m2?.status).toBe('attached');
      expect(tigrisModule.deleteTigrisObject).not.toHaveBeenCalled();

      // cancelWorkspacePost alias cancels scheduled post for owner/admin
      const cancelRes = await cancelWorkspacePost({
        db,
        adminDb: db,
        workspaceId: WS_ID,
        postId: POST_2_ID,
        userId: OWNER_ID,
        role: 'owner',
      });
      expect(cancelRes.ok).toBe(true);
      if (cancelRes.ok) expect(cancelRes.action).toBe('cancelled');
      expect(db.tables.posts[0]?.status).toBe('cancelled');
    });
  });

  describe('listWorkspacePosts pagination with draft and pending_approval', () => {
    it('accepts all POST_STATUSES and paginates scheduled_at = NULL drafts deterministically without dropping or duplicating rows', async () => {
      const db = createInMemoryDb({
        posts: [
          {
            id: POST_1_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            caption: 'Draft 1',
            media_asset_ids: [],
            scheduled_at: null,
            status: 'draft',
            created_at: '2026-12-07T08:00:00.000Z',
            updated_at: '2026-12-07T10:00:00.000Z',
          },
          {
            id: POST_2_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            caption: 'Pending 2',
            media_asset_ids: [],
            scheduled_at: null,
            status: 'pending_approval',
            created_at: '2026-12-07T08:00:00.000Z',
            updated_at: '2026-12-07T09:00:00.000Z',
          },
          {
            id: POST_3_ID,
            workspace_id: WS_ID,
            user_id: OWNER_ID,
            caption: 'Scheduled 3',
            media_asset_ids: [],
            scheduled_at: '2026-12-20T10:00:00.000Z',
            status: 'scheduled',
            created_at: '2026-12-07T07:00:00.000Z',
            updated_at: '2026-12-07T07:00:00.000Z',
          },
        ],
      });

      // All 8 statuses accepted
      const allStatuses = await listWorkspacePosts({
        db,
        workspaceId: WS_ID,
        status: POST_STATUSES.join(','),
      });
      expect(allStatuses.ok).toBe(true);
      if (allStatuses.ok) expect(allStatuses.items).toHaveLength(3);

      // Paginate draft + pending_approval where scheduled_at is NULL
      const page1 = await listWorkspacePosts({
        db,
        workspaceId: WS_ID,
        status: 'draft,pending_approval',
        limit: 1,
      });
      expect(page1.ok).toBe(true);
      if (!page1.ok) return;
      expect(page1.items.map((p) => p.id)).toEqual([POST_1_ID]);
      expect(page1.nextCursor).toBeTruthy();

      const page2 = await listWorkspacePosts({
        db,
        workspaceId: WS_ID,
        status: 'draft,pending_approval',
        limit: 1,
        cursor: page1.nextCursor,
      });
      expect(page2.ok).toBe(true);
      if (!page2.ok) return;
      expect(page2.items.map((p) => p.id)).toEqual([POST_2_ID]);
      expect(page2.nextCursor).toBeNull();

      // Paginate mixed scheduled + null-scheduled drafts without status filter
      const mixed1 = await listWorkspacePosts({ db, workspaceId: WS_ID, limit: 1 });
      expect(mixed1.ok).toBe(true);
      if (!mixed1.ok) return;
      expect(mixed1.items.map((p) => p.id)).toEqual([POST_3_ID]);
      expect(mixed1.nextCursor).toBeTruthy();

      const mixed2 = await listWorkspacePosts({ db, workspaceId: WS_ID, limit: 1, cursor: mixed1.nextCursor });
      expect(mixed2.ok).toBe(true);
      if (!mixed2.ok) return;
      expect(mixed2.items.map((p) => p.id)).toEqual([POST_1_ID]);
      expect(mixed2.nextCursor).toBeTruthy();

      const mixed3 = await listWorkspacePosts({ db, workspaceId: WS_ID, limit: 1, cursor: mixed2.nextCursor });
      expect(mixed3.ok).toBe(true);
      if (!mixed3.ok) return;
      expect(mixed3.items.map((p) => p.id)).toEqual([POST_2_ID]);
      expect(mixed3.nextCursor).toBeNull();
    });

    it('paginates mixed posts with tied scheduled_at timestamps without dropping rows', async () => {
      const TIED_SCHED = '2026-12-20T10:00:00.000Z';
      const TIED_UPDATED = '2026-12-07T11:00:00.000Z';
      const POST_4_ID = '44444444-4444-4444-8444-444444444444';

      const db = createInMemoryDb({
        posts: [
          {
            id: POST_1_ID,
            workspace_id: WS_ID,
            user_id: OWNER_ID,
            caption: 'Tied 1 (newest updated_at, lowest id)',
            media_asset_ids: [],
            scheduled_at: TIED_SCHED,
            status: 'scheduled',
            created_at: '2026-12-07T08:00:00.000Z',
            updated_at: '2026-12-07T12:00:00.000Z',
          },
          {
            id: POST_3_ID,
            workspace_id: WS_ID,
            user_id: OWNER_ID,
            caption: 'Tied 2 (middle updated_at, highest id)',
            media_asset_ids: [],
            scheduled_at: TIED_SCHED,
            status: 'scheduled',
            created_at: '2026-12-07T08:00:00.000Z',
            updated_at: TIED_UPDATED,
          },
          {
            id: POST_2_ID,
            workspace_id: WS_ID,
            user_id: OWNER_ID,
            caption: 'Tied 3 (same updated_at as Tied 2, lower id)',
            media_asset_ids: [],
            scheduled_at: TIED_SCHED,
            status: 'scheduled',
            created_at: '2026-12-07T08:00:00.000Z',
            updated_at: TIED_UPDATED,
          },
          {
            id: POST_4_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            caption: 'Null scheduled_at draft',
            media_asset_ids: [],
            scheduled_at: null,
            status: 'draft',
            created_at: '2026-12-07T07:00:00.000Z',
            updated_at: '2026-12-07T09:00:00.000Z',
          },
        ],
      });

      const collected: string[] = [];
      let cursor: string | null = null;
      for (let i = 0; i < 6; i++) {
        const page = await listWorkspacePosts({ db, workspaceId: WS_ID, limit: 1, cursor });
        expect(page.ok).toBe(true);
        if (!page.ok) return;
        collected.push(...page.items.map((p) => p.id));
        if (!page.nextCursor) break;
        cursor = page.nextCursor;
      }

      expect(collected).toEqual([POST_1_ID, POST_3_ID, POST_2_ID, POST_4_ID]);
    });
  });

  describe('TOCTOU race protection', () => {
    it('returns 409 and rolls back media changes when updateWorkspacePost hits a concurrent status change', async () => {
      const db = createInMemoryDb({
        media_assets: [
          {
            id: MEDIA_1_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            object_key: 'uploads/1/old.jpg',
            content_type: 'image/jpeg',
            size_bytes: 1024,
            status: 'attached',
            attached_post_id: POST_1_ID,
          },
          {
            id: MEDIA_2_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            object_key: 'uploads/1/new.jpg',
            content_type: 'image/jpeg',
            size_bytes: 2048,
            status: 'pending',
            attached_post_id: null,
          },
        ],
        posts: [
          {
            id: POST_1_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            caption: 'Draft before race',
            media_asset_ids: [MEDIA_1_ID],
            scheduled_at: null,
            status: 'draft',
            platform_options: {},
          },
        ],
      });

      const racingDb = {
        from(table: string) {
          const q = db.from(table);
          if (table !== 'posts') return q;
          const origUpdate = q.update;
          q.update = (val: any) => {
            // Simulate concurrent transition to pending_approval right before update applies
            db.tables.posts[0]!.status = 'pending_approval';
            return origUpdate(val);
          };
          return q;
        },
      };

      const res = await updateWorkspacePost({
        db: racingDb,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: MEMBER_A_ID,
        role: 'member',
        input: { caption: 'Updated', mediaAssetIds: [MEDIA_2_ID] },
      });

      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.status).toBe(409);
      const m1 = db.tables.media_assets.find((m) => m.id === MEDIA_1_ID);
      const m2 = db.tables.media_assets.find((m) => m.id === MEDIA_2_ID);
      expect(m1?.status).toBe('attached');
      expect(m1?.attached_post_id).toBe(POST_1_ID);
      expect(m2?.status).toBe('pending');
      expect(m2?.attached_post_id).toBeNull();
    });

    it('returns 409 when deleteOrCancelWorkspacePost hits a concurrent status change on delete or cancel', async () => {
      const db = createInMemoryDb({
        media_assets: [
          {
            id: MEDIA_1_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            object_key: 'uploads/1/a.jpg',
            content_type: 'image/jpeg',
            size_bytes: 1024,
            status: 'attached',
            attached_post_id: POST_1_ID,
          },
        ],
        posts: [
          {
            id: POST_1_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            caption: 'Draft race',
            media_asset_ids: [MEDIA_1_ID],
            scheduled_at: null,
            status: 'draft',
            platform_options: {},
          },
          {
            id: POST_2_ID,
            workspace_id: WS_ID,
            user_id: OWNER_ID,
            caption: 'Scheduled race',
            media_asset_ids: [],
            scheduled_at: '2026-12-20T10:00:00.000Z',
            status: 'scheduled',
            platform_options: {},
          },
        ],
        post_targets: [
          {
            id: '55555555-5555-4555-8555-555555555552',
            post_id: POST_2_ID,
            workspace_id: WS_ID,
            social_account_id: FB_ACC_ID,
            platform: 'facebook',
            status: 'pending',
          },
        ],
      });

      const racingDeleteDb = {
        from(table: string) {
          const q = db.from(table);
          if (table !== 'posts') return q;
          const origDelete = q.delete;
          q.delete = () => {
            db.tables.posts[0]!.status = 'scheduled';
            return origDelete();
          };
          return q;
        },
      };

      const delRace = await deleteOrCancelWorkspacePost({
        db: racingDeleteDb,
        adminDb: db,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: MEMBER_A_ID,
        role: 'member',
      });
      expect(delRace.ok).toBe(false);
      if (!delRace.ok) expect(delRace.status).toBe(409);
      expect(db.tables.posts.some((p) => p.id === POST_1_ID)).toBe(true);
      expect(db.tables.media_assets[0]?.status).toBe('attached');

      const racingCancelDb = {
        from(table: string) {
          const q = db.from(table);
          if (table !== 'posts') return q;
          const origUpdate = q.update;
          q.update = (val: any) => {
            db.tables.posts[1]!.status = 'processing';
            return origUpdate(val);
          };
          return q;
        },
      };

      const cancelRace = await deleteOrCancelWorkspacePost({
        db: racingCancelDb,
        adminDb: db,
        workspaceId: WS_ID,
        postId: POST_2_ID,
        userId: OWNER_ID,
        role: 'owner',
      });
      expect(cancelRace.ok).toBe(false);
      if (!cancelRace.ok) expect(cancelRace.status).toBe(409);
      expect(db.tables.post_targets[0]?.status).toBe('pending');
    });

    it('rejects scheduled target-count changes so publication reservations cannot be bypassed', async () => {
      const db = createInMemoryDb({
        posts: [
          {
            id: POST_1_ID,
            workspace_id: WS_ID,
            user_id: OWNER_ID,
            caption: 'Scheduled post',
            media_asset_ids: [],
            scheduled_at: '2026-12-20T10:00:00.000Z',
            status: 'scheduled',
            platform_options: {},
          },
        ],
        post_targets: [
          {
            id: '55555555-5555-4555-8555-555555555551',
            post_id: POST_1_ID,
            workspace_id: WS_ID,
            social_account_id: FB_ACC_ID,
            platform: 'facebook',
            platform_options: {},
          },
        ],
      });

      const res = await updateWorkspacePost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: OWNER_ID,
        role: 'owner',
        input: { targetAccountIds: [FB_ACC_ID, YT_ACC_ID] },
      });

      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.status).toBe(409);
      expect(db.tables.post_targets).toHaveLength(1);
    });

    it('validates mediaMetadataList on metadata-only edits of scheduled posts when mediaAssetIds and targetAccountIds are omitted', async () => {
      const db = createInMemoryDb({
        media_assets: [
          {
            id: MEDIA_1_ID,
            workspace_id: WS_ID,
            user_id: OWNER_ID,
            object_key: 'uploads/1/photo.jpg',
            content_type: 'image/jpeg',
            size_bytes: 1024,
            status: 'attached',
            attached_post_id: POST_1_ID,
          },
        ],
        posts: [
          {
            id: POST_1_ID,
            workspace_id: WS_ID,
            user_id: OWNER_ID,
            caption: 'IG post',
            media_asset_ids: [MEDIA_1_ID],
            scheduled_at: '2026-12-20T10:00:00.000Z',
            status: 'scheduled',
            platform_options: {},
          },
        ],
        post_targets: [
          {
            id: '55555555-5555-4555-8555-555555555551',
            post_id: POST_1_ID,
            workspace_id: WS_ID,
            social_account_id: FB_ACC_ID,
            platform: 'instagram',
            platform_options: {},
          },
        ],
      });

      const res = await updateWorkspacePost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: OWNER_ID,
        role: 'owner',
        input: {
          mediaMetadataList: [{ width: 1000, height: 2000 }],
        },
      });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.status).toBe(400);
        expect(res.message).toBe(MESSAGES_ID.INSTAGRAM_ASPECT_RATIO_INVALID);
      }
    });

    it('replaces platform options per platform on PATCH so cleared optional fields are removed', async () => {
      const db = createInMemoryDb({
        posts: [
          {
            id: POST_1_ID,
            workspace_id: WS_ID,
            user_id: MEMBER_A_ID,
            caption: 'Draft with options',
            media_asset_ids: [],
            scheduled_at: null,
            status: 'draft',
            platform_options: {
              threads: {
                replyControl: 'everyone',
                topicTag: 'tech',
                altText: 'old alt',
                captionOverride: 'old override',
              },
              instagram: {
                altText: 'ig alt',
                captionOverride: 'ig override',
              },
              youtube: {
                title: 'YT Title',
                description: 'Desc',
                privacyStatus: 'private',
                selfDeclaredMadeForKids: false,
                tags: ['a', 'b'],
              },
            },
          },
        ],
        post_targets: [
          {
            id: '55555555-5555-4555-8555-555555555551',
            post_id: POST_1_ID,
            workspace_id: WS_ID,
            social_account_id: FB_ACC_ID,
            platform: 'threads',
            platform_options: {
              replyControl: 'everyone',
              topicTag: 'tech',
              altText: 'old alt',
              captionOverride: 'old override',
            },
          },
          {
            id: '55555555-5555-4555-8555-555555555552',
            post_id: POST_1_ID,
            workspace_id: WS_ID,
            social_account_id: YT_ACC_ID,
            platform: 'youtube',
            platform_options: {
              title: 'YT Title',
              description: 'Desc',
              privacyStatus: 'private',
              selfDeclaredMadeForKids: false,
              tags: ['a', 'b'],
            },
          },
        ],
      });

      const res = await updateWorkspacePost({
        db,
        adminDb: db,
        env: TEST_ENV,
        workspaceId: WS_ID,
        postId: POST_1_ID,
        userId: MEMBER_A_ID,
        role: 'member',
        input: {
          platformOptions: {
            threads: { replyControl: 'everyone' },
            instagram: {},
            youtube: {
              title: 'YT Title',
              description: 'Desc',
              privacyStatus: 'private',
              selfDeclaredMadeForKids: false,
            },
          },
        },
      });
      expect(res.ok).toBe(true);
      const post = db.tables.posts[0]!;
      expect(post.platform_options.threads).toEqual({ replyControl: 'everyone' });
      expect(post.platform_options.instagram).toEqual({ mode: 'feed' });
      expect(post.platform_options.youtube).toEqual({
        title: 'YT Title',
        description: 'Desc',
        privacyStatus: 'private',
        selfDeclaredMadeForKids: false,
      });

      const threadsTarget = db.tables.post_targets.find((t) => t.platform === 'threads')!;
      expect(threadsTarget.platform_options).toEqual({ replyControl: 'everyone' });
      const ytTarget = db.tables.post_targets.find((t) => t.platform === 'youtube')!;
      expect(ytTarget.platform_options).toEqual({
        title: 'YT Title',
        description: 'Desc',
        privacyStatus: 'private',
        selfDeclaredMadeForKids: false,
      });
    });
  });
});
