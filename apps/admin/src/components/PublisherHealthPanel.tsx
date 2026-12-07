import useSWR from 'swr';
import { api } from '../lib/api';
import { fmt, PLATFORM_LABELS, statusTone } from '../lib/format';

type PublisherHealth = {
  pending_due_targets: number;
  stale_processing_targets: number;
  failed_targets: number;
  published_24h: number;
  failed_24h: number;
  failed_by_platform: Record<string, number>;
};

type PublisherStatusResponse = {
  lastPublishLog: {
    id: string;
    created_at: string;
    status: string;
    platform: string;
    post_id: string;
    post_target_id: string;
    attempt: number;
    error_message: string | null;
  } | null;
  health?: PublisherHealth;
  failedTargets: number;
  pendingDueTargets: number;
  checkedAt: string;
};

export function PublisherHealthPanel() {
  const { data, error, isLoading, isValidating, mutate } = useSWR(
    '/v1/admin/publisher-status',
    (p: string) => api<PublisherStatusResponse>(p),
    { refreshInterval: 30_000 },
  );

  const health = data?.health;
  const failedByPlatform = Object.entries(health?.failed_by_platform ?? {}).filter(([, count]) => count > 0);

  return (
    <section class="panel" style="margin-bottom:16px" aria-label="Kesehatan publisher">
      <div class="panel-header">
        <div>
          <h2>Kesehatan Publisher</h2>
          <p class="small">
            Terakhir publish: {data?.lastPublishLog ? fmt(data.lastPublishLog.created_at) : '-'}
            {data?.lastPublishLog ? ` (${(PLATFORM_LABELS as Record<string, string>)[data.lastPublishLog.platform] || data.lastPublishLog.platform} · ${data.lastPublishLog.status})` : ''}
          </p>
        </div>
        <div class="panel-actions">
          <button
            class="btn sm ghost"
            type="button"
            disabled={isValidating}
            aria-busy={isValidating}
            onClick={() => void mutate()}
          >
            {isValidating ? 'Memuat...' : 'Muat ulang'}
          </button>
        </div>
      </div>

      {error && (
        <div class="state-error" role="alert">
          <div>
            <strong>Gagal memuat status publisher</strong>
            <p>{(error as any)?.message || 'Terjadi masalah saat memeriksa antrian publisher.'}</p>
          </div>
          <button class="btn" type="button" onClick={() => void mutate()}>Coba lagi</button>
        </div>
      )}

      {isLoading && !data ? (
        <div class="state-box" role="status">Memuat status publisher...</div>
      ) : data ? (
        <div>
          <div class="stats-grid" style="margin-bottom:12px">
            <div class={`stat-card ${(health?.pending_due_targets ?? data.pendingDueTargets) > 0 ? 'tone-warn' : ''}`}>
              <div class="stat-label">Antrian jatuh tempo</div>
              <div class="stat-value">{(health?.pending_due_targets ?? data.pendingDueTargets).toLocaleString('id-ID')}</div>
            </div>
            <div class={`stat-card ${(health?.stale_processing_targets ?? 0) > 0 ? 'tone-warn' : ''}`}>
              <div class="stat-label">Proses macet (&gt;20m)</div>
              <div class="stat-value">{(health?.stale_processing_targets ?? 0).toLocaleString('id-ID')}</div>
            </div>
            <div class={`stat-card ${(health?.failed_targets ?? data.failedTargets) > 0 ? 'tone-warn' : ''}`}>
              <div class="stat-label">Target gagal aktif</div>
              <div class="stat-value">{(health?.failed_targets ?? data.failedTargets).toLocaleString('id-ID')}</div>
            </div>
            <div class="stat-card">
              <div class="stat-label">Sukses 24 jam</div>
              <div class="stat-value">{(health?.published_24h ?? 0).toLocaleString('id-ID')}</div>
            </div>
            <div class={`stat-card ${(health?.failed_24h ?? 0) > 0 ? 'tone-warn' : ''}`}>
              <div class="stat-label">Gagal 24 jam</div>
              <div class="stat-value">{(health?.failed_24h ?? 0).toLocaleString('id-ID')}</div>
            </div>
          </div>

          {failedByPlatform.length > 0 && (
            <div class="log-meta" aria-label="Target gagal per platform">
              <span class="small" style="font-weight:600">Gagal per platform:</span>
              {failedByPlatform.map(([platform, count]) => (
                <span key={platform} class={`badge ${statusTone('failed')}`}>
                  {(PLATFORM_LABELS as Record<string, string>)[platform] || platform}: {count}
                </span>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
