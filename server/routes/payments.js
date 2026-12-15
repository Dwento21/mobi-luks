/**
 * Оплата LiqPay: створення платіжної сесії.
 */
import express from 'express';
import { PAYMENT_STATUS, REFUND_STATUS } from '../payment-provider.js';
import {
  frontendUrl,
  allowedOrigins,
  PAYMENT_STATE_PENDING,
  ONLINE_PAYMENT_PROVIDER,
} from '../lib/config.js';
import { isOnlinePaymentMethod } from '../lib/order-status.js';
import { paymentSessionRateLimiter } from '../lib/rate-limit.js';
import { buildLiqPaySignature, resolvePayTypes, buildLiqPayCheckoutResponse } from '../lib/liqpay.js';
import { buildIdempotentOrderNumber, buildPaymentRequestHash } from '../lib/order-helpers.js';

export function createPaymentsRouter({ buildOrderDraftFromPayload, optionalAuth, prisma, recordPaymentLog }) {
  const router = express.Router();

  router.post('/api/payments/liqpay/create-session', paymentSessionRateLimiter, optionalAuth, async (req, res) => {
    try {
      // користувач береться із сесії, а не з тіла запиту
      const draftPayload = { ...(req.body || {}), userId: req.auth?.user?.id || null };
      const publicKey = process.env.LIQPAY_PUBLIC_KEY;
      const privateKey = process.env.LIQPAY_PRIVATE_KEY;

      if (!publicKey || !privateKey) {
        return res.status(500).json({ error: 'LiqPay keys are not configured on payment server.' });
      }

      const idempotentOrderNumber = buildIdempotentOrderNumber(req.body?.idempotencyKey);
      if (idempotentOrderNumber) {
        const [existingOrder, existingPendingPayment] = await Promise.all([
          prisma.order.findUnique({
            where: { order_number: idempotentOrderNumber },
            select: { id: true, order_number: true },
          }),
          prisma.pendingPayment.findUnique({
            where: { order_number: idempotentOrderNumber },
          }),
        ]);

        if (existingOrder) {
          return res.status(409).json({ error: 'Замовлення для цієї оплати вже створено', orderNumber: existingOrder.order_number });
        }

        if (existingPendingPayment && existingPendingPayment.status === PAYMENT_STATE_PENDING) {
          const retryDraft = await buildOrderDraftFromPayload(draftPayload);
          const retryRequestHash = buildPaymentRequestHash(retryDraft);

          if (existingPendingPayment.request_hash && existingPendingPayment.request_hash !== retryRequestHash) {
            return res.status(409).json({ error: 'Дані оплати змінилися. Оновіть checkout і спробуйте ще раз.' });
          }

          return res.json(buildLiqPayCheckoutResponse({
            publicKey,
            privateKey,
            draft: {
              orderNumber: existingPendingPayment.order_number,
              total: existingPendingPayment.total_amount,
              paymentMethodKey: existingPendingPayment.payment_method_key,
            },
            requestBody: req.body || {},
          }));
        }
      }

      const draft = await buildOrderDraftFromPayload(draftPayload);
      if (!isOnlinePaymentMethod(draft.paymentMethodKey)) {
        return res.status(400).json({ error: 'Only online payment methods can create a payment session' });
      }

      const pendingPaymentData = {
        order_number: draft.orderNumber,
        request_hash: buildPaymentRequestHash(draft),
        user_id: draft.safeUserId,
        customer_name: draft.customerName,
        customer_email: draft.customerEmail,
        customer_phone: draft.customerPhone,
        payment_method: draft.paymentMethod || draft.paymentMethodKey,
        payment_method_key: draft.paymentMethodKey,
        delivery_method: draft.deliveryMethod,
        delivery_method_key: draft.deliveryMethodKey,
        shipping_data: draft.shippingData,
        items_data: draft.itemsData,
        promo_code: draft.promoCode || null,
        subtotal_amount: draft.subtotal,
        discount_amount: draft.discountAmount,
        delivery_cost: draft.deliveryCost,
        total_amount: draft.total,
        items_count: draft.itemsCount,
        provider: ONLINE_PAYMENT_PROVIDER,
        provider_status: 'prepared',
        payment_status: PAYMENT_STATUS.PENDING,
        status: PAYMENT_STATE_PENDING,
        refund_amount: 0,
        refund_status: REFUND_STATUS.NONE,
        refund_reason: null,
        transaction_id: null,
        paid_at: null,
        order_id: null,
      };

      const pendingPayment = await prisma.pendingPayment.upsert({
        where: { order_number: draft.orderNumber },
        create: pendingPaymentData,
        update: pendingPaymentData,
      });

      await recordPaymentLog({
        pendingPaymentId: pendingPayment.id,
        provider: ONLINE_PAYMENT_PROVIDER,
        action: 'create_session',
        status: PAYMENT_STATUS.PENDING,
        amount: draft.total,
        message: 'Створено сесію онлайн-оплати',
        metadata: {
          orderNumber: draft.orderNumber,
          paymentMethod: draft.paymentMethodKey,
        },
      });

      return res.json(buildLiqPayCheckoutResponse({
        publicKey,
        privateKey,
        draft,
        requestBody: req.body || {},
      }));

      const { paymentMethod, description, successUrl } = req.body || {};
      let resultUrl = `${frontendUrl}/order-success?orderId=${encodeURIComponent(draft.orderNumber)}&source=liqpay`;

      if (String(successUrl || '').trim()) {
        try {
          const normalizedResultUrl = new URL(String(successUrl).trim(), frontendUrl);
          if (!allowedOrigins.has(normalizedResultUrl.origin)) {
            return res.status(400).json({ error: 'Некоректний домен повернення після онлайн-оплати' });
          }
          if (!normalizedResultUrl.searchParams.get('orderId')) {
            normalizedResultUrl.searchParams.set('orderId', draft.orderNumber);
          }
          if (!normalizedResultUrl.searchParams.get('source')) {
            normalizedResultUrl.searchParams.set('source', 'liqpay');
          }
          resultUrl = normalizedResultUrl.toString();
        } catch {
          return res.status(400).json({ error: 'Некоректний successUrl для онлайн-оплати' });
        }
      }

      const payload = {
        public_key: publicKey,
        version: '3',
        action: 'pay',
        amount: String(draft.total),
        currency: 'UAH',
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
      const signature = buildLiqPaySignature(privateKey, data);

      return res.json({
        checkoutUrl: 'https://www.liqpay.ua/api/3/checkout',
        data,
        signature,
        orderNumber: draft.orderNumber,
      });
    } catch (error) {
      console.error('[server] create liqpay session error:', error);
      return res.status(error?.statusCode || 500).json({ error: error?.message || 'Failed to create payment session' });
    }
  });

  return router;
}
