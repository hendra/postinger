import { supabase } from './supabase';

const API_URL = (import.meta.env.PUBLIC_API_URL as string || 'https://api.postinger.id').replace(/\/$/, '');

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { data: { session } } = await supabase.auth.getSession();
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) headers.set('Content-Type', 'application/json');
  if (session?.access_token) headers.set('Authorization', `Bearer ${session.access_token}`);

  const res = await fetch(`${API_URL}${path}`, { ...init, headers });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;

  if (res.status === 401) {
    await supabase.auth.signOut();
  }
  if (!res.ok) {
    throw new ApiError(json?.error || `Request gagal (${res.status})`, res.status);
  }
  return json as T;
}
