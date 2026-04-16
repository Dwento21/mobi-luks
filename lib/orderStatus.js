export const ORDER_STATUS = {
  PROCESSING: 'Очікує в обробці',
  DELIVERED: 'Доставлено',
};

export const ORDER_STATUS_OPTIONS = [ORDER_STATUS.PROCESSING, ORDER_STATUS.DELIVERED];

export function normalizeOrderStatus(status) {
  if (status === ORDER_STATUS.DELIVERED) return ORDER_STATUS.DELIVERED;
  return ORDER_STATUS.PROCESSING;
}

export function getOrderStatusBadgeClass(status) {
  if (status === ORDER_STATUS.DELIVERED) {
    return 'bg-green-100 text-green-800 hover:bg-green-100 border-none';
  }

  return 'bg-yellow-100 text-yellow-800 hover:bg-yellow-100 border-none';
}
