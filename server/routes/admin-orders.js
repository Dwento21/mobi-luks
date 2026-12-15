/**
 * Адмінка: перегляд замовлень, зміна статусів, оплата, скасування й повернення коштів.
 */
import { publicErrorMessage } from '../lib/common.js';
import express from 'express';
import { PAYMENT_PROVIDER, PAYMENT_STATUS, REFUND_STATUS } from '../payment-provider.js';
import { ensureOrderArchiveUpToDate } from '../order-archive.js';
import { ORDER_STATUS_PICKUP_COMPLETED, ORDER_STATUS_CANCELLED } from '../lib/config.js';
import {
  normalizeOrderStatusValue,
  normalizeOrderStatusFilters,
  isPickupOrder,
  isTerminalOrderStatus,
  normalizePaymentStatus,
  normalizeRefundStatus,
  isOnlinePaymentProvider,
  shouldAttemptVoid,
  shouldAttemptRefund,
  getNextOrderStatus,
} from '../lib/order-status.js';
import { jsonSafe } from '../lib/common.js';
import { requireCsrf } from '../lib/security.js';
import { orderPaymentStateSelect, resolveOrderPaymentProvider } from '../lib/order-helpers.js';
import { requireAdmin } from '../lib/auth-guards.js';

export function createAdminOrdersRouter({ applyOrderCancellationFlow, notifyPickupOrderEvent, prisma, recordPaymentLog, requireAuth }) {
  const router = express.Router();

  router.get('/api/admin/orders', requireAuth, requireAdmin, async (req, res) => {
    try {
      await ensureOrderArchiveUpToDate(prisma);

      const search = String(req.query.search || '').trim();
      const statusValues = []
        .concat(req.query.status || [])
        .map((value) => String(value || '').trim())
        .filter(Boolean);
      const pickupStore = String(req.query.pickupStore || '').trim();
      const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
      const pageSize = Math.min(100, Math.max(1, Math.floor(Number(req.query.pageSize) || 20)));

      const where = {
        archived_at: null,
      };
      if (statusValues.length > 0 && !(statusValues.length === 1 && statusValues[0] === 'all')) {
        const normalizedStatuses = normalizeOrderStatusFilters(statusValues);
        if (normalizedStatuses.length === 0) {
          return res.status(400).json({ error: 'Unsupported status filter' });
        }
        where.status = {
          in: normalizedStatuses,
        };
      }

      if (search) {
        where.OR = [
          { order_number: { contains: search, mode: 'insensitive' } },
          { customer_name: { contains: search, mode: 'insensitive' } },
          { customer_email: { contains: search, mode: 'insensitive' } },
        ];
      }

      if (pickupStore && pickupStore !== 'all') {
        where.delivery_method = {
          in: ['\u0421\u0430\u043c\u043e\u0432\u0438\u0432\u0456\u0437', 'Pickup'],
        };
        if (pickupStore !== 'pickup-only') {
          where.shipping_city = {
            equals: pickupStore,
            mode: 'insensitive',
          };
        }
      }

      const [total, orders] = await Promise.all([
        prisma.order.count({ where }),
        prisma.order.findMany({
          where,
          include: {
            items: { orderBy: { id: 'asc' } },
          },
          orderBy: { created_at: 'desc' },
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
      ]);

      const normalizedOrders = orders.map((order) => ({
        ...order,
        order_items: order.items || [],
        items: undefined,
      }));

      return res.json(jsonSafe({
        orders: normalizedOrders,
        pagination: {
          total,
          page,
          pageSize,
          totalPages: Math.max(1, Math.ceil(total / pageSize)),
        },
      }));
    } catch (error) {
      console.error('[server] admin orders error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to fetch admin orders') });
    }
  });

  router.patch('/api/admin/orders/:orderId/mark-delivered', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const orderIdRaw = Number(String(req.params.orderId || '').trim());
      if (!Number.isFinite(orderIdRaw) || orderIdRaw <= 0) {
        return res.status(400).json({ error: 'Valid orderId is required' });
      }
      const orderId = BigInt(Math.floor(orderIdRaw));
      const existing = await prisma.order.findUnique({
        where: { id: orderId },
        select: {
          id: true,
          status: true,
          order_number: true,
          delivery_method: true,
          shipping_city: true,
          shipping_branch: true,
          customer_name: true,
          customer_phone: true,
          total_amount: true,
          payment_status: true,
        },
      });
      if (!existing) return res.status(404).json({ error: 'Order not found' });
      const pickupOrder = isPickupOrder(existing);
      if (isTerminalOrderStatus(existing.status)) {
        return res.json(jsonSafe({
          ok: true,
          alreadyDelivered: true,
          status: normalizeOrderStatusValue(existing.status),
          isPickupOrder: pickupOrder,
        }));
      }
      const nextStatus = getNextOrderStatus(existing);
      const updated = await prisma.order.update({
        where: { id: orderId },
        data: {
          status: nextStatus,
          updated_at: new Date(),
        },
        select: orderPaymentStateSelect,
      });
      if (pickupOrder && nextStatus === ORDER_STATUS_PICKUP_COMPLETED) {
        notifyPickupOrderEvent({
          actionLabel: '\u0417\u0430\u043c\u043e\u0432\u043b\u0435\u043d\u043d\u044f \u0432\u0438\u0434\u0430\u043d\u043e \u043a\u043b\u0456\u0454\u043d\u0442\u0443',
          orderNumber: existing.order_number,
          pickupStore: existing.shipping_city,
          pickupAddress: existing.shipping_branch,
          customerName: existing.customer_name,
          customerPhone: existing.customer_phone,
          status: nextStatus,
          paymentStatus: existing.payment_status,
          total: existing.total_amount,
        }).catch(() => {});
      }
      return res.json(jsonSafe({
        ok: true,
        previousStatus: existing.status,
        isPickupOrder: pickupOrder,
        order: updated,
      }));
    } catch (error) {
      console.error('[server] mark delivered error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to update order status') });
    }
  });

  router.patch('/api/admin/orders/:orderId/mark-paid', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const orderIdRaw = Number(String(req.params.orderId || '').trim());
      if (!Number.isFinite(orderIdRaw) || orderIdRaw <= 0) {
        return res.status(400).json({ error: 'Valid orderId is required' });
      }

      const orderId = BigInt(Math.floor(orderIdRaw));
      const existing = await prisma.order.findUnique({
        where: { id: orderId },
        select: orderPaymentStateSelect,
      });

      if (!existing) return res.status(404).json({ error: 'Order not found' });

      if (isTerminalOrderStatus(existing.status) && normalizeOrderStatusValue(existing.status) !== ORDER_STATUS_PICKUP_COMPLETED) {
        return res.status(409).json({ error: 'Не можна позначити оплату для скасованого або закритого замовлення' });
      }

      const updated = await prisma.$transaction(async (tx) => {
        const nextOrder = await tx.order.update({
          where: { id: orderId },
          data: {
            payment_provider: PAYMENT_PROVIDER.OFFLINE,
            payment_status: PAYMENT_STATUS.PAID,
            paid_at: existing.paid_at || new Date(),
            updated_at: new Date(),
          },
          select: orderPaymentStateSelect,
        });

        await recordPaymentLog({
          tx,
          orderId: nextOrder.id,
          provider: PAYMENT_PROVIDER.OFFLINE,
          action: 'mark_paid',
          status: PAYMENT_STATUS.PAID,
          amount: nextOrder.total_amount,
          reason: 'Оплату при отриманні підтверджено адміністратором',
          message: 'Адміністратор позначив замовлення як оплачене',
          metadata: {
            actorType: 'admin',
            previousPaymentStatus: existing.payment_status,
          },
        });

        return nextOrder;
      });

      if (isPickupOrder(updated)) {
        notifyPickupOrderEvent({
          actionLabel: 'Оплату при отриманні підтверджено',
          orderNumber: updated.order_number,
          pickupStore: updated.shipping_city,
          pickupAddress: updated.shipping_branch,
          customerName: updated.customer_name,
          customerPhone: updated.customer_phone,
          status: updated.status,
          paymentStatus: updated.payment_status,
          total: updated.total_amount,
        }).catch(() => {});
      }

      return res.json(jsonSafe({
        ok: true,
        previousPaymentStatus: existing.payment_status,
        order: updated,
      }));
    } catch (error) {
      console.error('[server] mark paid error:', error);
      return res.status(error?.statusCode || 500).json({ error: publicErrorMessage(error, 'Failed to mark order as paid') });
    }
  });

  router.patch('/api/admin/orders/:orderId/cancel', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const orderIdRaw = Number(String(req.params.orderId || '').trim());
      if (!Number.isFinite(orderIdRaw) || orderIdRaw <= 0) {
        return res.status(400).json({ error: 'Valid orderId is required' });
      }

      const orderId = BigInt(Math.floor(orderIdRaw));
      const existing = await prisma.order.findUnique({
        where: { id: orderId },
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
        actorType: 'admin',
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
      console.error('[server] cancel order error:', error);
      return res.status(error?.statusCode || 500).json({ error: publicErrorMessage(error, 'Failed to cancel order') });
    }
  });

  router.patch('/api/admin/orders/:orderId/refund', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const orderIdRaw = Number(String(req.params.orderId || '').trim());
      if (!Number.isFinite(orderIdRaw) || orderIdRaw <= 0) {
        return res.status(400).json({ error: 'Valid orderId is required' });
      }

      const orderId = BigInt(Math.floor(orderIdRaw));
      const existing = await prisma.order.findUnique({
        where: { id: orderId },
        select: orderPaymentStateSelect,
      });

      if (!existing) return res.status(404).json({ error: 'Order not found' });

      const paymentProvider = resolveOrderPaymentProvider(existing);
      if (!isOnlinePaymentProvider(paymentProvider)) {
        return res.status(409).json({ error: 'Для цього замовлення повернення коштів не потрібне' });
      }

      const paymentStatus = normalizePaymentStatus(existing.payment_status, PAYMENT_STATUS.PENDING);
      const refundStatus = normalizeRefundStatus(existing.refund_status, REFUND_STATUS.NONE);

      if (paymentStatus === PAYMENT_STATUS.REFUNDED || refundStatus === REFUND_STATUS.SUCCEEDED) {
        return res.json(jsonSafe({
          ok: true,
          alreadyRefunded: true,
          customerMessage: 'Кошти вже повернено на карту клієнта.',
          order: existing,
        }));
      }

      if (!(shouldAttemptVoid(paymentStatus) || shouldAttemptRefund(paymentStatus) || refundStatus === REFUND_STATUS.FAILED)) {
        return res.status(409).json({ error: 'Цей платіж зараз не можна повернути' });
      }

      const result = await applyOrderCancellationFlow(existing, {
        actorType: 'admin',
        reason: req.body?.reason || 'Повернення коштів ініційоване адміністратором',
      });

      return res.json(jsonSafe({
        ok: true,
        action: result.actionTaken,
        customerMessage: result.customerMessage,
        order: result.updatedOrder,
      }));
    } catch (error) {
      console.error('[server] refund order error:', error);
      return res.status(error?.statusCode || 500).json({ error: publicErrorMessage(error, 'Failed to refund order') });
    }
  });

  return router;
}
