import express from 'express';
import crypto from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { FREE_NOVA_POSHTA_THRESHOLD, normalizeDeliveryMethodKey } from '../lib/commerce.js';
import { getCategoryAliasCandidates } from '../lib/category.js';
import { roundCurrency } from '../lib/utils.js';
import { PAYMENT_PROVIDER, PAYMENT_STATUS, REFUND_STATUS } from './payment-provider.js';
import { ensureOrderArchiveUpToDate } from './order-archive.js';
import { ensureProductUploadsDir, migrateEmbeddedProductImagesToFiles, persistProductImages } from './product-image-storage.js';
import { createBasODataSyncService } from './bas-odata-sync.js';
import { PHYSICAL_STORES } from './config/stores.js';
import { createCommerceMlRouter } from './commerceml/exchange-router.js';
import { securityHeaders } from './security-headers.js';
import { serverPort, frontendUrl, novaPoshtaApiKey, jwtSecret, allowedOrigins, ORDER_STATUS_PENDING, ORDER_STATUS_PICKUP_COMPLETED, ORDER_STATUS_CANCELLED, ORDER_STATUS_REFUNDED, ORDER_STATUS_ERROR, PAYMENT_STATE_PENDING, PAYMENT_STATE_SUCCEEDED, PAYMENT_STATE_FAILED, PAYMENT_STATE_CANCELLED, ONLINE_PAYMENT_PROVIDER, isProduction } from './lib/config.js';
import { normalizeOrderStatusValue, normalizeOrderStatusFilters, isOnlinePaymentMethod, isPickupOrder, isTerminalOrderStatus, normalizePaymentStatus, normalizeRefundStatus, isOnlinePaymentProvider, shouldAttemptVoid, shouldAttemptRefund, getNextOrderStatus } from './lib/order-status.js';
import { toNumber, normalizeEmail, normalizePhone, parseProductId, slugifyName, sanitizeArray, uniqueStringArray, parseSpecs, jsonSafe } from './lib/common.js';
import { requireCsrf } from './lib/security.js';
import { orderRateLimiter, paymentSessionRateLimiter, reviewSubmitRateLimit } from './lib/rate-limit.js';
import { buildLiqPaySignature, isSafeEqualString, resolvePayTypes, resolveLiqPayPaymentState, resolveLiqPayPaymentStatus, resolveLiqPayTransactionId, isWebhookAmountCompatible, buildLiqPayCheckoutResponse } from './lib/liqpay.js';
import { buildIdempotentOrderNumber, buildPaymentRequestHash, buildOrderCreateResponse, hydrateDraftFromPendingPayment, orderPaymentStateSelect, resolveOrderPaymentProvider } from './lib/order-helpers.js';
import { createSiteSettingsService, normalizePromoCodeInput, normalizePromoDiscountPercent } from './lib/site-settings.js';
import { createTelegramService } from './lib/telegram.js';
import { createInventoryService } from './lib/inventory.js';
import { createOrderService } from './lib/order-service.js';
import { createOrderCancellationService } from './lib/order-cancellation.js';
import { createAuthGuards, requireAdmin, requireOneCApi } from './lib/auth-guards.js';
import { createSystemRouter } from './routes/system.js';
import { createAuthRouter } from './routes/auth.js';
import { createSiteRouter } from './routes/site.js';
import { createProductsRouter } from './routes/products.js';
import { createStoresRouter } from './routes/stores.js';

const { Pool } = pg;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PG_SSL === 'true' ? { rejectUnauthorized: false } : false,
});
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });
const app = express();
app.disable('x-powered-by');
app.use(securityHeaders());

app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: false }));

app.use((req, res, next) => {
  const origin = String(req.headers.origin || '').trim();

  if (origin && allowedOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  }

  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-CSRF-Token');

  if (req.method === 'OPTIONS') {
    return res.sendStatus(origin && !allowedOrigins.has(origin) ? 403 : 204);
  }

  next();
});

