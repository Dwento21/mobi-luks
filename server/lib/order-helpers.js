/**
 * Чисті хелпери замовлень: номери, ідемпотентність, чернетки, оплата й скасування.
 */
import crypto from 'node:crypto';
import { roundCurrency } from '../../lib/utils.js';
import { PAYMENT_PROVIDER, PAYMENT_STATUS, REFUND_STATUS } from '../payment-provider.js';
import {
  ORDER_STATUS_CANCELLED,
  ORDER_STATUS_REFUND_PENDING,
  ORDER_STATUS_REFUNDED,
  ONLINE_PAYMENT_PROVIDER,
} from './config.js';
import {
  isOnlinePaymentMethod,
  normalizePaymentProvider,
  normalizePaymentStatus,
  normalizeRefundStatus,
} from './order-status.js';
import { toNumber, jsonSafe } from './common.js';
import { serializeCartItems } from './cart.js';

function generateOrderNumber() {
  const now = new Date();
  const datePart = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  // 7 цифр, крипто-стійкий генератор: 9 000 000 варіантів на день (було 9 000 — number/status
  // перевіряється публічно без входу, тож короткий номер можна було перебрати за секунди)
  const randomPart = crypto.randomInt(1_000_000, 10_000_000);
  return `ML-${datePart}-${randomPart}`;
}

function isNovaPoshtaMethod(methodValue) {
  const method = String(methodValue || '').toLowerCase();
  return method.includes('nova') || method.includes('нова') || method.includes('novaposhta');
}

function normalizeIdempotencyKey(value) {
  const key = String(value || '').trim();
  if (!key || key.length < 12 || key.length > 160) return '';
  return key.replace(/[^a-zA-Z0-9:_-]/g, '').slice(0, 160);
}

function buildIdempotentOrderNumber(idempotencyKey) {
  const key = normalizeIdempotencyKey(idempotencyKey);
  if (!key) return '';
  const hash = crypto.createHash('sha256').update(key).digest('hex').slice(0, 16).toUpperCase();
  return `ML-${hash}`;
}

