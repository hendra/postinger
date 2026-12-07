import { useState } from 'preact/hooks';
import useSWR from 'swr';
import { type AdminLog, fmt, logSummary, redactSensitive, statusTone } from '../lib/admin-helpers';
import { api } from '../lib/api';
import { PlatformIcon, RefreshIcon } from './Icons';

export function LogsPanel() {
  const [logType, setLogType] = useState<'publish' | 'email'>('publish');

  const logs = useSWR(`/v1/admin/logs?type=${logType}&limit=50`, (p: string) =>
    api<{ logs: AdminLog[] }>(p),
  );

  const logItems = logs.data?.logs ?? [];

  return (
    <section class="panel" id="panel-logs" role="tabpanel" aria-labelledby="tab-logs">
      <div class="panel-header">
        <div>
          <h2>Log Sistem</h2>
          <p class="small">Lihat log publish dan email. Data sensitif otomatis disembunyikan.</p>
        </div>
        <div class="panel-actions">
          <div class="segmented" role="group" aria-label="Jenis log">
            <button
              type="button"
              class="segmented-btn"
              aria-pressed={logType === 'publish'}
              onClick={() => setLogType('publish')}
            >
              Publish logs
            </button>
            <button
              type="button"
              class="segmented-btn"
              aria-pressed={logType === 'email'}
              onClick={() => setLogType('email')}
            >
              Email logs
            </button>
          </div>
          <button
            type="button"
            class="btn sm"
            onClick={() => void logs.mutate()}
            disabled={logs.isValidating}
          >
            <RefreshIcon size={14} className={logs.isValidating ? 'spin' : undefined} />
            <span>Muat ulang</span>
          </button>
        </div>
      </div>

      {logs.error && (
        <div class="state-error" role="alert">
          <div>
            <strong>Gagal memuat log</strong>
            <p>{logs.error instanceof Error ? logs.error.message : 'Coba muat ulang log.'}</p>
          </div>
          <button class="btn sm" type="button" onClick={() => void logs.mutate()}>
            Coba lagi
          </button>
        </div>
      )}

      {logs.isLoading && !logs.data ? (
        <div class="state-box" role="status">
          Memuat log...
        </div>
      ) : (
        <div class="table-wrap" tabIndex={0} aria-label="Tabel log, dapat digeser secara horizontal">
          <table>
            <thead>
              <tr>
                <th>Waktu</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {logItems.map((l) => {
                const summary = logSummary(l);
                const safe = redactSensitive(l);
                const rawPlatform = typeof l.platform === 'string' ? l.platform : '';

                return (
                  <tr key={l.id}>
                    <td class="small" style="white-space:nowrap">
                      {fmt(l.created_at)}
                    </td>
                    <td class="log-detail">
                      {summary.length > 0 ? (
                        <div class="log-meta">
                          {summary.map(([k, v]) => {
                            const tone = k === 'Status' ? statusTone(v) : 'muted';
                            return (
                              <span key={k} class={`badge ${tone}`} title={v}>
                                {k === 'Platform' && rawPlatform ? (
                                  <PlatformIcon platform={rawPlatform} size={12} />
                                ) : null}
                                <span>
                                  {k}: {v.length > 60 ? `${v.slice(0, 60)}…` : v}
                                </span>
                              </span>
                            );
                          })}
                        </div>
                      ) : (
                        <div class="small muted" style="margin-bottom:6px">
                          Tidak ada ringkasan field.
                        </div>
                      )}
                      <details class="details-block">
                        <summary>Lihat payload aman</summary>
                        <pre class="json-preview">{JSON.stringify(safe, null, 2)}</pre>
                      </details>
                    </td>
                  </tr>
                );
              })}
              {logItems.length === 0 && (
                <tr>
                  <td colSpan={2} class="empty-cell">
                    Tidak ada log {logType === 'publish' ? 'publish' : 'email'}.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
