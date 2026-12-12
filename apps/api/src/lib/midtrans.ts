export type MidtransEnvironment = 'sandbox' | 'production';

export interface MidtransConfig {
  serverKey: string;
  clientKey: string;
  signatureSecretKey: string;
  isProduction: boolean;
}

export interface MidtransSnapRequest {
  transaction_details: {
    order_id: string;
    gross_amount: number;
  };
  customer_details?: {
    first_name?: string;
    email?: string;
  };
  item_details?: Array<{ id: string; price: number; quantity: number; name: string }>;
  callbacks?: { finish?: string; error?: string; pending?: string };
  expiry?: { unit: 'minute' | 'hour' | 'day'; duration: number };
  enabled_payments?: string[];
  credit_card?: { secure?: boolean };
}

export interface MidtransSnapResponse {
  token: string;
  redirect_url: string;
}

export interface MidtransStatusResponse {
  transaction_id?: string;
  order_id: string;
  status_code: string;
  gross_amount: string;
  transaction_status: string;
  fraud_status?: string;
  payment_type?: string;
  transaction_time?: string;
  settlement_time?: string;
  expiry_time?: string;
  signature_key?: string;
  status_message?: string;
  currency?: string;
}

export type NormalizedPaymentStatus = 'pending' | 'processing' | 'succeeded' | 'failed' | 'expired' | 'canceled';

export function resolveMidtransConfig(env: {
  MIDTRANS_SERVER_KEY?: string;
  MIDTRANS_CLIENT_KEY?: string;
  MIDTRANS_SIGNATURE_SECRET_KEY?: string;
  MIDTRANS_IS_PRODUCTION?: string;
  PAYMENT_ENVIRONMENT?: string;
}): MidtransConfig {
  const serverKey = (env.MIDTRANS_SERVER_KEY ?? '').trim();
  const clientKey = (env.MIDTRANS_CLIENT_KEY ?? '').trim();
  const signatureSecretKey = (env.MIDTRANS_SIGNATURE_SECRET_KEY ?? '').trim();
  if (!serverKey) throw new Error('MIDTRANS_SERVER_KEY belum dikonfigurasi.');
  if (!clientKey) throw new Error('MIDTRANS_CLIENT_KEY belum dikonfigurasi.');
  if (!signatureSecretKey) throw new Error('MIDTRANS_SIGNATURE_SECRET_KEY belum dikonfigurasi.');
  const isProduction = (env.MIDTRANS_IS_PRODUCTION ?? '').trim().toLowerCase() === 'true' || env.PAYMENT_ENVIRONMENT === 'production';
  return { serverKey, clientKey, signatureSecretKey, isProduction };
}

export function midtransBaseUrl(isProduction: boolean): { snap: string; api: string } {
  return isProduction
    ? { snap: 'https://app.midtrans.com', api: 'https://api.midtrans.com' }
    : { snap: 'https://app.sandbox.midtrans.com', api: 'https://api.sandbox.midtrans.com' };
}

function authHeader(serverKey: string): string {
  const encoded = btoa(`${serverKey}:`);
  return `Basic ${encoded}`;
}

async function fetchJson<T>(url: string, init: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const text = await res.text();
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
    if (!res.ok) {
      const msg = data?.error_messages?.join?.(', ') || data?.status_message || data?.message || `Midtrans HTTP ${res.status}`;
      const err = new Error(msg);
      (err as any).status = res.status;
      (err as any).data = data;
      throw err;
    }
    return data as T;
  } finally {
    clearTimeout(timeout);
  }
}

export async function createMidtransSnapTransaction(
  config: MidtransConfig,
  payload: MidtransSnapRequest
): Promise<MidtransSnapResponse> {
  const base = midtransBaseUrl(config.isProduction);
  return fetchJson<MidtransSnapResponse>(`${base.snap}/snap/v1/transactions`, {
    method: 'POST',
    headers: {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      'Authorization': authHeader(config.serverKey),
    },
    body: JSON.stringify(payload),
  });
}

export async function getMidtransTransactionStatus(
  config: MidtransConfig,
  orderId: string
): Promise<MidtransStatusResponse> {
  const base = midtransBaseUrl(config.isProduction);
  return fetchJson<MidtransStatusResponse>(`${base.api}/v2/${encodeURIComponent(orderId)}/status`, {
    method: 'GET',
    headers: {
      'Accept': 'application/json',
      'Authorization': authHeader(config.serverKey),
    },
  });
}

export async function cancelMidtransTransaction(
  config: MidtransConfig,
  orderId: string
): Promise<MidtransStatusResponse> {
  const base = midtransBaseUrl(config.isProduction);
  return fetchJson<MidtransStatusResponse>(`${base.api}/v2/${encodeURIComponent(orderId)}/cancel`, {
    method: 'POST',
    headers: {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      'Authorization': authHeader(config.serverKey),
    },
    body: '{}',
  });
}

export async function sha512Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-512', bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function verifyMidtransNotificationSignature(
  serverKey: string,
  payload: { order_id: string; status_code: string; gross_amount: string; signature_key?: string }
): Promise<boolean> {
  if (!payload.signature_key) return false;
  const expected = await sha512Hex(`${payload.order_id}${payload.status_code}${payload.gross_amount}${serverKey}`);
  return expected === payload.signature_key;
}

export function normalizeMidtransStatus(tx: { transaction_status: string; fraud_status?: string }): NormalizedPaymentStatus {
  const status = (tx.transaction_status || '').toLowerCase();
  const fraud = (tx.fraud_status || '').toLowerCase();

  if (status === 'capture') {
    if (fraud === 'challenge') return 'processing';
    if (fraud === 'deny') return 'failed';
    if (fraud && fraud !== 'accept') return 'processing';
    return 'succeeded';
  }
  if (status === 'settlement') return 'succeeded';
  if (status === 'pending') return 'pending';
  if (status === 'deny') return 'failed';
  if (status === 'cancel') return 'canceled';
  if (status === 'expire' || status === 'expired') return 'expired';
  if (status === 'failure') return 'failed';
  if (status === 'refund') return 'processing'; // handled separately if needed
  if (status === 'partial_refund') return 'processing';
  if (status === 'chargeback') return 'failed';
  return 'pending'; // unknown => do not treat as success
}

export function isMidtransSuccess(tx: { transaction_status: string; fraud_status?: string }): boolean {
  return normalizeMidtransStatus(tx) === 'succeeded';
}

export function isMidtransCancelableStatus(tx: { transaction_status: string; fraud_status?: string }): boolean {
  const status = (tx.transaction_status || '').toLowerCase();
  const fraud = (tx.fraud_status || '').toLowerCase();
  if (status === 'pending') return true;
  if (status === 'capture' && fraud === 'challenge') return true;
  if (status === 'authorize') return true;
  return false;
}