// --- Сервіси (залежності передаються явно) ---
const { getHomePageSettings, saveHomePageSettings, getPromotionsSettings, savePromotionsSettings, resolvePromoConfig } = createSiteSettingsService({
  prisma,
});
const basODataSyncService = createBasODataSyncService({
  prisma,
  stores: PHYSICAL_STORES,
  logger: console,
});
const { notifyPickupOrderEvent } = createTelegramService({ prisma });
const { requireAuth } = createAuthGuards({ prisma });
const { ensurePhysicalStoresSeeded, syncInventoryFromOneC } = createInventoryService({ prisma });
const { recordPaymentLog, validateDraftStockForFulfillment, refundPendingPaymentWithoutOrder, buildOrderDraftFromPayload, persistOrderFromDraft } = createOrderService({
  prisma,
  resolvePromoConfig,
});
const { applyOrderCancellationFlow } = createOrderCancellationService({
  notifyPickupOrderEvent,
  prisma,
  recordPaymentLog,
});

if (!process.env.DATABASE_URL) {
  console.error('[server] DATABASE_URL is not configured');
}

if (!jwtSecret) {
  console.error('[server] JWT_SECRET is not configured');
}

async function resolveUniqueProductSlug(name, tx = prisma) {
  const base = slugifyName(name) || `product-${Date.now()}`;
  for (let i = 0; i < 100; i += 1) {
    const candidate = i === 0 ? base : `${base}-${i + 1}`;
    const existing = await tx.product.findUnique({
      where: { slug: candidate },
      select: { id: true },
    });
    if (!existing) return candidate;
  }
  return `${base}-${Date.now()}`;
}

app.use(createAuthRouter({ prisma, requireAuth }));

app.use(createSystemRouter({ prisma }));

app.use(createSiteRouter({ getHomePageSettings, prisma, resolvePromoConfig }));

app.use(createProductsRouter({ ensurePhysicalStoresSeeded, prisma }));

app.use(createStoresRouter({ ensurePhysicalStoresSeeded, prisma }));

app.post('/api/integrations/1c/inventory', requireOneCApi, async (req, res) => {
  try {
    await ensurePhysicalStoresSeeded();
    const result = await syncInventoryFromOneC(req.body?.items || req.body?.inventory || []);
    return res.json(jsonSafe({ ok: true, ...result }));
  } catch (error) {
    console.error('[1c] inventory sync error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to sync inventory from 1C' });
  }
});

app.use('/api/1c/exchange', createCommerceMlRouter({ prisma, logger: console }));

app.get('/api/integrations/1c/orders', requireOneCApi, async (req, res) => {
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

app.post('/api/integrations/1c/orders/:orderNumber/ack', requireOneCApi, async (req, res) => {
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

app.get('/api/products/:productId/reviews', async (req, res) => {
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
    return res.status(500).json({ error: error?.message || 'Failed to fetch reviews' });
  }
});

app.post('/api/products/:productId/reviews', reviewSubmitRateLimit, requireCsrf, async (req, res) => {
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
    return res.status(500).json({ error: error?.message || 'Failed to save review' });
  }
});

// --- Модерація відгуків (адмінка) ---
const REVIEW_STATUSES = ['pending', 'published', 'rejected'];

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

app.get('/api/admin/reviews', requireAuth, requireAdmin, async (req, res) => {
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
    return res.status(500).json({ error: error?.message || 'Failed to fetch reviews' });
  }
});

app.patch('/api/admin/reviews/:reviewId', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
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
    return res.status(500).json({ error: error?.message || 'Failed to update review' });
  }
});

app.delete('/api/admin/reviews/:reviewId', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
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
    return res.status(500).json({ error: error?.message || 'Failed to delete review' });
  }
});

app.get('/api/favorites', requireAuth, async (req, res) => {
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
    return res.status(500).json({ error: error?.message || 'Failed to fetch favorites' });
  }
});

app.post('/api/favorites', requireAuth, requireCsrf, async (req, res) => {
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
    return res.status(500).json({ error: error?.message || 'Failed to add favorite' });
  }
});

app.delete('/api/favorites/:productId', requireAuth, requireCsrf, async (req, res) => {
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
    return res.status(500).json({ error: error?.message || 'Failed to remove favorite' });
  }
});

