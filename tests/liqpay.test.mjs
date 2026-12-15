import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  buildLiqPaySignature,
  buildLiqPayCheckoutResponse,
  isSafeEqualString,
  isWebhookAmountCompatible,
  resolvePayTypes,
} from '../server/lib/liqpay.js';

test('підпис LiqPay = base64(sha1(private + data + private))', () => {
  const expected = crypto.createHash('sha1').update('keyDATAkey').digest('base64');
  assert.equal(buildLiqPaySignature('key', 'DATA'), expected);
  assert.notEqual(buildLiqPaySignature('other', 'DATA'), expected);
});

test('isSafeEqualString порівнює рядки різної довжини без винятків', () => {
  assert.equal(isSafeEqualString('abc', 'abc'), true);
  assert.equal(isSafeEqualString('abc', 'abd'), false);
  assert.equal(isSafeEqualString('abc', 'abcd'), false);
  assert.equal(isSafeEqualString(undefined, ''), true);
});

test('вебхук: сума має бути додатною і не більшою за очікувану', () => {
  assert.equal(isWebhookAmountCompatible('100.00', 100), true);
  assert.equal(isWebhookAmountCompatible(99.5, 100), true);
  assert.equal(isWebhookAmountCompatible(100.01, 100), false);
  assert.equal(isWebhookAmountCompatible(0, 100), false);
  assert.equal(isWebhookAmountCompatible('abc', 100), false);
  assert.equal(isWebhookAmountCompatible(100, undefined), false);
});

test('resolvePayTypes мапить Apple/Google Pay', () => {
  assert.equal(resolvePayTypes('apple_pay'), 'apay');
  assert.equal(resolvePayTypes('google_pay'), 'gpay');
});

test('форма оплати: сума з драфта, підпис відповідає data, чужий successUrl відхиляється', () => {
  const draft = { orderNumber: 'ML-TEST', total: 1234.5, paymentMethodKey: 'card' };
  const response = buildLiqPayCheckoutResponse({ publicKey: 'pub', privateKey: 'priv', draft, requestBody: { successUrl: 'http://localhost:3000/order-success' } });
  const payload = JSON.parse(Buffer.from(response.data, 'base64').toString('utf8'));
  assert.equal(payload.amount, '1234.5');
  assert.equal(payload.order_id, 'ML-TEST');
  assert.equal(payload.currency, 'UAH');
  assert.equal(response.signature, buildLiqPaySignature('priv', response.data));

  assert.throws(
    () => buildLiqPayCheckoutResponse({ publicKey: 'pub', privateKey: 'priv', draft, requestBody: { successUrl: 'https://evil.example/phish' } }),
    /домен/,
  );
});
