/**
 * Відгуки про товари та їх модерація в адмінці.
 */
import { publicErrorMessage } from '../lib/common.js';
import express from 'express';
import { parseProductId, jsonSafe } from '../lib/common.js';
import { requireCsrf } from '../lib/security.js';
import { reviewSubmitRateLimit } from '../lib/rate-limit.js';
import { requireAdmin } from '../lib/auth-guards.js';

// --- Модерація відгуків (адмінка) ---
const REVIEW_STATUSES = ['pending', 'published', 'rejected'];

export function createReviewsRouter({ prisma, requireAuth }) {
  const router = express.Router();

  router.get('/api/products/:productId/reviews', async (req, res) => {
    try {
      const productId = parseProductId(req.params.productId);
      if (!productId) return res.status(400).json({ error: 'Valid productId is required' });

      const where = { product_id: productId, status: 'published' };
      const [reviews, stats] = await Promise.all([
        prisma.productReview.findMany({
          where,
          orderBy: { created_at: 'desc' },
          take: 50,
          select: { id: true, author_name: true, rating: true, body: true, created_at: true },
        }),
        prisma.productReview.aggregate({ where, _avg: { rating: true }, _count: { _all: true } }),
      ]);

      return res.json(jsonSafe({
        reviews,
        summary: { count: stats._count._all, average: stats._avg.rating == null ? 0 : Number(stats._avg.rating) },
      }));
    } catch (error) {
      console.error('[server] reviews list error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to fetch reviews') });
    }
  });

  router.post('/api/products/:productId/reviews', reviewSubmitRateLimit, requireCsrf, async (req, res) => {
    try {
      const productId = parseProductId(req.params.productId);
      if (!productId) return res.status(400).json({ error: 'Valid productId is required' });

      const authorName = String(req.body?.name || '').trim().slice(0, 80);
      const body = String(req.body?.text || '').trim().slice(0, 2000);
      const rating = Math.floor(Number(req.body?.rating));
      if (authorName.length < 2) return res.status(400).json({ error: 'Вкажіть імʼя' });
      if (body.length < 5) return res.status(400).json({ error: 'Напишіть кілька слів про товар' });
      if (!(rating >= 1 && rating <= 5)) return res.status(400).json({ error: 'Оцініть товар від 1 до 5' });

      const product = await prisma.product.findUnique({ where: { id: productId }, select: { id: true, is_active: true } });
      if (!product || product.is_active === false) return res.status(404).json({ error: 'Product not found' });

      await prisma.productReview.create({ data: { product_id: productId, author_name: authorName, rating, body, status: 'pending' } });
      return res.status(201).json({ ok: true, message: 'Дякуємо! Відгук зʼявиться на сайті після перевірки.' });
    } catch (error) {
      console.error('[server] review create error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to save review') });
    }
  });

  // рейтинг і кількість відгуків у картці товару рахуються лише зі схвалених відгуків
  async function refreshProductRating(productId) {
    const stats = await prisma.productReview.aggregate({
      where: { product_id: productId, status: 'published' },
      _avg: { rating: true },
      _count: { _all: true },
    });
    await prisma.product.update({
      where: { id: productId },
      data: {
        rating: stats._avg.rating == null ? 0 : Math.round(Number(stats._avg.rating) * 100) / 100,
        reviews_count: stats._count._all,
      },
    });
  }

  router.get('/api/admin/reviews', requireAuth, requireAdmin, async (req, res) => {
    try {
      const status = String(req.query.status || 'pending').trim();
      const where = REVIEW_STATUSES.includes(status) ? { status } : {};
      const [reviews, counts] = await Promise.all([
        prisma.productReview.findMany({
          where,
          orderBy: { created_at: 'desc' },
          take: 200,
          include: { product: { select: { id: true, name: true, slug: true } } },
        }),
        prisma.productReview.groupBy({ by: ['status'], _count: { _all: true } }),
      ]);

      return res.json(jsonSafe({
        reviews,
        counts: Object.fromEntries(counts.map((row) => [row.status, row._count._all])),
      }));
    } catch (error) {
      console.error('[server] admin reviews list error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to fetch reviews') });
    }
  });

  router.patch('/api/admin/reviews/:reviewId', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const reviewId = parseProductId(req.params.reviewId);
      const status = String(req.body?.status || '').trim();
      if (!reviewId) return res.status(400).json({ error: 'Valid reviewId is required' });
      if (!REVIEW_STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid status' });

      const existing = await prisma.productReview.findUnique({ where: { id: reviewId }, select: { product_id: true } });
      if (!existing) return res.status(404).json({ error: 'Review not found' });

      const review = await prisma.productReview.update({ where: { id: reviewId }, data: { status } });
      await refreshProductRating(existing.product_id);
      return res.json(jsonSafe({ review }));
    } catch (error) {
      console.error('[server] admin review update error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to update review') });
    }
  });

  router.delete('/api/admin/reviews/:reviewId', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const reviewId = parseProductId(req.params.reviewId);
      if (!reviewId) return res.status(400).json({ error: 'Valid reviewId is required' });

      const existing = await prisma.productReview.findUnique({ where: { id: reviewId }, select: { product_id: true } });
      if (!existing) return res.status(404).json({ error: 'Review not found' });

      await prisma.productReview.delete({ where: { id: reviewId } });
      await refreshProductRating(existing.product_id);
      return res.json({ ok: true });
    } catch (error) {
      console.error('[server] admin review delete error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to delete review') });
    }
  });

  return router;
}
