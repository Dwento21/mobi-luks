/**
 * Вебхук LiqPay: підтвердження оплати, створення замовлення, повернення коштів.
 */
import express from 'express';
import { normalizeDeliveryMethodKey } from '../../lib/commerce.js';
import { roundCurrency } from '../../lib/utils.js';
import { PAYMENT_STATUS, REFUND_STATUS } from '../payment-provider.js';
import {
  ORDER_STATUS_PENDING,
  ORDER_STATUS_REFUNDED,
  ORDER_STATUS_ERROR,
  PAYMENT_STATE_PENDING,
  PAYMENT_STATE_SUCCEEDED,
  PAYMENT_STATE_FAILED,
  PAYMENT_STATE_CANCELLED,
  ONLINE_PAYMENT_PROVIDER,
} from '../lib/config.js';
import { normalizeRefundStatus } from '../lib/order-status.js';
import { toNumber } from '../lib/common.js';
import {
  buildLiqPaySignature,
  isSafeEqualString,
  resolveLiqPayPaymentState,
  resolveLiqPayPaymentStatus,
  resolveLiqPayTransactionId,
  isWebhookAmountCompatible,
} from '../lib/liqpay.js';
import { hydrateDraftFromPendingPayment, orderPaymentStateSelect } from '../lib/order-helpers.js';

// Decimal(0) у JS «правдивий», тому `refund_amount || total_amount` завжди брало 0 і відхиляло валідні refund-вебхуки
function expectedRefundAmount(order) {
  return toNumber(order?.refund_amount, 0) > 0 ? order.refund_amount : order?.total_amount;
}

