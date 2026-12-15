/**
 * Магазини, наявність товарів у магазинах, перевірка самовивозу.
 */
import { publicErrorMessage } from '../lib/common.js';
import express from 'express';
import { knownStoreIds } from '../lib/config.js';
import { parseProductId, jsonSafe } from '../lib/common.js';
import { normalizeStoreId } from '../lib/inventory.js';

export function createStoresRouter({ ensurePhysicalStoresSeeded, prisma }) {
  const router = express.Router();

  router.get('/api/stores', async (_req, res) => {
    try {
      await ensurePhysicalStoresSeeded();

      const stores = await prisma.store.findMany({
        where: { is_active: true },
        orderBy: { name: 'asc' },
      });

      return res.json(jsonSafe({ stores }));
    } catch (error) {
      console.error('[server] stores error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to fetch stores') });
    }
  });

  // Усі товари, що є в наявності хоч в одному магазині (опційно лише в одному: ?storeId=).
  // Для кожного товару повертається наявність по магазинах.
  router.get('/api/store-products', async (req, res) => {
    try {
      const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
      const pageSize = Math.min(24, Math.max(1, Math.floor(Number(req.query.pageSize) || 12)));
      const storeId = normalizeStoreId(req.query.storeId);
      if (storeId && !knownStoreIds.has(storeId)) return res.status(404).json({ error: 'Store not found' });

      const inStock = {
        stock_quantity: { gt: 0 },
        store: { is_active: true },
        ...(storeId ? { store_id: storeId } : {}),
      };
      const where = { is_active: true, store_inventories: { some: inStock } };

      const [total, rows] = await Promise.all([
        prisma.product.count({ where }),
        prisma.product.findMany({
          where,
          include: {
            store_inventories: {
              where: { stock_quantity: { gt: 0 }, store: { is_active: true } },
              include: { store: { select: { id: true, name: true } } },
              orderBy: { store: { name: 'asc' } },
            },
          },
          orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
      ]);

      const products = rows.map(({ store_inventories: inventories, ...product }) => ({
        ...product,
        store_stock: inventories.map((row) => ({ storeId: row.store.id, name: row.store.name, quantity: row.stock_quantity })),
      }));

      return res.json(jsonSafe({
        products,
        pagination: { total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
      }));
    } catch (error) {
      console.error('[server] store products error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to fetch store products') });
    }
  });

  // Наявність кошика по магазинах для самовивозу: ?items=ID:К-сть,ID:К-сть
  // ready = у магазині є все (забрати сьогодні); інакше, якщо canFulfill, товар привезуть з іншого магазину (1-3 дні).
  router.get('/api/pickup-availability', async (req, res) => {
    try {
      const wanted = new Map();
      for (const part of String(req.query.items || '').split(',')) {
        const [rawId, rawQty] = part.split(':');
        const productId = parseProductId(rawId);
        const quantity = Math.max(1, Math.floor(Number(rawQty) || 1));
        if (productId) wanted.set(String(productId), (wanted.get(String(productId)) || 0) + quantity);
      }
      if (!wanted.size) return res.status(400).json({ error: 'items is required' });

      await ensurePhysicalStoresSeeded();
      const [stores, inventories] = await Promise.all([
        prisma.store.findMany({ where: { is_active: true }, orderBy: { name: 'asc' } }),
        prisma.storeInventory.findMany({
          where: { product_id: { in: [...wanted.keys()].map((id) => BigInt(id)) }, stock_quantity: { gt: 0 }, store: { is_active: true } },
          select: { store_id: true, product_id: true, stock_quantity: true },
        }),
      ]);

      const stock = new Map(); // `${storeId}|${productId}` -> кількість
      const total = new Map(); // productId -> кількість у всіх магазинах
      for (const row of inventories) {
        stock.set(`${row.store_id}|${row.product_id}`, row.stock_quantity);
        total.set(String(row.product_id), (total.get(String(row.product_id)) || 0) + row.stock_quantity);
      }

      const canFulfill = [...wanted].every(([productId, quantity]) => (total.get(productId) || 0) >= quantity);
      return res.json({
        canFulfill,
        stores: stores.map((store) => {
          // скільки позицій кошика є в цьому магазині в потрібній кількості
          const availableItems = [...wanted].filter(([productId, quantity]) => (stock.get(`${store.id}|${productId}`) || 0) >= quantity).length;
          return {
            id: store.id,
            name: store.name,
            address: store.address,
            ready: availableItems === wanted.size,
            availableItems,
            totalItems: wanted.size,
          };
        }),
      });
    } catch (error) {
      console.error('[server] pickup availability error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to check pickup availability') });
    }
  });

  router.get('/api/stores/:storeId/products', async (req, res) => {
    try {
      const storeId = normalizeStoreId(req.params.storeId);
      const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
      const pageSize = Math.min(12, Math.max(1, Math.floor(Number(req.query.pageSize) || 12)));

      if (!knownStoreIds.has(storeId)) {
        return res.status(404).json({ error: 'Store not found' });
      }

      await ensurePhysicalStoresSeeded();

      const where = {
        store_id: storeId,
        stock_quantity: { gt: 0 },
        product: { is_active: true },
      };

      const [store, total, rows] = await Promise.all([
        prisma.store.findUnique({ where: { id: storeId } }),
        prisma.storeInventory.count({ where }),
        prisma.storeInventory.findMany({
          where,
          include: { product: true },
          orderBy: [{ updated_at: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
      ]);

      const products = rows.map((row) => ({
        ...row.product,
        stock_quantity: row.stock_quantity,
        store_stock_quantity: row.stock_quantity,
        store_id: row.store_id,
      }));

      return res.json(jsonSafe({
        store,
        products,
        pagination: {
          total,
          page,
          pageSize,
          totalPages: Math.max(1, Math.ceil(total / pageSize)),
        },
      }));
    } catch (error) {
      console.error('[server] store products error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to fetch store products') });
    }
  });

  return router;
}
