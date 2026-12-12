const DEFAULT_MANUAL_PAYMENT_WINDOW_MS = 24 * 60 * 60 * 1000;

export function isValidMidtransGrossAmount(value: unknown, expectedAmountIdr: number): boolean {
  if (!Number.isSafeInteger(expectedAmountIdr) || expectedAmountIdr <= 0) return false;
  if (typeof value !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(value)) return false;
  const amount = Number(value);
  return Number.isFinite(amount) && amount === expectedAmountIdr;
}

export function matchesMidtransPayment(
  status: { order_id?: unknown; gross_amount?: unknown; currency?: unknown },
  expectedOrderId: string,
  expectedAmountIdr: number
): boolean {
  const currencyOk = status.currency === undefined || status.currency === null || status.currency === '' || status.currency === 'IDR';
  return status.order_id === expectedOrderId
    && currencyOk
    && isValidMidtransGrossAmount(status.gross_amount, expectedAmountIdr);
}

export function isBillingPaymentExpired(
  payment: { expires_at?: string | null; created_at?: string | null },
  now = Date.now()
): boolean {
  const explicitExpiry = payment.expires_at ? Date.parse(payment.expires_at) : Number.NaN;
  const createdAt = payment.created_at ? Date.parse(payment.created_at) : Number.NaN;
  const expiry = Number.isFinite(explicitExpiry)
    ? explicitExpiry
    : Number.isFinite(createdAt)
      ? createdAt + DEFAULT_MANUAL_PAYMENT_WINDOW_MS
      : Number.NaN;

  return Number.isFinite(expiry) && expiry <= now;
}