export function createLiqPayWebhookRouter({ notifyPickupOrderEvent, persistOrderFromDraft, prisma, recordPaymentLog, refundPendingPaymentWithoutOrder, validateDraftStockForFulfillment }) {
  const router = express.Router();

  router.post('/api/payments/liqpay/webhook', async (req, res) => {
    try {
      const publicKey = process.env.LIQPAY_PUBLIC_KEY;
      const privateKey = process.env.LIQPAY_PRIVATE_KEY;
      const data = req.body?.data;
      const signature = req.body?.signature;
      if (!privateKey || !data || !signature) {
        return res.status(400).send('invalid');
      }

      const expected = buildLiqPaySignature(privateKey, data);
      if (!isSafeEqualString(expected, signature)) return res.status(401).send('invalid_signature');

      const decoded = JSON.parse(Buffer.from(data, 'base64').toString('utf8'));
      const orderNumber = String(decoded?.order_id || '');
      if (!orderNumber) return res.status(400).send('missing_order_id');
      const paymentState = resolveLiqPayPaymentState(decoded?.status);
      const providerPaymentStatus = resolveLiqPayPaymentStatus(decoded?.status);
      const transactionId = resolveLiqPayTransactionId(decoded);

      const result = await prisma.$transaction(async (tx) => {
        const pendingPayment = await tx.pendingPayment.findUnique({
          where: { order_number: orderNumber },
        });

        if (!pendingPayment) {
          const existingOrder = await tx.order.findUnique({
            where: { order_number: orderNumber },
            select: orderPaymentStateSelect,
          });

          if (!existingOrder) {
            return { createdOrder: null, pendingPayment: null };
          }

          if (providerPaymentStatus === PAYMENT_STATUS.REFUNDED) {
            if (!isWebhookAmountCompatible(decoded?.amount, expectedRefundAmount(existingOrder))) {
              await recordPaymentLog({
                tx,
                orderId: existingOrder.id,
                provider: ONLINE_PAYMENT_PROVIDER,
                action: 'refund_webhook_rejected',
                status: PAYMENT_STATUS.REFUND_FAILED,
                amount: roundCurrency(Math.max(0, toNumber(decoded?.amount, 0))),
                transactionId,
                message: 'LiqPay refund webhook rejected because refund amount is not compatible with expected amount',
                metadata: decoded,
              });

              return { createdOrder: existingOrder, pendingPayment: null, rejected: true };
            }

            const updatedOrder = await tx.order.update({
              where: { id: existingOrder.id },
              data: {
                status: ORDER_STATUS_REFUNDED,
                payment_provider: ONLINE_PAYMENT_PROVIDER,
                transaction_id: transactionId,
                payment_status: PAYMENT_STATUS.REFUNDED,
                refund_status: REFUND_STATUS.SUCCEEDED,
                refund_amount: roundCurrency(Math.max(0, toNumber(decoded?.amount, existingOrder.total_amount))),
                refunded_at: new Date(),
                updated_at: new Date(),
              },
              select: orderPaymentStateSelect,
            });

            await recordPaymentLog({
              tx,
              orderId: updatedOrder.id,
              provider: ONLINE_PAYMENT_PROVIDER,
              action: 'refund_webhook',
              status: String(decoded?.status || '') || PAYMENT_STATUS.REFUNDED,
              amount: updatedOrder.refund_amount,
              transactionId,
              message: 'Провайдер підтвердив повернення коштів',
              metadata: decoded,
            });

            return { createdOrder: updatedOrder, pendingPayment: null };
          }

          if (providerPaymentStatus === PAYMENT_STATUS.FAILED && normalizeRefundStatus(existingOrder.refund_status) === REFUND_STATUS.PENDING) {
            const updatedOrder = await tx.order.update({
              where: { id: existingOrder.id },
              data: {
                status: ORDER_STATUS_ERROR,
                payment_status: PAYMENT_STATUS.REFUND_FAILED,
                refund_status: REFUND_STATUS.FAILED,
                updated_at: new Date(),
              },
              select: orderPaymentStateSelect,
            });

            await recordPaymentLog({
              tx,
              orderId: updatedOrder.id,
              provider: ONLINE_PAYMENT_PROVIDER,
              action: 'refund_webhook',
              status: PAYMENT_STATUS.REFUND_FAILED,
              amount: updatedOrder.refund_amount ?? updatedOrder.total_amount,
              transactionId,
              message: 'Провайдер повідомив про помилку повернення коштів',
              metadata: decoded,
            });

            return { createdOrder: updatedOrder, pendingPayment: null };
          }

          return { createdOrder: existingOrder, pendingPayment: null };
        }

        if (paymentState === PAYMENT_STATE_SUCCEEDED) {
          const decodedAmount = roundCurrency(toNumber(decoded?.amount, NaN));
          const pendingAmount = roundCurrency(toNumber(pendingPayment.total_amount, NaN));
          const decodedCurrency = String(decoded?.currency || '').trim().toUpperCase();
          const decodedPublicKey = String(decoded?.public_key || '').trim();

          if (!Number.isFinite(decodedAmount) || decodedAmount !== pendingAmount || decodedCurrency !== 'UAH') {
            await tx.pendingPayment.update({
              where: { id: pendingPayment.id },
              data: {
                provider_status: String(decoded?.status || '') || null,
                transaction_id: transactionId,
                payment_status: PAYMENT_STATUS.FAILED,
                status: PAYMENT_STATE_FAILED,
              },
            });

            await recordPaymentLog({
              tx,
              pendingPaymentId: pendingPayment.id,
              provider: ONLINE_PAYMENT_PROVIDER,
              action: 'payment_webhook_rejected',
              status: PAYMENT_STATUS.FAILED,
              amount: decodedAmount,
              transactionId,
              message: 'LiqPay webhook rejected because amount or currency does not match pending payment',
              metadata: {
                orderNumber,
                expectedAmount: pendingAmount,
                receivedAmount: decodedAmount,
                receivedCurrency: decodedCurrency,
              },
            });

            return { createdOrder: null, pendingPayment: null, rejected: true };
          }

          if (publicKey && decodedPublicKey && decodedPublicKey !== publicKey) {
            await recordPaymentLog({
              tx,
              pendingPaymentId: pendingPayment.id,
              provider: ONLINE_PAYMENT_PROVIDER,
              action: 'payment_webhook_rejected',
              status: PAYMENT_STATUS.FAILED,
              amount: decodedAmount,
              transactionId,
              message: 'LiqPay webhook rejected because public key does not match',
              metadata: {
                orderNumber,
              },
            });

            return { createdOrder: null, pendingPayment: null, rejected: true };
          }
        }

        const linkedOrder = pendingPayment.order_id
          ? await tx.order.findUnique({ where: { id: pendingPayment.order_id }, select: orderPaymentStateSelect })
          : await tx.order.findUnique({ where: { order_number: orderNumber }, select: orderPaymentStateSelect });

        if (linkedOrder && providerPaymentStatus === PAYMENT_STATUS.REFUNDED) {
          if (!isWebhookAmountCompatible(decoded?.amount, expectedRefundAmount(linkedOrder))) {
            await recordPaymentLog({
              tx,
              orderId: linkedOrder.id,
              pendingPaymentId: pendingPayment.id,
              provider: ONLINE_PAYMENT_PROVIDER,
              action: 'refund_webhook_rejected',
              status: PAYMENT_STATUS.REFUND_FAILED,
              amount: roundCurrency(Math.max(0, toNumber(decoded?.amount, 0))),
              transactionId,
              message: 'LiqPay refund webhook rejected because refund amount is not compatible with expected amount',
              metadata: decoded,
            });

            return { createdOrder: linkedOrder, pendingPayment, rejected: true };
          }

          const updatedOrder = await tx.order.update({
            where: { id: linkedOrder.id },
            data: {
              status: ORDER_STATUS_REFUNDED,
              payment_provider: ONLINE_PAYMENT_PROVIDER,
              transaction_id: transactionId,
              payment_status: PAYMENT_STATUS.REFUNDED,
              refund_status: REFUND_STATUS.SUCCEEDED,
              refund_amount: roundCurrency(Math.max(0, toNumber(decoded?.amount, linkedOrder.total_amount))),
              refunded_at: new Date(),
              updated_at: new Date(),
            },
            select: orderPaymentStateSelect,
          });

          const updatedPending = await tx.pendingPayment.update({
            where: { id: pendingPayment.id },
            data: {
              provider_status: String(decoded?.status || '') || null,
              transaction_id: transactionId,
              payment_status: PAYMENT_STATUS.REFUNDED,
              status: PAYMENT_STATUS.REFUNDED,
              refunded_at: new Date(),
              refund_amount: roundCurrency(Math.max(0, toNumber(decoded?.amount, linkedOrder.total_amount))),
              refund_status: REFUND_STATUS.SUCCEEDED,
              order_id: updatedOrder.id,
            },
          });

          await recordPaymentLog({
            tx,
            orderId: updatedOrder.id,
            pendingPaymentId: updatedPending.id,
            provider: ONLINE_PAYMENT_PROVIDER,
            action: 'refund_webhook',
            status: PAYMENT_STATUS.REFUNDED,
            amount: updatedOrder.refund_amount,
            transactionId,
            message: 'Провайдер підтвердив повернення коштів',
            metadata: decoded,
          });

          return { createdOrder: updatedOrder, pendingPayment: updatedPending };
        }

        if (linkedOrder && providerPaymentStatus === PAYMENT_STATUS.FAILED && normalizeRefundStatus(linkedOrder.refund_status) === REFUND_STATUS.PENDING) {
          const updatedOrder = await tx.order.update({
            where: { id: linkedOrder.id },
            data: {
              status: ORDER_STATUS_ERROR,
              payment_status: PAYMENT_STATUS.REFUND_FAILED,
              refund_status: REFUND_STATUS.FAILED,
              updated_at: new Date(),
            },
            select: orderPaymentStateSelect,
          });

          const updatedPending = await tx.pendingPayment.update({
            where: { id: pendingPayment.id },
            data: {
              provider_status: String(decoded?.status || '') || null,
              transaction_id: transactionId,
              payment_status: PAYMENT_STATUS.REFUND_FAILED,
              status: PAYMENT_STATUS.FAILED,
              refund_status: REFUND_STATUS.FAILED,
              order_id: updatedOrder.id,
            },
          });

          await recordPaymentLog({
            tx,
            orderId: updatedOrder.id,
            pendingPaymentId: updatedPending.id,
            provider: ONLINE_PAYMENT_PROVIDER,
            action: 'refund_webhook',
            status: PAYMENT_STATUS.REFUND_FAILED,
            amount: updatedOrder.refund_amount ?? updatedOrder.total_amount,
            transactionId,
            message: 'Провайдер повідомив про помилку повернення коштів',
            metadata: decoded,
          });

          return { createdOrder: updatedOrder, pendingPayment: updatedPending };
        }

        if (paymentState === PAYMENT_STATE_PENDING) {
          const updatedPending = await tx.pendingPayment.update({
            where: { id: pendingPayment.id },
            data: {
              provider_status: String(decoded?.status || '') || null,
              transaction_id: transactionId,
              payment_status: providerPaymentStatus,
              status: PAYMENT_STATE_PENDING,
            },
          });

          await recordPaymentLog({
            tx,
            pendingPaymentId: updatedPending.id,
            provider: ONLINE_PAYMENT_PROVIDER,
            action: 'payment_webhook',
            status: PAYMENT_STATUS.PENDING,
            amount: updatedPending.total_amount,
            transactionId,
            message: 'Платіж ще очікує підтвердження провайдера',
            metadata: decoded,
          });

          return { createdOrder: null, pendingPayment: updatedPending };
        }

        if (paymentState === PAYMENT_STATE_FAILED || paymentState === PAYMENT_STATE_CANCELLED) {
          const updatedPending = await tx.pendingPayment.update({
            where: { id: pendingPayment.id },
            data: {
              provider_status: String(decoded?.status || '') || null,
              transaction_id: transactionId,
              payment_status: providerPaymentStatus,
              status: paymentState,
            },
          });

          await recordPaymentLog({
            tx,
            pendingPaymentId: updatedPending.id,
            provider: ONLINE_PAYMENT_PROVIDER,
            action: 'payment_webhook',
            status: providerPaymentStatus,
            amount: updatedPending.total_amount,
            transactionId,
            message: paymentState === PAYMENT_STATE_CANCELLED ? 'Користувач скасував оплату' : 'Провайдер відхилив оплату',
            metadata: decoded,
          });

          return { createdOrder: null, pendingPayment: updatedPending };
        }

        const existingOrder = linkedOrder;

        if (existingOrder) {
          const updatedOrder = await tx.order.update({
            where: { id: existingOrder.id },
            data: {
              payment_provider: ONLINE_PAYMENT_PROVIDER,
              transaction_id: transactionId,
              payment_status: providerPaymentStatus,
              paid_at: providerPaymentStatus === PAYMENT_STATUS.PAID || providerPaymentStatus === PAYMENT_STATUS.AUTHORIZED ? new Date() : existingOrder.paid_at,
              updated_at: new Date(),
            },
            select: orderPaymentStateSelect,
          });

          const updatedPending = await tx.pendingPayment.update({
            where: { id: pendingPayment.id },
            data: {
              status: PAYMENT_STATE_SUCCEEDED,
              provider_status: String(decoded?.status || '') || null,
              transaction_id: transactionId,
              payment_status: providerPaymentStatus,
              paid_at: new Date(),
              order_id: updatedOrder.id,
            },
          });

          await recordPaymentLog({
            tx,
            orderId: updatedOrder.id,
            pendingPaymentId: updatedPending.id,
            provider: ONLINE_PAYMENT_PROVIDER,
            action: 'payment_webhook',
            status: providerPaymentStatus,
            amount: updatedPending.total_amount,
            transactionId,
            message: 'Провайдер підтвердив оплату замовлення',
            metadata: decoded,
          });

          return { createdOrder: updatedOrder, pendingPayment: updatedPending };
        }

        const draft = hydrateDraftFromPendingPayment(pendingPayment);
        draft.paymentProvider = ONLINE_PAYMENT_PROVIDER;
        draft.transactionId = transactionId;
        draft.paymentStatus = providerPaymentStatus;
        draft.paidAt = new Date();
        try {
          await validateDraftStockForFulfillment(draft, tx);
        } catch (stockError) {
          const updatedPending = await tx.pendingPayment.update({
            where: { id: pendingPayment.id },
            data: {
              status: PAYMENT_STATE_SUCCEEDED,
              provider_status: String(decoded?.status || '') || null,
              transaction_id: transactionId,
              payment_status: providerPaymentStatus,
              paid_at: new Date(),
              refund_status: REFUND_STATUS.PENDING,
              refund_amount: roundCurrency(Math.max(0, toNumber(pendingPayment.total_amount, 0))),
              refund_reason: stockError?.message || 'Оплату отримано, але товару недостатньо на складі',
            },
          });

          await recordPaymentLog({
            tx,
            pendingPaymentId: updatedPending.id,
            provider: ONLINE_PAYMENT_PROVIDER,
            action: 'payment_stock_validation_failed',
            status: PAYMENT_STATUS.REFUND_PENDING,
            amount: updatedPending.total_amount,
            transactionId,
            message: stockError?.message || 'Оплату отримано, але товару недостатньо на складі',
            metadata: {
              orderNumber,
              providerStatus: decoded?.status || '',
            },
          });

          return {
            createdOrder: null,
            pendingPayment: updatedPending,
            needsManualRefund: true,
          };
        }
        const createdOrder = await persistOrderFromDraft(draft, { tx, status: ORDER_STATUS_PENDING });
        const updatedPending = await tx.pendingPayment.update({
          where: { id: pendingPayment.id },
          data: {
            status: PAYMENT_STATE_SUCCEEDED,
            provider_status: String(decoded?.status || '') || null,
            transaction_id: transactionId,
            payment_status: providerPaymentStatus,
            paid_at: new Date(),
            order_id: createdOrder.id,
          },
        });

        await recordPaymentLog({
          tx,
          orderId: createdOrder.id,
          pendingPaymentId: updatedPending.id,
          provider: ONLINE_PAYMENT_PROVIDER,
          action: 'payment_webhook',
          status: providerPaymentStatus,
          amount: updatedPending.total_amount,
          transactionId,
          message: 'Провайдер підтвердив оплату замовлення',
          metadata: decoded,
        });

        return { createdOrder, pendingPayment: updatedPending };
      });

      if (
        result?.createdOrder
        && result?.pendingPayment
        && result.pendingPayment.status === PAYMENT_STATE_SUCCEEDED
        && normalizeDeliveryMethodKey(result.pendingPayment.delivery_method_key || result.pendingPayment.delivery_method) === 'pickup'
      ) {
        notifyPickupOrderEvent({
          actionLabel: 'Нове замовлення на самовивіз',
          orderNumber: result.createdOrder.order_number,
          pickupStore: result.pendingPayment.shipping_data?.city || '',
          pickupAddress: result.pendingPayment.shipping_data?.branch || '',
          customerName: result.pendingPayment.customer_name,
          customerPhone: result.pendingPayment.customer_phone,
          status: ORDER_STATUS_PENDING,
          paymentStatus: result.createdOrder.payment_status,
          total: result.createdOrder.total_amount,
        }).catch(() => {});
      }

      if (result?.needsManualRefund && result?.pendingPayment) {
        refundPendingPaymentWithoutOrder(result.pendingPayment, {
          reason: result.pendingPayment.refund_reason || 'Оплату отримано, але товару недостатньо на складі',
        }).catch((refundError) => {
          console.error('[server] auto refund after stock validation failed:', refundError);
        });
      }

      return res.send('ok');
    } catch (error) {
      console.error('[server] webhook error:', error);
      return res.status(500).send('error');
    }
  });

  return router;
}
