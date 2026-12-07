import { useEffect, useState } from 'preact/hooks';
import useSWR from 'swr';
import { type AdminUser, fmt } from '../lib/admin-helpers';
import { api } from '../lib/api';
import { ArrowUpRightIcon, SearchIcon, XIcon } from './Icons';

type UsersPanelProps = {
  onInspectUserPosts: (userId: string) => void;
};

export function UsersPanel({ onInspectUserPosts }: UsersPanelProps) {
  const [q, setQ] = useState('');
  const [qDebounced, setQDebounced] = useState('');

  useEffect(() => {
    const t = window.setTimeout(() => setQDebounced(q.trim()), 300);
    return () => window.clearTimeout(t);
  }, [q]);

  const users = useSWR(
    `/v1/admin/users?limit=50${qDebounced ? `&q=${encodeURIComponent(qDebounced)}` : ''}`,
    (p: string) => api<{ users: AdminUser[] }>(p),
  );

  const userItems = users.data?.users ?? [];

  return (
    <section class="panel" id="panel-users" role="tabpanel" aria-labelledby="tab-users">
      <div class="panel-header">
        <div>
          <h2>Pengguna</h2>
          <p class="small">Cari pengguna berdasarkan nama atau email, lalu lihat riwayat postingannya.</p>
        </div>
        <div class="panel-actions">
          <div class="search-box">
            <label class="sr-only" for="user-search">
              Cari pengguna
            </label>
            <span class="input-icon">
              <SearchIcon size={15} />
            </span>
            <input
              id="user-search"
              class="search-input"
              type="search"
              placeholder="Cari nama atau email..."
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
                }}
                aria-label="Hapus pencarian"
              >
                <XIcon size={14} />
              </button>
            )}
          </div>
        </div>
      </div>

      {users.error && (
        <div class="state-error" role="alert">
          <div>
            <strong>Gagal memuat pengguna</strong>
            <p>{users.error instanceof Error ? users.error.message : 'Coba muat ulang daftar pengguna.'}</p>
          </div>
          <button class="btn sm" type="button" onClick={() => void users.mutate()}>
            Coba lagi
          </button>
        </div>
      )}

      {users.isLoading && !users.data ? (
        <div class="state-box" role="status">
          Memuat pengguna...
        </div>
      ) : (
        <div class="table-wrap" tabIndex={0} aria-label="Tabel pengguna, dapat digeser secara horizontal">
          <table>
            <thead>
              <tr>
                <th>Nama</th>
                <th>Email</th>
                <th>Role</th>
                <th>Dibuat</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {userItems.map((u) => (
                <tr key={u.id}>
                  <td style="font-weight:600">{u.full_name || <span class="muted">(Tanpa nama)</span>}</td>
                  <td style="overflow-wrap:anywhere">{u.email || '-'}</td>
                  <td>
                    <span class={`badge ${u.role === 'admin' ? 'warn' : 'muted'}`}>
                      {u.role === 'admin' ? 'Admin' : 'User'}
                    </span>
                  </td>
                  <td style="white-space:nowrap">{fmt(u.created_at)}</td>
                  <td>
                    <button
                      type="button"
                      class="btn sm"
                      onClick={() => onInspectUserPosts(u.id)}
                    >
                      <span>Lihat post</span>
                      <ArrowUpRightIcon size={13} />
                    </button>
                  </td>
                </tr>
              ))}
              {userItems.length === 0 && (
                <tr>
                  <td colSpan={5} class="empty-cell">
                    {qDebounced ? `Tidak ada pengguna untuk pencarian "${qDebounced}".` : 'Belum ada pengguna.'}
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
