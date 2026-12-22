import express from 'express';
import compression from 'compression';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { ensureOrderArchiveUpToDate } from './order-archive.js';
import { ensureProductUploadsDir, migrateEmbeddedProductImagesToFiles } from './product-image-storage.js';
import { createBasODataSyncService } from './bas-odata-sync.js';
import { PHYSICAL_STORES } from './config/stores.js';
import { securityHeaders } from './security-headers.js';
import { serverPort, jwtSecret, allowedOrigins, trustProxy, isProduction } from './lib/config.js';
import { createSiteSettingsService } from './lib/site-settings.js';
import { createTelegramService } from './lib/telegram.js';
import { createInventoryService } from './lib/inventory.js';
import { createOrderService } from './lib/order-service.js';
import { createOrderCancellationService } from './lib/order-cancellation.js';
import { createAuthGuards, requireAdmin, requireOneCApi } from './lib/auth-guards.js';
import { createSystemRouter } from './routes/system.js';
import { createSpaRouter } from './routes/spa.js';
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
  // у production без секрету сесії не працюють — краще не стартувати, ніж віддавати 500 на кожен вхід
  if (isProduction) process.exit(1);
}

const { Pool } = pg;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  // PG_SSL=true перевіряє сертифікат сервера БД; для самопідписаного — PG_SSL_REJECT_UNAUTHORIZED=false
  ssl: process.env.PG_SSL === 'true' ? { rejectUnauthorized: process.env.PG_SSL_REJECT_UNAUTHORIZED !== 'false' } : false,
});
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });
const app = express();
app.disable('x-powered-by');
// Без TRUST_PROXY req.ip — адреса сокета, а X-Forwarded-For ігнорується (інакше rate-limit обходиться підробкою заголовка).
app.set('trust proxy', trustProxy);
if (isProduction && !trustProxy) {
  console.warn('[server] TRUST_PROXY не задано: за reverse-proxy усі клієнти матимуть одну IP-адресу для rate-limit. Задайте TRUST_PROXY=1 для nginx.');
}
app.use(securityHeaders());
app.use(compression()); // gzip для HTML/JS/CSS/JSON (відповіді менше 1 кБ не стискаються)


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
const { notifyPickupOrderEvent, notifyAdmin } = createTelegramService({ prisma });
const { requireAuth, optionalAuth } = createAuthGuards({ prisma });
const { ensurePhysicalStoresSeeded, syncInventoryFromOneC } = createInventoryService({ prisma });
const {
  recordPaymentLog,
  validateDraftStockForFulfillment,
  refundPendingPaymentWithoutOrder,
  retryStuckAutoRefunds,
  buildOrderDraftFromPayload,
  persistOrderFromDraft,
} = createOrderService({ prisma, resolvePromoConfig });
const { applyOrderCancellationFlow } = createOrderCancellationService({
  notifyPickupOrderEvent,
  prisma,
  recordPaymentLog,
});

// --- Парсинг тіла запиту ---
// Ліміти залежать від ендпоінта: великі JSON приймаємо лише після перевірки прав (щоб анонім не змушував
// сервер розбирати десятки мегабайтів), для решти — 100 КБ. Повторний express.json пропускає вже розібране тіло.
app.use(['/api/admin/products', '/api/admin/product-description-images'], requireAuth, requireAdmin, express.json({ limit: '25mb' })); // фото в base64
app.use('/api/admin', requireAuth, requireAdmin, express.json({ limit: '2mb' }));
app.use('/api/integrations/1c/inventory', requireOneCApi, express.json({ limit: '25mb' })); // повний список залишків
const defaultJsonParser = express.json({ limit: '100kb' });
// /api/1c/exchange має власну Basic-авторизацію та парсери (у т.ч. сторінки OData до 50 МБ) всередині роутера
app.use((req, res, next) => (req.path.startsWith('/api/1c/exchange') ? next() : defaultJsonParser(req, res, next)));
app.use(express.urlencoded({ extended: false, limit: '100kb' }));

// --- Маршрути. Усередині роутерів порядок збережено; між роутерами шляхи не перетинаються. ---
app.use(createSystemRouter({ prisma }));
app.use(createAuthRouter({ prisma, requireAuth, optionalAuth }));
app.use(createSiteRouter({ getHomePageSettings, prisma, resolvePromoConfig }));
app.use(createProductsRouter({ ensurePhysicalStoresSeeded, prisma }));
app.use(createStoresRouter({ ensurePhysicalStoresSeeded, prisma }));
app.use(createOneCRouter({ ensurePhysicalStoresSeeded, prisma, syncInventoryFromOneC }));
app.use(createReviewsRouter({ prisma, requireAuth }));
app.use(createFavoritesRouter({ prisma, requireAuth }));
app.use(createOrdersRouter({
  applyOrderCancellationFlow,
  buildOrderDraftFromPayload,
  optionalAuth,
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
app.use(createPaymentsRouter({ buildOrderDraftFromPayload, optionalAuth, prisma, recordPaymentLog }));
app.use(createLiqPayWebhookRouter({
  notifyPickupOrderEvent,
  persistOrderFromDraft,
  prisma,
  recordPaymentLog,
  refundPendingPaymentWithoutOrder,
  validateDraftStockForFulfillment,
}));
app.use(createNovaPoshtaRouter());

// Невідомий /api/... -> JSON 404 (а не HTML-сторінка «Cannot GET»)
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

// Завантажені фото товарів: окрема роздача з живої public/uploads, а не з dist/
// (dist/uploads — лише знімок на момент збірки, нові фото туди не потрапляють).
app.use('/uploads', express.static(fileURLToPath(new URL('../public/uploads', import.meta.url))));

// Зібраний фронтенд із серверним SEO (лише production або SERVE_FRONTEND=1; у розробці — Vite)
if (isProduction || process.env.SERVE_FRONTEND === '1') {
  const distDir = fileURLToPath(new URL('../dist', import.meta.url));
  const spaRouter = createSpaRouter({
    prisma,
    distDir,
    siteUrl: process.env.SITE_URL || `http://localhost:${serverPort}`,
  });
  if (spaRouter) app.use(spaRouter);
  else console.warn('[spa] dist/index.html не знайдено: виконайте npm run build, фронтенд не віддається');
}

// Єдиний обробник помилок: JSON замість HTML зі stack trace (завеликий або зіпсований JSON тощо)
app.use((error, _req, res, _next) => {
  if (error?.type === 'entity.too.large') return res.status(413).json({ error: 'Запит завеликий' });
  if (error?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Некоректний JSON у запиті' });
  console.error('[server] unhandled error:', error);
  return res.status(error?.status || 500).json({ error: 'Внутрішня помилка сервера' });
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

  // Повтор автоповернень, що не вдалися одразу; після вичерпання спроб — сповіщення власнику в Telegram
  const runRefundRetries = () => retryStuckAutoRefunds({
    onGiveUp: (pending) => notifyAdmin(`⚠️ Не вдалося автоматично повернути кошти за оплату ${pending.order_number} (${pending.total_amount} грн). Поверніть вручну в кабінеті LiqPay.`),
  }).then((result) => {
    if (result.retried) console.log('[refund-retry]', result);
  }).catch((error) => console.error('[refund-retry] failed:', error));
  setInterval(runRefundRetries, 5 * 60 * 1000);

  app.listen(serverPort, () => {
    console.log(`[server] Running on http://localhost:${serverPort}`);
  });
}

startServer().catch((error) => {
  console.error('[server] Failed to start:', error);
  process.exit(1);
});

const shutdown = async () => {
  await prisma.$disconnect();
  await pool.end();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
