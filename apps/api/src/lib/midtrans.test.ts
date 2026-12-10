import { describe, expect, it } from 'bun:test';
import {
  normalizeMidtransStatus,
  resolveMidtransConfig,
  verifyMidtransNotificationSignature,
} from './midtrans';

describe('midtrans config', () => {
  it('requires server and client keys', () => {
    expect(() => resolveMidtransConfig({})).toThrow('MIDTRANS_SERVER_KEY');
    expect(() => resolveMidtransConfig({ MIDTRANS_SERVER_KEY: 's' })).toThrow('MIDTRANS_CLIENT_KEY');
    expect(() => resolveMidtransConfig({ MIDTRANS_SERVER_KEY: 's', MIDTRANS_CLIENT_KEY: 'c' })).toThrow('MIDTRANS_SIGNATURE_SECRET_KEY');
  });

  it('resolves sandbox config by default', () => {
    const cfg = resolveMidtransConfig({ MIDTRANS_SERVER_KEY: 'SB-Mid-server-abc', MIDTRANS_CLIENT_KEY: 'SB-Mid-client-def', MIDTRANS_SIGNATURE_SECRET_KEY: 'signature-secret' });
    expect(cfg.isProduction).toBe(false);
    expect(cfg.serverKey).toBe('SB-Mid-server-abc');
    expect(cfg.signatureSecretKey).toBe('signature-secret');
  });
});

describe('midtrans notification signature', () => {
  it('verifies valid SHA512 signature', async () => {
    // signature_key = SHA512(order_id+status_code+gross_amount+signature_secret_key)
    const signatureSecretKey = 'signature-secret-test';
    const payload = { order_id: 'order-123', status_code: '200', gross_amount: '149000.00' };
    const raw = `${payload.order_id}${payload.status_code}${payload.gross_amount}${signatureSecretKey}`;
    const digest = await crypto.subtle.digest('SHA-512', new TextEncoder().encode(raw));
    const signature = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');

    const ok = await verifyMidtransNotificationSignature(signatureSecretKey, { ...payload, signature_key: signature });
    expect(ok).toBe(true);
  });

  it('rejects invalid signature', async () => {
    const ok = await verifyMidtransNotificationSignature('SB-Mid-server-test', {
      order_id: 'order-123',
      status_code: '200',
      gross_amount: '149000.00',
      signature_key: 'deadbeef',
    });
    expect(ok).toBe(false);
  });

  it('rejects missing signature', async () => {
    const ok = await verifyMidtransNotificationSignature('SB-Mid-server-test', {
      order_id: 'order-123',
      status_code: '200',
      gross_amount: '149000.00',
    });
    expect(ok).toBe(false);
  });
});

describe('normalizeMidtransStatus', () => {
  it('treats settlement as success', () => {
    expect(normalizeMidtransStatus({ transaction_status: 'settlement' })).toBe('succeeded');
  });
  it('treats capture accept as success', () => {
    expect(normalizeMidtransStatus({ transaction_status: 'capture', fraud_status: 'accept' })).toBe('succeeded');
  });
  it('treats capture challenge as processing', () => {
    expect(normalizeMidtransStatus({ transaction_status: 'capture', fraud_status: 'challenge' })).toBe('processing');
  });
  it('rejects capture with denied fraud status', () => {
    expect(normalizeMidtransStatus({ transaction_status: 'capture', fraud_status: 'deny' })).toBe('failed');
  });
  it('does not approve capture with an unrecognized fraud status', () => {
    expect(normalizeMidtransStatus({ transaction_status: 'capture' })).toBe('succeeded');
    expect(normalizeMidtransStatus({ transaction_status: 'capture', fraud_status: 'review' })).toBe('processing');
  });
  it('maps pending/expire/cancel/deny/failure', () => {
    expect(normalizeMidtransStatus({ transaction_status: 'pending' })).toBe('pending');
    expect(normalizeMidtransStatus({ transaction_status: 'expire' })).toBe('expired');
    expect(normalizeMidtransStatus({ transaction_status: 'cancel' })).toBe('canceled');
    expect(normalizeMidtransStatus({ transaction_status: 'deny' })).toBe('failed');
    expect(normalizeMidtransStatus({ transaction_status: 'failure' })).toBe('failed');
  });
  it('does not treat unknown as success', () => {
    expect(normalizeMidtransStatus({ transaction_status: 'something-new' })).toBe('pending');
  });
});