app.post('/api/orders/create', orderRateLimiter, async (req, res) => {
  try {
    const idempotentOrderNumber = buildIdempotentOrderNumber(req.body?.idempotencyKey);
    if (idempotentOrderNumber) {
      const existingOrder = await prisma.order.findUnique({
        where: { order_number: idempotentOrderNumber },
      });
      if (existingOrder) {
        return res.json(buildOrderCreateResponse(existingOrder));
      }
    }

    const draft = await buildOrderDraftFromPayload(req.body || {});
    if (isOnlinePaymentMethod(draft.paymentMethodKey)) {
      return res.status(400).json({ error: 'Online payment orders are created only after successful payment confirmation' });
    }

    const createdOrder = await prisma.$transaction(async (tx) => {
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
    return res.status(error?.statusCode || 500).json({ error: error?.message || 'Failed to create order' });
  }
});

app.get('/api/orders/my', requireAuth, async (req, res) => {
  try {
    const authUserId = req.auth?.user?.id || null;
    const authEmail = normalizeEmail(req.auth?.user?.email || '');
    const authPhone = normalizePhone(req.auth?.profile?.phone || req.auth?.user?.user_metadata?.phone || '');

    const whereOr = [];
    if (authUserId) whereOr.push({ user_id: authUserId });
    if (authEmail) whereOr.push({ customer_email: authEmail });
    if (authPhone) whereOr.push({ customer_phone: authPhone });

    if (!whereOr.length) {
      return res.json({ orders: [] });
    }

    const orders = await prisma.order.findMany({
      where: { OR: whereOr },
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
    return res.status(500).json({ error: error?.message || 'Failed to fetch orders' });
  }
});

app.get('/api/orders/status/:orderNumber', async (req, res) => {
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
    return res.status(500).json({ error: error?.message || 'Failed to fetch order status' });
  }
});

app.patch('/api/orders/:orderId/cancel', requireAuth, requireCsrf, async (req, res) => {
  try {
    const orderIdRaw = Number(String(req.params.orderId || '').trim());
    if (!Number.isFinite(orderIdRaw) || orderIdRaw <= 0) {
      return res.status(400).json({ error: 'Valid orderId is required' });
    }

    const authUserId = req.auth?.user?.id || null;
    const authEmail = normalizeEmail(req.auth?.user?.email || '');
    const authPhone = normalizePhone(req.auth?.profile?.phone || req.auth?.user?.user_metadata?.phone || '');

    const whereOr = [];
    if (authUserId) whereOr.push({ user_id: authUserId });
    if (authEmail) whereOr.push({ customer_email: authEmail });
    if (authPhone) whereOr.push({ customer_phone: authPhone });

    if (!whereOr.length) {
      return res.status(403).json({ error: 'Order access denied' });
    }

    const orderId = BigInt(Math.floor(orderIdRaw));
    const existing = await prisma.order.findFirst({
      where: {
        id: orderId,
        OR: whereOr,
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
    return res.status(error?.statusCode || 500).json({ error: error?.message || 'Failed to cancel order' });
  }
});

app.get('/api/admin/products', requireAuth, requireAdmin, async (req, res) => {
  try {
    const search = String(req.query.search || '').trim();
    const category = String(req.query.category || '').trim();
    const priceFrom = toNumber(req.query.priceFrom, NaN);
    const priceTo = toNumber(req.query.priceTo, NaN);
    const stockStatuses = []
      .concat(req.query.stockStatus || [])
      .map((value) => String(value || '').trim().toLowerCase())
      .filter(Boolean);
    const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
    const pageSize = Math.min(100, Math.max(1, Math.floor(Number(req.query.pageSize) || 20)));
    const where = {};

    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { brand: { contains: search, mode: 'insensitive' } },
        { category: { contains: search, mode: 'insensitive' } },
      ];
    }

    if (category && category !== 'all') {
      const categoryAliases = getCategoryAliasCandidates(category);
      if (categoryAliases.length === 1) {
        where.category = {
          equals: categoryAliases[0],
          mode: 'insensitive',
        };
      } else if (categoryAliases.length > 1) {
        where.AND = [
          ...(where.AND || []),
          {
            OR: categoryAliases.map((categoryAlias) => ({
              category: {
                equals: categoryAlias,
                mode: 'insensitive',
              },
            })),
          },
        ];
      }
    }

    if (Number.isFinite(priceFrom) || Number.isFinite(priceTo)) {
      where.price = {};
      if (Number.isFinite(priceFrom)) where.price.gte = priceFrom;
      if (Number.isFinite(priceTo)) where.price.lte = priceTo;
    }

    if (stockStatuses.length > 0 && stockStatuses.length < 3) {
      const stockConditions = [];

      if (stockStatuses.includes('in_stock')) {
        stockConditions.push({
          is_active: true,
          stock_quantity: { gt: 10 },
        });
      }

      if (stockStatuses.includes('low_stock')) {
        stockConditions.push({
          is_active: true,
          stock_quantity: { gt: 0, lte: 10 },
        });
      }

      if (stockStatuses.includes('out_of_stock')) {
        stockConditions.push({
          OR: [
            { stock_quantity: { lte: 0 } },
            { is_active: false },
          ],
        });
      }

      if (stockConditions.length > 0) {
        where.AND = [...(where.AND || []), { OR: stockConditions }];
      }
    }

    const [total, products] = await Promise.all([
      prisma.product.count({ where }),
      prisma.product.findMany({
        where,
        orderBy: { created_at: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    return res.json(jsonSafe({
      products,
      pagination: {
        total,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    }));
  } catch (error) {
    console.error('[server] admin products error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to fetch admin products' });
  }
});

app.post('/api/admin/product-description-images', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
  try {
    const imageBase64 = String(req.body?.imageBase64 || '').trim();
    const slugHint = String(req.body?.slugHint || 'description').trim() || 'description';

    if (!imageBase64.startsWith('data:image/')) {
      return res.status(400).json({ error: 'Valid image is required' });
    }

    const images = await persistProductImages([imageBase64], { slugHint: `${slugHint}-description` });
    const imageUrl = images[0] || '';

    if (!imageUrl) {
      return res.status(400).json({ error: 'Image was not saved' });
    }

    return res.status(201).json(jsonSafe({ imageUrl }));
  } catch (error) {
    console.error('[server] upload description image error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to upload description image' });
  }
});

function mapVariantImagesToPersistedFiles(specs, sourceImages, persistedImages) {
  if (!specs || typeof specs !== 'object' || !Array.isArray(specs.variants)) return specs;

  const imageMap = new Map();
  sourceImages.forEach((source, index) => {
    if (source && persistedImages[index]) imageMap.set(source, persistedImages[index]);
  });

  if (!imageMap.size) return specs;

  return {
    ...specs,
    variants: specs.variants.map((variant) => {
      if (!variant || typeof variant !== 'object') return variant;
      const nextImages = Array.isArray(variant.images)
        ? uniqueStringArray(variant.images.map((image) => imageMap.get(image) || image))
        : [];
      const nextImage = imageMap.get(variant.image) || variant.image || nextImages[0] || null;

      return {
        ...variant,
        image: nextImage,
        images: uniqueStringArray([nextImage, ...nextImages]),
      };
    }),
  };
}

app.post('/api/admin/products', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const description = String(req.body?.description || '').trim();
    const category = String(req.body?.category || 'other').trim() || 'other';
    const brand = String(req.body?.brand || '').trim();
    const price = toNumber(req.body?.price, NaN);
    const oldPriceRaw = req.body?.oldPrice;
    const oldPrice = oldPriceRaw === '' || oldPriceRaw == null ? null : toNumber(oldPriceRaw, NaN);
    const stockQuantity = Math.max(0, Math.floor(toNumber(req.body?.stockQuantity, 0)));
    const isActive = req.body?.isActive !== false;
    const imageUrlInput = String(req.body?.imageUrl || '').trim();
    const imageBase64 = String(req.body?.imageBase64 || '').trim();
    const imagesInput = sanitizeArray(req.body?.images);
    const imageBase64s = sanitizeArray(req.body?.imageBase64s).filter((image) => image.startsWith('data:image/'));
    const features = sanitizeArray(req.body?.features);
    const colors = sanitizeArray(req.body?.colors);
    const storageOptions = sanitizeArray(req.body?.storageOptions);
    const specs = parseSpecs(req.body?.specs);
    const badge = String(req.body?.badge || '').trim() || null;

    if (!name) return res.status(400).json({ error: 'Product name is required' });
    if (!Number.isFinite(price) || price < 0) return res.status(400).json({ error: 'Valid product price is required' });
    if (oldPrice != null && (!Number.isFinite(oldPrice) || oldPrice < 0)) {
      return res.status(400).json({ error: 'Old price is invalid' });
    }

    const incomingImages = uniqueStringArray([
      ...imagesInput,
      ...imageBase64s,
      imageBase64.startsWith('data:image/') ? imageBase64 : '',
      imageUrlInput,
    ]);
    const slug = await resolveUniqueProductSlug(name);
    const images = await persistProductImages(incomingImages, { slugHint: slug || name });
    const specsWithPersistedVariantImages = mapVariantImagesToPersistedFiles(specs, incomingImages, images);
    const imageUrl = images[0] || null;

    const product = await prisma.product.create({
      data: {
        slug,
        name,
        description: description || null,
        category,
        brand: brand || null,
        price,
        old_price: oldPrice,
        stock_quantity: stockQuantity,
        is_active: isActive,
        image_url: imageUrl,
        images,
        badge,
        specs: specsWithPersistedVariantImages,
        features,
        colors,
        storage_options: storageOptions,
      },
    });

    return res.status(201).json(jsonSafe({ product }));
  } catch (error) {
    console.error('[server] create admin product error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to create product' });
  }
});

app.patch('/api/admin/products/:productId', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
  try {
    const productId = parseProductId(req.params.productId);
    if (!productId) return res.status(400).json({ error: 'Valid product id is required' });

    const existing = await prisma.product.findUnique({
      where: { id: productId },
      select: { id: true, slug: true, name: true, image_url: true, images: true },
    });
    if (!existing) return res.status(404).json({ error: 'Product not found' });

    const name = String(req.body?.name || '').trim();
    const description = String(req.body?.description || '').trim();
    const category = String(req.body?.category || 'other').trim() || 'other';
    const brand = String(req.body?.brand || '').trim();
    const price = toNumber(req.body?.price, NaN);
    const oldPriceRaw = req.body?.oldPrice;
    const oldPrice = oldPriceRaw === '' || oldPriceRaw == null ? null : toNumber(oldPriceRaw, NaN);
    const stockQuantity = Math.max(0, Math.floor(toNumber(req.body?.stockQuantity, 0)));
    const isActive = req.body?.isActive !== false;
    const imageUrlInput = String(req.body?.imageUrl || '').trim();
    const imageBase64 = String(req.body?.imageBase64 || '').trim();
    const imagesInput = sanitizeArray(req.body?.images);
    const imageBase64s = sanitizeArray(req.body?.imageBase64s).filter((image) => image.startsWith('data:image/'));
    const features = sanitizeArray(req.body?.features);
    const colors = sanitizeArray(req.body?.colors);
    const storageOptions = sanitizeArray(req.body?.storageOptions);
    const specs = parseSpecs(req.body?.specs);
    const badge = String(req.body?.badge || '').trim() || null;

    if (!name) return res.status(400).json({ error: 'Product name is required' });
    if (!Number.isFinite(price) || price < 0) return res.status(400).json({ error: 'Valid product price is required' });
    if (oldPrice != null && (!Number.isFinite(oldPrice) || oldPrice < 0)) {
      return res.status(400).json({ error: 'Old price is invalid' });
    }

    const nextImages = uniqueStringArray([
      ...imagesInput,
      ...imageBase64s,
      imageBase64.startsWith('data:image/') ? imageBase64 : '',
      imageUrlInput,
    ]);
    const nextSlug = name === existing.name ? existing.slug : await resolveUniqueProductSlug(name);
    const sourceImages = nextImages.length ? nextImages : uniqueStringArray([existing.image_url || '', ...(existing.images || [])]);
    const images = await persistProductImages(sourceImages, { slugHint: nextSlug || name });
    const specsWithPersistedVariantImages = mapVariantImagesToPersistedFiles(specs, sourceImages, images);
    const imageUrl = images[0] || null;

    const product = await prisma.product.update({
      where: { id: productId },
      data: {
        slug: nextSlug,
        name,
        description: description || null,
        category,
        brand: brand || null,
        price,
        old_price: oldPrice,
        stock_quantity: stockQuantity,
        is_active: isActive,
        image_url: imageUrl,
        images,
        badge,
        specs: specsWithPersistedVariantImages,
        features,
        colors,
        storage_options: storageOptions,
        updated_at: new Date(),
      },
    });

    return res.json(jsonSafe({ product }));
  } catch (error) {
    console.error('[server] update admin product error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to update product' });
  }
});

app.delete('/api/admin/products/:productId', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
  try {
    const productId = parseProductId(req.params.productId);
    if (!productId) return res.status(400).json({ error: 'Valid product id is required' });

    const existing = await prisma.product.findUnique({
      where: { id: productId },
      select: { id: true },
    });
    if (!existing) return res.status(404).json({ error: 'Product not found' });

    await prisma.$transaction(async (tx) => {
      await tx.favorite.deleteMany({
        where: { product_id: productId },
      });

      await tx.orderItem.updateMany({
        where: { product_id: productId },
        data: { product_id: null },
      });

      await tx.product.delete({
        where: { id: productId },
      });
    });

    return res.json({ ok: true, deleted: true });
  } catch (error) {
    console.error('[server] delete admin product error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to delete product' });
  }
});

