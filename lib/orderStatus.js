export const ORDER_STATUS = {
  PENDING: 'Очікує',
  PROCESSING: 'В обробці',
  PICKUP_PREPARING: 'Готується в магазині',
  PICKUP_READY: 'Готове до видачі',
  DELIVERED: 'Доставлено',
  PICKUP_COMPLETED: 'Видано',
  CANCELLED: 'Скасовано',
  REFUND_PENDING: 'Повернення коштів',
  REFUNDED: 'Кошти повернено',
  ERROR: 'Помилка',
};

export const ORDER_STATUS_OPTIONS = [
  ORDER_STATUS.PENDING,
  ORDER_STATUS.PROCESSING,
  ORDER_STATUS.PICKUP_PREPARING,
  ORDER_STATUS.PICKUP_READY,
  ORDER_STATUS.DELIVERED,
  ORDER_STATUS.PICKUP_COMPLETED,
  ORDER_STATUS.CANCELLED,
  ORDER_STATUS.REFUND_PENDING,
  ORDER_STATUS.REFUNDED,
  ORDER_STATUS.ERROR,
];

export function normalizeOrderStatus(status) {
  const normalized = String(status || '').trim().toLowerCase();

  if (!normalized) return ORDER_STATUS.PENDING;

  if (['refund_pending', 'refunding', 'pending_refund', 'повернення коштів'].includes(normalized)) {
    return ORDER_STATUS.REFUND_PENDING;
  }

  if (['refunded', 'refund_succeeded', 'кошти повернено'].includes(normalized)) {
    return ORDER_STATUS.REFUNDED;
  }

  if (['error', 'failed', 'payment_error', 'помилка'].includes(normalized)) {
    return ORDER_STATUS.ERROR;
  }

  if (['cancelled', 'canceled', 'скасовано'].includes(normalized)) {
    return ORDER_STATUS.CANCELLED;
  }

  if (['issued', 'picked_up', 'completed_pickup', 'видано'].includes(normalized)) {
    return ORDER_STATUS.PICKUP_COMPLETED;
  }

  if (['ready_for_pickup', 'pickup_ready', 'ready', 'готове до видачі'].includes(normalized)) {
    return ORDER_STATUS.PICKUP_READY;
  }

  if (['pickup_preparing', 'pickup_processing', 'preparing_pickup', 'готується в магазині'].includes(normalized)) {
    return ORDER_STATUS.PICKUP_PREPARING;
  }

  if (['delivered', 'доставлено'].includes(normalized)) {
    return ORDER_STATUS.DELIVERED;
  }

  if (['processing', 'processed', 'в обробці', 'оброблено'].includes(normalized)) {
    return ORDER_STATUS.PROCESSING;
  }

  if (['pending', 'очікує', 'очікує в обробці'].includes(normalized)) {
    return ORDER_STATUS.PENDING;
  }

  return ORDER_STATUS.PENDING;
}

export function getOrderStatusBadgeClass(status) {
  const normalized = normalizeOrderStatus(status);

  if (normalized === ORDER_STATUS.ERROR) {
    return 'bg-red-100 text-red-700 hover:bg-red-100 border-none';
  }

  if (normalized === ORDER_STATUS.CANCELLED) {
    return 'bg-zinc-200 text-zinc-700 hover:bg-zinc-200 border-none';
  }

  if (normalized === ORDER_STATUS.REFUND_PENDING) {
    return 'bg-orange-100 text-orange-700 hover:bg-orange-100 border-none';
  }

  if ([ORDER_STATUS.DELIVERED, ORDER_STATUS.PICKUP_COMPLETED, ORDER_STATUS.REFUNDED].includes(normalized)) {
    return 'bg-green-100 text-green-800 hover:bg-green-100 border-none';
  }

  if (normalized === ORDER_STATUS.PICKUP_READY) {
    return 'bg-emerald-100 text-emerald-800 hover:bg-emerald-100 border-none';
  }

  if ([ORDER_STATUS.PROCESSING, ORDER_STATUS.PICKUP_PREPARING].includes(normalized)) {
    return 'bg-blue-100 text-blue-800 hover:bg-blue-100 border-none';
  }

  return 'bg-yellow-100 text-yellow-800 hover:bg-yellow-100 border-none';
}

export function isCompletedOrderStatus(status) {
  const normalized = normalizeOrderStatus(status);
  return normalized === ORDER_STATUS.DELIVERED || normalized === ORDER_STATUS.PICKUP_COMPLETED;
}

export function isCancelledOrderStatus(status) {
  return normalizeOrderStatus(status) === ORDER_STATUS.CANCELLED;
}

export function isRefundPendingOrderStatus(status) {
  return normalizeOrderStatus(status) === ORDER_STATUS.REFUND_PENDING;
}

export function isRefundedOrderStatus(status) {
  return normalizeOrderStatus(status) === ORDER_STATUS.REFUNDED;
}

export function isErrorOrderStatus(status) {
  return normalizeOrderStatus(status) === ORDER_STATUS.ERROR;
}

export function isTerminalOrderStatus(status) {
  const normalized = normalizeOrderStatus(status);
  return [
    ORDER_STATUS.CANCELLED,
    ORDER_STATUS.DELIVERED,
    ORDER_STATUS.PICKUP_COMPLETED,
    ORDER_STATUS.REFUND_PENDING,
    ORDER_STATUS.REFUNDED,
    ORDER_STATUS.ERROR,
  ].includes(normalized);
}
