/**
 * Нормалізація статусів замовлення, оплати й повернення коштів (чисті функції без доступу до БД).
 */
import { normalizeDeliveryMethodKey } from '../../lib/commerce.js';
import {
  PAYMENT_PROVIDER,
  PAYMENT_STATUS,
  REFUND_STATUS,
  resolvePaymentProviderName,
} from '../payment-provider.js';
import {
  ORDER_STATUS_PENDING,
  ORDER_STATUS_PROCESSING,
  ORDER_STATUS_PICKUP_PREPARING,
  ORDER_STATUS_PICKUP_READY,
  ORDER_STATUS_DELIVERED,
  ORDER_STATUS_PICKUP_COMPLETED,
  ORDER_STATUS_CANCELLED,
  ORDER_STATUS_REFUND_PENDING,
  ORDER_STATUS_REFUNDED,
  ORDER_STATUS_ERROR,
  onlinePaymentMethodKeys,
  statusWhitelist,
} from './config.js';

function normalizeOrderStatusValue(status, fallback = ORDER_STATUS_PENDING) {
  const normalized = String(status || '').trim().toLowerCase();

  if (!normalized) return fallback;

  if (['refund_pending', 'refunding', 'pending_refund', 'повернення коштів'].includes(normalized)) {
    return ORDER_STATUS_REFUND_PENDING;
  }

  if (['refunded', 'refund_succeeded', 'кошти повернено'].includes(normalized)) {
    return ORDER_STATUS_REFUNDED;
  }

  if (['error', 'failed', 'payment_error', 'помилка'].includes(normalized)) {
    return ORDER_STATUS_ERROR;
  }

  if (['cancelled', 'canceled', 'скасовано'].includes(normalized)) {
    return ORDER_STATUS_CANCELLED;
  }

  if (['issued', 'picked_up', 'completed_pickup', 'видано'].includes(normalized)) {
    return ORDER_STATUS_PICKUP_COMPLETED;
  }

  if (['ready_for_pickup', 'pickup_ready', 'ready', 'готове до видачі'].includes(normalized)) {
    return ORDER_STATUS_PICKUP_READY;
  }

  if (['pickup_preparing', 'pickup_processing', 'preparing_pickup', 'готується в магазині'].includes(normalized)) {
    return ORDER_STATUS_PICKUP_PREPARING;
  }

  if (normalized === 'delivered' || normalized === 'доставлено') {
    return ORDER_STATUS_DELIVERED;
  }

  if (['processing', 'processed', 'в обробці', 'оброблено'].includes(normalized)) {
    return ORDER_STATUS_PROCESSING;
  }

  if (['pending', 'очікує', 'очікує в обробці'].includes(normalized)) {
    return ORDER_STATUS_PENDING;
  }

  return fallback;
}

function normalizeOrderStatusFilters(values = []) {
  const uniqueStatuses = new Set();

  values.forEach((rawValue) => {
    const candidates = [
      String(rawValue || '').trim(),
      String(rawValue || '').replace(/\+/g, ' ').trim(),
    ].filter(Boolean);

    candidates.forEach((candidate) => {
      const normalized = normalizeOrderStatusValue(candidate, null);
      if (normalized && statusWhitelist.has(normalized)) {
        uniqueStatuses.add(normalized);
      }
    });
  });

  return [...uniqueStatuses];
}

function normalizePaymentMethodKey(value) {
  const normalized = String(value || '').trim().toLowerCase();

  if (!normalized) return 'cash';
  if (normalized.includes('apple')) return 'apple_pay';
  if (normalized.includes('google')) return 'google_pay';
  if (normalized.includes('card') || normalized.includes('карт')) return 'card';
  if (normalized.includes('cash') || normalized.includes('отриман')) return 'cash';
  if (normalized.includes('bank') || normalized.includes('безгот')) return 'bank';
  return normalized;
}

function isOnlinePaymentMethod(value) {
  return onlinePaymentMethodKeys.has(normalizePaymentMethodKey(value));
}

function isPickupOrder(orderLike) {
  return normalizeDeliveryMethodKey(orderLike?.delivery_method) === 'pickup';
}

function isCompletedOrderStatus(status) {
  const normalized = normalizeOrderStatusValue(status);
  return normalized === ORDER_STATUS_DELIVERED || normalized === ORDER_STATUS_PICKUP_COMPLETED;
}

