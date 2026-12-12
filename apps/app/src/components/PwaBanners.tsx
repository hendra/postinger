import type { PwaState } from '../pwa/usePwaState';

export function PwaBanners({ state }: { state: PwaState }) {
  if (state.isOnline && !state.updateAvailable) return null;

  return (
    <div class="pwa-banner-stack" role="region" aria-label="Status aplikasi">
      {!state.isOnline ? (
        <div class="pwa-banner offline" role="status">
          <span class="pwa-dot" aria-hidden="true" />
          <span>Mode offline — perubahan &amp; publikasi butuh koneksi internet.</span>
        </div>
      ) : null}

      {state.updateAvailable ? (
        <div class="pwa-banner update" role="status">
          <span>Versi baru Jadwaloka tersedia.</span>
          <button type="button" class="btn primary pwa-update-btn" onClick={state.applyUpdate}>
            Perbarui
          </button>
        </div>
      ) : null}
    </div>
  );
}
