import type { ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Redirect, Route } from 'wouter-preact';
import { supabase } from '../lib/supabase';
import { AlertTriangleIcon, LogOutIcon } from './Icons';

export function ProtectedRoute({ path, component: Component }: { path: string; component: ComponentType }) {
  const [ready, setReady] = useState(false);
  const [authed, setAuthed] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    let mounted = true;
    async function check() {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!mounted) return;
      if (!session) {
        setAuthed(false);
        setReady(true);
        return;
      }
      setAuthed(true);
      const { data } = await supabase.from('profiles').select('role').eq('id', session.user.id).maybeSingle();
      if (!mounted) return;
      setIsAdmin(data?.role === 'admin');
      setReady(true);
    }
    void check();
    const { data: sub } = supabase.auth.onAuthStateChange(() => {
      void check();
    });
    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  return (
    <Route path={path}>
      {!ready ? (
        <main class="auth-wrap">
          <div class="auth-card" role="status" aria-live="polite">
            <div class="brand-mark" aria-label="Jadwaloka Admin">
              <span class="brand-dot" aria-hidden="true" />
              <span>Jadwaloka</span>
              <span class="admin-pill">Admin</span>
            </div>
            <h1 style="font-size:20px;margin-bottom:6px">Memeriksa akses</h1>
            <p style="margin:0">Sedang memeriksa sesi admin Anda...</p>
          </div>
        </main>
      ) : !authed ? (
        <Redirect to="/signin" />
      ) : !isAdmin ? (
        <main class="auth-wrap">
          <div class="auth-card" role="alert">
            <div class="brand-mark" aria-label="Jadwaloka Admin">
              <span class="brand-dot" aria-hidden="true" />
              <span>Jadwaloka</span>
              <span class="admin-pill">Akses dibatasi</span>
            </div>
            <h1 style="font-size:20px;display:flex;align-items:center;gap:8px">
              <AlertTriangleIcon size={18} />
              <span>Akses admin diperlukan</span>
            </h1>
            <p>Akun ini tidak memiliki akses admin. Jika Anda merasa ini keliru, hubungi pemilik sistem.</p>
            <button
              class="btn"
              type="button"
              onClick={async () => {
                await supabase.auth.signOut();
                window.location.href = '/signin';
              }}
            >
              <LogOutIcon size={15} />
              <span>Keluar</span>
            </button>
          </div>
        </main>
      ) : (
        <Component />
      )}
    </Route>
  );
}
