import { useEffect, useState } from 'preact/hooks';
import useSWR from 'swr';
import { PLAN_DEFINITIONS, type PlanId, type PlanStatus } from '@jadwaloka/shared';
import {
  ADMIN_PLAN_OPTIONS,
  ADMIN_PLAN_STATUS_OPTIONS,
  type AdminWorkspace,
  buildWorkspacesQuery,
  fmt,
  fromLocalDateTimeInput,
  PLAN_FILTER_OPTIONS,
  PLAN_STATUS_LABELS,
  planBadgeTone,
  shortId,
  toLocalDateTimeInput,
} from '../lib/admin-helpers';
import { api } from '../lib/api';
import { AlertTriangleIcon, RefreshIcon, SearchIcon, XIcon } from './Icons';

type WorkspacesPanelProps = {
  onFeedback: (msg: string, err: string) => void;
};

type WorkspacesResponse = {
  workspaces: AdminWorkspace[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
};

const PAGE_LIMIT = 50;

export function WorkspacesPanel({ onFeedback }: WorkspacesPanelProps) {
  const [q, setQ] = useState('');
  const [qDebounced, setQDebounced] = useState('');
  const [planFilter, setPlanFilter] = useState<string>('');
  const [offset, setOffset] = useState(0);

  const [editing, setEditing] = useState<AdminWorkspace | null>(null);
  const [editPlan, setEditPlan] = useState<PlanId>('free');
  const [editStatus, setEditStatus] = useState<PlanStatus>('active');
  const [editExpiresAt, setEditExpiresAt] = useState('');
  const [editTrialEndsAt, setEditTrialEndsAt] = useState('');
  const [saving, setSaving] = useState(false);
  const [modalErr, setModalErr] = useState('');

  useEffect(() => {
    const t = window.setTimeout(() => {
      setQDebounced(q.trim());
      setOffset(0);
    }, 300);
    return () => window.clearTimeout(t);
  }, [q]);

  useEffect(() => {
    if (!editing) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !saving) setEditing(null);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editing, saving]);

  const queryPath = buildWorkspacesQuery({
    q: qDebounced,
    plan: planFilter,
    limit: PAGE_LIMIT,
    offset,
  });

  const workspaces = useSWR(queryPath, (p: string) => api<WorkspacesResponse>(p));
  const items = workspaces.data?.workspaces ?? [];
  const total = workspaces.data?.total ?? 0;
  const hasMore = Boolean(workspaces.data?.hasMore);

  function openEditModal(ws: AdminWorkspace) {
    setModalErr('');
    setEditing(ws);
    setEditPlan(ws.plan);
    setEditStatus(ws.plan_status);
    setEditExpiresAt(toLocalDateTimeInput(ws.plan_expires_at));
    setEditTrialEndsAt(toLocalDateTimeInput(ws.trial_ends_at));
  }

  function defaultTrialEndsLocal(plan: PlanId): string {
    const trialDays = PLAN_DEFINITIONS[plan].trialDays;
    if (trialDays <= 0) return '';
    return toLocalDateTimeInput(new Date(Date.now() + trialDays * 86_400_000).toISOString());
  }

  function handlePlanSelect(nextPlan: PlanId) {
    setEditPlan(nextPlan);
    if (nextPlan === 'free') {
      setEditStatus('active');
      setEditExpiresAt('');
      setEditTrialEndsAt('');
    } else if (editStatus === 'trialing' && !editTrialEndsAt) {
      setEditTrialEndsAt(defaultTrialEndsLocal(nextPlan));
    }
  }

  function handleStatusSelect(nextStatus: PlanStatus) {
    setEditStatus(nextStatus);
    if (nextStatus === 'trialing' && editPlan !== 'free' && !editTrialEndsAt) {
      setEditTrialEndsAt(defaultTrialEndsLocal(editPlan));
    }
  }

  async function saveWorkspacePlan(e: Event) {
    e.preventDefault();
    if (!editing || saving) return;

    setModalErr('');
    onFeedback('', '');
    setSaving(true);

    try {
      const payload =
        editPlan === 'free'
          ? { plan: 'free' as const }
          : {
              plan: editPlan,
              plan_status: editStatus,
              plan_expires_at: fromLocalDateTimeInput(editExpiresAt),
              trial_ends_at: fromLocalDateTimeInput(editTrialEndsAt),
            };

      const res = await api<{ workspace: AdminWorkspace }>(
        `/v1/admin/workspaces/${editing.id}/plan`,
        {
          method: 'PATCH',
          body: JSON.stringify(payload),
        },
      );

      const updated = res.workspace;
      const planName = PLAN_DEFINITIONS[updated.effective_plan].name;
      setEditing(null);
      await workspaces.mutate();
      onFeedback(
        `Paket workspace "${updated.name}" diperbarui ke ${planName} (${PLAN_STATUS_LABELS[updated.effective_status]}).`,
        '',
      );
    } catch (err: unknown) {
      setModalErr(err instanceof Error ? err.message : 'Gagal memperbarui paket workspace.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      class="panel"
      id="panel-workspaces"
      role="tabpanel"
      aria-labelledby="tab-workspaces"
    >
      <div class="panel-header">
        <div>
          <h2>Workspace &amp; Langganan</h2>
          <p class="small">
            Cari workspace, pantau paket efektif serta masa uji coba/berlaku, dan ubah langganan workspace.
          </p>
        </div>
        <div class="panel-actions">
          <div class="search-box">
            <label class="sr-only" for="workspace-search">
              Cari workspace
            </label>
            <span class="input-icon">
              <SearchIcon size={15} />
            </span>
            <input
              id="workspace-search"
              class="search-input"
              type="search"
              placeholder="Cari nama atau slug workspace..."
              value={q}
              onInput={(e) => setQ((e.target as HTMLInputElement).value)}
            />
            {q && (
              <button
                type="button"
                class="input-action"
                onClick={() => {
                  setQ('');
                  setQDebounced('');
                  setOffset(0);
                }}
                aria-label="Hapus pencarian"
              >
                <XIcon size={14} />
              </button>
            )}
          </div>
          <button
            type="button"
            class="btn sm"
            onClick={() => void workspaces.mutate()}
            disabled={workspaces.isValidating}
          >
            <RefreshIcon size={14} className={workspaces.isValidating ? 'spin' : undefined} />
            <span>Muat ulang</span>
          </button>
        </div>
      </div>

      <div class="filter-bar">
        <div class="filter-row">
          <span class="filter-label">Paket</span>
          <div class="chip-group" role="group" aria-label="Filter paket workspace">
            {PLAN_FILTER_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                class="chip"
                aria-pressed={planFilter === opt.value}
                onClick={() => {
                  setPlanFilter(opt.value);
                  setOffset(0);
                }}
              >
                <span>{opt.label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {workspaces.error && (
        <div class="state-error" role="alert">
          <div>
            <strong>Gagal memuat workspace</strong>
            <p>
              {workspaces.error instanceof Error
                ? workspaces.error.message
                : 'Coba muat ulang daftar workspace.'}
            </p>
          </div>
          <button class="btn sm" type="button" onClick={() => void workspaces.mutate()}>
            Coba lagi
          </button>
        </div>
      )}

      {workspaces.isLoading && !workspaces.data ? (
        <div class="state-box" role="status">
          Memuat workspace...
        </div>
      ) : (
        <>
          <div
            class="table-wrap"
            tabIndex={0}
            aria-label="Tabel workspace dan langganan, dapat digeser secara horizontal"
          >
            <table>
              <thead>
                <tr>
                  <th>Workspace</th>
                  <th>Pemilik</th>
                  <th>Paket efektif</th>
                  <th>Status &amp; batas</th>
                  <th>Masa berlaku</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {items.map((ws) => {
                  const effectiveDef = PLAN_DEFINITIONS[ws.effective_plan];
                  const rawDef = PLAN_DEFINITIONS[ws.plan];
                  const tone = planBadgeTone(ws.effective_plan, ws.is_expired);

                  return (
                    <tr key={ws.id}>
                      <td>
                        <div style="font-weight:600;display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                          <span>{ws.name}</span>
                          {ws.is_personal && <span class="badge muted">Personal</span>}
                        </div>
                        <div class="small mono">
                          {ws.slug} • {shortId(ws.id)}
                        </div>
                      </td>
                      <td>
                        <div style="font-weight:600">
                          {ws.owner?.full_name || <span class="muted">(Tanpa nama)</span>}
                        </div>
                        <div class="small" style="overflow-wrap:anywhere">
                          {ws.owner?.email || shortId(ws.owner_user_id)}
                        </div>
                      </td>
                      <td>
                        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                          <span class={`badge ${tone}`}>{effectiveDef.name}</span>
                          {ws.effective_plan !== ws.plan && (
                            <span class="small muted">(tersimpan: {rawDef.name})</span>
                          )}
                        </div>
                        <div class="small" style="margin-top:4px">
                          {effectiveDef.maxUsers} seat • {effectiveDef.maxSocialAccounts} akun •{' '}
                          {effectiveDef.maxPostsPerDay === null
                            ? 'post tanpa batas'
                            : `${effectiveDef.maxPostsPerDay} post/hari`}
                        </div>
                      </td>
                      <td>
                        <span
                          class={`badge ${
                            ws.is_expired || ws.effective_status === 'expired'
                              ? 'err'
                              : ws.effective_status === 'trialing'
                                ? 'warn'
                                : 'ok'
                          }`}
                        >
                          {PLAN_STATUS_LABELS[ws.effective_status] || ws.effective_status}
                        </span>
                        {ws.plan_status !== ws.effective_status && (
                          <div class="small muted" style="margin-top:4px">
                            Status tersimpan: {PLAN_STATUS_LABELS[ws.plan_status] || ws.plan_status}
                          </div>
                        )}
                      </td>
                      <td style="white-space:nowrap">
                        {ws.trial_ends_at && (
                          <div class="small">Uji coba s/d: {fmt(ws.trial_ends_at)}</div>
                        )}
                        {ws.plan_expires_at && (
                          <div class="small">Berlaku s/d: {fmt(ws.plan_expires_at)}</div>
                        )}
                        {!ws.trial_ends_at && !ws.plan_expires_at && (
                          <span class="small muted">Tanpa batas tanggal</span>
                        )}
                        <div class="small muted">Dibuat: {fmt(ws.created_at)}</div>
                      </td>
                      <td>
                        <button
                          type="button"
                          class="btn sm"
                          onClick={() => openEditModal(ws)}
                        >
                          Ubah paket
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {items.length === 0 && (
                  <tr>
                    <td colSpan={6} class="empty-cell">
                      {qDebounced || planFilter
                        ? 'Tidak ada workspace yang cocok dengan filter aktif.'
                        : 'Belum ada workspace.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {(total > PAGE_LIMIT || offset > 0) && (
            <div class="pagination-bar">
              <span class="small">
                Menampilkan {items.length === 0 ? 0 : offset + 1}–{offset + items.length} dari{' '}
                {total} workspace
              </span>
              <div class="panel-actions">
                <button
                  type="button"
                  class="btn sm"
                  disabled={offset === 0}
                  onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_LIMIT))}
                >
                  Sebelumnya
                </button>
                <button
                  type="button"
                  class="btn sm"
                  disabled={!hasMore}
                  onClick={() => setOffset((prev) => prev + PAGE_LIMIT)}
                >
                  Berikutnya
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {editing && (
        <div
          class="modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget && !saving) setEditing(null);
          }}
        >
          <div
            class="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="workspace-plan-modal-title"
          >
            <div class="modal-header">
              <div>
                <h2 id="workspace-plan-modal-title">Ubah Paket Workspace</h2>
                <p class="small">
                  {editing.name} (<span class="mono">{editing.slug}</span>) • Pemilik:{' '}
                  {editing.owner?.email || shortId(editing.owner_user_id)}
                </p>
              </div>
              <button
                type="button"
                class="icon-btn"
                onClick={() => {
                  if (!saving) setEditing(null);
                }}
                aria-label="Tutup dialog"
              >
                <XIcon size={18} />
              </button>
            </div>

            {modalErr && (
              <div class="alert error" role="alert">
                <AlertTriangleIcon size={16} />
                <span>{modalErr}</span>
              </div>
            )}

            <form onSubmit={(e) => void saveWorkspacePlan(e)}>
              <label class="field">
                <span class="field-label">Paket</span>
                <select
                  class="select-input"
                  value={editPlan}
                  onChange={(e) =>
                    handlePlanSelect((e.target as HTMLSelectElement).value as PlanId)
                  }
                >
                  {ADMIN_PLAN_OPTIONS.map((planId) => {
                    const def = PLAN_DEFINITIONS[planId];
                    return (
                      <option key={planId} value={planId}>
                        {def.name} ({def.maxUsers} seat, {def.maxSocialAccounts} akun)
                      </option>
                    );
                  })}
                </select>
              </label>

              <label class="field">
                <span class="field-label">Status langganan</span>
                <select
                  class="select-input"
                  value={editStatus}
                  disabled={editPlan === 'free'}
                  onChange={(e) =>
                    handleStatusSelect((e.target as HTMLSelectElement).value as PlanStatus)
                  }
                >
                  {ADMIN_PLAN_STATUS_OPTIONS.map((st) => (
                    <option key={st} value={st}>
                      {PLAN_STATUS_LABELS[st]}
                    </option>
                  ))}
                </select>
              </label>

              {editPlan !== 'free' && (
                <>
                  <label class="field">
                    <span class="field-label">Berlaku hingga (opsional)</span>
                    <input
                      type="datetime-local"
                      value={editExpiresAt}
                      onInput={(e) =>
                        setEditExpiresAt((e.target as HTMLInputElement).value)
                      }
                    />
                    <span class="small muted">
                      Kosongkan jika langganan aktif tanpa tanggal kedaluwarsa otomatis.
                    </span>
                  </label>

                  {(editStatus === 'trialing' || editTrialEndsAt) && (
                    <label class="field">
                      <span class="field-label">
                        {editStatus === 'trialing' ? 'Akhir uji coba' : 'Akhir uji coba (opsional)'}
                      </span>
                      <input
                        type="datetime-local"
                        value={editTrialEndsAt}
                        onInput={(e) =>
                          setEditTrialEndsAt((e.target as HTMLInputElement).value)
                        }
                      />
                      {editStatus === 'trialing' && !editTrialEndsAt && (
                        <span class="small muted">
                          Isi tanggal akhir uji coba agar status Uji coba tetap aktif.
                        </span>
                      )}
                    </label>
                  )}
                </>
              )}

              {editPlan === 'free' && (
                <p class="small muted" style="margin:0 0 12px">
                  Memilih paket Free akan mengatur status menjadi Aktif dan menghapus tanggal uji coba/kedaluwarsa.
                </p>
              )}

              <div class="modal-actions">
                <button
                  type="button"
                  class="btn"
                  disabled={saving}
                  onClick={() => setEditing(null)}
                >
                  Batal
                </button>
                <button type="submit" class="btn primary" disabled={saving}>
                  {saving ? 'Menyimpan...' : 'Simpan perubahan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
