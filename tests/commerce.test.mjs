import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateCartSubtotal,
  calculateDiscountAmount,
  calculateOrderTotal,
  getDeliveryCost,
  normalizeDeliveryMethodKey,
  FREE_NOVA_POSHTA_THRESHOLD,
} from '../lib/commerce.js';

test('normalizeDeliveryMethodKey розпізнає українські та англійські назви', () => {
  assert.equal(normalizeDeliveryMethodKey('Самовивіз'), 'pickup');
  assert.equal(normalizeDeliveryMethodKey('pickup'), 'pickup');
  assert.equal(normalizeDeliveryMethodKey('Нова Пошта'), 'novaposhta');
  assert.equal(normalizeDeliveryMethodKey(''), 'novaposhta');
});

test('доставка: самовивіз безкоштовний, Нова Пошта безкоштовна від порогу', () => {
  assert.equal(getDeliveryCost('pickup', 10), 0);
  assert.equal(getDeliveryCost('novaposhta', FREE_NOVA_POSHTA_THRESHOLD - 1), 80);
  assert.equal(getDeliveryCost('novaposhta', FREE_NOVA_POSHTA_THRESHOLD), 0);
});

test('підсумок кошика ігнорує сміття й рахує копійки без накопичення похибки', () => {
  assert.equal(calculateCartSubtotal(null), 0);
  assert.equal(calculateCartSubtotal([{ price: 'abc', quantity: 2 }, { price: 0.1, quantity: 3 }]), 0.3);
  assert.equal(calculateCartSubtotal([{ price: 9499, quantity: 2 }]), 18998);
});

test('знижка: відсоток обмежений сумою, некоректні значення дають 0', () => {
  assert.equal(calculateDiscountAmount(1000, 10), 100);
  assert.equal(calculateDiscountAmount(1000, 'x'), 0);
  assert.equal(calculateDiscountAmount(undefined, 10), 0);
});

test('calculateOrderTotal: товари мінус знижка плюс доставка', () => {
  const result = calculateOrderTotal({ items: [{ price: 2000, quantity: 1 }], deliveryMethod: 'novaposhta', discountPercent: 10 });
  assert.equal(result.subtotal, 2000);
  assert.equal(result.discountAmount, 200);
  assert.equal(result.deliveryCost, 0);
  assert.equal(result.total, 1800);
  const small = calculateOrderTotal({ items: [{ price: 500, quantity: 1 }], deliveryMethod: 'novaposhta' });
  assert.equal(small.total, 580);
});