function isTerminalOrderStatus(status) {
  const normalized = normalizeOrderStatusValue(status);
  return normalized === ORDER_STATUS_DELIVERED
    || normalized === ORDER_STATUS_PICKUP_COMPLETED
    || normalized === ORDER_STATUS_CANCELLED
    || normalized === ORDER_STATUS_REFUND_PENDING
    || normalized === ORDER_STATUS_REFUNDED
    || normalized === ORDER_STATUS_ERROR;
}

function normalizePaymentProvider(value, { offlineFallback = PAYMENT_PROVIDER.OFFLINE } = {}) {
  return resolvePaymentProviderName(value || offlineFallback);
}

function normalizePaymentStatus(value, fallback = PAYMENT_STATUS.PENDING) {
  const normalized = String(value || '').trim().toLowerCase();

  if (!normalized) return fallback;
  if (normalized === PAYMENT_STATUS.AUTHORIZED) return PAYMENT_STATUS.AUTHORIZED;
  if (normalized === PAYMENT_STATUS.PAID) return PAYMENT_STATUS.PAID;
  if (normalized === PAYMENT_STATUS.FAILED) return PAYMENT_STATUS.FAILED;
  if (normalized === PAYMENT_STATUS.CANCELLED) return PAYMENT_STATUS.CANCELLED;
  if (normalized === PAYMENT_STATUS.VOIDED) return PAYMENT_STATUS.VOIDED;
  if (normalized === PAYMENT_STATUS.REFUND_PENDING) return PAYMENT_STATUS.REFUND_PENDING;
  if (normalized === PAYMENT_STATUS.REFUNDED) return PAYMENT_STATUS.REFUNDED;
  if (normalized === PAYMENT_STATUS.REFUND_FAILED) return PAYMENT_STATUS.REFUND_FAILED;
  return fallback;
}

function normalizeRefundStatus(value, fallback = REFUND_STATUS.NONE) {
  const normalized = String(value || '').trim().toLowerCase();

  if (!normalized) return fallback;
  if (normalized === REFUND_STATUS.NOT_REQUIRED) return REFUND_STATUS.NOT_REQUIRED;
  if (normalized === REFUND_STATUS.PENDING) return REFUND_STATUS.PENDING;
  if (normalized === REFUND_STATUS.SUCCEEDED) return REFUND_STATUS.SUCCEEDED;
  if (normalized === REFUND_STATUS.FAILED) return REFUND_STATUS.FAILED;
  return fallback;
}

function isOnlinePaymentProvider(provider) {
  return normalizePaymentProvider(provider) !== PAYMENT_PROVIDER.OFFLINE;
}

function shouldAttemptVoid(paymentStatus) {
  return normalizePaymentStatus(paymentStatus) === PAYMENT_STATUS.AUTHORIZED;
}

function shouldAttemptRefund(paymentStatus) {
  const normalized = normalizePaymentStatus(paymentStatus);
  return normalized === PAYMENT_STATUS.PAID || normalized === PAYMENT_STATUS.REFUND_FAILED;
}

function getNextOrderStatus(existingOrder) {
  const normalizedExistingStatus = normalizeOrderStatusValue(existingOrder?.status);

  if (isPickupOrder(existingOrder)) {
    if (normalizedExistingStatus === ORDER_STATUS_PICKUP_PREPARING) return ORDER_STATUS_PICKUP_READY;
    if (normalizedExistingStatus === ORDER_STATUS_PICKUP_READY) return ORDER_STATUS_PICKUP_COMPLETED;
    if (normalizedExistingStatus === ORDER_STATUS_PICKUP_COMPLETED) return ORDER_STATUS_PICKUP_COMPLETED;
    return ORDER_STATUS_PICKUP_PREPARING;
  }

  if (normalizedExistingStatus === ORDER_STATUS_PROCESSING) return ORDER_STATUS_DELIVERED;
  if (normalizedExistingStatus === ORDER_STATUS_DELIVERED) return ORDER_STATUS_DELIVERED;
  return ORDER_STATUS_PROCESSING;
}

export {
  normalizeOrderStatusValue,
  normalizeOrderStatusFilters,
  normalizePaymentMethodKey,
  isOnlinePaymentMethod,
  isPickupOrder,
  isTerminalOrderStatus,
  normalizePaymentProvider,
  normalizePaymentStatus,
  normalizeRefundStatus,
  isOnlinePaymentProvider,
  shouldAttemptVoid,
  shouldAttemptRefund,
  getNextOrderStatus,
};