app.get('/api/admin/orders', requireAuth, requireAdmin, async (req, res) => {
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
    return res.status(500).json({ error: error?.message || 'Failed to fetch admin orders' });
  }
});

app.patch('/api/admin/orders/:orderId/mark-delivered', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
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
    return res.status(500).json({ error: error?.message || 'Failed to update order status' });
  }
});

app.patch('/api/admin/orders/:orderId/mark-paid', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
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
    return res.status(error?.statusCode || 500).json({ error: error?.message || 'Failed to mark order as paid' });
  }
});

app.patch('/api/admin/orders/:orderId/cancel', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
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
    return res.status(error?.statusCode || 500).json({ error: error?.message || 'Failed to cancel order' });
  }
});

app.patch('/api/admin/orders/:orderId/refund', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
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
    return res.status(error?.statusCode || 500).json({ error: error?.message || 'Failed to refund order' });
  }
});

app.get('/api/admin/dashboard', requireAuth, requireAdmin, async (_req, res) => {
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
    return res.status(500).json({ error: error?.message || 'Failed to fetch dashboard data' });
  }
});

app.get('/api/admin/analytics', requireAuth, requireAdmin, async (_req, res) => {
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
    return res.status(500).json({ error: error?.message || 'Failed to fetch analytics data' });
  }
});

