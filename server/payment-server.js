import express from 'express';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { ensureOrderArchiveUpToDate } from './order-archive.js';
import { ensureProductUploadsDir, migrateEmbeddedProductImagesToFiles } from './product-image-storage.js';
import { createBasODataSyncService } from './bas-odata-sync.js';
import { PHYSICAL_STORES } from './config/stores.js';
import { securityHeaders } from './security-headers.js';
import { serverPort, jwtSecret, allowedOrigins } from './lib/config.js';
import { createSiteSettingsService } from './lib/site-settings.js';
import { createTelegramService } from './lib/telegram.js';
import { createInventoryService } from './lib/inventory.js';
import { createOrderService } from './lib/order-service.js';
import { createOrderCancellationService } from './lib/order-cancellation.js';
import { createAuthGuards } from './lib/auth-guards.js';
import { createSystemRouter } from './routes/system.js';
import { createAuthRouter } from './routes/auth.js';
import { createSiteRouter } from './routes/site.js';
import { createProductsRouter } from './routes/products.js';
import { createStoresRouter } from './routes/stores.js';
import { createReviewsRouter } from './routes/reviews.js';
import { createFavoritesRouter } from './routes/favorites.js';
import { createOrdersRouter } from './routes/orders.js';
import { createPaymentsRouter } from './routes/payments.js';
import { createLiqPayWebhookRouter } from './routes/liqpay-webhook.js';
import { createNovaPoshtaRouter } from './routes/novaposhta.js';
import { createOneCRouter } from './routes/onec.js';
import { createAdminProductsRouter } from './routes/admin-products.js';
import { createAdminOrdersRouter } from './routes/admin-orders.js';
import { createAdminDashboardRouter } from './routes/admin-dashboard.js';
import { createAdminSettingsRouter } from './routes/admin-settings.js';

// Змінні оточення завантажує ./lib/config.js (імпортується першим із наших модулів).

if (!process.env.DATABASE_URL) {
  console.error('[server] DATABASE_URL is not configured');
}

if (!jwtSecret) {
  console.error('[server] JWT_SECRET is not configured');
}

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

// --- Сервіси: залежності передаються явно, без глобального стану ---
const basODataSyncService = createBasODataSyncService({
  prisma,
  stores: PHYSICAL_STORES,
  logger: console,
});
const {
  getHomePageSettings,
  saveHomePageSettings,
  getPromotionsSettings,
  savePromotionsSettings,
  resolvePromoConfig,
} = createSiteSettingsService({ prisma });
const { notifyPickupOrderEvent } = createTelegramService({ prisma });
const { requireAuth } = createAuthGuards({ prisma });
const { ensurePhysicalStoresSeeded, syncInventoryFromOneC } = createInventoryService({ prisma });
const {
  recordPaymentLog,
  validateDraftStockForFulfillment,
  refundPendingPaymentWithoutOrder,
  buildOrderDraftFromPayload,
  persistOrderFromDraft,
} = createOrderService({ prisma, resolvePromoConfig });
const { applyOrderCancellationFlow } = createOrderCancellationService({
  notifyPickupOrderEvent,
  prisma,
  recordPaymentLog,
});

// --- Маршрути. Усередині роутерів порядок збережено; між роутерами шляхи не перетинаються. ---
app.use(createSystemRouter({ prisma }));
app.use(createAuthRouter({ prisma, requireAuth }));
app.use(createSiteRouter({ getHomePageSettings, prisma, resolvePromoConfig }));
app.use(createProductsRouter({ ensurePhysicalStoresSeeded, prisma }));
app.use(createStoresRouter({ ensurePhysicalStoresSeeded, prisma }));
app.use(createOneCRouter({ ensurePhysicalStoresSeeded, prisma, syncInventoryFromOneC }));
app.use(createReviewsRouter({ prisma, requireAuth }));
app.use(createFavoritesRouter({ prisma, requireAuth }));
app.use(createOrdersRouter({
  applyOrderCancellationFlow,
  buildOrderDraftFromPayload,
  notifyPickupOrderEvent,
  persistOrderFromDraft,
  prisma,
  recordPaymentLog,
  requireAuth,
}));
app.use(createAdminProductsRouter({ prisma, requireAuth }));
app.use(createAdminOrdersRouter({
  applyOrderCancellationFlow,
  notifyPickupOrderEvent,
  prisma,
  recordPaymentLog,
  requireAuth,
}));
app.use(createAdminDashboardRouter({ prisma, requireAuth }));
app.use(createAdminSettingsRouter({
  basODataSyncService,
  getHomePageSettings,
  getPromotionsSettings,
  requireAuth,
  saveHomePageSettings,
  savePromotionsSettings,
}));
app.use(createPaymentsRouter({ buildOrderDraftFromPayload, prisma, recordPaymentLog }));
app.use(createLiqPayWebhookRouter({
  notifyPickupOrderEvent,
  persistOrderFromDraft,
  prisma,
  recordPaymentLog,
  refundPendingPaymentWithoutOrder,
  validateDraftStockForFulfillment,
}));
app.use(createNovaPoshtaRouter());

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
