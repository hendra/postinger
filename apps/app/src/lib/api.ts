import {
  PLAN_DEFINITIONS,
  type PlanDefinition,
  type PlanId,
  type PlanStatus,
} from '@postinger/shared';
import { supabase } from './supabase';
import type { Post, PostTarget, TikTokCreatorInfo } from './types';

export { PLAN_DEFINITIONS, type PlanDefinition, type PlanId, type PlanStatus };

export const UPGRADE_CTA_URL =
  (import.meta.env.PUBLIC_UPGRADE_WHATSAPP_URL as string | undefined)?.trim() ||
  'mailto:halo@postinger.id?subject=Upgrade%20Postinger';

export interface WorkspaceUsageResponse {
  workspaceId: string;
  plan: PlanId;
  rawPlan: PlanId;
  planStatus: PlanStatus;
  isExpired: boolean;
  trialStartedAt: string | null;
  trialEndsAt: string | null;
  planExpiresAt: string | null;
  trialUsedPlans: Array<'plus' | 'standard' | 'pro'>;
  limits: PlanDefinition;
  usage: {
    users: number;
    socialAccounts: number;
    socialAccountsPerPlatform: Record<string, number>;
    postsToday: number;
    postsTodayDate?: string;
    publicationsThisMonth?: number;
    activeScheduledPublications?: number;
    apiKeys: number;
    apiRequestsThisMonth: number;
    apiRequestsLimit: number;
    storageBytesUsed?: number;
    aiCreditsUsedThisMonth?: number;
  };
}

const rawApi = (import.meta.env.PUBLIC_API_URL as string || 'https://api.postinger.id').replace(/\/$/, '');
const API_URL = /^https?:\/\//.test(rawApi) ? rawApi : `https://${rawApi}`;

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function isQuotaExceededError(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 429 || err.code === 'QUOTA_EXCEEDED');
}

export function formatPlanPriceIdr(priceIdr: number): string {
  if (priceIdr <= 0) return 'Gratis';
  if (priceIdr % 1000 === 0 && priceIdr < 1_000_000) {
    return `Rp ${priceIdr / 1000}rb/bln`;
  }
  return `Rp ${priceIdr.toLocaleString('id-ID')}/bln`;
}

export function formatPlanMonthlyLabel(plan: PlanDefinition): string {
  return formatPlanPriceIdr(plan.priceIdrMonthly);
}

export function getPlanStatusLabel(planStatus: PlanStatus, isExpired: boolean): string {
  if (isExpired || planStatus === 'expired') return 'Kedaluwarsa';
  if (planStatus === 'trialing') return 'Uji Coba 14 Hari';
  return 'Aktif';
}

export function formatRemainingDays(isoTimestamp: string | null, nowMs: number = Date.now()): string | null {
  if (!isoTimestamp) return null;
  const targetMs = Date.parse(isoTimestamp);
  if (Number.isNaN(targetMs)) return null;
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) return 'Berakhir hari ini';
  const days = Math.ceil(diffMs / 86_400_000);
  return `Sisa ${days} hari`;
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
    throw new ApiError(msg, res.status, typeof json?.code === 'string' ? json.code : undefined);
  }
  if (json === null && text) {
    throw new ApiError('Respons server tidak valid.', res.status);
  }
  return json as T;
}

export function getTikTokCreatorInfo(accountId: string) {
  return api<TikTokCreatorInfo>(`/v1/social-accounts/${accountId}/tiktok-creator-info`);
}

export function getPost(postId: string) {
  return api<{ post: Post }>(`/v1/posts/${encodeURIComponent(postId)}`);
}