app.get('/api/admin/settings', requireAuth, requireAdmin, async (req, res) => {
  try {
    const [homePage, promotions] = await Promise.all([
      getHomePageSettings(),
      getPromotionsSettings(),
    ]);
    const activePromotions = promotions.filter((promotion) => promotion.isActive);
    const firstActivePromotion = activePromotions[0] || null;

    return res.json({
      admin: {
        email: req.auth.user.email,
        firstName: req.auth.profile?.first_name || '',
        lastName: req.auth.profile?.last_name || '',
        isAdmin: req.auth.profile?.is_admin === true,
      },
      security: {
        cookieAuth: true,
        csrfProtection: true,
        sameSite: 'Lax',
        secureCookies: isProduction,
        allowedOrigins: Array.from(allowedOrigins),
      },
      integrations: {
        novaPoshtaConfigured: Boolean(novaPoshtaApiKey),
        liqPayConfigured: Boolean(process.env.LIQPAY_PUBLIC_KEY && process.env.LIQPAY_PRIVATE_KEY),
        promoConfigured: activePromotions.length > 0,
        basODataConfigured: basODataSyncService.isConfigured(),
        basODataSyncEnabled: basODataSyncService.isEnabled(),
      },
      commerce: {
        freeNovaPoshtaThreshold: FREE_NOVA_POSHTA_THRESHOLD,
        promoCode: firstActivePromotion?.code || null,
        promoDiscountPercent: firstActivePromotion?.discountPercent || 0,
        promoCodesCount: promotions.length,
        promoActiveCount: activePromotions.length,
      },
      homePage,
    });
  } catch (error) {
    console.error('[server] admin settings error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to fetch settings' });
  }
});

