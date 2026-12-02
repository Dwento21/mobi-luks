import crypto from 'crypto';
import { roundCurrency } from '../lib/utils.js';

export const PAYMENT_PROVIDER = {
  OFFLINE: 'offline',
  LIQPAY: 'liqpay',
  MOCK: 'mock',
};

export const PAYMENT_STATUS = {
  PENDING: 'pending',
  AUTHORIZED: 'authorized',
  PAID: 'paid',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  VOIDED: 'voided',
  REFUND_PENDING: 'refund_pending',
  REFUNDED: 'refunded',
  REFUND_FAILED: 'refund_failed',
};

export const REFUND_STATUS = {
  NONE: 'none',
  NOT_REQUIRED: 'not_required',
  PENDING: 'pending',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
};

function normalizeAmount(value) {
  return roundCurrency(Math.max(0, Number(value) || 0));
}

function buildMockTransactionId(prefix, orderNumber) {
  const safeOrderNumber = String(orderNumber || 'unknown').replace(/[^a-z0-9_-]+/gi, '-');
  return `${prefix}-${safeOrderNumber}-${Date.now()}`;
}

function buildLiqPaySignature(privateKey, data) {
  const algorithm = String(process.env.LIQPAY_SIGNATURE_ALGORITHM || 'sha1').trim().toLowerCase();
  const hashAlgorithm = algorithm === 'sha3-256' ? 'sha3-256' : 'sha1';

  return crypto
    .createHash(hashAlgorithm)
    .update(`${privateKey}${data}${privateKey}`)
    .digest('base64');
}

function normalizeLiqPayApiPayload(payload) {
  return Object.fromEntries(
    Object.entries(payload)
      .filter(([, value]) => value !== undefined && value !== null && value !== '')
      .map(([key, value]) => [key, typeof value === 'number' ? String(value) : value]),
  );
}

function getLiqPayTransactionId(raw, fallback) {
  return String(raw?.payment_id || raw?.liqpay_order_id || raw?.transaction_id || raw?.order_id || fallback || '').trim() || null;
}

function isLiqPayErrorResponse(raw) {
  const result = String(raw?.result || '').trim().toLowerCase();
  const status = String(raw?.status || '').trim().toLowerCase();

  return result === 'error' || ['error', 'failure'].includes(status);
}

function isLiqPayRefundSucceeded(raw) {
  const status = String(raw?.status || '').trim().toLowerCase();
  return ['reversed', 'refund', 'refunded'].includes(status);
}

function getLiqPayErrorMessage(raw, fallback) {
  return String(raw?.err_description || raw?.message || raw?.description || fallback || 'LiqPay request failed').trim();
}

export function resolvePaymentProviderName(value, { fallbackToMock = true } = {}) {
  const normalized = String(value || '').trim().toLowerCase();

  if (!normalized || normalized === PAYMENT_PROVIDER.OFFLINE) return PAYMENT_PROVIDER.OFFLINE;
  if (normalized === PAYMENT_PROVIDER.LIQPAY) return PAYMENT_PROVIDER.LIQPAY;
  if (normalized === PAYMENT_PROVIDER.MOCK) return PAYMENT_PROVIDER.MOCK;
  return fallbackToMock ? PAYMENT_PROVIDER.MOCK : normalized;
}

class MockPaymentProviderService {
  constructor(providerName) {
    this.providerName = providerName;
  }

  async cancelAuthorizedPayment({ orderNumber, transactionId, amount, reason }) {
    return {
      ok: true,
      provider: this.providerName,
      action: 'void',
      providerStatus: 'voided',
      paymentStatus: PAYMENT_STATUS.VOIDED,
      refundStatus: REFUND_STATUS.NOT_REQUIRED,
      transactionId: transactionId || buildMockTransactionId('void', orderNumber),
      amount: normalizeAmount(amount),
      reason: String(reason || '').trim() || null,
      processedAt: new Date().toISOString(),
      raw: {
        mode: 'mock',
        action: 'void',
      },
    };
  }

  async refundCapturedPayment({ orderNumber, transactionId, amount, reason }) {
    return {
      ok: true,
      provider: this.providerName,
      action: 'refund',
      providerStatus: 'refund_pending',
      paymentStatus: PAYMENT_STATUS.REFUND_PENDING,
      refundStatus: REFUND_STATUS.PENDING,
      transactionId: transactionId || buildMockTransactionId('refund', orderNumber),
      amount: normalizeAmount(amount),
      reason: String(reason || '').trim() || null,
      processedAt: new Date().toISOString(),
      raw: {
        mode: 'mock',
        action: 'refund',
        note: 'Refund queued in mock provider mode',
      },
    };
  }
}

