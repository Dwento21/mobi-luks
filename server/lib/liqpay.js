/**
 * LiqPay: підпис, форма оплати, відповідність статусів і сум вебхука.
 */
import crypto from 'node:crypto';
import { roundCurrency } from '../../lib/utils.js';
import { PAYMENT_STATUS } from '../payment-provider.js';
import {
  frontendUrl,
  allowedOrigins,
  PAYMENT_STATE_PENDING,
  PAYMENT_STATE_SUCCEEDED,
  PAYMENT_STATE_FAILED,
  PAYMENT_STATE_CANCELLED,
} from './config.js';
import { toNumber, createHttpError } from './common.js';

function buildLiqPaySignature(privateKey, data) {
  return crypto
    .createHash('sha1')
    .update(`${privateKey}${data}${privateKey}`)
    .digest('base64');
}

function isSafeEqualString(left, right) {
  const leftBuffer = Buffer.from(String(left || ''), 'utf8');
  const rightBuffer = Buffer.from(String(right || ''), 'utf8');
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function resolvePayTypes(method) {
  if (method === 'apple_pay') return 'apay';
  if (method === 'google_pay') return 'gpay';
  return 'card';
}

function resolveLiqPayPaymentState(liqpayStatus) {
  const status = String(liqpayStatus || '').trim().toLowerCase();

  if (['success', 'sandbox', 'subscribed', 'wait_compensation'].includes(status)) {
    return PAYMENT_STATE_SUCCEEDED;
  }

  if (['error', 'failure', 'reversed', 'unsubscribed', 'cancel', 'cancelled', 'canceled'].includes(status)) {
    return status.includes('cancel') ? PAYMENT_STATE_CANCELLED : PAYMENT_STATE_FAILED;
  }

  return PAYMENT_STATE_PENDING;
}

function resolveLiqPayPaymentStatus(liqpayStatus) {
  const status = String(liqpayStatus || '').trim().toLowerCase();

  if (['hold_wait', 'wait_accept'].includes(status)) {
    return PAYMENT_STATUS.AUTHORIZED;
  }

  if (['success', 'sandbox', 'subscribed', 'wait_compensation'].includes(status)) {
    return PAYMENT_STATUS.PAID;
  }

  if (status === 'reversed') {
    return PAYMENT_STATUS.REFUNDED;
  }

  if (['error', 'failure'].includes(status)) {
    return PAYMENT_STATUS.FAILED;
  }

  if (['unsubscribed', 'cancel', 'cancelled', 'canceled'].includes(status)) {
    return PAYMENT_STATUS.CANCELLED;
  }

  return PAYMENT_STATUS.PENDING;
}

function resolveLiqPayTransactionId(payload) {
  return String(
    payload?.transaction_id
    || payload?.liqpay_order_id
    || payload?.payment_id
    || payload?.order_id
    || '',
  ).trim() || null;
}

function isWebhookAmountCompatible(receivedAmount, expectedAmount) {
  const received = roundCurrency(toNumber(receivedAmount, NaN));
  const expected = roundCurrency(toNumber(expectedAmount, NaN));

  return Number.isFinite(received) && Number.isFinite(expected) && received > 0 && received <= expected;
}

function buildLiqPayCheckoutResponse({ publicKey, privateKey, draft, requestBody = {} }) {
  const { paymentMethod, description, successUrl } = requestBody || {};
  let resultUrl = `${frontendUrl}/order-success?orderId=${encodeURIComponent(draft.orderNumber)}&source=liqpay`;

  if (String(successUrl || '').trim()) {
    let normalizedResultUrl;
    try {
      normalizedResultUrl = new URL(String(successUrl).trim(), frontendUrl);
    } catch {
      throw createHttpError('Некоректний successUrl для онлайн-оплати');
    }

    if (!allowedOrigins.has(normalizedResultUrl.origin)) {
      throw createHttpError('Некоректний домен повернення після онлайн-оплати');
    }
    if (!normalizedResultUrl.searchParams.get('orderId')) {
      normalizedResultUrl.searchParams.set('orderId', draft.orderNumber);
    }
    if (!normalizedResultUrl.searchParams.get('source')) {
      normalizedResultUrl.searchParams.set('source', 'liqpay');
    }
    resultUrl = normalizedResultUrl.toString();
  }

  const payload = {
    public_key: publicKey,
    version: process.env.LIQPAY_API_VERSION || '3',
    action: 'pay',
    amount: String(draft.total),
    currency: process.env.LIQPAY_CURRENCY || 'UAH',
    description: description || `Оплата замовлення ${draft.orderNumber}`,
    order_id: draft.orderNumber,
    result_url: resultUrl,
    server_url: process.env.LIQPAY_SERVER_URL || undefined,
    paytypes: resolvePayTypes(paymentMethod || draft.paymentMethodKey),
    sandbox: process.env.LIQPAY_SANDBOX === 'true' ? '1' : undefined,
    language: 'uk',
  };

  const normalizedPayload = Object.fromEntries(
    Object.entries(payload).filter(([, value]) => value !== undefined && value !== null && value !== ''),
  );
  const data = Buffer.from(JSON.stringify(normalizedPayload)).toString('base64');

  return {
    checkoutUrl: 'https://www.liqpay.ua/api/3/checkout',
    data,
    signature: buildLiqPaySignature(privateKey, data),
    orderNumber: draft.orderNumber,
  };
}

export {
  buildLiqPaySignature,
  isSafeEqualString,
  resolvePayTypes,
  resolveLiqPayPaymentState,
  resolveLiqPayPaymentStatus,
  resolveLiqPayTransactionId,
  isWebhookAmountCompatible,
  buildLiqPayCheckoutResponse,
};