app.post('/api/admin/integrations/bas/sync', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
  try {
    const scope = String(req.body?.scope || 'all').trim().toLowerCase();
    if (!basODataSyncService.isConfigured()) {
      return res.status(503).json({ error: 'BAS OData is not configured' });
    }

    let result;
    if (scope === 'stores') result = await basODataSyncService.syncStores();
    else if (scope === 'prices') result = await basODataSyncService.syncPrices();
    else if (scope === 'stock') result = await basODataSyncService.syncStock();
    else result = await basODataSyncService.runFullSync('admin_manual');

    return res.json(jsonSafe({ ok: true, scope, result }));
  } catch (error) {
    console.error('[server] BAS sync error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to sync BAS OData' });
  }
});

app.patch('/api/admin/settings/home-page', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
  try {
    const homePage = await saveHomePageSettings(req.body || {});
    return res.json({ ok: true, homePage });
  } catch (error) {
    console.error('[server] update home page settings error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to update home page settings' });
  }
});

app.get('/api/admin/promotions', requireAuth, requireAdmin, async (req, res) => {
  try {
    const promotions = await getPromotionsSettings();
    return res.json({ promotions });
  } catch (error) {
    console.error('[server] admin promotions error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to fetch promotions' });
  }
});

app.post('/api/admin/promotions', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
  try {
    const code = normalizePromoCodeInput(req.body?.code);
    const discountPercent = normalizePromoDiscountPercent(req.body?.discountPercent);
    const isActive = req.body?.isActive !== false;

    if (!code) return res.status(400).json({ error: 'Promo code is required' });
    if (discountPercent <= 0) return res.status(400).json({ error: 'Discount percent must be greater than 0' });

    const promotions = await getPromotionsSettings();
    if (promotions.some((promotion) => promotion.code === code)) {
      return res.status(409).json({ error: 'Такий промокод уже існує' });
    }

    const now = new Date().toISOString();
    const nextPromotions = await savePromotionsSettings([
      ...promotions,
      {
        id: crypto.randomUUID(),
        code,
        discountPercent,
        isActive,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    return res.status(201).json({ promotions: nextPromotions });
  } catch (error) {
    console.error('[server] create admin promotion error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to create promotion' });
  }
});

app.patch('/api/admin/promotions/:promotionId', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
  try {
    const promotionId = String(req.params.promotionId || '').trim();
    const promotions = await getPromotionsSettings();
    const existing = promotions.find((promotion) => promotion.id === promotionId);
    if (!existing) return res.status(404).json({ error: 'Promotion not found' });

    const code = req.body?.code == null ? existing.code : normalizePromoCodeInput(req.body.code);
    const discountPercent = req.body?.discountPercent == null
      ? existing.discountPercent
      : normalizePromoDiscountPercent(req.body.discountPercent);
    const isActive = req.body?.isActive == null ? existing.isActive : req.body.isActive !== false;

    if (!code) return res.status(400).json({ error: 'Promo code is required' });
    if (discountPercent <= 0) return res.status(400).json({ error: 'Discount percent must be greater than 0' });
    if (promotions.some((promotion) => promotion.id !== promotionId && promotion.code === code)) {
      return res.status(409).json({ error: 'Такий промокод уже існує' });
    }

    const now = new Date().toISOString();
    const nextPromotions = await savePromotionsSettings(promotions.map((promotion) => (
      promotion.id === promotionId
        ? {
            ...promotion,
            code,
            discountPercent,
            isActive,
            updatedAt: now,
          }
        : promotion
    )));

    return res.json({ promotions: nextPromotions });
  } catch (error) {
    console.error('[server] update admin promotion error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to update promotion' });
  }
});

