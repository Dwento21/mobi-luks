/**
 * Скасування замовлення з поверненням коштів і залишків.
 */
import { roundCurrency } from '../../lib/utils.js';
import { createPaymentProviderService, PAYMENT_STATUS, REFUND_STATUS } from '../payment-provider.js';
import {
  ORDER_STATUS_DELIVERED,
  ORDER_STATUS_PICKUP_COMPLETED,
  ORDER_STATUS_CANCELLED,
  ORDER_STATUS_REFUND_PENDING,
  ORDER_STATUS_REFUNDED,
} from './config.js';
import {
  normalizeOrderStatusValue,
  isPickupOrder,
  normalizePaymentProvider,
  normalizePaymentStatus,
  normalizeRefundStatus,
  isOnlinePaymentProvider,
  shouldAttemptVoid,
  shouldAttemptRefund,
} from './order-status.js';
import { toNumber, createHttpError } from './common.js';
import {
  orderPaymentStateSelect,
  buildCancellationReason,
  resolveOrderPaymentProvider,
  buildOrderPaymentUpdateFromProviderResult,
} from './order-helpers.js';
import { restoreProductStockForOrder } from './order-stock.js';

export function createOrderCancellationService({ notifyPickupOrderEvent, prisma, recordPaymentLog }) {
  async function applyOrderCancellationFlow(order, { actorType = 'user', reason = '' } = {}) {
    const currentStatus = normalizeOrderStatusValue(order?.status);

    if (currentStatus === ORDER_STATUS_DELIVERED || currentStatus === ORDER_STATUS_PICKUP_COMPLETED) {
      throw createHttpError('Не можна скасувати вже завершене замовлення', 409);
    }

    if (currentStatus === ORDER_STATUS_REFUND_PENDING) {
      return {
        actionTaken: 'refund_pending',
        customerMessage: 'Повернення коштів уже обробляється.',
        updatedOrder: order,
        providerStatus: null,
      };
    }

    if (currentStatus === ORDER_STATUS_REFUNDED) {
      return {
        actionTaken: 'already_refunded',
        customerMessage: 'Кошти вже повернено на карту клієнта.',
        updatedOrder: order,
        providerStatus: null,
      };
    }

    const paymentProvider = resolveOrderPaymentProvider(order);
    const paymentStatus = normalizePaymentStatus(order?.payment_status, PAYMENT_STATUS.PENDING);
    const normalizedReason = buildCancellationReason(actorType, reason);
    let providerResult = null;
    let updatePayload = {
      status: ORDER_STATUS_CANCELLED,
      payment_provider: paymentProvider,
      payment_status: paymentStatus,
      refund_status: normalizeRefundStatus(order?.refund_status, REFUND_STATUS.NONE),
      refund_amount: roundCurrency(Math.max(0, toNumber(order?.refund_amount, 0))),
      refund_reason: normalizedReason,
      refunded_at: order?.refunded_at || null,
      updated_at: new Date(),
    };
    let actionTaken = 'cancel';
    let customerMessage = 'Замовлення успішно скасовано.';
    let providerStatus = null;
    const shouldRestoreStock = !order?.stock_restored_at;

    if (isOnlinePaymentProvider(paymentProvider) && shouldAttemptVoid(paymentStatus)) {
      const providerService = createPaymentProviderService(paymentProvider);
      providerResult = await providerService.cancelAuthorizedPayment({
        orderNumber: order.order_number,
        transactionId: order.transaction_id,
        amount: order.total_amount,
        reason: normalizedReason,
      });

      if (!providerResult?.ok) {
        throw createHttpError('Не вдалося скасувати авторизацію платежу', 502);
      }

      const providerUpdate = buildOrderPaymentUpdateFromProviderResult(order, providerResult, { actorType, reason: normalizedReason });
      updatePayload = providerUpdate.data;
      actionTaken = providerUpdate.actionTaken;
      customerMessage = providerUpdate.customerMessage;
      providerStatus = providerUpdate.providerStatus;
    } else if (isOnlinePaymentProvider(paymentProvider) && shouldAttemptRefund(paymentStatus)) {
      const providerService = createPaymentProviderService(paymentProvider);
      providerResult = await providerService.refundCapturedPayment({
        orderNumber: order.order_number,
        transactionId: order.transaction_id,
        amount: order.total_amount,
        reason: normalizedReason,
      });

      if (!providerResult?.ok) {
        throw createHttpError('Не вдалося запустити повернення коштів', 502);
      }

      const providerUpdate = buildOrderPaymentUpdateFromProviderResult(order, providerResult, { actorType, reason: normalizedReason });
      updatePayload = providerUpdate.data;
      actionTaken = providerUpdate.actionTaken;
      customerMessage = providerUpdate.customerMessage;
      providerStatus = providerUpdate.providerStatus;
    } else if (paymentStatus === PAYMENT_STATUS.REFUNDED || normalizeRefundStatus(order?.refund_status) === REFUND_STATUS.SUCCEEDED) {
      updatePayload = {
        ...updatePayload,
        status: ORDER_STATUS_REFUNDED,
        payment_status: PAYMENT_STATUS.REFUNDED,
        refund_status: REFUND_STATUS.SUCCEEDED,
        refund_amount: roundCurrency(Math.max(0, toNumber(order?.refund_amount, order?.total_amount))),
        refunded_at: order?.refunded_at || new Date(),
      };
      actionTaken = 'already_refunded';
      customerMessage = 'Кошти вже повернено на карту клієнта.';
    } else if (isOnlinePaymentProvider(paymentProvider) && paymentStatus === PAYMENT_STATUS.PENDING) {
      updatePayload = {
        ...updatePayload,
        payment_status: PAYMENT_STATUS.CANCELLED,
      };
      customerMessage = 'Оплату не завершено. Замовлення скасовано.';
    }

    const updatedOrder = await prisma.$transaction(async (tx) => {
      // Атомарно «захоплюємо» право на повернення залишків: лише одна паралельна
      // транзакція побачить stock_restored_at = null і отримає count = 1.
      let restoreStock = false;
      if (shouldRestoreStock) {
        const claim = await tx.order.updateMany({
          where: { id: order.id, stock_restored_at: null },
          data: { stock_restored_at: new Date() },
        });
        restoreStock = claim.count === 1;
      }

      const nextOrder = await tx.order.update({
        where: { id: order.id },
        data: updatePayload,
        select: orderPaymentStateSelect,
      });

      if (restoreStock) {
        await restoreProductStockForOrder(tx, order.id);
      }

      await tx.pendingPayment.updateMany({
        where: {
          OR: [
            { order_id: order.id },
            { order_number: order.order_number },
          ],
        },
        data: {
          provider: normalizePaymentProvider(nextOrder.payment_provider),
          transaction_id: nextOrder.transaction_id || null,
          provider_status: providerStatus || undefined,
          payment_status: normalizePaymentStatus(nextOrder.payment_status, PAYMENT_STATUS.PENDING),
          status: normalizePaymentStatus(nextOrder.payment_status, PAYMENT_STATUS.PENDING),
          paid_at: nextOrder.paid_at || null,
          refunded_at: nextOrder.refunded_at || null,
          refund_amount: roundCurrency(Math.max(0, toNumber(nextOrder.refund_amount, 0))),
          refund_status: normalizeRefundStatus(nextOrder.refund_status, REFUND_STATUS.NONE),
          refund_reason: nextOrder.refund_reason || null,
          order_id: order.id,
        },
      });

      await recordPaymentLog({
        tx,
        orderId: order.id,
        provider: normalizePaymentProvider(nextOrder.payment_provider),
        action: actionTaken,
        status: providerStatus || normalizePaymentStatus(nextOrder.payment_status, PAYMENT_STATUS.PENDING),
        amount: nextOrder.refund_amount ?? order.total_amount,
        transactionId: nextOrder.transaction_id || null,
        reason: normalizedReason,
        message: customerMessage,
        metadata: {
          actorType,
          previousStatus: order.status,
          previousPaymentStatus: order.payment_status,
          stockRestored: shouldRestoreStock,
        },
      });

      return nextOrder;
    });

    const updatedStatus = normalizeOrderStatusValue(updatedOrder.status);
    if (
      isPickupOrder(updatedOrder)
      && [ORDER_STATUS_CANCELLED, ORDER_STATUS_REFUND_PENDING, ORDER_STATUS_REFUNDED].includes(updatedStatus)
    ) {
      notifyPickupOrderEvent({
        actionLabel: actorType === 'admin' ? 'Замовлення на самовивіз скасовано адміністратором' : 'Замовлення на самовивіз скасовано клієнтом',
        orderNumber: updatedOrder.order_number,
        pickupStore: updatedOrder.shipping_city,
        pickupAddress: updatedOrder.shipping_branch,
        customerName: updatedOrder.customer_name,
        customerPhone: updatedOrder.customer_phone,
        status: updatedOrder.status,
        paymentStatus: updatedOrder.payment_status,
        total: updatedOrder.total_amount,
        isCritical: true,
      }).catch(() => {});
    }

    return {
      actionTaken,
      customerMessage,
      updatedOrder,
      providerStatus,
      providerResult,
    };
  }

  return { applyOrderCancellationFlow };
}
