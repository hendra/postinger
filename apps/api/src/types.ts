import type { ProfileRole, TypedSupabaseClient } from '@jadwaloka/db';
import type { PlanId, PlanStatus } from '@jadwaloka/shared';
import type { ServerObservability } from '@jadwaloka/observability/server';

export interface Env {
  PUBLISHING_QUEUE?: Queue<PublishingDispatchMessage>;
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  TOKEN_ENCRYPTION_KEY: string;
  TIGRIS_ACCESS_KEY_ID: string;
  TIGRIS_SECRET_ACCESS_KEY: string;
  TIGRIS_BUCKET: string;
  TIGRIS_ENDPOINT?: string;
  TIGRIS_REGION?: string;
  MEDIA_PUBLIC_BASE_URL?: string;
  BREVO_API_KEY: string;
  BREVO_SENDER_EMAIL?: string;
  BREVO_SENDER_NAME?: string;
  FRONTEND_APP_URL?: string;
  FRONTEND_ADMIN_URL?: string;
  FRONTEND_SITE_URL?: string;
  /** Public base URL of this API, used to build OAuth redirect URIs. Defaults to the request origin. */
  API_PUBLIC_URL?: string;
  /** Groq-compatible AI provider (optional). If unset, AI generation returns a clear not-configured error. */
  GROQ_API_KEY?: string;
  GROQ_API_URL?: string;
  GROQ_MODEL?: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  META_APP_ID: string;
  META_APP_SECRET: string;
  /** Optional FB Login for Business config for Facebook Page connect. Falls back to legacy Page OAuth scopes when unset. */
  META_FACEBOOK_LOGIN_CONFIG_ID?: string;
  META_INSTAGRAM_LOGIN_CONFIG_ID: string;
  TIKTOK_CLIENT_KEY: string;
  TIKTOK_CLIENT_SECRET: string;
  THREADS_APP_ID: string;
  THREADS_APP_SECRET: string;
  PINTEREST_APP_ID: string;
  PINTEREST_APP_SECRET: string;
  SLACK_BOT_TOKEN?: string;
  SLACK_CHANNEL_ID?: string;
  SUPABASE_SIGNUP_WEBHOOK_SECRET?: string;
  PAYMENT_PROVIDER?: string;
  PAYMENT_ENVIRONMENT?: string;
  MIDTRANS_SERVER_KEY?: string;
  MIDTRANS_CLIENT_KEY?: string;
  MIDTRANS_SIGNATURE_SECRET_KEY?: string;
  MIDTRANS_IS_PRODUCTION?: string;
  POSTHOG_ENABLED?: string;
  POSTHOG_PROJECT_TOKEN?: string;
  POSTHOG_HOST?: string;
  POSTHOG_ENVIRONMENT?: string;
  POSTHOG_RELEASE?: string;
}

export type PublishingDispatchMessage = {
  version: 1;
  postId: string;
  correlationId: string;
  acceptedAt: string;
  kind?: 'dispatch';
} | {
  version: 1;
  kind: 'confirmation';
  postId: string;
  targetId: string;
  lockedAt: string;
  externalPostId: string | null;
  correlationId: string;
  acceptedAt: string;
};

export interface AuthUser {
  id: string;
  email: string;
  role: ProfileRole;
}

export type WorkspaceRole = 'owner' | 'admin' | 'member';
export type AgentTokenScope = 'read' | 'draft' | 'schedule' | 'publish';

export interface WorkspaceContext {
  id: string;
  name: string;
  role: WorkspaceRole;
  billingAccountId?: string | null;
  isReadOnly?: boolean;
  plan?: PlanId;
  rawPlan?: PlanId;
  planStatus?: PlanStatus;
  trialEndsAt?: string | null;
  planExpiresAt?: string | null;
  trialUsedPlans?: PlanId[];
}

export interface AgentTokenContext {
  id: string;
  workspaceId: string;
  scopes: AgentTokenScope[];
  authType?: 'static' | 'oauth';
}

export interface AppVariables {
  user: AuthUser;
  jwt: string;
  supabaseUser: TypedSupabaseClient;
  supabaseAdmin: TypedSupabaseClient;
  workspace: WorkspaceContext;
  agentToken?: AgentTokenContext;
  requestId: string;
  correlationId: string;
  observability: ServerObservability;
}

export interface AppEnv {
  Bindings: Env;
  Variables: AppVariables;
}
