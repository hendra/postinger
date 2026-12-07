import { useState } from 'preact/hooks';
import { Link } from 'wouter-preact';
import { REJECTION_REASON_MAX_LENGTH } from '@postinger/shared';
import {
  approvePost,
  deleteOrCancelPost,
  rejectPost,
  submitPost,
  withdrawPost,
} from '../lib/api';
import {
  canApprovePost,
  canCancelPost,
  canDeletePost,
  canEditPost,
  canRejectPost,
  canSubmitPost,
  canWithdrawPost,
  captionPreview,
} from '../lib/queue';
import {
  datetimeLocalToIso,
  defaultScheduledLocal,
  isoToDatetimeLocal,
  tzConfig,
} from '../lib/timezone';
import type { Post, WorkspaceRole } from '../lib/types';

export interface UsePostActionStateOptions {
  tz?: string | null;
  onSuccess: (message: string, post?: Post) => Promise<void> | void;
  onError: (message: string) => void;
}

export function usePostActionState({ tz, onSuccess, onError }: UsePostActionStateOptions) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [approveTarget, setApproveTarget] = useState<Post | null>(null);
  const [approvePublishNow, setApprovePublishNow] = useState(false);
  const [approveLocal, setApproveLocal] = useState('');
  const [approveMinLocal, setApproveMinLocal] = useState('');
  const [approveBusy, setApproveBusy] = useState(false);
  const [approveErr, setApproveErr] = useState('');

  const [rejectTarget, setRejectTarget] = useState<Post | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectBusy, setRejectBusy] = useState(false);
  const [rejectErr, setRejectErr] = useState('');

  const [removeTarget, setRemoveTarget] = useState<Post | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);

  async function handleSubmit(post: Post) {
    setBusyId(post.id);
    onError('');
    try {
      const res = await submitPost(post.id);
      await onSuccess('Postingan berhasil diajukan untuk persetujuan.', res.post);
    } catch (e: any) {
      onError(e?.message || 'Gagal mengajukan postingan untuk persetujuan.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleWithdraw(post: Post) {
    setBusyId(post.id);
    onError('');
    try {
      const res = await withdrawPost(post.id);
      await onSuccess('Pengajuan ditarik kembali ke draf.', res.post);
    } catch (e: any) {
      onError(e?.message || 'Gagal menarik kembali pengajuan.');
    } finally {
      setBusyId(null);
    }
  }

  function openApprove(post: Post) {
    const min = defaultScheduledLocal(tz);
    let initial = min;
    if (post.scheduled_at) {
      const scheduledMs = Date.parse(post.scheduled_at);
      if (Number.isFinite(scheduledMs) && scheduledMs > Date.now() + 60_000) {
        initial = isoToDatetimeLocal(post.scheduled_at, tz);
      }
    }
    setApproveMinLocal(min);
    setApproveLocal(initial);
    setApprovePublishNow(false);
    setApproveErr('');
    setApproveTarget(post);
  }

  async function confirmApprove(e?: Event) {
    e?.preventDefault();
    if (!approveTarget) return;
    setApproveErr('');
    let scheduledAt: string | undefined;
    if (!approvePublishNow) {
      if (!approveLocal) {
        setApproveErr('Pilih waktu jadwal terlebih dahulu.');
        return;
      }
      try {
        scheduledAt = datetimeLocalToIso(approveLocal, tz);
      } catch {
        setApproveErr('Format waktu jadwal tidak valid.');
        return;
      }
      if (Date.parse(scheduledAt) <= Date.now()) {
        setApproveErr('Waktu jadwal harus berada di masa mendatang.');
        return;
      }
    }

    setApproveBusy(true);
    try {
      const res = await approvePost(
        approveTarget.id,
        approvePublishNow ? { publishNow: true } : { scheduledAt }
      );
      const msg = approvePublishNow
        ? res.dispatch === 'fallback'
          ? 'Postingan disetujui. Pemrosesan langsung akan dicoba ulang secara otomatis.'
          : 'Postingan disetujui dan sedang diproses sekarang.'
        : 'Postingan disetujui dan dijadwalkan.';
      setApproveTarget(null);
      await onSuccess(msg, res.post);
    } catch (err: any) {
      setApproveErr(err?.message || 'Gagal menyetujui postingan.');
    } finally {
      setApproveBusy(false);
    }
  }

  function openReject(post: Post) {
    setRejectReason('');
    setRejectErr('');
    setRejectTarget(post);
  }

  async function confirmReject(e?: Event) {
    e?.preventDefault();
    if (!rejectTarget) return;
    const trimmed = rejectReason.trim();
    if (trimmed.length > REJECTION_REASON_MAX_LENGTH) {
      setRejectErr(`Alasan penolakan maksimal ${REJECTION_REASON_MAX_LENGTH} karakter.`);
      return;
    }
    setRejectBusy(true);
    setRejectErr('');
    try {
      const res = await rejectPost(rejectTarget.id, trimmed ? { reason: trimmed } : {});
      setRejectTarget(null);
      await onSuccess('Postingan dikembalikan ke draf.', res.post);
    } catch (err: any) {
      setRejectErr(err?.message || 'Gagal menolak postingan.');
    } finally {
      setRejectBusy(false);
    }
  }

  function openRemove(post: Post) {
    setRemoveTarget(post);
  }

  async function confirmRemove() {
    if (!removeTarget) return;
    setRemoveBusy(true);
    onError('');
    try {
      const isDraftOrPending =
        removeTarget.status === 'draft' || removeTarget.status === 'pending_approval';
      await deleteOrCancelPost(removeTarget.id);
      setRemoveTarget(null);
      await onSuccess(isDraftOrPending ? 'Postingan dihapus.' : 'Postingan dibatalkan.');
    } catch (err: any) {
      onError(err?.message || 'Gagal menghapus atau membatalkan postingan.');
      setRemoveTarget(null);
    } finally {
      setRemoveBusy(false);
    }
  }

  return {
    busyId,
    approveTarget,
    setApproveTarget,
    approvePublishNow,
    setApprovePublishNow,
    approveLocal,
    setApproveLocal,
    approveMinLocal,
    approveBusy,
    approveErr,
    rejectTarget,
    setRejectTarget,
    rejectReason,
    setRejectReason,
    rejectBusy,
    rejectErr,
    removeTarget,
    setRemoveTarget,
    removeBusy,
    handleSubmit,
    handleWithdraw,
    openApprove,
    confirmApprove,
    openReject,
    confirmReject,
    openRemove,
    confirmRemove,
  };
}

export type PostActionState = ReturnType<typeof usePostActionState>;

export function PostActionButtons({
  post,
  role,
  currentUserId,
  state,
}: {
  post: Post;
  role?: WorkspaceRole | null;
  currentUserId?: string | null;
  state: PostActionState;
}) {
  const isBusy = state.busyId === post.id;
  const allowEdit = canEditPost(post, role, currentUserId);
  const allowSubmit = canSubmitPost(post, role, currentUserId);
  const allowWithdraw = canWithdrawPost(post, role, currentUserId);
  const allowApprove = canApprovePost(post, role);
  const allowReject = canRejectPost(post, role);
  const allowDelete = canDeletePost(post, role, currentUserId);
  const allowCancel = canCancelPost(post, role ?? null);

  return (
    <>
      {allowEdit && (
        <Link href={`/composer?edit=${encodeURIComponent(post.id)}`} class="btn">
          Edit
        </Link>
      )}
      {allowSubmit && (
        <button
          class="btn primary"
          type="button"
          disabled={isBusy}
          onClick={() => void state.handleSubmit(post)}
        >
          {isBusy ? 'Mengajukan...' : 'Ajukan Persetujuan'}
        </button>
      )}
      {allowWithdraw && (
        <button
          class="btn"
          type="button"
          disabled={isBusy}
          onClick={() => void state.handleWithdraw(post)}
        >
          {isBusy ? 'Menarik...' : 'Tarik Kembali'}
        </button>
      )}
      {allowApprove && (
        <button
          class="btn primary"
          type="button"
          disabled={isBusy}
          onClick={() => state.openApprove(post)}
        >
          Setujui
        </button>
      )}
      {allowReject && (
        <button
          class="btn danger"
          type="button"
          disabled={isBusy}
          onClick={() => state.openReject(post)}
        >
          Tolak
        </button>
      )}
      {allowDelete && (
        <button
          class="btn danger"
          type="button"
          disabled={isBusy}
          onClick={() => state.openRemove(post)}
        >
          Hapus
        </button>
      )}
      {allowCancel && (
        <button
          class="btn danger"
          type="button"
          disabled={isBusy}
          onClick={() => state.openRemove(post)}
        >
          Batalkan
        </button>
      )}
    </>
  );
}

export function PostActionModals({
  state,
  tz,
}: {
  state: PostActionState;
  tz?: string | null;
}) {
  const tzLabel = tzConfig(tz).label;
  const isDraftOrPendingDelete =
    state.removeTarget?.status === 'draft' || state.removeTarget?.status === 'pending_approval';

  return (
    <>
      {state.approveTarget && (
        <div
          class="modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget && !state.approveBusy) state.setApproveTarget(null);
          }}
        >
          <form
            class="modal-card stack"
            role="dialog"
            aria-modal="true"
            aria-labelledby="approve-title"
            onSubmit={(e) => void state.confirmApprove(e)}
          >
            <div>
              <h2 id="approve-title">Setujui postingan?</h2>
              <p class="muted" style="margin-top:6px">
                "{captionPreview(state.approveTarget.caption, 80).text}"
              </p>
            </div>

            {state.approveErr && (
              <div class="alert error" role="alert">
                {state.approveErr}
              </div>
            )}

            <div class="segmented" role="group" aria-label="Mode persetujuan publikasi">
              <button
                type="button"
                aria-pressed={!state.approvePublishNow}
                class={state.approvePublishNow ? 'seg' : 'seg active'}
                onClick={() => state.setApprovePublishNow(false)}
              >
                Jadwalkan
              </button>
              <button
                type="button"
                aria-pressed={state.approvePublishNow}
                class={state.approvePublishNow ? 'seg publish active' : 'seg publish'}
                onClick={() => state.setApprovePublishNow(true)}
              >
                Terbitkan sekarang
              </button>
            </div>

            {!state.approvePublishNow ? (
              <label>
                Waktu jadwal ({tzLabel})
                <input
                  type="datetime-local"
                  value={state.approveLocal}
                  min={state.approveMinLocal}
                  onInput={(e) => state.setApproveLocal((e.target as HTMLInputElement).value)}
                />
              </label>
            ) : (
              <div class="hint-box publish-now-hint">
                <span class="small">
                  Postingan akan langsung masuk antrian dan diproses di latar belakang.
                </span>
              </div>
            )}

            <div class="modal-actions" style="margin-top:6px">
              <button
                class="btn"
                type="button"
                disabled={state.approveBusy}
                onClick={() => state.setApproveTarget(null)}
              >
                Batal
              </button>
              <button class="btn primary" type="submit" disabled={state.approveBusy}>
                {state.approveBusy
                  ? 'Menyetujui...'
                  : state.approvePublishNow
                    ? 'Setujui & Terbitkan'
                    : 'Setujui & Jadwalkan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {state.rejectTarget && (
        <div
          class="modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget && !state.rejectBusy) state.setRejectTarget(null);
          }}
        >
          <form
            class="modal-card stack"
            role="dialog"
            aria-modal="true"
            aria-labelledby="reject-title"
            onSubmit={(e) => void state.confirmReject(e)}
          >
            <div>
              <h2 id="reject-title">Kembalikan ke draf?</h2>
              <p class="muted" style="margin-top:6px">
                Postingan "{captionPreview(state.rejectTarget.caption, 80).text}" akan dikembalikan ke status draf agar pembuat bisa merevisinya.
              </p>
            </div>

            {state.rejectErr && (
              <div class="alert error" role="alert">
                {state.rejectErr}
              </div>
            )}

            <label>
              Catatan penolakan (opsional)
              <textarea
                rows={3}
                maxLength={REJECTION_REASON_MAX_LENGTH}
                value={state.rejectReason}
                placeholder="Contoh: Tolong tambahkan CTA di akhir caption..."
                onInput={(e) => state.setRejectReason((e.target as HTMLTextAreaElement).value)}
              />
            </label>
            <div class="small muted" style="margin-top:-6px;text-align:right">
              {state.rejectReason.trim().length}/{REJECTION_REASON_MAX_LENGTH}
            </div>

            <div class="modal-actions" style="margin-top:6px">
              <button
                class="btn"
                type="button"
                disabled={state.rejectBusy}
                onClick={() => state.setRejectTarget(null)}
              >
                Batal
              </button>
              <button class="btn danger" type="submit" disabled={state.rejectBusy}>
                {state.rejectBusy ? 'Mengembalikan...' : 'Tolak & Kembalikan ke Draf'}
              </button>
            </div>
          </form>
        </div>
      )}

      {state.removeTarget && (
        <div
          class="modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget && !state.removeBusy) state.setRemoveTarget(null);
          }}
        >
          <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="remove-title">
            <h2 id="remove-title">
              {isDraftOrPendingDelete ? 'Hapus postingan?' : 'Batalkan postingan?'}
            </h2>
            <p class="muted" style="margin:8px 0 0">
              {isDraftOrPendingDelete
                ? `Postingan "${captionPreview(state.removeTarget.caption, 80).text}" akan dihapus permanen. Media yang belum dipakai di postingan lain akan dikembalikan ke pustaka media.`
                : `Postingan "${captionPreview(state.removeTarget.caption, 80).text}" akan dibatalkan. Aksi ini tidak dapat diurungkan.`}
            </p>
            <div class="modal-actions">
              <button
                class="btn"
                type="button"
                disabled={state.removeBusy}
                onClick={() => state.setRemoveTarget(null)}
              >
                Kembali
              </button>
              <button
                class="btn danger"
                type="button"
                disabled={state.removeBusy}
                onClick={() => void state.confirmRemove()}
              >
                {state.removeBusy
                  ? isDraftOrPendingDelete
                    ? 'Menghapus...'
                    : 'Membatalkan...'
                  : isDraftOrPendingDelete
                    ? 'Ya, hapus'
                    : 'Ya, batalkan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
