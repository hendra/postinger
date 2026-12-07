import { useState } from 'preact/hooks';
import useSWR from 'swr';
import { api } from '../lib/api';
import { fmt, type LogEntry, logSummary, redactSensitive } from '../lib/format';

export function LogsTab() {
  const [logType, setLogType] = useState<'publish' | 'email'>('publish');
  const logs = useSWR(`/v1/admin/logs?type=${logType}&limit=50`, (p: string) => api<{ logs: LogEntry[] }>(p));

  const logItems = logs.data?.logs ?? [];

  return (
    <section class="panel" id="panel-logs" role="tabpanel" aria-labelledby="tab-logs">
      <div class="panel-header">
        <div>
          <h2>Log</h2>
          <p class="small">Lihat log publish dan email. Data sensitif disembunyikan.</p>
        </div>
        <div class="panel-actions">
          <label class="control control-inline" for="log-type">
            <span>Jenis log</span>
            <select
              id="log-type"
              class="select-input"
              value={logType}
              onChange={(e) => setLogType((e.target as HTMLSelectElement).value as 'publish' | 'email')}
            >
              <option value="publish">Publish logs</option>
              <option value="email">Email logs</option>
            </select>
          </label>
        </div>
      </div>

      {logs.error && (
        <div class="state-error" role="alert">
          <div>
            <strong>Gagal memuat log</strong>
            <p>{(logs.error as any)?.message || 'Coba muat ulang log.'}</p>
          </div>
          <button class="btn" type="button" onClick={() => void logs.mutate()}>Coba lagi</button>
        </div>
      )}

      {logs.isLoading && !logs.data ? (
        <div class="state-box" role="status">Memuat log...</div>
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
                return (
                  <tr key={l.id}>
                    <td class="small" style="white-space:nowrap">{fmt(l.created_at as string)}</td>
                    <td class="log-detail">
                      {summary.length > 0 ? (
                        <div class="log-meta">
                          {summary.map(([k, v]) => (
                            <span key={k} class="badge muted" title={v}>
                              {k}: {v.length > 60 ? `${v.slice(0, 60)}…` : v}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <div class="small muted" style="margin-bottom:8px">Tidak ada ringkasan field.</div>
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
