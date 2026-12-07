import { useState } from 'preact/hooks';
import useSWR from 'swr';
import type { PlanDefinition, PlanId } from '@postinger/shared';
import {
  ActivityIcon,
  AlertTriangleIcon,
  CheckCircleIcon,
  ClockIcon,
  FileTextIcon,
  LayersIcon,
  TerminalIcon,
  UsersIcon,
} from '../components/Icons';
import { LimitsModal } from '../components/LimitsModal';
import { LogsPanel } from '../components/LogsPanel';
import { PostsPanel } from '../components/PostsPanel';
import { Topbar } from '../components/Topbar';
import { UsersPanel } from '../components/UsersPanel';
import { WorkspacesPanel } from '../components/WorkspacesPanel';
import {
  derivePublisherHealth,
  type PublisherStatusResponse,
  type Stats,
} from '../lib/admin-helpers';
import { api } from '../lib/api';
import { supabase } from '../lib/supabase';

type AdminTab = 'posts' | 'users' | 'workspaces' | 'logs';

export function AdminDashboard() {
  const [tab, setTab] = useState<AdminTab>('posts');
  const [postStatus, setPostStatus] = useState('');
  const [postPlatform, setPostPlatform] = useState('');
  const [postUserId, setPostUserId] = useState('');
  const [limitsOpen, setLimitsOpen] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const stats = useSWR('/v1/admin/stats', (p: string) =>
    api<{ stats: Stats; limits?: { plans?: Record<PlanId, PlanDefinition> } }>(p),
  );
  const publisherStatus = useSWR(
    '/v1/admin/publisher-status',
    (p: string) => api<PublisherStatusResponse>(p),
    { refreshInterval: 30_000 },
  );

  const health = derivePublisherHealth(
    publisherStatus.data,
    publisherStatus.isLoading,
    Boolean(publisherStatus.error),
  );

  function jumpToPosts(nextStatus: string) {
    setMsg('');
    setErr('');
    setPostStatus(nextStatus);
    setTab('posts');
  }

  function inspectUserPosts(userId: string) {
    setMsg('');
    setErr('');
    setPostUserId(userId);
    setPostStatus('');
    setTab('posts');
  }

  async function logout() {
    await supabase.auth.signOut();
    window.location.href = '/signin';
  }

  const s = stats.data?.stats ?? {};
  const failedPostsCount = s.failed_posts ?? 0;
  const pendingApprovalCount = s.pending_approval_posts ?? 0;

  return (
    <div class="admin-shell">
      <a class="skip-link" href="#admin-main">
        Lewati ke konten
      </a>

      <Topbar
        health={health}
        isRefreshingHealth={publisherStatus.isValidating}
        onRefreshHealth={() => void publisherStatus.mutate()}
        onJumpFailed={() => jumpToPosts('failed_any')}
        onOpenLimits={() => setLimitsOpen(true)}
        onLogout={() => void logout()}
      />

      <main id="admin-main" class="main" tabIndex={-1}>
        <div aria-live="polite" class="sr-only">
          {msg || err || ''}
        </div>
        {msg && (
          <div class="alert ok" role="status">
            <CheckCircleIcon size={16} />
            <span>{msg}</span>
          </div>
        )}
        {err && (
          <div class="alert error" role="alert">
            <AlertTriangleIcon size={16} />
            <span>{err}</span>
          </div>
        )}

        {stats.error && (
          <div class="state-error" role="alert">
            <div>
              <strong>Gagal memuat statistik</strong>
              <p>
                {stats.error instanceof Error
                  ? stats.error.message
                  : 'Terjadi masalah saat mengambil ringkasan operasional.'}
              </p>
            </div>
            <button class="btn sm" type="button" onClick={() => void stats.mutate()}>
              Coba lagi
            </button>
          </div>
        )}

        <section aria-label="Ringkasan operasional" class="kpi-grid">
          <button
            type="button"
            class="kpi-card"
            onClick={() => {
              setMsg('');
              setErr('');
              setTab('users');
            }}
          >
            <div class="kpi-head">
              <span>Total pengguna</span>
              <span class="kpi-icon">
                <UsersIcon size={15} />
              </span>
            </div>
            {stats.isLoading && !stats.data ? (
              <div class="stat-skeleton" aria-hidden="true" />
            ) : (
              <div class="kpi-value">
                {typeof s.total_users === 'number' ? s.total_users.toLocaleString('id-ID') : '-'}
              </div>
            )}
          </button>

          <button type="button" class="kpi-card" onClick={() => jumpToPosts('draft')}>
            <div class="kpi-head">
              <span>Draf</span>
              <span class="kpi-icon">
                <FileTextIcon size={15} />
              </span>
            </div>
            {stats.isLoading && !stats.data ? (
              <div class="stat-skeleton" aria-hidden="true" />
            ) : (
              <div class="kpi-value">
                {typeof s.draft_posts === 'number' ? s.draft_posts.toLocaleString('id-ID') : '-'}
              </div>
            )}
          </button>

          <button
            type="button"
            class={`kpi-card ${pendingApprovalCount > 0 ? 'tone-warn' : ''}`}
            onClick={() => jumpToPosts('pending_approval')}
          >
            <div class="kpi-head">
              <span>Menunggu persetujuan</span>
              <span class="kpi-icon">
                <ClockIcon size={15} />
              </span>
            </div>
            {stats.isLoading && !stats.data ? (
              <div class="stat-skeleton" aria-hidden="true" />
            ) : (
              <div class="kpi-value">
                {typeof s.pending_approval_posts === 'number'
                  ? s.pending_approval_posts.toLocaleString('id-ID')
                  : '-'}
              </div>
            )}
          </button>

          <button type="button" class="kpi-card" onClick={() => jumpToPosts('scheduled')}>
            <div class="kpi-head">
              <span>Terjadwal</span>
              <span class="kpi-icon">
                <ClockIcon size={15} />
              </span>
            </div>
            {stats.isLoading && !stats.data ? (
              <div class="stat-skeleton" aria-hidden="true" />
            ) : (
              <div class="kpi-value">
                {typeof s.scheduled_posts === 'number' ? s.scheduled_posts.toLocaleString('id-ID') : '-'}
              </div>
            )}
          </button>

          <button type="button" class="kpi-card" onClick={() => jumpToPosts('published')}>
            <div class="kpi-head">
              <span>Terbit</span>
              <span class="kpi-icon">
                <CheckCircleIcon size={15} />
              </span>
            </div>
            {stats.isLoading && !stats.data ? (
              <div class="stat-skeleton" aria-hidden="true" />
            ) : (
              <div class="kpi-value">
                {typeof s.published_posts === 'number' ? s.published_posts.toLocaleString('id-ID') : '-'}
              </div>
            )}
          </button>

          <button
            type="button"
            class={`kpi-card ${failedPostsCount > 0 ? 'tone-err' : ''}`}
            onClick={() => jumpToPosts('failed_any')}
          >
            <div class="kpi-head">
              <span>Gagal / parsial</span>
              <span class="kpi-icon">
                <AlertTriangleIcon size={15} />
              </span>
            </div>
            {stats.isLoading && !stats.data ? (
              <div class="stat-skeleton" aria-hidden="true" />
            ) : (
              <div class="kpi-value">
                {typeof s.failed_posts === 'number' ? s.failed_posts.toLocaleString('id-ID') : '-'}
              </div>
            )}
          </button>

          <div class="kpi-card">
            <div class="kpi-head">
              <span>Akun sosial</span>
              <span class="kpi-icon">
                <ActivityIcon size={15} />
              </span>
            </div>
            {stats.isLoading && !stats.data ? (
              <div class="stat-skeleton" aria-hidden="true" />
            ) : (
              <div class="kpi-value">
                {typeof s.total_social_accounts === 'number'
                  ? s.total_social_accounts.toLocaleString('id-ID')
                  : '-'}
              </div>
            )}
          </div>
        </section>

        <div class="tabs" role="tablist" aria-label="Bagian admin">
          <button
            id="tab-posts"
            role="tab"
            type="button"
            aria-selected={tab === 'posts'}
            aria-controls="panel-posts"
            class="tab-btn"
            onClick={() => {
              setMsg('');
              setErr('');
              setTab('posts');
            }}
          >
            <FileTextIcon size={15} />
            <span>Postingan</span>
            {failedPostsCount > 0 && <span class="tab-count">{failedPostsCount}</span>}
          </button>

          <button
            id="tab-users"
            role="tab"
            type="button"
            aria-selected={tab === 'users'}
            aria-controls="panel-users"
            class="tab-btn"
            onClick={() => {
              setMsg('');
              setErr('');
              setTab('users');
            }}
          >
            <UsersIcon size={15} />
            <span>Pengguna</span>
          </button>

          <button
            id="tab-workspaces"
            role="tab"
            type="button"
            aria-selected={tab === 'workspaces'}
            aria-controls="panel-workspaces"
            class="tab-btn"
            onClick={() => {
              setMsg('');
              setErr('');
              setTab('workspaces');
            }}
          >
            <LayersIcon size={15} />
            <span>Workspace &amp; Langganan</span>
          </button>

          <button
            id="tab-logs"
            role="tab"
            type="button"
            aria-selected={tab === 'logs'}
            aria-controls="panel-logs"
            class="tab-btn"
            onClick={() => {
              setMsg('');
              setErr('');
              setTab('logs');
            }}
          >
            <TerminalIcon size={15} />
            <span>Log</span>
          </button>
        </div>

        {tab === 'posts' && (
          <PostsPanel
            status={postStatus}
            onStatusChange={setPostStatus}
            platform={postPlatform}
            onPlatformChange={setPostPlatform}
            userId={postUserId}
            onClearUserFilter={() => setPostUserId('')}
            onPostsMutated={() => {
              void stats.mutate();
              void publisherStatus.mutate();
            }}
            onFeedback={(nextMsg, nextErr) => {
              setMsg(nextMsg);
              setErr(nextErr);
            }}
          />
        )}

        {tab === 'users' && <UsersPanel onInspectUserPosts={inspectUserPosts} />}

        {tab === 'workspaces' && (
          <WorkspacesPanel
            onFeedback={(nextMsg, nextErr) => {
              setMsg(nextMsg);
              setErr(nextErr);
            }}
          />
        )}

        {tab === 'logs' && <LogsPanel />}
      </main>

      <LimitsModal
        open={limitsOpen}
        plans={stats.data?.limits?.plans}
        onClose={() => setLimitsOpen(false)}
      />
    </div>
  );
}
