import { useEffect } from 'preact/hooks';
import { useLocation } from 'wouter-preact';
import { supabase } from '../lib/supabase';

export function AuthCallback() {
  const [, setLocation] = useLocation();
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setLocation(data.session ? '/' : '/signin');
    });
  }, [setLocation]);
  return <div class="center-page">Memproses login...</div>;
}
