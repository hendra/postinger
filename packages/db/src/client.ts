import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Database } from './types';

export type TypedSupabaseClient = SupabaseClient<Database>;

/**
 * Create a Supabase client authenticated with the service_role key (bypasses RLS).
 * Use only in trusted server/worker contexts (apps/api).
 */
export function createSupabaseAdmin(url: string, serviceKey: string): TypedSupabaseClient {
  return createClient<Database>(url, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

/**
 * Create a Supabase client scoped to an authenticated user's JWT (enforces RLS).
 */
export function createSupabaseUser(
  url: string,
  anonKey: string,
  jwt: string
): TypedSupabaseClient {
  return createClient<Database>(url, anonKey, {
    global: {
      headers: {
        Authorization: `Bearer ${jwt}`,
      },
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
