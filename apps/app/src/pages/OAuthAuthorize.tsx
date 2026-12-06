import { useEffect, useState } from 'preact/hooks';
import { Link } from 'wouter-preact';
import { api } from '../lib/api';

interface AuthorizeContextWorkspace {
  id: string;
  name: string;
  isPersonal: boolean;
  role: 'owner' | 'admin';
}

interface AuthorizeContextResponse {
  client_name: string;
  client_id: string;
  requestedScopes: string[];
  redirect_uri: string;
  workspaces: AuthorizeContextWorkspace[];
}

const ALL_SCOPES = ['read', 'draft', 'schedule', 'publish'] as const;

const SCOPE_LABELS: Record<(typeof ALL_SCOPES)[number], string> = {
  read: 'read — Membaca daftar postingan, akun terhubung, dan analitik',
  draft: 'draft — Membuat dan mengubah draf postingan',
  schedule: 'schedule — Menjadwalkan postingan untuk diterbitkan',
  publish: 'publish — Menerbitkan postingan secara langsung dan menyinkronkan analitik',
};

export function OAuthAuthorize() {
  const reqToken = new URLSearchParams(window.location.search).get('req');
  const [loading, setLoading] = useState(Boolean(reqToken));
  const [loadError, setLoadError] = useState(reqToken ? '' : 'Parameter permintaan otorisasi (req) tidak ditemukan.');
  const [context, setContext] = useState<AuthorizeContextResponse | null>(null);
  const [workspaceId, setWorkspaceId] = useState('');
  const [scopes, setScopes] = useState<string[]>(['read']);
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!reqToken) return;
    let cancelled = false;
    setLoading(true);
    setLoadError('');

    api<AuthorizeContextResponse>(`/v1/oauth/authorize-context?req=${encodeURIComponent(reqToken)}`)
      .then((res) => {
        if (cancelled) return;
        setContext(res);
        setWorkspaceId(res.workspaces[0]?.id ?? '');
        const initialScopes = res.requestedScopes.filter((s) =>
          (ALL_SCOPES as readonly string[]).includes(s)
        );
        setScopes(initialScopes.length > 0 ? initialScopes : ['read']);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        const msg = e instanceof Error ? e.message : 'Gagal memuat konteks otorisasi.';
        setLoadError(msg);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [reqToken]);

  function toggleScope(scope: string) {
    setScopes((prev) => (prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]));
  }

  async function submitDecision(decision: 'approve' | 'deny') {
    if (!reqToken || submitting) return;
    setSubmitError('');

    if (decision === 'approve') {
      if (!workspaceId) {
        setSubmitError('Pilih workspace terlebih dahulu.');
        return;
      }
      if (scopes.length === 0) {
        setSubmitError('Pilih minimal 1 scope akses.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const payload =
        decision === 'approve'
          ? { req: reqToken, decision, workspaceId, scopes }
          : { req: reqToken, decision };
      const res = await api<{ redirectTo: string }>('/v1/oauth/consent', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      window.location.assign(res.redirectTo);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Gagal memproses persetujuan.';
      setSubmitError(msg);
      setSubmitting(false);
    }
  }

  return (
    <div class="auth-page">
      <main class="auth-shell">
        <header class="auth-brand">
          <Link class="brand auth-brand-mark" href="/">Postinger<span>.id</span></Link>
          <p class="muted auth-tagline">Otorisasi Aplikasi MCP</p>
        </header>

        <section class="card auth-card stack" aria-labelledby="oauth-title">
          <div class="auth-card-head">
            <h1 id="oauth-title">Izinkan Akses Aplikasi</h1>
            <p class="muted">Periksa detail aplikasi dan pilih workspace yang akan dihubungkan.</p>
          </div>

          {loading ? (
            <div class="muted" role="status" aria-live="polite">Memuat permintaan otorisasi...</div>
          ) : loadError ? (
            <div class="stack">
              <div class="alert error" role="alert">{loadError}</div>
              <Link class="btn" href="/">Kembali ke Dasbor</Link>
            </div>
          ) : context ? (
            <div class="stack">
              <div class="tz-item" style="flex-direction:column;align-items:flex-start;gap:4px">
                <div style="font-weight:700">{context.client_name}</div>
                <div class="small muted" style="word-break:break-all">Redirect: {context.redirect_uri}</div>
              </div>

              {submitError && <div class="alert error" role="alert">{submitError}</div>}

              {context.workspaces.length === 0 ? (
                <div class="alert error" role="alert">
                  Anda harus menjadi owner atau admin pada minimal satu workspace untuk mengotorisasi aplikasi ini.
                </div>
              ) : (
                <>
                  <label class="stack" style="gap:6px">
                    <span class="small muted">Workspace</span>
                    <select
                      value={workspaceId}
                      disabled={submitting}
                      onChange={(e) => setWorkspaceId((e.target as HTMLSelectElement).value)}
                    >
                      {context.workspaces.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name} ({w.role}{w.isPersonal ? ', Personal' : ''})
                        </option>
                      ))}
                    </select>
                  </label>

                  <div class="stack" style="gap:8px">
                    <div class="small muted">Izin (Scope) yang Diminta</div>
                    {ALL_SCOPES.map((s) => (
                      <label key={s} style="display:flex;align-items:flex-start;gap:8px;cursor:pointer">
                        <input
                          type="checkbox"
                          checked={scopes.includes(s)}
                          disabled={submitting}
                          onChange={() => toggleScope(s)}
                        />
                        <span class="small">{SCOPE_LABELS[s]}</span>
                      </label>
                    ))}
                  </div>
                </>
              )}

              <div class="row" style="justify-content:flex-end;margin-top:8px">
                <button
                  class="btn"
                  type="button"
                  disabled={submitting}
                  onClick={() => void submitDecision('deny')}
                >
                  Tolak
                </button>
                <button
                  class="btn primary"
                  type="button"
                  disabled={submitting || context.workspaces.length === 0}
                  onClick={() => void submitDecision('approve')}
                >
                  {submitting ? 'Memproses...' : 'Izinkan Akses'}
                </button>
              </div>
            </div>
          ) : null}
        </section>
      </main>
    </div>
  );
}
