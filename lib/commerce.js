import { roundCurrency } from './utils.js';

export const FREE_NOVA_POSHTA_THRESHOLD = 1200;
export const DEFAULT_DELIVERY_PRICES = {
  novaposhta: 80,
  courier: 150,
  pickup: 0,
};

export function normalizeDeliveryMethodKey(value) {
  const method = String(value || '').trim().toLowerCase();

  if (!method) return 'novaposhta';
  if (method.includes('pickup') || method.includes('самов')) return 'pickup';
  if (method.includes('courier') || method.includes('кур')) return 'courier';
  if (method.includes('nova') || method.includes('poshta') || method.includes('нова')) return 'novaposhta';
  return method;
}

export function getDeliveryCost(method, subtotal = 0) {
  const normalizedMethod = normalizeDeliveryMethodKey(method);
  const normalizedSubtotal = Number(subtotal) || 0;

  if (normalizedMethod === 'pickup') return 0;
  if (normalizedMethod === 'courier') return DEFAULT_DELIVERY_PRICES.courier;
  if (normalizedMethod === 'novaposhta' && normalizedSubtotal >= FREE_NOVA_POSHTA_THRESHOLD) return 0;

  return DEFAULT_DELIVERY_PRICES[normalizedMethod] ?? DEFAULT_DELIVERY_PRICES.novaposhta;
}

export function calculateCartSubtotal(items) {
  return roundCurrency(
    (Array.isArray(items) ? items : []).reduce(
      (sum, item) => sum + (Number(item?.price) || 0) * (Number(item?.quantity) || 0),
      0,
    ),
  );
}

export function calculateDiscountAmount(subtotal, discountPercent = 0) {
  return roundCurrency((Number(subtotal) || 0) * ((Number(discountPercent) || 0) / 100));
}

export function calculateOrderTotal({ items, deliveryMethod, discountPercent = 0 }) {
  const subtotal = calculateCartSubtotal(items);
  const discountAmount = calculateDiscountAmount(subtotal, discountPercent);
  const deliveryCost = getDeliveryCost(deliveryMethod, subtotal);

  return {
    subtotal,
    discountAmount,
    deliveryCost,
    total: roundCurrency(subtotal - discountAmount + deliveryCost),
  };
}
