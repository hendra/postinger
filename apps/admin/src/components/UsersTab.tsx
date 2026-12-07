import { useEffect, useState } from 'preact/hooks';
import useSWR from 'swr';
import { api } from '../lib/api';
import { fmt } from '../lib/format';

type User = {
  id: string;
  email: string;
  full_name: string | null;
  role: string;
  created_at: string;
};

type UsersResponse = {
  users: User[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
};

const PAGE_LIMIT = 20;

export function UsersTab() {
  const [q, setQ] = useState('');
  const [qDebounced, setQDebounced] = useState('');
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setQDebounced(q.trim());
      setOffset(0);
    }, 300);
    return () => window.clearTimeout(t);
  }, [q]);

  const params = new URLSearchParams({
    limit: String(PAGE_LIMIT),
    offset: String(offset),
  });
  if (qDebounced) params.set('q', qDebounced);

  const users = useSWR(`/v1/admin/users?${params.toString()}`, (p: string) => api<UsersResponse>(p));

  const userItems = users.data?.users ?? [];
  const total = users.data?.total ?? 0;
  const hasMore = users.data?.hasMore ?? false;
  const hasPrev = offset > 0;

  return (
    <section class="panel" id="panel-users" role="tabpanel" aria-labelledby="tab-users">
      <div class="panel-header">
        <div>
          <h2>Pengguna</h2>
          <p class="small">Cari pengguna berdasarkan nama atau email.</p>
        </div>
        <div class="panel-actions">
          <label class="control control-inline" for="user-search">
            <span>Cari pengguna</span>
            <input
              id="user-search"
              class="search-input"
              type="search"
              placeholder="Nama atau email..."
              value={q}
              onInput={(e) => setQ((e.target as HTMLInputElement).value)}
            />
          </label>
        </div>
      </div>

      {users.error && (
        <div class="state-error" role="alert">
          <div>
            <strong>Gagal memuat pengguna</strong>
            <p>{(users.error as any)?.message || 'Coba muat ulang daftar pengguna.'}</p>
          </div>
          <button class="btn" type="button" onClick={() => void users.mutate()}>Coba lagi</button>
        </div>
      )}

      {users.isLoading && !users.data ? (
        <div class="state-box" role="status">Memuat pengguna...</div>
      ) : (
        <>
          <div class="table-wrap" tabIndex={0} aria-label="Tabel pengguna, dapat digeser secara horizontal">
            <table>
              <thead>
                <tr>
                  <th>Nama</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Dibuat</th>
                </tr>
              </thead>
              <tbody>
                {userItems.map((u) => (
                  <tr key={u.id}>
                    <td>{u.full_name || <span class="muted">(Tanpa nama)</span>}</td>
                    <td style="overflow-wrap:anywhere">{u.email || '-'}</td>
                    <td>
                      <span class={`badge ${u.role === 'admin' ? 'warn' : 'muted'}`}>
                        {u.role === 'admin' ? 'Admin' : 'User'}
                      </span>
                    </td>
                    <td>{fmt(u.created_at)}</td>
                  </tr>
                ))}
                {userItems.length === 0 && (
                  <tr>
                    <td colSpan={4} class="empty-cell">
                      {qDebounced ? `Tidak ada pengguna untuk pencarian "${qDebounced}".` : 'Belum ada pengguna.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div class="panel-header" style="margin-top:12px;margin-bottom:0">
            <span class="small muted">
              {total > 0
                ? `Menampilkan ${offset + 1}–${offset + userItems.length} dari ${total.toLocaleString('id-ID')} pengguna`
                : '0 pengguna'}
            </span>
            <div class="panel-actions">
              <button
                class="btn sm ghost"
                type="button"
                disabled={!hasPrev}
                onClick={() => setOffset(Math.max(0, offset - PAGE_LIMIT))}
              >
                Sebelumnya
              </button>
              <button
                class="btn sm ghost"
                type="button"
                disabled={!hasMore}
                onClick={() => setOffset(offset + PAGE_LIMIT)}
              >
                Berikutnya
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
