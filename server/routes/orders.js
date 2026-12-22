/**
 * Замовлення користувача: створення, історія, статус, скасування.
 */
import { publicErrorMessage } from '../lib/common.js';
import express from 'express';
import { PAYMENT_PROVIDER, PAYMENT_STATUS, REFUND_STATUS } from '../payment-provider.js';
import { ORDER_STATUS_PENDING, ORDER_STATUS_CANCELLED, PAYMENT_STATE_PENDING } from '../lib/config.js';
import {
  normalizeOrderStatusValue,
  isOnlinePaymentMethod,
  normalizePaymentStatus,
  normalizeRefundStatus,
} from '../lib/order-status.js';
import { jsonSafe } from '../lib/common.js';
import { requireCsrf } from '../lib/security.js';
import { orderRateLimiter, orderStatusRateLimiter } from '../lib/rate-limit.js';
import { getDeliveryCost, normalizeDeliveryMethodKey } from '../../lib/commerce.js';
import {
  buildIdempotentOrderNumber,
  buildOrderCreateResponse,
  orderPaymentStateSelect,
} from '../lib/order-helpers.js';

export function createOrdersRouter({ applyOrderCancellationFlow, buildOrderDraftFromPayload, notifyPickupOrderEvent, optionalAuth, persistOrderFromDraft, prisma, recordPaymentLog, requireAuth }) {
  const router = express.Router();

  // Повтор запиту з тим самим ключем повертає раніше створене замовлення — лише його власнику.
  // 'conflict': ключ уже використано іншим користувачем (чужі дані не віддаємо).
  async function findIdempotentReplay(orderNumber, authUserId) {
    const existing = await prisma.order.findUnique({ where: { order_number: orderNumber }, include: { items: true } });
    if (!existing) return null;
    if (existing.user_id && existing.user_id !== authUserId) return 'conflict';

    // суми для відповіді відновлюємо із збережених позицій (в Order окремих колонок немає)
    const subtotal = (existing.items || []).reduce((sum, item) => sum + Number(item.price || 0) * Number(item.quantity || 0), 0);
    const deliveryCost = getDeliveryCost(normalizeDeliveryMethodKey(existing.delivery_method), subtotal);
    const total = Number(existing.total_amount || 0);
    const discountAmount = Math.max(0, Math.round((subtotal + deliveryCost - total) * 100) / 100);
    return buildOrderCreateResponse(existing, { subtotal, discountAmount, deliveryCost });
  }

  router.post('/api/orders/create', orderRateLimiter, optionalAuth, async (req, res) => {
    try {
      const idempotentOrderNumber = buildIdempotentOrderNumber(req.body?.idempotencyKey);
      const authUserId = req.auth?.user?.id || null;
      if (idempotentOrderNumber) {
        const replay = await findIdempotentReplay(idempotentOrderNumber, authUserId);
        if (replay === 'conflict') return res.status(409).json({ error: 'Idempotency key is already used' });
        if (replay) return res.json(replay);
      }

      // користувач береться із сесії, а не з тіла запиту (інакше замовлення можна підкинути в чужу історію)
      const draft = await buildOrderDraftFromPayload({ ...(req.body || {}), userId: req.auth?.user?.id || null });
      if (isOnlinePaymentMethod(draft.paymentMethodKey)) {
        return res.status(400).json({ error: 'Online payment orders are created only after successful payment confirmation' });
      }

      let createdOrder;
      try {
        createdOrder = await prisma.$transaction(async (tx) => {
        const order = await persistOrderFromDraft(draft, { tx });
        await recordPaymentLog({
          tx,
          orderId: order.id,
          provider: PAYMENT_PROVIDER.OFFLINE,
          action: 'create_order',
          status: PAYMENT_STATUS.PENDING,
          amount: order.total_amount,
          message: 'Створено замовлення з оплатою при отриманні або безготівково',
          metadata: {
            orderNumber: order.order_number,
            deliveryMethod: draft.deliveryMethodKey,
          },
        });
        return order;
        });
      } catch (txError) {
        // паралельний запит із тим самим ключем уже створив замовлення (унікальний order_number) — віддаємо його
        if (txError?.code === 'P2002' && idempotentOrderNumber) {
          const replay = await findIdempotentReplay(idempotentOrderNumber, authUserId);
          if (replay && replay !== 'conflict') return res.json(replay);
          if (replay === 'conflict') return res.status(409).json({ error: 'Idempotency key is already used' });
        }
        throw txError;
      }

      if (draft.deliveryMethodKey === 'pickup') {
        notifyPickupOrderEvent({
          actionLabel: '\u041d\u043e\u0432\u0435 \u0437\u0430\u043c\u043e\u0432\u043b\u0435\u043d\u043d\u044f \u043d\u0430 \u0441\u0430\u043c\u043e\u0432\u0438\u0432\u0456\u0437',
          orderNumber: createdOrder.order_number,
          pickupStore: draft.shippingData.city,
          pickupAddress: draft.shippingData.branch,
          customerName: draft.customerName,
          customerPhone: draft.customerPhone,
          status: ORDER_STATUS_PENDING,
          paymentStatus: createdOrder.payment_status,
          total: createdOrder.total_amount,
        }).catch(() => {});
      }
      return res.json(buildOrderCreateResponse(createdOrder, draft));
    } catch (error) {
      console.error('[server] create order error:', error);
      return res.status(error?.statusCode || 500).json({ error: publicErrorMessage(error, 'Failed to create order') });
    }
  });

  router.get('/api/orders/my', requireAuth, async (req, res) => {
    try {
      // Лише замовлення, прив'язані до акаунта. Звіряти за email/телефоном не можна: вони не верифікуються,
      // тож будь-хто, зареєструвавшись з чужим номером, побачив би чужі замовлення.
      const authUserId = req.auth?.user?.id || null;
      if (!authUserId) {
        return res.json({ orders: [] });
      }

      const orders = await prisma.order.findMany({
        where: { user_id: authUserId },
        include: {
          items: {
            orderBy: { id: 'asc' },
          },
        },
        orderBy: { created_at: 'desc' },
      });

      const normalizedOrders = orders.map((order) => ({
        ...order,
        order_items: order.items || [],
        items: undefined,
      }));

      return res.json(jsonSafe({ orders: normalizedOrders }));
    } catch (error) {
      console.error('[server] my orders error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to fetch orders') });
    }
  });

  router.get('/api/orders/status/:orderNumber', orderStatusRateLimiter, async (req, res) => {
    try {
      const orderNumber = String(req.params.orderNumber || '').trim();
      if (!orderNumber) {
        return res.status(400).json({ error: 'Order number is required' });
      }

      const order = await prisma.order.findFirst({
        where: { order_number: orderNumber },
        select: {
          order_number: true,
          status: true,
          payment_status: true,
          refund_status: true,
          payment_method: true,
          delivery_method: true,
          created_at: true,
        },
      });

      if (order) {
        return res.json(jsonSafe({
          kind: 'order',
          orderCreated: true,
          paymentState: normalizePaymentStatus(order.payment_status, PAYMENT_STATUS.PAID),
          orderNumber: order.order_number,
          status: normalizeOrderStatusValue(order.status),
          paymentStatus: normalizePaymentStatus(order.payment_status, PAYMENT_STATUS.PAID),
          refundStatus: normalizeRefundStatus(order.refund_status, REFUND_STATUS.NONE),
          paymentMethod: order.payment_method || '',
          deliveryMethod: order.delivery_method || '',
          createdAt: order.created_at,
        }));
      }

      const pendingPayment = await prisma.pendingPayment.findFirst({
        where: { order_number: orderNumber },
        select: {
          order_number: true,
          status: true,
          provider_status: true,
          payment_status: true,
          refund_status: true,
          payment_method: true,
          delivery_method: true,
          created_at: true,
        },
      });

      if (!pendingPayment) return res.status(404).json({ error: 'Order not found' });

      return res.json(jsonSafe({
        kind: 'pending_payment',
        orderCreated: false,
        paymentState: pendingPayment.status || PAYMENT_STATE_PENDING,
        providerStatus: pendingPayment.provider_status || '',
        orderNumber: pendingPayment.order_number,
        status: pendingPayment.status || PAYMENT_STATE_PENDING,
        paymentStatus: normalizePaymentStatus(pendingPayment.payment_status, PAYMENT_STATUS.PENDING),
        refundStatus: normalizeRefundStatus(pendingPayment.refund_status, REFUND_STATUS.NONE),
        paymentMethod: pendingPayment.payment_method || '',
        deliveryMethod: pendingPayment.delivery_method || '',
        createdAt: pendingPayment.created_at,
      }));
    } catch (error) {
      console.error('[server] public order status error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to fetch order status') });
    }
  });

  router.patch('/api/orders/:orderId/cancel', requireAuth, requireCsrf, async (req, res) => {
    try {
      const orderIdRaw = Number(String(req.params.orderId || '').trim());
      if (!Number.isFinite(orderIdRaw) || orderIdRaw <= 0) {
        return res.status(400).json({ error: 'Valid orderId is required' });
      }

      const authUserId = req.auth?.user?.id || null;
      if (!authUserId) {
        return res.status(403).json({ error: 'Order access denied' });
      }

      const orderId = BigInt(Math.floor(orderIdRaw));
      const existing = await prisma.order.findFirst({
        where: {
          id: orderId,
          user_id: authUserId,
        },
        select: orderPaymentStateSelect,
      });

      if (!existing) return res.status(404).json({ error: 'Order not found' });

      const currentStatus = normalizeOrderStatusValue(existing.status);
      if (currentStatus === ORDER_STATUS_CANCELLED) {
        return res.json(jsonSafe({
          ok: true,
          alreadyCancelled: true,
          order: existing,
        }));
      }

      const result = await applyOrderCancellationFlow(existing, {
        actorType: 'user',
        reason: req.body?.reason || '',
      });

      return res.json(jsonSafe({
        ok: true,
        previousStatus: existing.status,
        action: result.actionTaken,
        customerMessage: result.customerMessage,
        order: result.updatedOrder,
      }));
    } catch (error) {
      console.error('[server] cancel my order error:', error);
      return res.status(error?.statusCode || 500).json({ error: publicErrorMessage(error, 'Failed to cancel order') });
    }
  });

  return router;
}
