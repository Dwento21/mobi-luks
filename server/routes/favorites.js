/**
 * Обране користувача.
 */
import { publicErrorMessage } from '../lib/common.js';
import express from 'express';
import { parseProductId, jsonSafe } from '../lib/common.js';
import { requireCsrf } from '../lib/security.js';

export function createFavoritesRouter({ prisma, requireAuth }) {
  const router = express.Router();

  router.get('/api/favorites', requireAuth, async (req, res) => {
    try {
      const favorites = await prisma.favorite.findMany({
        where: { user_id: req.auth.user.id },
        include: { product: true },
        orderBy: { created_at: 'desc' },
      });

      const filtered = favorites.filter((favorite) => favorite.product && favorite.product.is_active !== false);
      return res.json(jsonSafe({ favorites: filtered }));
    } catch (error) {
      console.error('[server] favorites list error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to fetch favorites') });
    }
  });

  router.post('/api/favorites', requireAuth, requireCsrf, async (req, res) => {
    try {
      const productId = parseProductId(req.body?.productId);
      if (!productId) return res.status(400).json({ error: 'Valid productId is required' });

      const product = await prisma.product.findUnique({
        where: { id: productId },
        select: { id: true, is_active: true },
      });
      if (!product || product.is_active === false) {
        return res.status(404).json({ error: 'Product not found' });
      }

      const favorite = await prisma.favorite.upsert({
        where: {
          user_id_product_id: {
            user_id: req.auth.user.id,
            product_id: productId,
          },
        },
        update: {},
        create: {
          user_id: req.auth.user.id,
          product_id: productId,
        },
        include: { product: true },
      });

      return res.status(201).json(jsonSafe({ favorite }));
    } catch (error) {
      console.error('[server] favorite add error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to add favorite') });
    }
  });

  router.delete('/api/favorites/:productId', requireAuth, requireCsrf, async (req, res) => {
    try {
      const productId = parseProductId(req.params.productId);
      if (!productId) return res.status(400).json({ error: 'Valid productId is required' });

      const result = await prisma.favorite.deleteMany({
        where: {
          user_id: req.auth.user.id,
          product_id: productId,
        },
      });

      return res.json({ ok: true, deleted: result.count });
    } catch (error) {
      console.error('[server] favorite remove error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to remove favorite') });
    }
  });

  return router;
}
