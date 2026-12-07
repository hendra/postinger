import { useEffect } from 'preact/hooks';
import { FREE_TIER_LIMITS } from '../lib/admin-helpers';
import { PlatformIcon, XIcon } from './Icons';

type LimitsModalProps = {
  open: boolean;
  onClose: () => void;
};

export function LimitsModal({ open, onClose }: LimitsModalProps) {
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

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
            <h2 id="limits-modal-title">Limit Paket Gratis (aktif)</h2>
            <p class="small">
              Konfigurasi dibaca dari kode/deploy saat ini. Batas internal Postinger tidak menggantikan batas resmi platform.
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
                <th>Platform</th>
                <th>Maks akun/user</th>
                <th>Batas publikasi/akun/hari</th>
                <th>Jadwal bulanan</th>
              </tr>
            </thead>
            <tbody>
              {FREE_TIER_LIMITS.map((row) => (
                <tr key={row.platform}>
                  <td>
                    <span class="target-account">
                      <PlatformIcon platform={row.platform} size={16} />
                      <span>{row.label}</span>
                    </span>
                  </td>
                  <td>{row.maxAccounts}</td>
                  <td>{row.dailyLimit}</td>
                  <td>{row.monthlySchedule}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
