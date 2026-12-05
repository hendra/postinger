/**
 * PostgreSQL SQLSTATE codes raised by database invariants that the API maps to
 * its existing HTTP contracts. Keep in sync with the migrations that raise them:
 * - PT429: enforce_monthly_post_quota (packages/db/supabase/migrations/0005)
 * - PT409: enforce_one_active_social_account (packages/db/supabase/migrations/0006)
 */
export const DB_ERROR_CODES = {
  POST_QUOTA_EXCEEDED: 'PT429',
  SOCIAL_ACCOUNT_ACTIVE: 'PT409',
} as const;

export function isDbError(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === code
  );
}