class LiqPayPaymentProviderService {
  constructor() {
    this.providerName = PAYMENT_PROVIDER.LIQPAY;
    this.publicKey = String(process.env.LIQPAY_PUBLIC_KEY || '').trim();
    this.privateKey = String(process.env.LIQPAY_PRIVATE_KEY || '').trim();
    this.apiUrl = String(process.env.LIQPAY_API_URL || 'https://www.liqpay.ua/api/request').trim();
    this.apiVersion = String(process.env.LIQPAY_API_VERSION || '3').trim();
    this.currency = String(process.env.LIQPAY_CURRENCY || 'UAH').trim().toUpperCase();
  }

  assertConfigured() {
    if (!this.publicKey || !this.privateKey) {
      throw new Error('LiqPay keys are not configured on payment server.');
    }
  }

  async request(payload) {
    this.assertConfigured();

    const normalizedPayload = normalizeLiqPayApiPayload({
      public_key: this.publicKey,
      version: this.apiVersion,
      language: 'uk',
      ...payload,
    });
    const data = Buffer.from(JSON.stringify(normalizedPayload)).toString('base64');
    const signature = buildLiqPaySignature(this.privateKey, data);
    const body = new URLSearchParams({ data, signature });

    const response = await fetch(this.apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    const text = await response.text();
    let raw = null;

    try {
      raw = text ? JSON.parse(text) : {};
    } catch {
      raw = { raw: text };
    }

    if (!response.ok || isLiqPayErrorResponse(raw)) {
      throw new Error(getLiqPayErrorMessage(raw, response.statusText));
    }

    return raw;
  }

  async cancelAuthorizedPayment({ orderNumber, transactionId, amount, reason }) {
    const safeAmount = normalizeAmount(amount);
    const voidAction = String(process.env.LIQPAY_VOID_ACTION || 'hold_completion').trim() || 'hold_completion';
    const raw = await this.request({
      action: voidAction,
      order_id: orderNumber,
      amount: process.env.LIQPAY_VOID_SEND_AMOUNT === 'false' ? undefined : '0',
      currency: this.currency,
      description: String(reason || `Скасування авторизації ${orderNumber}`).trim(),
    });

    return {
      ok: true,
      provider: this.providerName,
      action: 'void',
      providerStatus: String(raw?.status || raw?.result || 'voided'),
      paymentStatus: PAYMENT_STATUS.VOIDED,
      refundStatus: REFUND_STATUS.NOT_REQUIRED,
      transactionId: getLiqPayTransactionId(raw, transactionId || orderNumber),
      amount: safeAmount,
      reason: String(reason || '').trim() || null,
      processedAt: new Date().toISOString(),
      raw,
    };
  }

  async refundCapturedPayment({ orderNumber, transactionId, amount, reason }) {
    const safeAmount = normalizeAmount(amount);
    const raw = await this.request({
      action: 'refund',
      order_id: orderNumber,
      amount: safeAmount ? String(safeAmount) : undefined,
      currency: this.currency,
      description: String(reason || `Повернення коштів ${orderNumber}`).trim(),
    });
    const refundSucceeded = isLiqPayRefundSucceeded(raw);

    return {
      ok: true,
      provider: this.providerName,
      action: 'refund',
      providerStatus: String(raw?.status || raw?.result || 'refund_pending'),
      paymentStatus: refundSucceeded ? PAYMENT_STATUS.REFUNDED : PAYMENT_STATUS.REFUND_PENDING,
      refundStatus: refundSucceeded ? REFUND_STATUS.SUCCEEDED : REFUND_STATUS.PENDING,
      transactionId: getLiqPayTransactionId(raw, transactionId || orderNumber),
      amount: safeAmount,
      reason: String(reason || '').trim() || null,
      processedAt: new Date().toISOString(),
      raw,
    };
  }
}

export function createPaymentProviderService(providerName) {
  const resolvedProvider = resolvePaymentProviderName(providerName);

  if (resolvedProvider === PAYMENT_PROVIDER.OFFLINE) {
    return null;
  }

  if (resolvedProvider === PAYMENT_PROVIDER.LIQPAY) {
    if (process.env.LIQPAY_USE_MOCK_REFUNDS === 'true') {
      return new MockPaymentProviderService(PAYMENT_PROVIDER.LIQPAY);
    }

    return new LiqPayPaymentProviderService();
  }

  return new MockPaymentProviderService(PAYMENT_PROVIDER.MOCK);
}
