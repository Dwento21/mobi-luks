export const ORDER_STATUS = {
  PROCESSING: 'Очікує в обробці',
  PROCESSED: 'Оброблено',
  DELIVERED: 'Доставлено',
};

export const ORDER_STATUS_OPTIONS = [
  ORDER_STATUS.PROCESSING,
  ORDER_STATUS.PROCESSED,
  ORDER_STATUS.DELIVERED,
];

export function normalizeOrderStatus(status) {
  const normalized = String(status || '').trim().toLowerCase();

  if (status === ORDER_STATUS.PROCESSED || normalized === 'processed' || normalized === 'оброблено') {
    return ORDER_STATUS.PROCESSED;
  }

  if (status === ORDER_STATUS.DELIVERED || normalized === 'delivered' || normalized === 'доставлено') {
    return ORDER_STATUS.DELIVERED;
  }

  return ORDER_STATUS.PROCESSING;
}

export function getOrderStatusBadgeClass(status) {
  if (status === ORDER_STATUS.DELIVERED) {
    return 'bg-green-100 text-green-800 hover:bg-green-100 border-none';
  }

  if (status === ORDER_STATUS.PROCESSED) {
    return 'bg-blue-100 text-blue-800 hover:bg-blue-100 border-none';
  }

  return 'bg-yellow-100 text-yellow-800 hover:bg-yellow-100 border-none';
}