app.delete('/api/admin/promotions/:promotionId', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
  try {
    const promotionId = String(req.params.promotionId || '').trim();
    const promotions = await getPromotionsSettings();
    const nextPromotions = promotions.filter((promotion) => promotion.id !== promotionId);

    if (nextPromotions.length === promotions.length) {
      return res.status(404).json({ error: 'Promotion not found' });
    }

    const savedPromotions = await savePromotionsSettings(nextPromotions);
    return res.json({ ok: true, promotions: savedPromotions });
  } catch (error) {
    console.error('[server] delete admin promotion error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to delete promotion' });
  }
});

app.get('/api/admin/customers', requireAuth, requireAdmin, async (req, res) => {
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
    return res.status(500).json({ error: error?.message || 'Failed to fetch customers' });
  }
});

app.post('/api/payments/liqpay/create-session', paymentSessionRateLimiter, async (req, res) => {
  try {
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
        const retryDraft = await buildOrderDraftFromPayload(req.body || {});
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

    const draft = await buildOrderDraftFromPayload(req.body || {});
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

app.post('/api/payments/liqpay/webhook', async (req, res) => {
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
          if (!isWebhookAmountCompatible(decoded?.amount, existingOrder.refund_amount || existingOrder.total_amount)) {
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
        if (!isWebhookAmountCompatible(decoded?.amount, linkedOrder.refund_amount || linkedOrder.total_amount)) {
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

app.get('/api/novaposhta/cities', async (req, res) => {
  try {
    if (!novaPoshtaApiKey) {
      return res.status(500).json({ error: 'NOVA_POSHTA_API_KEY is not configured.' });
    }

    const query = String(req.query.query || '').trim();
    if (!query || query.length < 2) return res.json({ cities: [] });

    const npResponse = await fetch('https://api.novaposhta.ua/v2.0/json/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        apiKey: novaPoshtaApiKey,
        modelName: 'Address',
        calledMethod: 'searchSettlements',
        methodProperties: { CityName: query, Limit: 20 },
      }),
    });

    const payload = await npResponse.json();
    if (payload?.success === false) {
      return res.status(502).json({ error: payload?.errors?.[0] || 'Nova Poshta cities API error' });
    }

    const addresses = payload?.data?.[0]?.Addresses || [];
    const cities = addresses.map((item) => ({
      ref: item.DeliveryCity || item.Ref,
      name: item.Present,
    }));

    return res.json({ cities });
  } catch (error) {
    console.error('[server] novaposhta cities error:', error);
    return res.status(500).json({ error: 'Failed to load cities from Nova Poshta.' });
  }
});

app.get('/api/novaposhta/warehouses', async (req, res) => {
  try {
    if (!novaPoshtaApiKey) {
      return res.status(500).json({ error: 'NOVA_POSHTA_API_KEY is not configured.' });
    }

    const cityRef = String(req.query.cityRef || '').trim();
    if (!cityRef) return res.status(400).json({ error: 'cityRef is required.' });

    const npResponse = await fetch('https://api.novaposhta.ua/v2.0/json/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        apiKey: novaPoshtaApiKey,
        modelName: 'AddressGeneral',
        calledMethod: 'getWarehouses',
        methodProperties: {
          CityRef: cityRef,
          Limit: 200,
        },
      }),
    });

    const payload = await npResponse.json();
    if (payload?.success === false) {
      return res.status(502).json({ error: payload?.errors?.[0] || 'Nova Poshta warehouses API error' });
    }

    const warehouses = (payload?.data || []).map((item) => ({
      ref: item.Ref,
      name: item.Description || item.ShortAddress || item.DescriptionRu || 'Warehouse',
    }));

    return res.json({ warehouses });
  } catch (error) {
    console.error('[server] novaposhta warehouses error:', error);
    return res.status(500).json({ error: 'Failed to load warehouses from Nova Poshta.' });
  }
});

async function startServer() {
  await ensureProductUploadsDir();
  await ensurePhysicalStoresSeeded().catch((error) => {
    console.error('[stores] Failed to seed physical stores:', error);
  });

  const migratedProductImages = await migrateEmbeddedProductImagesToFiles(prisma).catch((error) => {
    console.error('[product-images] Failed to migrate embedded product images:', error);
    return 0;
  });

  if (migratedProductImages > 0) {
    console.log(`[product-images] Migrated ${migratedProductImages} product(s) from embedded images to files`);
  }

  ensureOrderArchiveUpToDate(prisma).catch((error) => {
    console.error('[archive] Initial archive sync failed:', error);
  });

  if (basODataSyncService.startScheduler()) {
    console.log('[bas-odata] Scheduled sync enabled');
  } else {
    console.log('[bas-odata] Scheduled sync disabled or not configured');
  }

  setInterval(() => {
    ensureOrderArchiveUpToDate(prisma).catch((error) => {
      console.error('[archive] Scheduled archive sync failed:', error);
    });
  }, 6 * 60 * 60 * 1000);

  app.listen(serverPort, () => {
    console.log(`[server] Running on http://localhost:${serverPort}`);
  });
}

startServer();

const shutdown = async () => {
  await prisma.$disconnect();
  await pool.end();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