export function createPost(payload: Record<string, unknown>) {
  return api<{
    post: Post;
    targets: PostTarget[];
    dispatch?: 'draft' | 'pending_approval' | 'scheduled' | 'immediate' | 'fallback';
  }>('/v1/posts', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updatePost(postId: string, payload: Record<string, unknown>) {
  return api<{ post: Post }>(`/v1/posts/${encodeURIComponent(postId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function submitPost(postId: string, payload?: { scheduledAt?: string | null }) {
  return api<{ post: Post }>(`/v1/posts/${encodeURIComponent(postId)}/submit`, {
    method: 'POST',
    ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
  });
}

export function withdrawPost(postId: string) {
  return api<{ post: Post }>(`/v1/posts/${encodeURIComponent(postId)}/withdraw`, {
    method: 'POST',
  });
}

export function approvePost(
  postId: string,
  payload?: { scheduledAt?: string; publishNow?: boolean; publishingConsent?: unknown }
) {
  return api<{ post: Post; dispatch: 'scheduled' | 'immediate' | 'fallback' }>(
    `/v1/posts/${encodeURIComponent(postId)}/approve`,
    {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    }
  );
}

export function rejectPost(postId: string, payload?: { reason?: string }) {
  return api<{ post: Post }>(`/v1/posts/${encodeURIComponent(postId)}/reject`, {
    method: 'POST',
    body: JSON.stringify(payload ?? {}),
  });
}

export function deleteOrCancelPost(postId: string) {
  return api<{ ok: boolean; id: string; action?: 'deleted' | 'cancelled' }>(
    `/v1/posts/${encodeURIComponent(postId)}`,
    {
      method: 'DELETE',
    }
  );
}

export function getWorkspaceUsage(workspaceId: string) {
  return api<WorkspaceUsageResponse>(`/v1/workspaces/${encodeURIComponent(workspaceId)}/usage`);
}

export function startWorkspaceTrial(workspaceId: string, plan: 'plus' | 'pro') {
  return api<{
    ok: boolean;
    workspace: {
      id: string;
      plan: PlanId;
      rawPlan: PlanId;
      planStatus: PlanStatus;
      trialStartedAt: string | null;
      trialEndsAt: string | null;
      planExpiresAt: string | null;
      trialUsedPlans: Array<'plus' | 'standard' | 'pro'>;
    };
    limits: PlanDefinition;
  }>(`/v1/workspaces/${encodeURIComponent(workspaceId)}/trial`, {
    method: 'POST',
    body: JSON.stringify({ plan }),
  });
}

export interface BillingSummary {
  id: string;
  plan: PlanId;
  planStatus: PlanStatus;
  billingMode: 'manual' | 'automatic';
  billingInterval: 'monthly' | 'yearly' | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  nextBillingAt: string | null;
  cancelAtPeriodEnd: boolean;
  gracePeriodEndsAt: string | null;
  pendingDowngradePlan: PlanId | null;
  scheduledPlanId: PlanId | null;
  scheduledPlanStartsAt: string | null;
  provider: string | null;
  lastPaymentAt: string | null;
  trialEndsAt: string | null;
}

export interface BillingPayment {
  id: string;
  provider: string;
  provider_order_id: string;
  provider_transaction_id: string | null;
  provider_payment_type?: string | null;
  plan_id: PlanId;
  billing_interval: 'monthly' | 'yearly';
  billing_mode: 'manual' | 'automatic';
  amount_idr: number;
  currency: string;
  status: 'pending' | 'processing' | 'succeeded' | 'failed' | 'expired' | 'canceled' | 'refunded';
  checkout_url: string | null;
  paid_at: string | null;
  expires_at: string | null;
  created_at: string;
  period_start: string | null;
  period_end: string | null;
  failure_reason?: string | null;
}

function wsHeaders(workspaceId: string): HeadersInit {
  return { 'X-Workspace-Id': workspaceId };
}

export function getBillingSummary(workspaceId: string) {
  return api<{ billing: BillingSummary }>(`/v1/billing/summary`, { headers: wsHeaders(workspaceId) });
}

export function getBillingPayments(workspaceId: string) {
  return api<{ payments: BillingPayment[] }>(`/v1/billing/payments`, { headers: wsHeaders(workspaceId) });
}

export function createBillingCheckout(
  workspaceId: string,
  payload: { plan: 'plus' | 'pro'; billingInterval: 'monthly' | 'yearly'; billingMode: 'manual' | 'automatic' }
) {
  return api<{
    ok: boolean;
    payment: {
      provider: string;
      orderId: string;
      plan: 'plus' | 'pro';
      billingInterval: 'monthly' | 'yearly';
      billingMode: 'manual' | 'automatic';
      amountIdr: number;
      currency: string;
      status: string;
      snapToken: string;
      redirectUrl: string;
      clientKey?: string;
      isProduction: boolean;
      expiresAt: string;
    };
  }>(`/v1/billing/checkout`, {
    method: 'POST',
    headers: wsHeaders(workspaceId),
    body: JSON.stringify(payload),
  });
}

export function reconcileBillingPayment(workspaceId: string, paymentId: string) {
  return api<{ ok: boolean; status: string; result?: unknown }>(
    `/v1/billing/payments/${encodeURIComponent(paymentId)}/reconcile`,
    { method: 'POST', headers: wsHeaders(workspaceId) }
  );
}

export function cancelBillingPayment(workspaceId: string, paymentId: string) {
  return api<{ ok: boolean; status: string }>(
    `/v1/billing/payments/${encodeURIComponent(paymentId)}/cancel`,
    { method: 'POST', headers: wsHeaders(workspaceId) }
  );
}

export function changeBillingPaymentMethod(workspaceId: string, paymentId: string) {
  return api<{
    ok: boolean;
    previousStatus: string;
    payment: {
      provider: string;
      orderId: string;
      plan: 'plus' | 'pro';
      billingInterval: 'monthly' | 'yearly';
      billingMode: 'manual' | 'automatic';
      amountIdr: number;
      currency: string;
      status: string;
      snapToken: string;
      redirectUrl: string;
      clientKey?: string;
      isProduction: boolean;
      expiresAt: string;
    };
  }>(
    `/v1/billing/payments/${encodeURIComponent(paymentId)}/change-method`,
    { method: 'POST', headers: wsHeaders(workspaceId) }
  );
}

export function cancelBillingRenewal(workspaceId: string) {
  return api<{ ok: boolean; message: string }>(
    `/v1/billing/cancel-renewal`,
    { method: 'POST', headers: wsHeaders(workspaceId) }
  );
}