function stableJsonStringify(value) {
  if (Array.isArray(value)) return `[${value.map((item) => stableJsonStringify(item)).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJsonStringify(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

function buildPaymentRequestHash(draft) {
  const payload = {
    customerEmail: draft.customerEmail,
    customerPhone: draft.customerPhone,
    deliveryMethodKey: draft.deliveryMethodKey,
    discountAmount: draft.discountAmount,
    items: serializeCartItems(draft.itemsData),
    paymentMethodKey: draft.paymentMethodKey,
    promoCode: draft.promoCode || '',
    shippingData: draft.shippingData,
    subtotal: draft.subtotal,
    total: draft.total,
  };

  return crypto.createHash('sha256').update(stableJsonStringify(payload)).digest('hex');
}

function buildOrderCreateResponse(order, draft = {}) {
  return jsonSafe({
    id: order.id,
    orderNumber: order.order_number,
    status: order.status,
    subtotal: draft.subtotal ?? order.subtotal_amount ?? 0,
    discountAmount: draft.discountAmount ?? order.discount_amount ?? 0,
    deliveryCost: draft.deliveryCost ?? order.delivery_cost ?? 0,
    total: order.total_amount,
    createdAt: order.created_at,
  });
}

function serializeShippingData(shipping) {
  return {
    city: String(shipping?.city || '').trim(),
    branch: String(shipping?.branch || '').trim(),
    cityRef: String(shipping?.cityRef || '').trim(),
    warehouseRef: String(shipping?.warehouseRef || '').trim(),
    street: String(shipping?.street || '').trim(),
    house: String(shipping?.house || '').trim(),
    apt: String(shipping?.apt || '').trim(),
    storeId: String(shipping?.storeId || '').trim().slice(0, 64),
  };
}

function hydrateDraftFromPendingPayment(record) {
  return {
    orderNumber: record.order_number,
    safeUserId: record.user_id || null,
    customerName: record.customer_name || '',
    customerEmail: record.customer_email || '',
    customerPhone: record.customer_phone || '',
    paymentMethod: record.payment_method || '',
    paymentMethodKey: record.payment_method_key || '',
    paymentProvider: record.provider || ONLINE_PAYMENT_PROVIDER,
    transactionId: record.transaction_id || null,
    paymentStatus: record.payment_status || PAYMENT_STATUS.PENDING,
    paidAt: record.paid_at || null,
    refundedAt: record.refunded_at || null,
    refundAmount: toNumber(record.refund_amount, 0),
    refundStatus: record.refund_status || REFUND_STATUS.NONE,
    refundReason: record.refund_reason || null,
    deliveryMethod: record.delivery_method || '',
    deliveryMethodKey: record.delivery_method_key || '',
    shippingData: record.shipping_data || {},
    itemsData: Array.isArray(record.items_data) ? record.items_data : [],
    promoCode: record.promo_code || '',
    subtotal: toNumber(record.subtotal_amount, 0),
    discountAmount: toNumber(record.discount_amount, 0),
    deliveryCost: toNumber(record.delivery_cost, 0),
    total: toNumber(record.total_amount, 0),
    itemsCount: toNumber(record.items_count, 0),
  };
}

const orderPaymentStateSelect = {
  id: true,
  order_number: true,
  status: true,
  payment_method: true,
  payment_provider: true,
  transaction_id: true,
  payment_status: true,
  paid_at: true,
  refunded_at: true,
  refund_amount: true,
  refund_status: true,
  refund_reason: true,
  total_amount: true,
  stock_restored_at: true,
  customer_name: true,
  customer_email: true,
  customer_phone: true,
  delivery_method: true,
  shipping_city: true,
  shipping_branch: true,
};

function buildCancellationReason(actorType, explicitReason = '') {
  const normalizedReason = String(explicitReason || '').trim();
  if (normalizedReason) return normalizedReason;
  return actorType === 'admin' ? 'Скасовано адміністратором' : 'Скасовано клієнтом';
}

function resolveOrderPaymentProvider(order) {
  if (order?.payment_provider) return normalizePaymentProvider(order.payment_provider);
  if (order?.transaction_id) return ONLINE_PAYMENT_PROVIDER;
  if ([PAYMENT_STATUS.AUTHORIZED, PAYMENT_STATUS.PAID, PAYMENT_STATUS.REFUND_PENDING, PAYMENT_STATUS.REFUNDED].includes(normalizePaymentStatus(order?.payment_status, ''))) {
    return ONLINE_PAYMENT_PROVIDER;
  }
  return isOnlinePaymentMethod(order?.payment_method) ? ONLINE_PAYMENT_PROVIDER : PAYMENT_PROVIDER.OFFLINE;
}

function buildOrderPaymentUpdateFromProviderResult(order, providerResult, { actorType, reason }) {
  const paymentProvider = providerResult?.provider || resolveOrderPaymentProvider(order);
  const nextTransactionId = providerResult?.transactionId || order.transaction_id || null;
  const normalizedReason = buildCancellationReason(actorType, reason);

  if (providerResult?.action === 'void') {
    return {
      actionTaken: 'void',
      customerMessage: 'Оплату скасовано. Списання коштів не відбулося.',
      data: {
        status: ORDER_STATUS_CANCELLED,
        payment_provider: paymentProvider,
        transaction_id: nextTransactionId,
        payment_status: normalizePaymentStatus(providerResult.paymentStatus, PAYMENT_STATUS.VOIDED),
        refund_status: normalizeRefundStatus(providerResult.refundStatus, REFUND_STATUS.NOT_REQUIRED),
        refund_amount: 0,
        refund_reason: normalizedReason,
        refunded_at: null,
        updated_at: new Date(),
      },
      providerStatus: providerResult?.providerStatus || null,
    };
  }

  const refundStatus = normalizeRefundStatus(providerResult?.refundStatus, REFUND_STATUS.PENDING);
  const refundedAt = refundStatus === REFUND_STATUS.SUCCEEDED
    ? new Date(providerResult?.processedAt || Date.now())
    : null;

  return {
    actionTaken: 'refund',
    customerMessage: 'Повернення коштів буде на ту саму карту (1–5 банківських днів).',
    data: {
      status: refundStatus === REFUND_STATUS.SUCCEEDED ? ORDER_STATUS_REFUNDED : ORDER_STATUS_REFUND_PENDING,
      payment_provider: paymentProvider,
      transaction_id: nextTransactionId,
      payment_status: normalizePaymentStatus(
        providerResult?.paymentStatus,
        refundStatus === REFUND_STATUS.SUCCEEDED ? PAYMENT_STATUS.REFUNDED : PAYMENT_STATUS.REFUND_PENDING,
      ),
      refund_status: refundStatus,
      refund_amount: roundCurrency(Math.max(0, toNumber(providerResult?.amount, order?.total_amount))),
      refund_reason: normalizedReason,
      refunded_at: refundedAt,
      updated_at: new Date(),
    },
    providerStatus: providerResult?.providerStatus || null,
  };
}

export {
  generateOrderNumber,
  isNovaPoshtaMethod,
  buildIdempotentOrderNumber,
  buildPaymentRequestHash,
  buildOrderCreateResponse,
  serializeShippingData,
  hydrateDraftFromPendingPayment,
  orderPaymentStateSelect,
  buildCancellationReason,
  resolveOrderPaymentProvider,
  buildOrderPaymentUpdateFromProviderResult,
};
