import { supabase } from './supabase';
import type { TikTokCreatorInfo } from './types';

const rawApi = (import.meta.env.PUBLIC_API_URL as string || 'https://api.postinger.id').replace(/\/$/, '');
const API_URL = /^https?:\/\//.test(rawApi) ? rawApi : `https://${rawApi}`;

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
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }

  if (res.status === 401) {
    await supabase.auth.signOut();
  }
  if (!res.ok) {
    const msg = json?.error || (text.startsWith('<') ? `Server mengembalikan respons tidak valid (${res.status}).` : `Request gagal (${res.status})`);
    throw new ApiError(msg, res.status);
  }
  if (json === null && text) {
    throw new ApiError('Respons server tidak valid.', res.status);
  }
  return json as T;
}

export function getTikTokCreatorInfo(accountId: string) {
  return api<TikTokCreatorInfo>(`/v1/social-accounts/${accountId}/tiktok-creator-info`);
}
