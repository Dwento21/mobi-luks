/**
 * Адмінка: дашборд, аналітика, список клієнтів.
 */
import { publicErrorMessage } from '../lib/common.js';
import express from 'express';
import { roundCurrency } from '../../lib/utils.js';
import { normalizeOrderStatusValue } from '../lib/order-status.js';
import { toNumber, jsonSafe } from '../lib/common.js';
import { requireAdmin } from '../lib/auth-guards.js';

export function createAdminDashboardRouter({ prisma, requireAuth }) {
  const router = express.Router();

  router.get('/api/admin/dashboard', requireAuth, requireAdmin, async (_req, res) => {
    try {
      const [products, orders] = await Promise.all([
        prisma.product.findMany({
          select: { id: true, stock_quantity: true, is_active: true },
        }),
        prisma.order.findMany({
          select: {
            id: true,
            total_amount: true,
            status: true,
            created_at: true,
            customer_name: true,
            order_number: true,
            delivery_method: true,
            shipping_city: true,
            shipping_branch: true,
          },
          orderBy: { created_at: 'desc' },
        }),
      ]);
      return res.json(jsonSafe({ products, orders }));
    } catch (error) {
      console.error('[server] admin dashboard error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to fetch dashboard data') });
    }
  });

  router.get('/api/admin/analytics', requireAuth, requireAdmin, async (_req, res) => {
    try {
      const [orders, products] = await Promise.all([
        prisma.order.findMany({
          select: {
            id: true,
            status: true,
            total_amount: true,
            delivery_method: true,
            payment_method: true,
            created_at: true,
          },
          orderBy: { created_at: 'desc' },
        }),
        prisma.product.findMany({
          select: {
            id: true,
            category: true,
            stock_quantity: true,
            is_active: true,
          },
        }),
      ]);

      const last14DaysMap = new Map();
      for (let i = 13; i >= 0; i -= 1) {
        const date = new Date();
        date.setHours(0, 0, 0, 0);
        date.setDate(date.getDate() - i);
        const key = date.toISOString().slice(0, 10);
        last14DaysMap.set(key, {
          date: key,
          revenue: 0,
          orders: 0,
        });
      }

      const statusSummaryMap = new Map();
      const deliverySummaryMap = new Map();
      const paymentSummaryMap = new Map();

      orders.forEach((order) => {
        const status = normalizeOrderStatusValue(order.status);
        const total = toNumber(order.total_amount, 0);
        const delivery = String(order.delivery_method || 'РќРµ РІРєР°Р·Р°РЅРѕ').trim() || 'РќРµ РІРєР°Р·Р°РЅРѕ';
        const payment = String(order.payment_method || 'РќРµ РІРєР°Р·Р°РЅРѕ').trim() || 'РќРµ РІРєР°Р·Р°РЅРѕ';
        const dayKey = new Date(order.created_at).toISOString().slice(0, 10);

        statusSummaryMap.set(status, {
          name: status,
          orders: (statusSummaryMap.get(status)?.orders || 0) + 1,
          revenue: roundCurrency((statusSummaryMap.get(status)?.revenue || 0) + total),
        });

        deliverySummaryMap.set(delivery, {
          name: delivery,
          orders: (deliverySummaryMap.get(delivery)?.orders || 0) + 1,
        });

        paymentSummaryMap.set(payment, {
          name: payment,
          orders: (paymentSummaryMap.get(payment)?.orders || 0) + 1,
        });

        if (last14DaysMap.has(dayKey)) {
          const currentDay = last14DaysMap.get(dayKey);
          currentDay.orders += 1;
          currentDay.revenue = roundCurrency(currentDay.revenue + total);
        }
      });

      const categorySummaryMap = new Map();
      products.forEach((product) => {
        const category = String(product.category || 'other').trim() || 'other';
        categorySummaryMap.set(category, {
          name: category,
          products: (categorySummaryMap.get(category)?.products || 0) + 1,
          active: (categorySummaryMap.get(category)?.active || 0) + (product.is_active !== false ? 1 : 0),
          lowStock: (categorySummaryMap.get(category)?.lowStock || 0) + (toNumber(product.stock_quantity, 0) > 0 && toNumber(product.stock_quantity, 0) <= 10 ? 1 : 0),
        });
      });

      const totalRevenue = orders.reduce((sum, order) => sum + toNumber(order.total_amount, 0), 0);
      const averageOrderValue = orders.length ? roundCurrency(totalRevenue / orders.length) : 0;

      return res.json(jsonSafe({
        totalRevenue,
        averageOrderValue,
        totalOrders: orders.length,
        statusSummary: Array.from(statusSummaryMap.values()),
        deliverySummary: Array.from(deliverySummaryMap.values()).sort((a, b) => b.orders - a.orders),
        paymentSummary: Array.from(paymentSummaryMap.values()).sort((a, b) => b.orders - a.orders),
        categorySummary: Array.from(categorySummaryMap.values()).sort((a, b) => b.products - a.products),
        dailyTrend: Array.from(last14DaysMap.values()),
      }));
    } catch (error) {
      console.error('[server] admin analytics error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to fetch analytics data') });
    }
  });

  router.get('/api/admin/customers', requireAuth, requireAdmin, async (req, res) => {
    try {
      const search = String(req.query.search || '').trim();
      const where = search
        ? {
            OR: [
              { email: { contains: search, mode: 'insensitive' } },
              { profile: { is: { first_name: { contains: search, mode: 'insensitive' } } } },
              { profile: { is: { last_name: { contains: search, mode: 'insensitive' } } } },
              { profile: { is: { phone: { contains: search, mode: 'insensitive' } } } },
            ],
          }
        : {};

      const users = await prisma.user.findMany({
        where,
        include: {
          profile: true,
          orders: {
            select: {
              id: true,
              total_amount: true,
              created_at: true,
            },
          },
        },
        orderBy: { created_at: 'desc' },
      });

      const customers = users
        .map((user) => {
          const spent = user.orders.reduce((acc, order) => acc + toNumber(order.total_amount), 0);
          const lastActive = user.orders.reduce((max, order) => {
            if (!max) return order.created_at;
            return order.created_at > max ? order.created_at : max;
          }, null);

          return {
            id: user.id,
            email: user.email,
            first_name: user.profile?.first_name || null,
            last_name: user.profile?.last_name || null,
            phone: user.profile?.phone || null,
            orders_count: user.orders.length,
            spent,
            last_active: lastActive,
          };
        })
        .sort((a, b) => {
          const aDate = a.last_active ? new Date(a.last_active).getTime() : 0;
          const bDate = b.last_active ? new Date(b.last_active).getTime() : 0;
          return bDate - aDate;
        });

      return res.json(jsonSafe({ customers }));
    } catch (error) {
      console.error('[server] admin customers error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to fetch customers') });
    }
  });

  return router;
}
