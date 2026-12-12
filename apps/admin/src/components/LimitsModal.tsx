import { useEffect } from 'preact/hooks';
import { PLAN_DEFINITIONS, PLAN_IDS, type PlanDefinition, type PlanId } from '@jadwaloka/shared';
import { XIcon } from './Icons';

type LimitsModalProps = {
  open: boolean;
  onClose: () => void;
  plans?: Record<PlanId, PlanDefinition>;
};

export function LimitsModal({ open, onClose, plans }: LimitsModalProps) {
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const activePlans = plans ?? PLAN_DEFINITIONS;

  return (
    <div
      class="modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="limits-modal-title">
        <div class="modal-header">
          <div>
            <h2 id="limits-modal-title">Limit Paket Langganan (aktif)</h2>
            <p class="small">
              Konfigurasi dibaca dari definisi paket saat ini. Batas internal Jadwaloka tidak menggantikan batas resmi platform.
            </p>
          </div>
          <button type="button" class="icon-btn" onClick={onClose} aria-label="Tutup dialog">
            <XIcon size={18} />
          </button>
        </div>

        <div class="table-wrap" tabIndex={0}>
          <table class="modal-table">
            <thead>
              <tr>
                <th>Paket</th>
                <th>Kursi</th>
                <th>Akun Sosial</th>
                <th>Post/Hari</th>
                <th>Analitik</th>
                <th>API Key</th>
                <th>Request API/Akun/Bulan</th>
              </tr>
            </thead>
            <tbody>
              {PLAN_IDS.map((planId) => {
                const plan = activePlans[planId];
                return (
                  <tr key={planId}>
                    <td><strong>{plan.name}</strong></td>
                    <td>{plan.maxUsers}</td>
                    <td>{plan.maxSocialAccounts}</td>
                    <td>{plan.maxPostsPerDay === null ? 'Tanpa batas' : plan.maxPostsPerDay}</td>
                    <td>{plan.analyticsEnabled ? 'Aktif' : 'Nonaktif'}</td>
                    <td>{plan.maxApiKeys}</td>
                    <td>{plan.apiRequestsPerAccountPerMonth.toLocaleString('id-ID')}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
