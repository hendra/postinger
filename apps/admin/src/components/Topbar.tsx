import type { PublisherHealth } from '../lib/admin-helpers';
import {
  ActivityIcon,
  AlertTriangleIcon,
  CheckCircleIcon,
  ClockIcon,
  InfoIcon,
  LogOutIcon,
  RefreshIcon,
} from './Icons';

type TopbarProps = {
  health: PublisherHealth;
  isRefreshingHealth: boolean;
  onRefreshHealth: () => void;
  onJumpFailed: () => void;
  onOpenLimits: () => void;
  onLogout: () => void;
};

function HealthStatusIcon({ tone }: { tone: PublisherHealth['tone'] }) {
  if (tone === 'ok') return <CheckCircleIcon size={15} />;
  if (tone === 'err') return <AlertTriangleIcon size={15} />;
  if (tone === 'warn') return <ClockIcon size={15} />;
  return <ActivityIcon size={15} />;
}

export function Topbar({
  health,
  isRefreshingHealth,
  onRefreshHealth,
  onJumpFailed,
  onOpenLimits,
  onLogout,
}: TopbarProps) {
  return (
    <header class="topbar">
      <div class="topbar-left">
        <div class="brand-mark" aria-label="Postinger Admin">
          <span class="brand-dot" aria-hidden="true" />
          <span>Postinger</span>
          <span class="admin-pill">Admin</span>
        </div>

        <div class={`health-pill ${health.tone}`} role="status" aria-live="polite">
          <HealthStatusIcon tone={health.tone} />
          {health.failedTargets > 0 ? (
            <button
              type="button"
              class="health-pill-btn"
              onClick={onJumpFailed}
              title="Klik untuk melihat postingan yang gagal"
            >
              {health.label}
            </button>
          ) : (
            <span style="font-weight:600">{health.label}</span>
          )}
          <span class="health-detail">• {health.detail}</span>
          <button
            type="button"
            class="icon-btn"
            style="width:24px;height:24px"
            onClick={onRefreshHealth}
            disabled={isRefreshingHealth}
            aria-label="Muat ulang status publisher"
            title="Muat ulang status publisher"
          >
            <RefreshIcon size={13} className={isRefreshingHealth ? 'spin' : undefined} />
          </button>
        </div>
      </div>

      <div class="topbar-right">
        <button class="btn sm" type="button" onClick={onOpenLimits}>
          <InfoIcon size={15} />
          <span>Info limit</span>
        </button>
        <button class="btn ghost sm" type="button" onClick={onLogout}>
          <LogOutIcon size={15} />
          <span>Keluar</span>
        </button>
      </div>
    </header>
  );
}
