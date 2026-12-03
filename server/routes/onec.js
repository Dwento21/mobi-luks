/**
 * Інтеграція з 1С: залишки, замовлення, підтвердження, обмін CommerceML.
 */
import express from 'express';
import { createCommerceMlRouter } from '../commerceml/exchange-router.js';
import { ORDER_STATUS_CANCELLED } from '../lib/config.js';
import { jsonSafe } from '../lib/common.js';
import { requireOneCApi } from '../lib/auth-guards.js';

export function createOneCRouter({ ensurePhysicalStoresSeeded, prisma, syncInventoryFromOneC }) {
  const router = express.Router();

  router.post('/api/integrations/1c/inventory', requireOneCApi, async (req, res) => {
    try {
      await ensurePhysicalStoresSeeded();
      const result = await syncInventoryFromOneC(req.body?.items || req.body?.inventory || []);
      return res.json(jsonSafe({ ok: true, ...result }));
    } catch (error) {
      console.error('[1c] inventory sync error:', error);
      return res.status(500).json({ error: error?.message || 'Failed to sync inventory from 1C' });
    }
  });

  router.use('/api/1c/exchange', createCommerceMlRouter({ prisma, logger: console }));

  router.get('/api/integrations/1c/orders', requireOneCApi, async (req, res) => {
    try {
      const limit = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit) || 50)));
      const orders = await prisma.order.findMany({
        where: {
          exported_to_1c_at: null,
          status: { not: ORDER_STATUS_CANCELLED },
        },
        include: { items: true },
        orderBy: { created_at: 'asc' },
        take: limit,
      });

      return res.json(jsonSafe({ orders }));
    } catch (error) {
      console.error('[1c] order export error:', error);
      return res.status(500).json({ error: error?.message || 'Failed to export orders to 1C' });
    }
  });

  router.post('/api/integrations/1c/orders/:orderNumber/ack', requireOneCApi, async (req, res) => {
    try {
      const orderNumber = String(req.params.orderNumber || '').trim();
      const externalId = String(req.body?.externalId || req.body?.external_1c_id || '').trim() || null;
      if (!orderNumber) return res.status(400).json({ error: 'Order number is required' });

      const order = await prisma.order.update({
        where: { order_number: orderNumber },
        data: {
          exported_to_1c_at: new Date(),
          external_1c_id: externalId,
        },
      });

      return res.json(jsonSafe({ ok: true, order }));
    } catch (error) {
      console.error('[1c] order ack error:', error);
      return res.status(500).json({ error: error?.message || 'Failed to acknowledge 1C order export' });
    }
  });

  return router;
}
