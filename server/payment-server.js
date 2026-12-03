import express from 'express';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { jwtVerify, SignJWT } from 'jose';
import {
  FREE_NOVA_POSHTA_THRESHOLD,
  getDeliveryCost,
  normalizeDeliveryMethodKey,
  calculateCartSubtotal,
  calculateDiscountAmount,
} from '../lib/commerce.js';
import {
  getCategoryAliasCandidates,
  getCanonicalCategoryLabel,
  normalizeCategoryCollection,
} from '../lib/category.js';
import { normalizeUaPhone, roundCurrency } from '../lib/utils.js';
import {
  createPaymentProviderService,
  PAYMENT_PROVIDER,
  PAYMENT_STATUS,
  REFUND_STATUS,
  resolvePaymentProviderName,
} from './payment-provider.js';
import { ensureOrderArchiveUpToDate } from './order-archive.js';
import { ensureProductUploadsDir, migrateEmbeddedProductImagesToFiles, persistProductImages } from './product-image-storage.js';
import { createBasODataSyncService } from './bas-odata-sync.js';
import { PHYSICAL_STORES } from './config/stores.js';
import { annotateProducts, loadVariantGroups, productVariants } from './variant-groups.js';
import { createCommerceMlRouter } from './commerceml/exchange-router.js';
import { securityHeaders } from './security-headers.js';

dotenv.config({ path: '.env.local' });
dotenv.config();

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

const serverPort = Number(process.env.PAYMENT_SERVER_PORT || 8787);
const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
const novaPoshtaApiKey = process.env.NOVA_POSHTA_API_KEY;
const jwtSecret = process.env.JWT_SECRET;
const authCookieName = process.env.AUTH_COOKIE_NAME || 'mobi_luks_session';
const csrfCookieName = process.env.CSRF_COOKIE_NAME || 'mobi_luks_csrf';
const csrfHeaderName = 'x-csrf-token';
const authCookieMaxAgeMs = 1000 * 60 * 60 * 24 * 30;
const allowedOrigins = new Set(
  [frontendUrl, 'http://localhost:3000', 'http://127.0.0.1:3000', ...(process.env.ALLOWED_ORIGINS || '').split(',')]
    .map((origin) => origin.trim())
    .filter(Boolean),
);
const configuredPromoCode = String(process.env.PROMO_CODE || '').trim().toUpperCase();
const configuredPromoDiscountPercent = Math.max(0, Number(process.env.PROMO_DISCOUNT_PERCENT || 20) || 0);
const ORDER_STATUS_PENDING = 'Очікує';
const ORDER_STATUS_PROCESSING = 'В обробці';
const ORDER_STATUS_PICKUP_PREPARING = 'Готується в магазині';
const ORDER_STATUS_PICKUP_READY = 'Готове до видачі';
const ORDER_STATUS_DELIVERED = 'Доставлено';
const ORDER_STATUS_PICKUP_COMPLETED = 'Видано';
const ORDER_STATUS_CANCELLED = 'Скасовано';
const ORDER_STATUS_REFUND_PENDING = 'Повернення коштів';
const ORDER_STATUS_REFUNDED = 'Кошти повернено';
const ORDER_STATUS_ERROR = 'Помилка';
const PAYMENT_STATE_PENDING = 'pending';
const PAYMENT_STATE_SUCCEEDED = 'succeeded';
const PAYMENT_STATE_FAILED = 'failed';
const PAYMENT_STATE_CANCELLED = 'cancelled';
const ONLINE_PAYMENT_PROVIDER = PAYMENT_PROVIDER.LIQPAY;
const onlinePaymentMethodKeys = new Set(['card', 'apple_pay', 'google_pay']);
const statusWhitelist = new Set([
  ORDER_STATUS_PENDING,
  ORDER_STATUS_PROCESSING,
  ORDER_STATUS_PICKUP_PREPARING,
  ORDER_STATUS_PICKUP_READY,
  ORDER_STATUS_DELIVERED,
  ORDER_STATUS_PICKUP_COMPLETED,
  ORDER_STATUS_CANCELLED,
  ORDER_STATUS_REFUND_PENDING,
  ORDER_STATUS_REFUNDED,
  ORDER_STATUS_ERROR,
]);
const resetTokenTtlMinutes = Number(process.env.PASSWORD_RESET_TTL_MINUTES || 60);
const emailRegex = /^\S+@\S+\.\S+$/;
const isProduction = process.env.NODE_ENV === 'production';
const authRateLimitStore = new Map();
const jwtSecretKey = jwtSecret ? new TextEncoder().encode(jwtSecret) : null;
const telegramBotToken = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
const telegramAdminChatId = String(process.env.TELEGRAM_ADMIN_CHAT_ID || '').trim();
const SITE_SETTINGS_KEY_HOME_ACCESSORY_CATEGORIES = 'home_accessory_categories';
const SITE_SETTINGS_KEY_PROMOTIONS = 'promotions';
const DEFAULT_HOME_ACCESSORY_CATEGORIES = [];
const oneCApiToken = String(process.env.ONE_C_API_TOKEN || '').trim();
const knownStoreIds = new Set(PHYSICAL_STORES.map((store) => store.id));
const basODataSyncService = createBasODataSyncService({
  prisma,
  stores: PHYSICAL_STORES,
  logger: console,
});

function sanitizeHomeAccessoryCategories(value) {
  return []
    .concat(value || [])
    .map((category) => String(category || '').trim())
    .filter(Boolean)
    .filter((category, index, list) => list.findIndex((item) => item.toLowerCase() === category.toLowerCase()) === index)
    .slice(0, 3);
}

function normalizePromoCodeInput(code) {
  return String(code || '').trim().toUpperCase();
}

function normalizePromoDiscountPercent(value) {
  const percent = Number(value);
  if (!Number.isFinite(percent)) return 0;
  return Math.min(100, Math.max(0, Math.round(percent * 100) / 100));
}

function getEnvPromotionFallback() {
  if (!configuredPromoCode || configuredPromoDiscountPercent <= 0) return [];

  return [{
    id: `env-${configuredPromoCode.toLowerCase()}`,
    code: configuredPromoCode,
    discountPercent: configuredPromoDiscountPercent,
    isActive: true,
    createdAt: null,
    updatedAt: null,
  }];
}

function normalizePromotionRecord(value) {
  const code = normalizePromoCodeInput(value?.code);
  const discountPercent = normalizePromoDiscountPercent(value?.discountPercent);
  if (!code || discountPercent <= 0) return null;

  return {
    id: String(value?.id || crypto.randomUUID()),
    code,
    discountPercent,
    isActive: value?.isActive !== false,
    createdAt: value?.createdAt || null,
    updatedAt: value?.updatedAt || null,
  };
}

function normalizePromotionCollection(value) {
  const seen = new Set();
  const rawPromotions = Array.isArray(value?.promotions) ? value.promotions : Array.isArray(value) ? value : [];

  return rawPromotions
    .map((item) => normalizePromotionRecord(item))
    .filter(Boolean)
    .filter((item) => {
      if (seen.has(item.code)) return false;
      seen.add(item.code);
      return true;
    });
}

function normalizeSiteSettingsValue(rowValue) {
  if (!rowValue || typeof rowValue !== 'object') return {};
  return rowValue;
}

function isMissingSiteSettingsTableError(error) {
  return error?.code === '42P01'
    || String(error?.message || '').includes('site_settings')
    || String(error?.meta?.message || '').includes('site_settings');
}

async function ensureSiteSettingsTable() {
  await prisma.$executeRaw`
    create table if not exists public.site_settings (
      key text primary key,
      value jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )
  `;

  await prisma.$executeRaw`
    create or replace function public.set_updated_at()
    returns trigger
    language plpgsql
    as $$
    begin
      new.updated_at = now();
      return new;
    end;
    $$
  `;

  await prisma.$executeRaw`drop trigger if exists trg_site_settings_updated_at on public.site_settings`;
  await prisma.$executeRaw`
    create trigger trg_site_settings_updated_at
    before update on public.site_settings
    for each row execute function public.set_updated_at()
  `;
}

async function getHomePageSettings() {
  try {
    const rows = await prisma.$queryRaw`
      select value
      from public.site_settings
      where key = ${SITE_SETTINGS_KEY_HOME_ACCESSORY_CATEGORIES}
      limit 1
    `;
    const saved = normalizeSiteSettingsValue(rows?.[0]?.value);

    return {
      homeAccessoryCategories: sanitizeHomeAccessoryCategories(saved.homeAccessoryCategories),
    };
  } catch (error) {
    if (isMissingSiteSettingsTableError(error)) {
      await ensureSiteSettingsTable().catch(() => {});
      return {
        homeAccessoryCategories: DEFAULT_HOME_ACCESSORY_CATEGORIES,
      };
    }

    throw error;
  }
}

async function saveHomePageSettings(input) {
  const homeAccessoryCategories = sanitizeHomeAccessoryCategories(input?.homeAccessoryCategories);
  const value = { homeAccessoryCategories };
  const valueJson = JSON.stringify(value);

  async function upsertHomePageSettings() {
    await prisma.$executeRaw`
      insert into public.site_settings (key, value)
      values (${SITE_SETTINGS_KEY_HOME_ACCESSORY_CATEGORIES}, ${valueJson}::jsonb)
      on conflict (key)
      do update set value = excluded.value, updated_at = now()
    `;
  }

  try {
    await upsertHomePageSettings();
  } catch (error) {
    if (!isMissingSiteSettingsTableError(error)) {
      throw error;
    }

    await ensureSiteSettingsTable();
    await upsertHomePageSettings();
  }

  return value;
}

async function getPromotionsSettings() {
  try {
    const rows = await prisma.$queryRaw`
      select value
      from public.site_settings
      where key = ${SITE_SETTINGS_KEY_PROMOTIONS}
      limit 1
    `;
    if (rows?.[0]) {
      const saved = normalizeSiteSettingsValue(rows[0].value);
      return normalizePromotionCollection(saved);
    }

    return getEnvPromotionFallback();
  } catch (error) {
    if (isMissingSiteSettingsTableError(error)) {
      await ensureSiteSettingsTable().catch(() => {});
      return getEnvPromotionFallback();
    }

    throw error;
  }
}

async function savePromotionsSettings(promotionsInput) {
  const promotions = normalizePromotionCollection(promotionsInput);
  const now = new Date().toISOString();
  const value = {
    promotions: promotions.map((promotion) => ({
      ...promotion,
      createdAt: promotion.createdAt || now,
      updatedAt: promotion.updatedAt || now,
    })),
  };
  const valueJson = JSON.stringify(value);

  async function upsertPromotionsSettings() {
    await prisma.$executeRaw`
      insert into public.site_settings (key, value)
      values (${SITE_SETTINGS_KEY_PROMOTIONS}, ${valueJson}::jsonb)
      on conflict (key)
      do update set value = excluded.value, updated_at = now()
    `;
  }

  try {
    await upsertPromotionsSettings();
  } catch (error) {
    if (!isMissingSiteSettingsTableError(error)) {
      throw error;
    }

    await ensureSiteSettingsTable();
    await upsertPromotionsSettings();
  }

  return value.promotions;
}

function normalizeOrderStatusValue(status, fallback = ORDER_STATUS_PENDING) {
  const normalized = String(status || '').trim().toLowerCase();

  if (!normalized) return fallback;

  if (['refund_pending', 'refunding', 'pending_refund', 'повернення коштів'].includes(normalized)) {
    return ORDER_STATUS_REFUND_PENDING;
  }

  if (['refunded', 'refund_succeeded', 'кошти повернено'].includes(normalized)) {
    return ORDER_STATUS_REFUNDED;
  }

  if (['error', 'failed', 'payment_error', 'помилка'].includes(normalized)) {
    return ORDER_STATUS_ERROR;
  }

  if (['cancelled', 'canceled', 'скасовано'].includes(normalized)) {
    return ORDER_STATUS_CANCELLED;
  }

  if (['issued', 'picked_up', 'completed_pickup', 'видано'].includes(normalized)) {
    return ORDER_STATUS_PICKUP_COMPLETED;
  }

  if (['ready_for_pickup', 'pickup_ready', 'ready', 'готове до видачі'].includes(normalized)) {
    return ORDER_STATUS_PICKUP_READY;
  }

  if (['pickup_preparing', 'pickup_processing', 'preparing_pickup', 'готується в магазині'].includes(normalized)) {
    return ORDER_STATUS_PICKUP_PREPARING;
  }

  if (normalized === 'delivered' || normalized === 'доставлено') {
    return ORDER_STATUS_DELIVERED;
  }

  if (['processing', 'processed', 'в обробці', 'оброблено'].includes(normalized)) {
    return ORDER_STATUS_PROCESSING;
  }

  if (['pending', 'очікує', 'очікує в обробці'].includes(normalized)) {
    return ORDER_STATUS_PENDING;
  }

  return fallback;
}

function normalizeOrderStatusFilters(values = []) {
  const uniqueStatuses = new Set();

  values.forEach((rawValue) => {
    const candidates = [
      String(rawValue || '').trim(),
      String(rawValue || '').replace(/\+/g, ' ').trim(),
    ].filter(Boolean);

    candidates.forEach((candidate) => {
      const normalized = normalizeOrderStatusValue(candidate, null);
      if (normalized && statusWhitelist.has(normalized)) {
        uniqueStatuses.add(normalized);
      }
    });
  });

  return [...uniqueStatuses];
}

function normalizePaymentMethodKey(value) {
  const normalized = String(value || '').trim().toLowerCase();

  if (!normalized) return 'cash';
  if (normalized.includes('apple')) return 'apple_pay';
  if (normalized.includes('google')) return 'google_pay';
  if (normalized.includes('card') || normalized.includes('карт')) return 'card';
  if (normalized.includes('cash') || normalized.includes('отриман')) return 'cash';
  if (normalized.includes('bank') || normalized.includes('безгот')) return 'bank';
  return normalized;
}

function isOnlinePaymentMethod(value) {
  return onlinePaymentMethodKeys.has(normalizePaymentMethodKey(value));
}

function isPickupOrder(orderLike) {
  return normalizeDeliveryMethodKey(orderLike?.delivery_method) === 'pickup';
}

function isCompletedOrderStatus(status) {
  const normalized = normalizeOrderStatusValue(status);
  return normalized === ORDER_STATUS_DELIVERED || normalized === ORDER_STATUS_PICKUP_COMPLETED;
}

function isTerminalOrderStatus(status) {
  const normalized = normalizeOrderStatusValue(status);
  return normalized === ORDER_STATUS_DELIVERED
    || normalized === ORDER_STATUS_PICKUP_COMPLETED
    || normalized === ORDER_STATUS_CANCELLED
    || normalized === ORDER_STATUS_REFUND_PENDING
    || normalized === ORDER_STATUS_REFUNDED
    || normalized === ORDER_STATUS_ERROR;
}

function normalizePaymentProvider(value, { offlineFallback = PAYMENT_PROVIDER.OFFLINE } = {}) {
  return resolvePaymentProviderName(value || offlineFallback);
}

function normalizePaymentStatus(value, fallback = PAYMENT_STATUS.PENDING) {
  const normalized = String(value || '').trim().toLowerCase();

  if (!normalized) return fallback;
  if (normalized === PAYMENT_STATUS.AUTHORIZED) return PAYMENT_STATUS.AUTHORIZED;
  if (normalized === PAYMENT_STATUS.PAID) return PAYMENT_STATUS.PAID;
  if (normalized === PAYMENT_STATUS.FAILED) return PAYMENT_STATUS.FAILED;
  if (normalized === PAYMENT_STATUS.CANCELLED) return PAYMENT_STATUS.CANCELLED;
  if (normalized === PAYMENT_STATUS.VOIDED) return PAYMENT_STATUS.VOIDED;
  if (normalized === PAYMENT_STATUS.REFUND_PENDING) return PAYMENT_STATUS.REFUND_PENDING;
  if (normalized === PAYMENT_STATUS.REFUNDED) return PAYMENT_STATUS.REFUNDED;
  if (normalized === PAYMENT_STATUS.REFUND_FAILED) return PAYMENT_STATUS.REFUND_FAILED;
  return fallback;
}

function normalizeRefundStatus(value, fallback = REFUND_STATUS.NONE) {
  const normalized = String(value || '').trim().toLowerCase();

  if (!normalized) return fallback;
  if (normalized === REFUND_STATUS.NOT_REQUIRED) return REFUND_STATUS.NOT_REQUIRED;
  if (normalized === REFUND_STATUS.PENDING) return REFUND_STATUS.PENDING;
  if (normalized === REFUND_STATUS.SUCCEEDED) return REFUND_STATUS.SUCCEEDED;
  if (normalized === REFUND_STATUS.FAILED) return REFUND_STATUS.FAILED;
  return fallback;
}

function isOnlinePaymentProvider(provider) {
  return normalizePaymentProvider(provider) !== PAYMENT_PROVIDER.OFFLINE;
}

function shouldAttemptVoid(paymentStatus) {
  return normalizePaymentStatus(paymentStatus) === PAYMENT_STATUS.AUTHORIZED;
}

function shouldAttemptRefund(paymentStatus) {
  const normalized = normalizePaymentStatus(paymentStatus);
  return normalized === PAYMENT_STATUS.PAID || normalized === PAYMENT_STATUS.REFUND_FAILED;
}

function getNextOrderStatus(existingOrder) {
  const normalizedExistingStatus = normalizeOrderStatusValue(existingOrder?.status);

  if (isPickupOrder(existingOrder)) {
    if (normalizedExistingStatus === ORDER_STATUS_PICKUP_PREPARING) return ORDER_STATUS_PICKUP_READY;
    if (normalizedExistingStatus === ORDER_STATUS_PICKUP_READY) return ORDER_STATUS_PICKUP_COMPLETED;
    if (normalizedExistingStatus === ORDER_STATUS_PICKUP_COMPLETED) return ORDER_STATUS_PICKUP_COMPLETED;
    return ORDER_STATUS_PICKUP_PREPARING;
  }

  if (normalizedExistingStatus === ORDER_STATUS_PROCESSING) return ORDER_STATUS_DELIVERED;
  if (normalizedExistingStatus === ORDER_STATUS_DELIVERED) return ORDER_STATUS_DELIVERED;
  return ORDER_STATUS_PROCESSING;
}

function formatTelegramAmount(value) {
  const amount = roundCurrency(toNumber(value, 0));
  return `${amount.toFixed(2)} грн`;
}

function formatTelegramPaymentStatus(paymentStatus) {
  const normalized = normalizePaymentStatus(paymentStatus, PAYMENT_STATUS.PENDING);

  if ([PAYMENT_STATUS.PAID, PAYMENT_STATUS.AUTHORIZED].includes(normalized)) {
    return 'Оплачено';
  }

  return 'Очікує на оплату';
}

function formatTelegramOrderStatus(status) {
  const normalized = normalizeOrderStatusValue(status);

  if (normalized === ORDER_STATUS_CANCELLED) {
    return 'СКАСОВАНО';
  }

  if (normalized === ORDER_STATUS_PICKUP_COMPLETED) {
    return 'ВИДАНО';
  }

  if (normalized === ORDER_STATUS_REFUND_PENDING) {
    return 'СКАСОВАНО / ПОВЕРНЕННЯ КОШТІВ';
  }

  if (normalized === ORDER_STATUS_REFUNDED) {
    return 'СКАСОВАНО / КОШТИ ПОВЕРНЕНО';
  }

  return normalized;
}

async function sendTelegramNotification(message) {
  if (!telegramBotToken || !telegramAdminChatId || !message) return { ok: false };

  try {
    const response = await fetch(`https://api.telegram.org/bot${telegramBotToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: telegramAdminChatId,
        text: message,
        disable_web_page_preview: true,
      }),
    });

    if (!response.ok) {
      const payload = await response.text().catch(() => '');
      console.error('[server] telegram notification failed:', payload || response.statusText);
      return { ok: false };
    }

    const payload = await response.json().catch(() => null);
    return {
      ok: true,
      chatId: String(payload?.result?.chat?.id || telegramAdminChatId),
      messageId: Number(payload?.result?.message_id || 0) || null,
    };
  } catch (error) {
    console.error('[server] telegram request failed:', error);
    return { ok: false };
  }
}

async function editTelegramNotification({ chatId, messageId, message }) {
  if (!telegramBotToken || !chatId || !messageId || !message) return { ok: false };

  try {
    const response = await fetch(`https://api.telegram.org/bot${telegramBotToken}/editMessageText`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        message_id: messageId,
        text: message,
        disable_web_page_preview: true,
      }),
    });

    if (!response.ok) {
      const payload = await response.text().catch(() => '');
      if (payload.includes('message is not modified')) {
        return { ok: true, notModified: true };
      }
      console.error('[server] telegram edit failed:', payload || response.statusText);
      return { ok: false };
    }

    return { ok: true };
  } catch (error) {
    console.error('[server] telegram edit request failed:', error);
    return { ok: false };
  }
}

async function getOrderTelegramMessageTarget(orderNumber) {
  if (!orderNumber) return null;

  try {
    const rows = await prisma.$queryRaw`
      select telegram_chat_id, telegram_message_id
      from public.orders
      where order_number = ${orderNumber}
      limit 1
    `;
    const row = rows?.[0];
    if (!row?.telegram_message_id) return null;

    return {
      chatId: String(row.telegram_chat_id || telegramAdminChatId),
      messageId: Number(row.telegram_message_id),
    };
  } catch (error) {
    if (error?.code === '42703' || String(error?.message || '').includes('telegram_message_id')) {
      return null;
    }
    throw error;
  }
}

async function saveOrderTelegramMessageTarget(orderNumber, { chatId, messageId }) {
  if (!orderNumber || !chatId || !messageId) return false;

  try {
    await prisma.$executeRaw`
      update public.orders
      set telegram_chat_id = ${String(chatId)}, telegram_message_id = ${Number(messageId)}
      where order_number = ${orderNumber}
    `;
    return true;
  } catch (error) {
    if (error?.code === '42703' || String(error?.message || '').includes('telegram_message_id')) {
      console.warn('[server] telegram message tracking columns are missing; run database migrations to enable Telegram edits.');
      return false;
    }
    throw error;
  }
}

async function upsertOrderTelegramNotification({ orderNumber, message }) {
  if (!telegramBotToken || !telegramAdminChatId || !message) return { ok: false };

  const existingTarget = await getOrderTelegramMessageTarget(orderNumber).catch((error) => {
    console.error('[server] telegram target lookup failed:', error);
    return null;
  });

  if (existingTarget?.messageId) {
    const edited = await editTelegramNotification({
      chatId: existingTarget.chatId,
      messageId: existingTarget.messageId,
      message,
    });
    if (edited.ok) return { ...edited, edited: true };
  }

  const sent = await sendTelegramNotification(message);
  if (sent.ok && sent.messageId) {
    await saveOrderTelegramMessageTarget(orderNumber, sent).catch((error) => {
      console.error('[server] telegram target save failed:', error);
    });
  }

  return { ...sent, edited: false };
}

function buildPickupOrderTelegramMessage({
  actionLabel,
  orderNumber,
  pickupStore,
  pickupAddress,
  customerName,
  customerPhone,
  status,
  paymentStatus,
  total,
  isCritical = false,
}) {
  const formattedStatus = status ? formatTelegramOrderStatus(status) : '';
  const isCompletedPickup = normalizeOrderStatusValue(status) === ORDER_STATUS_PICKUP_COMPLETED;

  return [
    isCritical
      ? 'УВАГА! САМОВИВІЗ СКАСОВАНО'
      : isCompletedPickup
        ? 'САМОВИВІЗ ВИДАНО КЛІЄНТУ'
        : 'Самовивіз Мобі-Люкс',
    (isCritical || isCompletedPickup) ? '========================' : '',
    actionLabel ? `Подія: ${actionLabel}` : '',
    orderNumber ? `Замовлення: ${orderNumber}` : '',
    pickupStore ? `Магазин: ${pickupStore}` : '',
    pickupAddress ? `Адреса: ${pickupAddress}` : '',
    customerName ? `Клієнт: ${customerName}` : '',
    customerPhone ? `Телефон: ${customerPhone}` : '',
    formattedStatus ? `Статус: ${formattedStatus}` : '',
    `Оплата: ${formatTelegramPaymentStatus(paymentStatus)}`,
    total != null ? `Сума: ${formatTelegramAmount(total)}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

async function notifyPickupOrderEvent(payload) {
  if (!telegramBotToken || !telegramAdminChatId) return { ok: false };
  const message = buildPickupOrderTelegramMessage(payload);
  return upsertOrderTelegramNotification({
    orderNumber: payload.orderNumber,
    message,
  });
}

if (!process.env.DATABASE_URL) {
  console.error('[server] DATABASE_URL is not configured');
}

if (!jwtSecret) {
  console.error('[server] JWT_SECRET is not configured');
}

function toNumber(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function normalizeEmail(value) {
  return String(value || '')
    .trim()
    .toLowerCase();
}

function normalizePhone(value) {
  return normalizeUaPhone(value, { allowEmptyPrefix: false });
}

function isLikelyEmail(value) {
  const normalized = normalizeEmail(value);
  return Boolean(normalized && emailRegex.test(normalized));
}

function isLikelyPhone(value) {
  const normalized = normalizePhone(value);
  return Boolean(normalized && normalized.length >= 10);
}

function createNumericCode(length = 6) {
  const min = 10 ** (length - 1);
  const max = (10 ** length) - 1;
  return String(Math.floor(Math.random() * (max - min + 1)) + min);
}

function parseProductId(value) {
  const numeric = Number(String(value ?? '').trim());
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return BigInt(Math.floor(numeric));
}

function slugifyName(value) {
  return String(value || '')
    .toLowerCase()
    .trim()
    .replace(/['вЂ™"`]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

function hashResetToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken || '')).digest('hex');
}

function sanitizeArray(value) {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item || '').trim()).filter(Boolean);
}

function uniqueStringArray(values = []) {
  return [...new Set(values.map((item) => String(item || '').trim()).filter(Boolean))];
}

function parseSpecs(value) {
  if (!value) return {};
  if (typeof value === 'object' && !Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      return {};
    }
  }
  return {};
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

async function deliverPasswordResetInstructions({ channel, target, resetUrl, oneTimeCode }) {
  const smtpConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
  const smsConfigured = Boolean(process.env.SMS_PROVIDER_API_KEY);

  if (channel === 'email') {
    if (smtpConfigured) {
      // Placeholder for SMTP provider integration.
      console.log(`[auth] SMTP integration placeholder. Send reset URL to ${target}: ${resetUrl}`);
      return;
    }
    console.log(`[auth] Password reset URL for ${target}: ${resetUrl}`);
    return;
  }

  if (smsConfigured) {
    // Placeholder for SMS provider integration.
    console.log(`[auth] SMS integration placeholder. Send code to ${target}: ${oneTimeCode}`);
    return;
  }
  console.log(`[auth] Password reset one-time code for ${target}: ${oneTimeCode}`);
}

async function issuePasswordResetToken(userId, { channel }) {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + resetTokenTtlMinutes * 60 * 1000);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const rawToken = channel === 'phone' ? createNumericCode(6) : crypto.randomBytes(32).toString('hex');
    const tokenHash = hashResetToken(rawToken);

    try {
      await prisma.$transaction([
        prisma.passwordResetToken.updateMany({
          where: { user_id: userId, used_at: null },
          data: { used_at: now },
        }),
        prisma.passwordResetToken.create({
          data: {
            user_id: userId,
            token_hash: tokenHash,
            expires_at: expiresAt,
          },
        }),
      ]);

      return { rawToken, expiresAt };
    } catch (error) {
      if (error?.code === 'P2002') continue;
      throw error;
    }
  }

  throw new Error('Failed to generate password reset token');
}

function generateOrderNumber() {
  const now = new Date();
  const datePart = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  const randomPart = Math.floor(1000 + Math.random() * 9000);
  return `ML-${datePart}-${randomPart}`;
}

function buildLiqPaySignature(privateKey, data) {
  return crypto
    .createHash('sha1')
    .update(`${privateKey}${data}${privateKey}`)
    .digest('base64');
}

function isSafeEqualString(left, right) {
  const leftBuffer = Buffer.from(String(left || ''), 'utf8');
  const rightBuffer = Buffer.from(String(right || ''), 'utf8');
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function resolvePayTypes(method) {
  if (method === 'apple_pay') return 'apay';
  if (method === 'google_pay') return 'gpay';
  return 'card';
}

async function signToken(payload) {
  if (!jwtSecretKey) throw new Error('JWT secret is not configured');

  const expiresAt = Number(payload?.exp);
  const token = new SignJWT({
    email: payload?.email || '',
    isAdmin: payload?.isAdmin === true,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(String(payload?.sub || ''));

  if (Number.isFinite(expiresAt) && expiresAt > 0) {
    token.setExpirationTime(expiresAt);
  }

  return token.sign(jwtSecretKey);
}

async function verifyToken(token) {
  try {
    if (!jwtSecretKey) return null;
    const { payload } = await jwtVerify(String(token || ''), jwtSecretKey, {
      algorithms: ['HS256'],
    });
    if (!payload?.sub) return null;
    return payload;
  } catch {
    return null;
  }
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const iterations = 120000;
  const hash = crypto.pbkdf2Sync(password, salt, iterations, 64, 'sha512').toString('hex');
  return `pbkdf2$${iterations}$${salt}$${hash}`;
}

function verifyPassword(password, storedHash) {
  const [method, iterString, salt, originalHash] = String(storedHash || '').split('$');
  if (method !== 'pbkdf2' || !iterString || !salt || !originalHash) return false;
  const iterations = Number(iterString);
  if (!Number.isFinite(iterations) || iterations <= 0) return false;
  const hash = crypto.pbkdf2Sync(password, salt, iterations, 64, 'sha512').toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(originalHash, 'hex'));
}

function parseCookies(cookieHeader) {
  return String(cookieHeader || '')
    .split(';')
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .reduce((acc, chunk) => {
      const separatorIndex = chunk.indexOf('=');
      if (separatorIndex <= 0) return acc;

      const key = chunk.slice(0, separatorIndex).trim();
      const value = chunk.slice(separatorIndex + 1).trim();
      acc[key] = decodeURIComponent(value);
      return acc;
    }, {});
}

function serializeCookie(name, value, options = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`];

  if (options.maxAge != null) parts.push(`Max-Age=${Math.max(0, Math.floor(options.maxAge))}`);
  if (options.path) parts.push(`Path=${options.path}`);
  if (options.httpOnly) parts.push('HttpOnly');
  if (options.sameSite) parts.push(`SameSite=${options.sameSite}`);
  if (options.secure) parts.push('Secure');

  return parts.join('; ');
}

function createCsrfToken() {
  return crypto.randomBytes(24).toString('hex');
}

function setSessionCookies(res, token, csrfToken = createCsrfToken()) {
  res.setHeader('Set-Cookie', [
    serializeCookie(authCookieName, token, {
      maxAge: authCookieMaxAgeMs / 1000,
      path: '/',
      httpOnly: true,
      sameSite: 'Lax',
      secure: isProduction,
    }),
    serializeCookie(csrfCookieName, csrfToken, {
      maxAge: authCookieMaxAgeMs / 1000,
      path: '/',
      sameSite: 'Lax',
      secure: isProduction,
    }),
  ]);
}

function clearSessionCookies(res) {
  res.setHeader('Set-Cookie', [
    serializeCookie(authCookieName, '', {
      maxAge: 0,
      path: '/',
      httpOnly: true,
      sameSite: 'Lax',
      secure: isProduction,
    }),
    serializeCookie(csrfCookieName, '', {
      maxAge: 0,
      path: '/',
      sameSite: 'Lax',
      secure: isProduction,
    }),
  ]);
}

function ensureSessionCsrfCookie(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  const sessionToken = cookies[authCookieName];
  if (!sessionToken) return;

  const csrfToken = cookies[csrfCookieName] || createCsrfToken();
  setSessionCookies(res, sessionToken, csrfToken);
}

function requireCsrf(req, res, next) {
  const cookies = parseCookies(req.headers.cookie);
  const sessionToken = cookies[authCookieName];

  if (!sessionToken) return next();

  const cookieToken = String(cookies[csrfCookieName] || '').trim();
  const headerToken = String(req.headers[csrfHeaderName] || '').trim();

  if (!cookieToken || !headerToken || headerToken !== cookieToken) {
    return res.status(403).json({ error: 'CSRF token mismatch' });
  }

  return next();
}

function getClientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)[0];

  return forwarded || req.ip || req.socket?.remoteAddress || 'unknown';
}

function createRateLimiter({ windowMs, max, label }) {
  return (req, res, next) => {
    const key = `${label}:${getClientIp(req)}`;
    const now = Date.now();
    const current = authRateLimitStore.get(key);

    if (!current || now > current.resetAt) {
      authRateLimitStore.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    if (current.count >= max) {
      res.setHeader('Retry-After', String(Math.ceil((current.resetAt - now) / 1000)));
      return res.status(429).json({ error: 'Too many requests. Please try again later.' });
    }

    current.count += 1;
    authRateLimitStore.set(key, current);
    return next();
  };
}

const loginRateLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 10, label: 'login' });
const registerRateLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 5, label: 'register' });
const orderRateLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 20, label: 'order' });
const paymentSessionRateLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 20, label: 'payment-session' });

async function resolvePromoConfig(code) {
  const normalizedCode = normalizePromoCodeInput(code);

  if (!normalizedCode) {
    return {
      valid: false,
      code: normalizedCode,
      discountPercent: 0,
    };
  }

  const promotions = await getPromotionsSettings();
  const promo = promotions.find((item) => item.isActive && item.code === normalizedCode && item.discountPercent > 0);

  return {
    valid: Boolean(promo),
    code: normalizedCode,
    discountPercent: promo?.discountPercent || 0,
  };
}

function extractBearer(req) {
  const auth = req.headers.authorization || '';
  if (!auth.toLowerCase().startsWith('bearer ')) return null;
  return auth.slice(7).trim();
}

function extractAuthToken(req) {
  const cookies = parseCookies(req.headers.cookie);
  return cookies[authCookieName] || extractBearer(req);
}

function jsonSafe(value) {
  if (typeof value === 'bigint') return String(value);
  if (value instanceof Prisma.Decimal) return Number(value);
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, jsonSafe(v)]));
  }
  return value;
}

function requireOneCApi(req, res, next) {
  if (!oneCApiToken) {
    return res.status(503).json({ error: 'ONE_C_API_TOKEN is not configured' });
  }

  const authHeader = String(req.headers.authorization || '').trim();
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  const headerToken = String(req.headers['x-1c-token'] || '').trim();

  if (bearerToken !== oneCApiToken && headerToken !== oneCApiToken) {
    return res.status(401).json({ error: 'Invalid 1C integration token' });
  }

  return next();
}

function normalizeStoreId(value) {
  return String(value || '').trim();
}

function normalizeInventoryQuantity(value) {
  const quantity = Number(value);
  if (!Number.isFinite(quantity)) return null;
  return Math.max(0, Math.floor(quantity));
}

async function ensurePhysicalStoresSeeded() {
  await Promise.all(
    PHYSICAL_STORES.map((store) => prisma.store.upsert({
      where: { id: store.id },
      create: store,
      update: {
        name: store.name,
        address: store.address,
        is_active: true,
        updated_at: new Date(),
      },
    })),
  );
}

async function recalculateProductStock(tx, productIds) {
  const ids = [...new Set(productIds.map((id) => String(id)).filter(Boolean))];

  for (const id of ids) {
    const productId = BigInt(id);
    const aggregate = await tx.storeInventory.aggregate({
      where: { product_id: productId },
      _sum: { stock_quantity: true },
    });

    await tx.product.update({
      where: { id: productId },
      data: {
        stock_quantity: aggregate._sum.stock_quantity || 0,
        updated_at: new Date(),
      },
    });
  }
}

async function findProductForInventory(tx, item) {
  const productId = parseProductId(item?.productId || item?.product_id);
  if (productId) {
    const product = await tx.product.findUnique({ where: { id: productId } });
    if (product) return product;
  }

  const sku = String(item?.sku || item?.article || item?.code || '').trim();
  if (sku) {
    const product = await tx.product.findUnique({ where: { sku } });
    if (product) return product;
  }

  return null;
}

async function syncInventoryFromOneC(itemsInput) {
  const items = Array.isArray(itemsInput) ? itemsInput : [];
  const result = {
    received: items.length,
    updated: 0,
    skipped: 0,
    errors: [],
  };

  await prisma.$transaction(async (tx) => {
    const changedProductIds = [];

    for (const [index, item] of items.entries()) {
      const storeId = normalizeStoreId(item?.storeId || item?.store_id || item?.warehouseId || item?.warehouse_id);
      const stockQuantity = normalizeInventoryQuantity(item?.stockQuantity ?? item?.stock_quantity ?? item?.quantity ?? item?.stock);

      if (!knownStoreIds.has(storeId)) {
        result.skipped += 1;
        result.errors.push({ index, reason: 'unknown_store', storeId });
        continue;
      }

      if (stockQuantity == null) {
        result.skipped += 1;
        result.errors.push({ index, reason: 'invalid_stock_quantity' });
        continue;
      }

      const product = await findProductForInventory(tx, item);
      if (!product) {
        result.skipped += 1;
        result.errors.push({ index, reason: 'product_not_found', sku: item?.sku || item?.article || item?.code || null });
        continue;
      }

      const externalUpdatedAt = item?.updatedAt || item?.updated_at ? new Date(item.updatedAt || item.updated_at) : null;

      await tx.storeInventory.upsert({
        where: {
          store_id_product_id: {
            store_id: storeId,
            product_id: product.id,
          },
        },
        create: {
          store_id: storeId,
          product_id: product.id,
          stock_quantity: stockQuantity,
          external_product_id: item?.externalProductId || item?.external_product_id || null,
          external_updated_at: externalUpdatedAt && Number.isFinite(externalUpdatedAt.getTime()) ? externalUpdatedAt : null,
        },
        update: {
          stock_quantity: stockQuantity,
          external_product_id: item?.externalProductId || item?.external_product_id || null,
          external_updated_at: externalUpdatedAt && Number.isFinite(externalUpdatedAt.getTime()) ? externalUpdatedAt : null,
          updated_at: new Date(),
        },
      });

      changedProductIds.push(product.id);
      result.updated += 1;
    }

    await recalculateProductStock(tx, changedProductIds);
  }, { timeout: 30000 });

  return result;
}

function toAuthPayload(userRecord) {
  return {
    user: {
      id: userRecord.id,
      email: userRecord.email,
      isAdmin: userRecord.is_admin === true,
      user_metadata: {
        first_name: userRecord.profile?.first_name || '',
        last_name: userRecord.profile?.last_name || '',
        phone: userRecord.profile?.phone || '',
      },
    },
    profile: {
      first_name: userRecord.profile?.first_name || '',
      last_name: userRecord.profile?.last_name || '',
      phone: userRecord.profile?.phone || '',
      is_admin: userRecord.is_admin === true,
    },
  };
}

function isNovaPoshtaMethod(methodValue) {
  const method = String(methodValue || '').toLowerCase();
  return method.includes('nova') || method.includes('РЅРѕРІР°') || method.includes('novaposhta');
}

function getMultiQueryValues(req, key) {
  const raw = req.query?.[key];
  if (raw == null) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  return list
    .flatMap((item) => String(item || '').split(','))
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeFilterValue(value) {
  return String(value || '')
    .trim()
    .toLowerCase();
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (value == null) return [];
  return [value];
}

function uniqueStrings(values) {
  const seen = new Set();
  const result = [];
  asArray(values)
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .forEach((value) => {
      const key = normalizeFilterValue(value);
      if (!key || seen.has(key)) return;
      seen.add(key);
      result.push(value);
    });
  return result;
}

function getSpecsValue(specs, keys) {
  for (const key of keys) {
    const value = specs?.[key];
    if (value == null) continue;
    if (typeof value === 'string' && !value.trim()) continue;
    return value;
  }
  return null;
}

function parseNumericFromText(value) {
  const text = String(value ?? '')
    .replace(',', '.')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  const match = text.match(/-?\d+(\.\d+)?/);
  if (!match) return null;
  const parsed = Number(match[0]);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseBooleanLike(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (value === 1) return true;
    if (value === 0) return false;
  }

  const normalized = normalizeFilterValue(value);
  if (!normalized) return null;
  if (['true', '1', 'yes', 'y', 'tak', 'так', 'on'].includes(normalized)) return true;
  if (['false', '0', 'no', 'n', 'ni', 'ні', 'off'].includes(normalized)) return false;
  return null;
}

function hasIntersection(candidateValues, selectedValues) {
  if (!selectedValues.length) return true;
  const candidateSet = new Set(candidateValues.map((value) => normalizeFilterValue(value)).filter(Boolean));
  return selectedValues.some((value) => candidateSet.has(normalizeFilterValue(value)));
}

function matchesBooleanFilter(value, selectedValues) {
  if (!selectedValues.length) return true;
  const selected = selectedValues
    .map((item) => parseBooleanLike(item))
    .filter((item) => item === true || item === false);
  if (!selected.length) return true;
  const normalizedValue = parseBooleanLike(value);
  if (normalizedValue == null) return false;
  return selected.includes(normalizedValue);
}

function normalizeProductForAdvancedFilters(product) {
  const specs = product?.specs && typeof product.specs === 'object' && !Array.isArray(product.specs) ? product.specs : {};

  const compatibilityRaw = getSpecsValue(specs, ['compatibility', 'compatible_with', 'phone_models']);
  const compatibilityValues = Array.isArray(compatibilityRaw)
    ? compatibilityRaw
    : String(compatibilityRaw || '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);

  const yearRaw = getSpecsValue(specs, ['year', 'release_year', 'model_year']);
  const yearValue = parseNumericFromText(yearRaw);

  return {
    model: uniqueStrings([getSpecsValue(specs, ['model'])]),
    storage: uniqueStrings([
      ...asArray(product?.storage_options),
      getSpecsValue(specs, ['storage', 'memory', 'rom', 'internal_memory']),
    ]),
    ram: uniqueStrings([getSpecsValue(specs, ['ram', 'memory_ram', 'operational_memory'])]),
    color: uniqueStrings([...asArray(product?.colors), getSpecsValue(specs, ['color', 'colour'])]),
    screen: uniqueStrings([getSpecsValue(specs, ['screen', 'display', 'display_size', 'screen_diagonal'])]),
    displayType: uniqueStrings([getSpecsValue(specs, ['display_type', 'matrix_type', 'screen_type'])]),
    resolution: uniqueStrings([getSpecsValue(specs, ['resolution', 'screen_resolution'])]),
    refreshRate: uniqueStrings([getSpecsValue(specs, ['refresh_rate', 'hz'])]),
    battery: uniqueStrings([getSpecsValue(specs, ['battery', 'battery_capacity'])]),
    camera: uniqueStrings([getSpecsValue(specs, ['camera', 'main_camera'])]),
    processor: uniqueStrings([getSpecsValue(specs, ['processor', 'cpu', 'chipset'])]),
    os: uniqueStrings([getSpecsValue(specs, ['os', 'operating_system'])]),
    year: yearValue == null ? [] : [String(Math.round(yearValue))],
    type: uniqueStrings([getSpecsValue(specs, ['type', 'product_type'])]),
    compatibility: uniqueStrings(compatibilityValues),
    power: uniqueStrings([getSpecsValue(specs, ['power', 'wattage', 'charging_power'])]),
    connection: uniqueStrings([getSpecsValue(specs, ['connection', 'connector', 'port'])]),
    fastCharging: parseBooleanLike(getSpecsValue(specs, ['fast_charging', 'quick_charge'])),
    // правило каталогу: якщо в назві немає "5G", то модель 4G
    fiveG: parseBooleanLike(getSpecsValue(specs, ['fiveg', '5g', 'network_5g'])) ?? (/\b5g\b/i.test(product?.name || '') ? true : /\b\d{1,2}\s*\/\s*\d{2,4}/.test(product?.name || '') ? false : null),
    nfc: parseBooleanLike(getSpecsValue(specs, ['nfc'])) ?? (/\bnfc\b/i.test(product?.name || '') ? true : null),
  };
}

function flattenFilterText(value, output = []) {
  if (value == null) return output;
  if (Array.isArray(value)) {
    value.forEach((item) => flattenFilterText(item, output));
    return output;
  }
  if (typeof value === 'object') {
    Object.entries(value).forEach(([key, item]) => {
      output.push(key);
      flattenFilterText(item, output);
    });
    return output;
  }
  output.push(String(value));
  return output;
}

function normalizeSearchText(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[’'"]/g, '')
    .replace(/[–—-]/g, ' ')
    .replace(/[^\p{L}\p{N}.+]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildProductSearchText(product) {
  const parts = [
    product?.name,
    product?.category,
    product?.brand,
    product?.description,
    ...asArray(product?.colors),
    ...asArray(product?.storage_options),
    ...asArray(product?.features),
    ...flattenFilterText(product?.specs),
  ];

  return normalizeSearchText(parts.filter(Boolean).join(' '));
}

function optionMatchesProductText(productText, option) {
  const normalizedOption = normalizeSearchText(option);
  if (!normalizedOption) return true;
  if (productText.includes(normalizedOption)) return true;

  const tokens = normalizedOption
    .split(' ')
    .map((token) => token.trim())
    .filter((token) => token.length > 1);

  if (!tokens.length) return false;

  const importantTokens = tokens.filter((token) => !['gb', 'гб', 'mp', 'мп', 'до', 'і', 'та', 'з', 'без'].includes(token));
  const requiredTokens = importantTokens.length ? importantTokens : tokens;
  return requiredTokens.every((token) => productText.includes(token));
}

function matchesTextOptions(product, selectedValues) {
  if (!selectedValues.length) return true;
  const productText = buildProductSearchText(product);
  return selectedValues.some((value) => optionMatchesProductText(productText, value));
}

function matchesAvailabilityFilter(product, selectedValues) {
  if (!selectedValues.length) return true;

  const stockQuantity = toNumber(product?.stock_quantity, 0);
  const productText = buildProductSearchText(product);

  return selectedValues.some((value) => {
    const normalized = normalizeFilterValue(value);
    if (normalized === 'in_stock') return stockQuantity > 0;
    if (normalized === 'out_of_stock') return stockQuantity <= 0;
    if (normalized === 'expected') return productText.includes('очікується') || productText.includes('expected');
    if (normalized === 'preorder') return productText.includes('під замовлення') || productText.includes('preorder');
    return optionMatchesProductText(productText, value);
  });
}

function buildProductOrderBy(sortValue) {
  const sort = String(sortValue || '').trim().toLowerCase();

  if (sort === 'price-asc') return [{ price: 'asc' }, { created_at: 'desc' }];
  if (sort === 'price-desc') return [{ price: 'desc' }, { created_at: 'desc' }];
  if (sort === 'popular') return [{ rating: 'desc' }, { reviews_count: 'desc' }, { created_at: 'desc' }];
  return [{ created_at: 'desc' }];
}

async function resolveUniqueOrderNumber() {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const candidate = generateOrderNumber();
    const [existingOrder, existingPendingPayment] = await Promise.all([
      prisma.order.findUnique({
        where: { order_number: candidate },
        select: { id: true },
      }),
      prisma.pendingPayment.findUnique({
        where: { order_number: candidate },
        select: { id: true },
      }),
    ]);
    if (!existingOrder && !existingPendingPayment) return candidate;
  }
  return `ML-${Date.now()}`;
}

function normalizeIdempotencyKey(value) {
  const key = String(value || '').trim();
  if (!key || key.length < 12 || key.length > 160) return '';
  return key.replace(/[^a-zA-Z0-9:_-]/g, '').slice(0, 160);
}

function buildIdempotentOrderNumber(idempotencyKey) {
  const key = normalizeIdempotencyKey(idempotencyKey);
  if (!key) return '';
  const hash = crypto.createHash('sha256').update(key).digest('hex').slice(0, 16).toUpperCase();
  return `ML-${hash}`;
}

function stableJsonStringify(value) {
  if (Array.isArray(value)) return `[${value.map((item) => stableJsonStringify(item)).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJsonStringify(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

function buildPaymentRequestHash(draft) {
  const payload = {
    customerEmail: draft.customerEmail,
    customerPhone: draft.customerPhone,
    deliveryMethodKey: draft.deliveryMethodKey,
    discountAmount: draft.discountAmount,
    items: serializeCartItems(draft.itemsData),
    paymentMethodKey: draft.paymentMethodKey,
    promoCode: draft.promoCode || '',
    shippingData: draft.shippingData,
    subtotal: draft.subtotal,
    total: draft.total,
  };

  return crypto.createHash('sha256').update(stableJsonStringify(payload)).digest('hex');
}

function buildOrderCreateResponse(order, draft = {}) {
  return jsonSafe({
    id: order.id,
    orderNumber: order.order_number,
    status: order.status,
    subtotal: draft.subtotal ?? order.subtotal_amount ?? 0,
    discountAmount: draft.discountAmount ?? order.discount_amount ?? 0,
    deliveryCost: draft.deliveryCost ?? order.delivery_cost ?? 0,
    total: order.total_amount,
    createdAt: order.created_at,
  });
}

function createHttpError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

async function recordPaymentLog({
  tx = prisma,
  orderId = null,
  pendingPaymentId = null,
  provider = null,
  action,
  status,
  amount = null,
  transactionId = null,
  reason = null,
  message = null,
  metadata = null,
}) {
  if (!action || !status) return null;

  return tx.paymentLog.create({
    data: {
      order_id: orderId,
      pending_payment_id: pendingPaymentId,
      provider: provider || null,
      action: String(action).trim(),
      status: String(status).trim(),
      amount: amount == null ? null : roundCurrency(Math.max(0, toNumber(amount, 0))),
      transaction_id: transactionId || null,
      reason: reason || null,
      message: message || null,
      metadata: metadata || null,
    },
  });
}

function serializeCartItems(items) {
  return (Array.isArray(items) ? items : []).map((item) => ({
    productId: item?.productId == null ? null : String(item.productId),
    variantSku: String(item?.variantSku || item?.sku || '').trim() || null,
    quantity: Math.max(1, toNumber(item?.quantity, 1)),
    price: roundCurrency(Math.max(0, toNumber(item?.price, 0))),
    name: String(item?.name || 'Product').trim() || 'Product',
    image: String(item?.image || '').trim() || null,
    color: String(item?.color || '').trim() || null,
    storage: String(item?.storage || '').trim() || null,
  }));
}

function normalizeVariantOption(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/\s+/g, ' ');
}

function getProductVariants(product) {
  const variants = product?.specs?.variants;
  return Array.isArray(variants) ? variants.filter((variant) => variant && typeof variant === 'object') : [];
}

function getVariantStockQuantity(variant, fallbackStock = 0) {
  const stock = Number(variant?.stockQuantity ?? variant?.stock_quantity ?? variant?.stock);
  if (Number.isFinite(stock)) return Math.max(0, Math.floor(stock));
  return variant?.inStock === false || variant?.isActive === false ? 0 : Math.max(0, Math.floor(toNumber(fallbackStock, 0)));
}

function isVariantOrderable(variant, fallbackStock = 0) {
  if (!variant) return Math.max(0, Math.floor(toNumber(fallbackStock, 0))) > 0;
  if (variant.inStock === false || variant.isActive === false) return false;
  return getVariantStockQuantity(variant, fallbackStock) > 0;
}

function findProductVariant(product, item) {
  const variants = getProductVariants(product);
  if (!variants.length) return null;

  const variantSku = normalizeVariantOption(item?.variantSku);
  const color = normalizeVariantOption(item?.color);
  const storage = normalizeVariantOption(item?.storage);

  if (variantSku) {
    const bySku = variants.find((variant) => normalizeVariantOption(variant?.sku) === variantSku);
    if (bySku) return bySku;
    if (!color && !storage) return null;
  }

  const exact = (color || storage)
    ? variants.find((variant) => {
      const colorMatches = color ? normalizeVariantOption(variant?.color) === color : true;
      const storageMatches = storage ? normalizeVariantOption(variant?.storage) === storage : true;
      return colorMatches && storageMatches;
    })
    : null;

  if (exact) return exact;
  if (color) return variants.find((variant) => normalizeVariantOption(variant?.color) === color) || null;
  if (storage) return variants.find((variant) => normalizeVariantOption(variant?.storage) === storage) || null;
  return variants[0] || null;
}

function buildResolvedCartItem(product, item) {
  const productStock = Math.max(0, Math.floor(toNumber(product?.stock_quantity, 0)));
  const variant = findProductVariant(product, item);
  const hasVariants = getProductVariants(product).length > 0;
  const stockQuantity = variant ? getVariantStockQuantity(variant, productStock) : productStock;
  const quantity = Math.max(1, Math.floor(toNumber(item?.quantity, 1)));

  if (!product?.is_active) {
    throw createHttpError(`Товар "${product?.name || item?.name || item?.productId}" зараз недоступний`, 409);
  }

  if (hasVariants && !variant) {
    throw createHttpError(`Оберіть доступний варіант товару "${product.name}"`, 409);
  }

  if (variant && !isVariantOrderable(variant, productStock)) {
    throw createHttpError(`Варіант "${variant.name || product.name}" зараз немає в наявності`, 409);
  }

  if (stockQuantity < quantity) {
    throw createHttpError(`Недостатньо товару "${variant?.name || product.name}" на складі. Доступно: ${stockQuantity}`, 409);
  }

  const unitPrice = roundCurrency(Math.max(0, toNumber(variant?.price ?? product.price, 0)));
  if (unitPrice <= 0) {
    throw createHttpError(`Для товару "${product.name}" не задана коректна ціна`, 409);
  }

  const images = Array.isArray(variant?.images) ? variant.images.filter(Boolean) : [];
  const productImages = Array.isArray(product?.images) ? product.images.filter(Boolean) : [];

  return {
    productId: String(product.id),
    variantSku: variant?.sku ? String(variant.sku) : item?.variantSku || null,
    quantity,
    price: unitPrice,
    name: String(variant?.name || product.name || 'Product').trim() || 'Product',
    image: String(variant?.image || images[0] || product.image_url || productImages[0] || '').trim() || null,
    color: String(variant?.color || item?.color || '').trim() || null,
    storage: String(variant?.storage || item?.storage || '').trim() || null,
  };
}

async function resolveCartItemsFromDatabase(items, tx = prisma) {
  const inputItems = serializeCartItems(items);
  if (inputItems.length === 0) throw createHttpError('Cart is empty');

  const parsedProductIds = inputItems.map((item) => parseProductId(item.productId));
  if (parsedProductIds.some((productId) => !productId)) {
    throw createHttpError('Кошик містить товар без коректного ID', 400);
  }
  const productIds = Array.from(new Set(parsedProductIds));

  const products = await tx.product.findMany({
    where: { id: { in: productIds } },
  });
  const productMap = new Map(products.map((product) => [String(product.id), product]));
  const mergedItems = new Map();

  inputItems.forEach((item) => {
    const productId = parseProductId(item.productId);
    const product = productId ? productMap.get(String(productId)) : null;
    if (!product) {
      throw createHttpError(`Товар із ID ${item.productId || 'невідомо'} не знайдено`, 404);
    }

    const resolved = buildResolvedCartItem(product, item);
    const key = [resolved.productId, resolved.variantSku || '-', normalizeVariantOption(resolved.color), normalizeVariantOption(resolved.storage)].join('__');
    const existing = mergedItems.get(key);
    if (existing) {
      existing.quantity += resolved.quantity;
    } else {
      mergedItems.set(key, resolved);
    }
  });

  const resolvedItems = Array.from(mergedItems.values());

  resolvedItems.forEach((item) => {
    const product = productMap.get(String(item.productId));
    buildResolvedCartItem(product, item);
  });

  return resolvedItems;
}

async function decrementProductStockForItem(tx, item) {
  const productId = parseProductId(item.productId);
  if (!productId) throw createHttpError('Некоректний товар у замовленні', 400);

  const quantity = Math.max(1, Math.floor(toNumber(item.quantity, 1)));
  const stockUpdate = await tx.product.updateMany({
    where: {
      id: productId,
      is_active: true,
      stock_quantity: { gte: quantity },
    },
    data: {
      stock_quantity: { decrement: quantity },
      updated_at: new Date(),
    },
  });

  if (stockUpdate.count !== 1) {
    throw createHttpError(`Товар "${item.name}" закінчився або його недостатньо на складі`, 409);
  }

  if (!item.variantSku && !item.color && !item.storage) return;

  const product = await tx.product.findUnique({
    where: { id: productId },
    select: { id: true, name: true, specs: true, stock_quantity: true },
  });
  const variants = getProductVariants(product);
  if (!variants.length) return;

  const variantSku = normalizeVariantOption(item.variantSku);
  const color = normalizeVariantOption(item.color);
  const storage = normalizeVariantOption(item.storage);
  const variantIndex = variants.findIndex((variant) => {
    if (variantSku && normalizeVariantOption(variant?.sku) !== variantSku) return false;
    if (color && normalizeVariantOption(variant?.color) !== color) return false;
    if (storage && normalizeVariantOption(variant?.storage) !== storage) return false;
    return variantSku || color || storage;
  });
  if (variantIndex < 0) return;

  const currentVariant = variants[variantIndex];
  const currentStock = getVariantStockQuantity(currentVariant, 0);
  if (currentStock < quantity) {
    throw createHttpError(`Варіант "${currentVariant.name || product.name}" закінчився або його недостатньо на складі`, 409);
  }

  const nextVariants = variants.map((variant, index) => {
    if (index !== variantIndex) return variant;
    const nextStock = Math.max(0, currentStock - quantity);
    return {
      ...variant,
      stockQuantity: nextStock,
      inStock: nextStock > 0,
    };
  });

  await tx.product.update({
    where: { id: productId },
    data: {
      specs: {
        ...(product.specs && typeof product.specs === 'object' ? product.specs : {}),
        variants: nextVariants,
      },
      updated_at: new Date(),
    },
  });
}

async function restoreProductStockForOrder(tx, orderId) {
  const orderItems = await tx.orderItem.findMany({
    where: { order_id: orderId },
    select: {
      product_id: true,
      quantity: true,
      product_name: true,
      selected_color: true,
      selected_storage: true,
    },
  });

  for (const item of orderItems) {
    if (!item.product_id) continue;

    const quantity = Math.max(1, Math.floor(toNumber(item.quantity, 1)));
    await tx.product.updateMany({
      where: { id: item.product_id },
      data: {
        stock_quantity: { increment: quantity },
        updated_at: new Date(),
      },
    });

    if (!item.selected_color && !item.selected_storage) continue;

    const product = await tx.product.findUnique({
      where: { id: item.product_id },
      select: { specs: true },
    });
    const variants = getProductVariants(product);
    if (!variants.length) continue;

    const color = normalizeVariantOption(item.selected_color);
    const storage = normalizeVariantOption(item.selected_storage);
    const variantIndex = variants.findIndex((variant) => {
      if (color && normalizeVariantOption(variant?.color) !== color) return false;
      if (storage && normalizeVariantOption(variant?.storage) !== storage) return false;
      return color || storage;
    });
    if (variantIndex < 0) continue;

    const nextVariants = variants.map((variant, index) => {
      if (index !== variantIndex) return variant;
      const currentStock = getVariantStockQuantity(variant, 0);
      const nextStock = currentStock + quantity;
      return {
        ...variant,
        stockQuantity: nextStock,
        inStock: nextStock > 0,
      };
    });

    await tx.product.update({
      where: { id: item.product_id },
      data: {
        specs: {
          ...(product?.specs && typeof product.specs === 'object' ? product.specs : {}),
          variants: nextVariants,
        },
        updated_at: new Date(),
      },
    });
  }
}

async function validateDraftStockForFulfillment(draft, tx = prisma) {
  const inputItems = Array.isArray(draft?.itemsData) ? draft.itemsData : [];
  if (!inputItems.length) throw createHttpError('Cart is empty');

  const parsedProductIds = inputItems.map((item) => parseProductId(item.productId));
  if (parsedProductIds.some((productId) => !productId)) {
    throw createHttpError('Замовлення містить товар без коректного ID', 400);
  }

  const products = await tx.product.findMany({
    where: { id: { in: Array.from(new Set(parsedProductIds)) } },
  });
  const productMap = new Map(products.map((product) => [String(product.id), product]));

  inputItems.forEach((item) => {
    const product = productMap.get(String(parseProductId(item.productId)));
    if (!product) throw createHttpError(`Товар із ID ${item.productId || 'невідомо'} не знайдено`, 404);
    buildResolvedCartItem(product, item);
  });
}

async function refundPendingPaymentWithoutOrder(pendingPayment, { reason = '' } = {}) {
  if (!pendingPayment) return null;

  const normalizedReason = String(reason || 'Оплату отримано, але товару недостатньо на складі').trim();
  const providerService = createPaymentProviderService(ONLINE_PAYMENT_PROVIDER);
  const providerResult = await providerService.refundCapturedPayment({
    orderNumber: pendingPayment.order_number,
    transactionId: pendingPayment.transaction_id,
    amount: pendingPayment.total_amount,
    reason: normalizedReason,
  });

  if (!providerResult?.ok) {
    throw createHttpError('Не вдалося автоматично запустити повернення коштів', 502);
  }

  return prisma.$transaction(async (tx) => {
    const updatedPending = await tx.pendingPayment.update({
      where: { id: pendingPayment.id },
      data: {
        provider: normalizePaymentProvider(providerResult.provider || ONLINE_PAYMENT_PROVIDER),
        transaction_id: providerResult.transactionId || pendingPayment.transaction_id || null,
        provider_status: providerResult.providerStatus || null,
        payment_status: normalizePaymentStatus(providerResult.paymentStatus, PAYMENT_STATUS.REFUND_PENDING),
        status: PAYMENT_STATUS.REFUND_PENDING,
        refund_amount: roundCurrency(Math.max(0, toNumber(providerResult.amount, pendingPayment.total_amount))),
        refund_status: normalizeRefundStatus(providerResult.refundStatus, REFUND_STATUS.PENDING),
        refund_reason: normalizedReason,
        refunded_at: normalizeRefundStatus(providerResult.refundStatus) === REFUND_STATUS.SUCCEEDED ? new Date(providerResult.processedAt || Date.now()) : null,
      },
    });

    await recordPaymentLog({
      tx,
      pendingPaymentId: updatedPending.id,
      provider: normalizePaymentProvider(providerResult.provider || ONLINE_PAYMENT_PROVIDER),
      action: 'auto_refund_without_order',
      status: providerResult.providerStatus || providerResult.paymentStatus || PAYMENT_STATUS.REFUND_PENDING,
      amount: updatedPending.refund_amount,
      transactionId: updatedPending.transaction_id,
      reason: normalizedReason,
      message: 'Автоматично запущено повернення коштів, бо після оплати товару недостатньо на складі',
      metadata: providerResult.raw || null,
    });

    return updatedPending;
  });
}

function serializeShippingData(shipping) {
  return {
    city: String(shipping?.city || '').trim(),
    branch: String(shipping?.branch || '').trim(),
    cityRef: String(shipping?.cityRef || '').trim(),
    warehouseRef: String(shipping?.warehouseRef || '').trim(),
    street: String(shipping?.street || '').trim(),
    house: String(shipping?.house || '').trim(),
    apt: String(shipping?.apt || '').trim(),
  };
}

async function resolveSafeUserId(userId, tx = prisma) {
  if (!userId) return null;

  const user = await tx.user.findUnique({
    where: { id: String(userId) },
    select: { id: true },
  });

  return user?.id || null;
}

async function buildOrderDraftFromPayload(payload, { orderNumber = null, tx = prisma } = {}) {
  const {
    userId = null,
    customerName,
    customerEmail,
    customerPhone,
    paymentMethod,
    paymentMethodKey,
    deliveryMethod,
    deliveryMethodKey,
    shipping,
    items,
    promoCode,
    idempotencyKey,
  } = payload || {};

  const itemsData = await resolveCartItemsFromDatabase(items, tx);

  const customerNameValue = String(customerName || '').trim();
  const normalizedEmail = normalizeEmail(customerEmail);
  const normalizedPhone = normalizePhone(customerPhone);

  if (!customerNameValue || !normalizedEmail) {
    throw createHttpError('customerName and customerEmail are required');
  }

  if (!normalizedPhone) {
    throw createHttpError('Valid phone is required');
  }

  const shippingData = serializeShippingData(shipping);
  const normalizedDeliveryMethod = normalizeDeliveryMethodKey(deliveryMethodKey || deliveryMethod);
  const hasNpRefs = Boolean(shippingData.cityRef || shippingData.warehouseRef);

  if (isNovaPoshtaMethod(deliveryMethod) || hasNpRefs) {
    if (!shippingData.cityRef || !shippingData.warehouseRef || !shippingData.city || !shippingData.branch) {
      throw createHttpError('Nova Poshta delivery requires city and warehouse selection');
    }
  }

  if (normalizedDeliveryMethod === 'pickup' && (!shippingData.city || !shippingData.branch)) {
    throw createHttpError('Pickup requires store selection');
  }

  if (normalizedDeliveryMethod === 'courier' && (!shippingData.city || !shippingData.street || !shippingData.house)) {
    throw createHttpError('Courier delivery requires city, street and house');
  }

  const itemsCount = itemsData.reduce((sum, item) => sum + item.quantity, 0);
  const idempotentOrderNumber = buildIdempotentOrderNumber(idempotencyKey);
  const resolvedOrderNumber = orderNumber || idempotentOrderNumber || await resolveUniqueOrderNumber();
  const promo = await resolvePromoConfig(promoCode);
  const subtotal = calculateCartSubtotal(itemsData);
  const discountAmount = promo.valid ? calculateDiscountAmount(subtotal, promo.discountPercent) : 0;
  const deliveryCost = getDeliveryCost(normalizedDeliveryMethod, subtotal);
  const total = roundCurrency(subtotal - discountAmount + deliveryCost);
  const normalizedPaymentMethodKey = normalizePaymentMethodKey(paymentMethodKey || paymentMethod);
  const paymentProvider = isOnlinePaymentMethod(normalizedPaymentMethodKey) ? ONLINE_PAYMENT_PROVIDER : PAYMENT_PROVIDER.OFFLINE;

  return {
    orderNumber: resolvedOrderNumber,
    safeUserId: await resolveSafeUserId(userId, tx),
    customerName: customerNameValue,
    customerEmail: normalizedEmail,
    customerPhone: normalizedPhone,
    paymentMethod: paymentMethod || paymentMethodKey || null,
    paymentMethodKey: normalizedPaymentMethodKey,
    paymentProvider,
    transactionId: null,
    paymentStatus: PAYMENT_STATUS.PENDING,
    paidAt: null,
    refundedAt: null,
    refundAmount: 0,
    refundStatus: REFUND_STATUS.NONE,
    refundReason: null,
    deliveryMethod: deliveryMethod || deliveryMethodKey || normalizedDeliveryMethod,
    deliveryMethodKey: normalizedDeliveryMethod,
    shippingData,
    itemsData,
    promoCode: promo.valid ? promo.code : '',
    subtotal,
    discountAmount,
    deliveryCost,
    total,
    itemsCount,
  };
}

async function persistOrderFromDraft(draft, { tx = prisma, status = ORDER_STATUS_PENDING, decrementStock = true } = {}) {
  if (decrementStock) {
    for (const item of draft.itemsData) {
      await decrementProductStockForItem(tx, item);
    }
  }

  const createdOrder = await tx.order.create({
    data: {
      order_number: draft.orderNumber,
      user_id: draft.safeUserId,
      customer_name: draft.customerName || null,
      customer_email: draft.customerEmail || null,
      customer_phone: draft.customerPhone || null,
      payment_method: draft.paymentMethod || draft.paymentMethodKey || null,
      payment_provider: normalizePaymentProvider(draft.paymentProvider),
      transaction_id: draft.transactionId || null,
      payment_status: normalizePaymentStatus(draft.paymentStatus, PAYMENT_STATUS.PENDING),
      paid_at: draft.paidAt || null,
      refunded_at: draft.refundedAt || null,
      refund_amount: roundCurrency(Math.max(0, toNumber(draft.refundAmount, 0))),
      refund_status: normalizeRefundStatus(draft.refundStatus, REFUND_STATUS.NONE),
      refund_reason: draft.refundReason || null,
      delivery_method: draft.deliveryMethod || draft.deliveryMethodKey || null,
      shipping_city: draft.shippingData?.city || null,
      shipping_branch: draft.shippingData?.branch || null,
      shipping_city_ref: draft.shippingData?.cityRef || null,
      shipping_warehouse_ref: draft.shippingData?.warehouseRef || null,
      shipping_street: draft.shippingData?.street || null,
      shipping_house: draft.shippingData?.house || null,
      shipping_apt: draft.shippingData?.apt || null,
      status,
      total_amount: draft.total,
      items_count: draft.itemsCount,
    },
  });

  if (draft.itemsData.length > 0) {
    await tx.orderItem.createMany({
      data: draft.itemsData.map((item) => ({
        order_id: createdOrder.id,
        product_id: item.productId ? parseProductId(item.productId) : null,
        quantity: item.quantity,
        price: item.price,
        product_name: item.name || 'Product',
        product_image: item.image || null,
        selected_color: item.color || null,
        selected_storage: item.storage || null,
      })),
    });
  }

  return createdOrder;
}

function hydrateDraftFromPendingPayment(record) {
  return {
    orderNumber: record.order_number,
    safeUserId: record.user_id || null,
    customerName: record.customer_name || '',
    customerEmail: record.customer_email || '',
    customerPhone: record.customer_phone || '',
    paymentMethod: record.payment_method || '',
    paymentMethodKey: record.payment_method_key || '',
    paymentProvider: record.provider || ONLINE_PAYMENT_PROVIDER,
    transactionId: record.transaction_id || null,
    paymentStatus: record.payment_status || PAYMENT_STATUS.PENDING,
    paidAt: record.paid_at || null,
    refundedAt: record.refunded_at || null,
    refundAmount: toNumber(record.refund_amount, 0),
    refundStatus: record.refund_status || REFUND_STATUS.NONE,
    refundReason: record.refund_reason || null,
    deliveryMethod: record.delivery_method || '',
    deliveryMethodKey: record.delivery_method_key || '',
    shippingData: record.shipping_data || {},
    itemsData: Array.isArray(record.items_data) ? record.items_data : [],
    promoCode: record.promo_code || '',
    subtotal: toNumber(record.subtotal_amount, 0),
    discountAmount: toNumber(record.discount_amount, 0),
    deliveryCost: toNumber(record.delivery_cost, 0),
    total: toNumber(record.total_amount, 0),
    itemsCount: toNumber(record.items_count, 0),
  };
}

const orderPaymentStateSelect = {
  id: true,
  order_number: true,
  status: true,
  payment_method: true,
  payment_provider: true,
  transaction_id: true,
  payment_status: true,
  paid_at: true,
  refunded_at: true,
  refund_amount: true,
  refund_status: true,
  refund_reason: true,
  total_amount: true,
  stock_restored_at: true,
  customer_name: true,
  customer_email: true,
  customer_phone: true,
  delivery_method: true,
  shipping_city: true,
  shipping_branch: true,
};

function buildCancellationReason(actorType, explicitReason = '') {
  const normalizedReason = String(explicitReason || '').trim();
  if (normalizedReason) return normalizedReason;
  return actorType === 'admin' ? 'Скасовано адміністратором' : 'Скасовано клієнтом';
}

function resolveOrderPaymentProvider(order) {
  if (order?.payment_provider) return normalizePaymentProvider(order.payment_provider);
  if (order?.transaction_id) return ONLINE_PAYMENT_PROVIDER;
  if ([PAYMENT_STATUS.AUTHORIZED, PAYMENT_STATUS.PAID, PAYMENT_STATUS.REFUND_PENDING, PAYMENT_STATUS.REFUNDED].includes(normalizePaymentStatus(order?.payment_status, ''))) {
    return ONLINE_PAYMENT_PROVIDER;
  }
  return isOnlinePaymentMethod(order?.payment_method) ? ONLINE_PAYMENT_PROVIDER : PAYMENT_PROVIDER.OFFLINE;
}

function buildOrderPaymentUpdateFromProviderResult(order, providerResult, { actorType, reason }) {
  const paymentProvider = providerResult?.provider || resolveOrderPaymentProvider(order);
  const nextTransactionId = providerResult?.transactionId || order.transaction_id || null;
  const normalizedReason = buildCancellationReason(actorType, reason);

  if (providerResult?.action === 'void') {
    return {
      actionTaken: 'void',
      customerMessage: 'Оплату скасовано. Списання коштів не відбулося.',
      data: {
        status: ORDER_STATUS_CANCELLED,
        payment_provider: paymentProvider,
        transaction_id: nextTransactionId,
        payment_status: normalizePaymentStatus(providerResult.paymentStatus, PAYMENT_STATUS.VOIDED),
        refund_status: normalizeRefundStatus(providerResult.refundStatus, REFUND_STATUS.NOT_REQUIRED),
        refund_amount: 0,
        refund_reason: normalizedReason,
        refunded_at: null,
        updated_at: new Date(),
      },
      providerStatus: providerResult?.providerStatus || null,
    };
  }

  const refundStatus = normalizeRefundStatus(providerResult?.refundStatus, REFUND_STATUS.PENDING);
  const refundedAt = refundStatus === REFUND_STATUS.SUCCEEDED
    ? new Date(providerResult?.processedAt || Date.now())
    : null;

  return {
    actionTaken: 'refund',
    customerMessage: 'Повернення коштів буде на ту саму карту (1–5 банківських днів).',
    data: {
      status: refundStatus === REFUND_STATUS.SUCCEEDED ? ORDER_STATUS_REFUNDED : ORDER_STATUS_REFUND_PENDING,
      payment_provider: paymentProvider,
      transaction_id: nextTransactionId,
      payment_status: normalizePaymentStatus(
        providerResult?.paymentStatus,
        refundStatus === REFUND_STATUS.SUCCEEDED ? PAYMENT_STATUS.REFUNDED : PAYMENT_STATUS.REFUND_PENDING,
      ),
      refund_status: refundStatus,
      refund_amount: roundCurrency(Math.max(0, toNumber(providerResult?.amount, order?.total_amount))),
      refund_reason: normalizedReason,
      refunded_at: refundedAt,
      updated_at: new Date(),
    },
    providerStatus: providerResult?.providerStatus || null,
  };
}

async function applyOrderCancellationFlow(order, { actorType = 'user', reason = '' } = {}) {
  const currentStatus = normalizeOrderStatusValue(order?.status);

  if (currentStatus === ORDER_STATUS_DELIVERED || currentStatus === ORDER_STATUS_PICKUP_COMPLETED) {
    throw createHttpError('Не можна скасувати вже завершене замовлення', 409);
  }

  if (currentStatus === ORDER_STATUS_REFUND_PENDING) {
    return {
      actionTaken: 'refund_pending',
      customerMessage: 'Повернення коштів уже обробляється.',
      updatedOrder: order,
      providerStatus: null,
    };
  }

  if (currentStatus === ORDER_STATUS_REFUNDED) {
    return {
      actionTaken: 'already_refunded',
      customerMessage: 'Кошти вже повернено на карту клієнта.',
      updatedOrder: order,
      providerStatus: null,
    };
  }

  const paymentProvider = resolveOrderPaymentProvider(order);
  const paymentStatus = normalizePaymentStatus(order?.payment_status, PAYMENT_STATUS.PENDING);
  const normalizedReason = buildCancellationReason(actorType, reason);
  let providerResult = null;
  let updatePayload = {
    status: ORDER_STATUS_CANCELLED,
    payment_provider: paymentProvider,
    payment_status: paymentStatus,
    refund_status: normalizeRefundStatus(order?.refund_status, REFUND_STATUS.NONE),
    refund_amount: roundCurrency(Math.max(0, toNumber(order?.refund_amount, 0))),
    refund_reason: normalizedReason,
    refunded_at: order?.refunded_at || null,
    updated_at: new Date(),
  };
  let actionTaken = 'cancel';
  let customerMessage = 'Замовлення успішно скасовано.';
  let providerStatus = null;
  const shouldRestoreStock = !order?.stock_restored_at;

  if (isOnlinePaymentProvider(paymentProvider) && shouldAttemptVoid(paymentStatus)) {
    const providerService = createPaymentProviderService(paymentProvider);
    providerResult = await providerService.cancelAuthorizedPayment({
      orderNumber: order.order_number,
      transactionId: order.transaction_id,
      amount: order.total_amount,
      reason: normalizedReason,
    });

    if (!providerResult?.ok) {
      throw createHttpError('Не вдалося скасувати авторизацію платежу', 502);
    }

    const providerUpdate = buildOrderPaymentUpdateFromProviderResult(order, providerResult, { actorType, reason: normalizedReason });
    updatePayload = providerUpdate.data;
    actionTaken = providerUpdate.actionTaken;
    customerMessage = providerUpdate.customerMessage;
    providerStatus = providerUpdate.providerStatus;
  } else if (isOnlinePaymentProvider(paymentProvider) && shouldAttemptRefund(paymentStatus)) {
    const providerService = createPaymentProviderService(paymentProvider);
    providerResult = await providerService.refundCapturedPayment({
      orderNumber: order.order_number,
      transactionId: order.transaction_id,
      amount: order.total_amount,
      reason: normalizedReason,
    });

    if (!providerResult?.ok) {
      throw createHttpError('Не вдалося запустити повернення коштів', 502);
    }

    const providerUpdate = buildOrderPaymentUpdateFromProviderResult(order, providerResult, { actorType, reason: normalizedReason });
    updatePayload = providerUpdate.data;
    actionTaken = providerUpdate.actionTaken;
    customerMessage = providerUpdate.customerMessage;
    providerStatus = providerUpdate.providerStatus;
  } else if (paymentStatus === PAYMENT_STATUS.REFUNDED || normalizeRefundStatus(order?.refund_status) === REFUND_STATUS.SUCCEEDED) {
    updatePayload = {
      ...updatePayload,
      status: ORDER_STATUS_REFUNDED,
      payment_status: PAYMENT_STATUS.REFUNDED,
      refund_status: REFUND_STATUS.SUCCEEDED,
      refund_amount: roundCurrency(Math.max(0, toNumber(order?.refund_amount, order?.total_amount))),
      refunded_at: order?.refunded_at || new Date(),
    };
    actionTaken = 'already_refunded';
    customerMessage = 'Кошти вже повернено на карту клієнта.';
  } else if (isOnlinePaymentProvider(paymentProvider) && paymentStatus === PAYMENT_STATUS.PENDING) {
    updatePayload = {
      ...updatePayload,
      payment_status: PAYMENT_STATUS.CANCELLED,
    };
    customerMessage = 'Оплату не завершено. Замовлення скасовано.';
  }

  const updatedOrder = await prisma.$transaction(async (tx) => {
    const nextOrder = await tx.order.update({
      where: { id: order.id },
      data: {
        ...updatePayload,
        ...(shouldRestoreStock ? { stock_restored_at: new Date() } : {}),
      },
      select: orderPaymentStateSelect,
    });

    if (shouldRestoreStock) {
      await restoreProductStockForOrder(tx, order.id);
    }

    await tx.pendingPayment.updateMany({
      where: {
        OR: [
          { order_id: order.id },
          { order_number: order.order_number },
        ],
      },
      data: {
        provider: normalizePaymentProvider(nextOrder.payment_provider),
        transaction_id: nextOrder.transaction_id || null,
        provider_status: providerStatus || undefined,
        payment_status: normalizePaymentStatus(nextOrder.payment_status, PAYMENT_STATUS.PENDING),
        status: normalizePaymentStatus(nextOrder.payment_status, PAYMENT_STATUS.PENDING),
        paid_at: nextOrder.paid_at || null,
        refunded_at: nextOrder.refunded_at || null,
        refund_amount: roundCurrency(Math.max(0, toNumber(nextOrder.refund_amount, 0))),
        refund_status: normalizeRefundStatus(nextOrder.refund_status, REFUND_STATUS.NONE),
        refund_reason: nextOrder.refund_reason || null,
        order_id: order.id,
      },
    });

    await recordPaymentLog({
      tx,
      orderId: order.id,
      provider: normalizePaymentProvider(nextOrder.payment_provider),
      action: actionTaken,
      status: providerStatus || normalizePaymentStatus(nextOrder.payment_status, PAYMENT_STATUS.PENDING),
      amount: nextOrder.refund_amount ?? order.total_amount,
      transactionId: nextOrder.transaction_id || null,
      reason: normalizedReason,
      message: customerMessage,
      metadata: {
        actorType,
        previousStatus: order.status,
        previousPaymentStatus: order.payment_status,
        stockRestored: shouldRestoreStock,
      },
    });

    return nextOrder;
  });

  const updatedStatus = normalizeOrderStatusValue(updatedOrder.status);
  if (
    isPickupOrder(updatedOrder)
    && [ORDER_STATUS_CANCELLED, ORDER_STATUS_REFUND_PENDING, ORDER_STATUS_REFUNDED].includes(updatedStatus)
  ) {
    notifyPickupOrderEvent({
      actionLabel: actorType === 'admin' ? 'Замовлення на самовивіз скасовано адміністратором' : 'Замовлення на самовивіз скасовано клієнтом',
      orderNumber: updatedOrder.order_number,
      pickupStore: updatedOrder.shipping_city,
      pickupAddress: updatedOrder.shipping_branch,
      customerName: updatedOrder.customer_name,
      customerPhone: updatedOrder.customer_phone,
      status: updatedOrder.status,
      paymentStatus: updatedOrder.payment_status,
      total: updatedOrder.total_amount,
      isCritical: true,
    }).catch(() => {});
  }

  return {
    actionTaken,
    customerMessage,
    updatedOrder,
    providerStatus,
    providerResult,
  };
}

function resolveLiqPayPaymentState(liqpayStatus) {
  const status = String(liqpayStatus || '').trim().toLowerCase();

  if (['success', 'sandbox', 'subscribed', 'wait_compensation'].includes(status)) {
    return PAYMENT_STATE_SUCCEEDED;
  }

  if (['error', 'failure', 'reversed', 'unsubscribed', 'cancel', 'cancelled', 'canceled'].includes(status)) {
    return status.includes('cancel') ? PAYMENT_STATE_CANCELLED : PAYMENT_STATE_FAILED;
  }

  return PAYMENT_STATE_PENDING;
}

function resolveLiqPayPaymentStatus(liqpayStatus) {
  const status = String(liqpayStatus || '').trim().toLowerCase();

  if (['hold_wait', 'wait_accept'].includes(status)) {
    return PAYMENT_STATUS.AUTHORIZED;
  }

  if (['success', 'sandbox', 'subscribed', 'wait_compensation'].includes(status)) {
    return PAYMENT_STATUS.PAID;
  }

  if (status === 'reversed') {
    return PAYMENT_STATUS.REFUNDED;
  }

  if (['error', 'failure'].includes(status)) {
    return PAYMENT_STATUS.FAILED;
  }

  if (['unsubscribed', 'cancel', 'cancelled', 'canceled'].includes(status)) {
    return PAYMENT_STATUS.CANCELLED;
  }

  return PAYMENT_STATUS.PENDING;
}

function resolveLiqPayTransactionId(payload) {
  return String(
    payload?.transaction_id
    || payload?.liqpay_order_id
    || payload?.payment_id
    || payload?.order_id
    || '',
  ).trim() || null;
}

function isWebhookAmountCompatible(receivedAmount, expectedAmount) {
  const received = roundCurrency(toNumber(receivedAmount, NaN));
  const expected = roundCurrency(toNumber(expectedAmount, NaN));

  return Number.isFinite(received) && Number.isFinite(expected) && received > 0 && received <= expected;
}

async function authFromRequest(req) {
  const token = extractAuthToken(req);
  if (!token) return null;

  const payload = await verifyToken(token);
  if (!payload) return null;

  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    include: { profile: true },
  });
  if (!user) return null;

  return {
    token,
    ...toAuthPayload(user),
  };
}

async function requireAuth(req, res, next) {
  if (!jwtSecret) return res.status(500).json({ error: 'JWT_SECRET is not configured' });
  try {
    const auth = await authFromRequest(req);
    if (!auth) {
      clearSessionCookies(res);
      return res.status(401).json({ error: 'Unauthorized' });
    }
    req.auth = auth;
    return next();
  } catch (error) {
    clearSessionCookies(res);
    return res.status(401).json({ error: error?.message || 'Unauthorized' });
  }
}

function requireAdmin(req, res, next) {
  if (req.auth?.profile?.is_admin !== true) return res.status(403).json({ error: 'Admin access required' });
  return next();
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.get('/api/payments/health', (_req, res) => {
  res.json({ ok: true });
});

app.post('/api/auth/register', registerRateLimiter, async (req, res) => {
  try {
    if (!jwtSecret) return res.status(500).json({ error: 'JWT_SECRET is not configured' });

    const firstName = String(req.body?.firstName || '').trim();
    const lastName = String(req.body?.lastName || '').trim();
    const email = normalizeEmail(req.body?.email);
    const phone = normalizePhone(req.body?.phone);
    const password = String(req.body?.password || '');

    if (!firstName || !lastName || !email || !phone || !password) {
      return res.status(400).json({ error: 'firstName, lastName, email, phone and password are required' });
    }

    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must contain at least 6 characters' });
    }

    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      return res.status(409).json({ error: 'A user with this email already exists' });
    }

    const existingPhone = await prisma.profile.findFirst({
      where: { phone },
      select: { user_id: true },
    });
    if (existingPhone) {
      return res.status(409).json({ error: 'A user with this phone already exists' });
    }

    const user = await prisma.user.create({
      data: {
        id: crypto.randomUUID(),
        email,
        password_hash: hashPassword(password),
        is_admin: false,
        profile: {
          create: {
            first_name: firstName,
            last_name: lastName,
            phone: phone || null,
          },
        },
      },
      include: { profile: true },
    });

    const token = await signToken({
      sub: user.id,
      email: user.email,
      isAdmin: false,
      exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 30,
    });

    setSessionCookies(res, token);
    return res.json(toAuthPayload(user));
  } catch (error) {
    console.error('[server] register error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to register user' });
  }
});

app.post('/api/auth/login', loginRateLimiter, async (req, res) => {
  try {
    if (!jwtSecret) return res.status(500).json({ error: 'JWT_SECRET is not configured' });

    const phone = normalizePhone(req.body?.phone);
    const password = String(req.body?.password || '');
    if (!phone || !password) return res.status(400).json({ error: 'phone and password are required' });

    const profile = await prisma.profile.findFirst({
      where: { phone },
      include: { user: true },
    });

    if (!profile?.user || !verifyPassword(password, profile.user.password_hash)) {
      return res.status(401).json({ error: 'Invalid phone or password' });
    }

    const token = await signToken({
      sub: profile.user.id,
      email: profile.user.email,
      isAdmin: profile.user.is_admin === true,
      exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 30,
    });

    setSessionCookies(res, token);
    return res.json(
      toAuthPayload({
        ...profile.user,
        profile: {
          first_name: profile.first_name,
          last_name: profile.last_name,
          phone: profile.phone,
        },
      }),
    );
  } catch (error) {
    console.error('[server] login error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to sign in' });
  }
});

app.post('/api/auth/forgot-password', async (req, res) => {
  try {
    const identifier = String(req.body?.identifier || req.body?.email || req.body?.phone || '').trim();
    if (!identifier) {
      return res.status(400).json({ error: 'Email or phone is required' });
    }

    let channel = null;
    let user = null;
    let target = '';

    if (isLikelyEmail(identifier)) {
      const email = normalizeEmail(identifier);
      channel = 'email';
      target = email;
      user = await prisma.user.findUnique({
        where: { email },
        select: { id: true, email: true },
      });
    } else if (isLikelyPhone(identifier)) {
      const phone = normalizePhone(identifier);
      channel = 'phone';
      target = phone;
      const profile = await prisma.profile.findFirst({
        where: { phone },
        include: { user: { select: { id: true, email: true } } },
      });
      user = profile?.user || null;
    } else {
      return res.status(400).json({ error: 'Enter a valid email or phone number' });
    }

    let debug = null;
    if (user) {
      const { rawToken, expiresAt } = await issuePasswordResetToken(user.id, { channel });
      const resetUrl = `${frontendUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;

      await deliverPasswordResetInstructions({
        channel,
        target,
        resetUrl,
        oneTimeCode: channel === 'phone' ? rawToken : null,
      });

      if (!isProduction) {
        debug = {
          token: rawToken,
          resetUrl,
          expiresAt: expiresAt.toISOString(),
        };
      }
    }

    return res.json({
      ok: true,
      channel,
      message: 'If this account exists, password reset instructions were sent.',
      debug,
    });
  } catch (error) {
    console.error('[server] forgot-password error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to request password reset' });
  }
});

app.get('/api/auth/reset-password/validate', async (req, res) => {
  try {
    const token = String(req.query.token || '').trim();
    if (!token) return res.status(400).json({ valid: false, error: 'Token is required' });

    const tokenHash = hashResetToken(token);
    const resetToken = await prisma.passwordResetToken.findUnique({
      where: { token_hash: tokenHash },
      select: { id: true, used_at: true, expires_at: true },
    });

    if (!resetToken) return res.status(400).json({ valid: false, error: 'Invalid token' });
    if (resetToken.used_at) return res.status(400).json({ valid: false, error: 'Token already used' });
    if (new Date(resetToken.expires_at).getTime() <= Date.now()) {
      return res.status(400).json({ valid: false, error: 'Token expired' });
    }

    return res.json({ valid: true });
  } catch (error) {
    console.error('[server] reset-password validate error:', error);
    return res.status(500).json({ valid: false, error: error?.message || 'Failed to validate reset token' });
  }
});

app.post('/api/auth/reset-password', async (req, res) => {
  try {
    const token = String(req.body?.token || '').trim();
    const password = String(req.body?.password || '');
    if (!token) return res.status(400).json({ error: 'Token is required' });
    if (!password || password.length < 6) {
      return res.status(400).json({ error: 'Password must contain at least 6 characters' });
    }

    const tokenHash = hashResetToken(token);
    const resetToken = await prisma.passwordResetToken.findUnique({
      where: { token_hash: tokenHash },
      select: { id: true, user_id: true, used_at: true, expires_at: true },
    });

    if (!resetToken || resetToken.used_at || new Date(resetToken.expires_at).getTime() <= Date.now()) {
      return res.status(400).json({ error: 'Reset token is invalid or expired' });
    }

    await prisma.$transaction([
      prisma.user.update({
        where: { id: resetToken.user_id },
        data: { password_hash: hashPassword(password), updated_at: new Date() },
      }),
      prisma.passwordResetToken.update({
        where: { id: resetToken.id },
        data: { used_at: new Date() },
      }),
      prisma.passwordResetToken.updateMany({
        where: { user_id: resetToken.user_id, used_at: null },
        data: { used_at: new Date() },
      }),
    ]);

    return res.json({ ok: true, message: 'Password updated successfully' });
  } catch (error) {
    console.error('[server] reset-password error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to reset password' });
  }
});

app.post('/api/promotions/validate', async (req, res) => {
  try {
  const code = String(req.body?.code || '').trim();
  const promo = await resolvePromoConfig(code);

  if (!promo.valid) {
    return res.status(400).json({ error: 'РџСЂРѕРјРѕРєРѕРґ РЅРµРґС–Р№СЃРЅРёР№ Р°Р±Рѕ РЅРµР°РєС‚РёРІРЅРёР№' });
  }

  return res.json({
    code: promo.code,
    discountPercent: promo.discountPercent,
  });
  } catch (error) {
    console.error('[server] validate promotion error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to validate promotion' });
  }
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  ensureSessionCsrfCookie(req, res);
  return res.json({
    user: req.auth.user,
    profile: req.auth.profile,
  });
});

app.patch('/api/account/profile', requireAuth, requireCsrf, async (req, res) => {
  try {
    const firstName = String(req.body?.firstName || '').trim();
    const lastName = String(req.body?.lastName || '').trim();
    const email = normalizeEmail(req.body?.email);
    const phoneInput = String(req.body?.phone || '').trim();
    const phone = phoneInput ? normalizePhone(phoneInput) : '';

    if (!firstName) return res.status(400).json({ error: 'First name is required' });
    if (!lastName) return res.status(400).json({ error: 'Last name is required' });
    if (!email || !emailRegex.test(email)) return res.status(400).json({ error: 'Valid email is required' });
    if (!phone) return res.status(400).json({ error: 'Valid phone is required' });

    const currentUserId = req.auth.user.id;
    const currentUser = await prisma.user.findUnique({
      where: { id: currentUserId },
      include: { profile: true },
    });
    if (!currentUser) return res.status(404).json({ error: 'User not found' });

    if (email !== currentUser.email) {
      const existingEmail = await prisma.user.findUnique({
        where: { email },
        select: { id: true },
      });
      if (existingEmail?.id) {
        return res.status(409).json({ error: 'A user with this email already exists' });
      }
    }

    const existingPhone = await prisma.profile.findFirst({
      where: {
        phone,
        NOT: { user_id: currentUserId },
      },
      select: { user_id: true },
    });
    if (existingPhone) {
      return res.status(409).json({ error: 'A user with this phone already exists' });
    }

    const updated = await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: currentUserId },
        data: {
          email,
          updated_at: new Date(),
        },
      });

      await tx.profile.upsert({
        where: { user_id: currentUserId },
        create: {
          user_id: currentUserId,
          first_name: firstName,
          last_name: lastName,
          phone,
        },
        update: {
          first_name: firstName,
          last_name: lastName,
          phone,
          updated_at: new Date(),
        },
      });

      return tx.user.findUnique({
        where: { id: currentUserId },
        include: { profile: true },
      });
    });

    return res.json(jsonSafe({ ...toAuthPayload(updated) }));
  } catch (error) {
    console.error('[server] update profile error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to update profile' });
  }
});

app.post('/api/auth/logout', requireCsrf, (_req, res) => {
  clearSessionCookies(res);
  return res.json({ ok: true });
});

app.get('/api/products', async (req, res) => {
  try {
    const search = String(req.query.search || '').trim();
    const category = String(req.query.category || '').trim();
    const sort = String(req.query.sort || 'new').trim().toLowerCase();
    const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
    const pageSize = Math.min(12, Math.max(1, Math.floor(Number(req.query.pageSize) || 12)));
    const brands = getMultiQueryValues(req, 'brand');
    const model = getMultiQueryValues(req, 'model');
    const storage = getMultiQueryValues(req, 'storage');
    const ram = getMultiQueryValues(req, 'ram');
    const color = getMultiQueryValues(req, 'color');
    const screen = getMultiQueryValues(req, 'screen');
    const displayType = getMultiQueryValues(req, 'displayType');
    const resolution = getMultiQueryValues(req, 'resolution');
    const refreshRate = getMultiQueryValues(req, 'refreshRate');
    const battery = getMultiQueryValues(req, 'battery');
    const camera = getMultiQueryValues(req, 'camera');
    const processor = getMultiQueryValues(req, 'processor');
    const fastCharging = getMultiQueryValues(req, 'fastCharging');
    const fiveG = getMultiQueryValues(req, 'fiveG');
    const nfc = getMultiQueryValues(req, 'nfc');
    const os = getMultiQueryValues(req, 'os');
    const year = getMultiQueryValues(req, 'year');
    const type = getMultiQueryValues(req, 'type');
    const compatibility = getMultiQueryValues(req, 'compatibility');
    const power = getMultiQueryValues(req, 'power');
    const connection = getMultiQueryValues(req, 'connection');
    const availability = getMultiQueryValues(req, 'availability');
    const deviceType = getMultiQueryValues(req, 'deviceType');
    const series = getMultiQueryValues(req, 'series');
    const screenSize = getMultiQueryValues(req, 'screenSize');
    const memoryCardSupport = getMultiQueryValues(req, 'memoryCardSupport');
    const memoryCardMax = getMultiQueryValues(req, 'memoryCardMax');
    const charging = getMultiQueryValues(req, 'charging');
    const chargingPower = getMultiQueryValues(req, 'chargingPower');
    const mainCamera = getMultiQueryValues(req, 'mainCamera');
    const frontCamera = getMultiQueryValues(req, 'frontCamera');
    const simCount = getMultiQueryValues(req, 'simCount');
    const simType = getMultiQueryValues(req, 'simType');
    const network = getMultiQueryValues(req, 'network');
    const wireless = getMultiQueryValues(req, 'wireless');
    const connector = getMultiQueryValues(req, 'connector');
    const biometrics = getMultiQueryValues(req, 'biometrics');
    const bodyMaterial = getMultiQueryValues(req, 'bodyMaterial');
    const packageFilter = getMultiQueryValues(req, 'package');
    const warranty = getMultiQueryValues(req, 'warranty');
    const features = getMultiQueryValues(req, 'features');
    const inStock = parseBooleanLike(req.query.inStock);

    const priceFromRaw = Number(req.query.priceFrom);
    const priceToRaw = Number(req.query.priceTo);
    const priceFrom = Number.isFinite(priceFromRaw) ? priceFromRaw : null;
    const priceTo = Number.isFinite(priceToRaw) ? priceToRaw : null;
    const advancedFiltersApplied = [
      model,
      storage,
      ram,
      color,
      screen,
      displayType,
      resolution,
      refreshRate,
      battery,
      camera,
      processor,
      fastCharging,
      fiveG,
      nfc,
      os,
      year,
      type,
      compatibility,
      power,
      connection,
      availability,
      deviceType,
      series,
      screenSize,
      memoryCardSupport,
      memoryCardMax,
      charging,
      chargingPower,
      mainCamera,
      frontCamera,
      simCount,
      simType,
      network,
      wireless,
      connector,
      biometrics,
      bodyMaterial,
      packageFilter,
      warranty,
      features,
    ].some((list) => list.length > 0);

    const where = { is_active: true };
    const categoryAliases = category && category !== 'all' ? getCategoryAliasCandidates(category) : [];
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
    if (brands.length) where.brand = { in: brands };
    if (inStock === true) where.stock_quantity = { gt: 0 };

    // Варіанти одного товару (колір, пам'ять) показуємо однією карткою. Без фільтрів - одна картка на модель;
    // з фільтрами за ціною/пам'яттю/5G тощо - одна на колір (інакше головний варіант міг би не пройти фільтр);
    // пошук і фільтр за кольором бачать усе.
    if (!color.length) {
      const groups = await loadVariantGroups(prisma);
      const narrowed = Boolean(search) || advancedFiltersApplied || priceFrom != null || priceTo != null;
      const hiddenIds = narrowed ? groups.hiddenColorIds : groups.hiddenModelIds;
      if (hiddenIds.length) where.id = { notIn: hiddenIds };
    }

    if (priceFrom != null || priceTo != null) {
      where.price = {};
      if (priceFrom != null) where.price.gte = priceFrom;
      if (priceTo != null) where.price.lte = priceTo;
    }

    if (search) {
      where.AND = [
        ...(where.AND || []),
        {
          OR: [
            { name: { contains: search, mode: 'insensitive' } },
            { category: { contains: search, mode: 'insensitive' } },
            { brand: { contains: search, mode: 'insensitive' } },
            { description: { contains: search, mode: 'insensitive' } },
          ],
        },
      ];
    }

    if (!advancedFiltersApplied) {
      const [total, products] = await Promise.all([
        prisma.product.count({ where }),
        prisma.product.findMany({
          where,
          orderBy: buildProductOrderBy(sort),
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
      ]);

      return res.json(jsonSafe({
        products: await annotateProducts(prisma, products),
        pagination: {
          total,
          page,
          pageSize,
          totalPages: Math.max(1, Math.ceil(total / pageSize)),
        },
      }));
    }

    const matchesAdvancedFilters = (product) => {
      const meta = normalizeProductForAdvancedFilters(product);

      if (!hasIntersection(meta.model, model)) return false;
      if (!hasIntersection(meta.storage, storage)) return false;
      if (!hasIntersection(meta.ram, ram)) return false;
      if (!hasIntersection(meta.color, color)) return false;
      if (!hasIntersection(meta.screen, screen)) return false;
      if (!hasIntersection(meta.displayType, displayType)) return false;
      if (!hasIntersection(meta.resolution, resolution)) return false;
      if (!hasIntersection(meta.refreshRate, refreshRate)) return false;
      if (!hasIntersection(meta.battery, battery)) return false;
      if (!hasIntersection(meta.camera, camera)) return false;
      if (!hasIntersection(meta.processor, processor)) return false;
      if (!hasIntersection(meta.os, os)) return false;
      if (!hasIntersection(meta.year, year)) return false;
      if (!hasIntersection(meta.type, type)) return false;
      if (!hasIntersection(meta.compatibility, compatibility)) return false;
      if (!hasIntersection(meta.power, power)) return false;
      if (!hasIntersection(meta.connection, connection)) return false;
      if (!matchesBooleanFilter(meta.fastCharging, fastCharging)) return false;
      if (!matchesBooleanFilter(meta.fiveG, fiveG)) return false;
      if (!matchesBooleanFilter(meta.nfc, nfc)) return false;
      if (!matchesAvailabilityFilter(product, availability)) return false;
      if (!matchesTextOptions(product, deviceType)) return false;
      if (!matchesTextOptions(product, series)) return false;
      if (!matchesTextOptions(product, screenSize)) return false;
      if (!matchesTextOptions(product, memoryCardSupport)) return false;
      if (!matchesTextOptions(product, memoryCardMax)) return false;
      if (!matchesTextOptions(product, charging)) return false;
      if (!matchesTextOptions(product, chargingPower)) return false;
      if (!matchesTextOptions(product, mainCamera)) return false;
      if (!matchesTextOptions(product, frontCamera)) return false;
      if (!matchesTextOptions(product, simCount)) return false;
      if (!matchesTextOptions(product, simType)) return false;
      if (!matchesTextOptions(product, network)) return false;
      if (!matchesTextOptions(product, wireless)) return false;
      if (!matchesTextOptions(product, connector)) return false;
      if (!matchesTextOptions(product, biometrics)) return false;
      if (!matchesTextOptions(product, bodyMaterial)) return false;
      if (!matchesTextOptions(product, packageFilter)) return false;
      if (!matchesTextOptions(product, warranty)) return false;
      if (!matchesTextOptions(product, features)) return false;

      return true;
    };

    const batchSize = 100;
    const pageStart = (page - 1) * pageSize;
    const pageEnd = pageStart + pageSize;
    const paginated = [];
    let total = 0;
    let scanned = 0;

    while (true) {
      const batch = await prisma.product.findMany({
        where,
        orderBy: buildProductOrderBy(sort),
        skip: scanned,
        take: batchSize,
      });

      if (!batch.length) break;

      batch.forEach((product) => {
        if (!matchesAdvancedFilters(product)) return;

        if (total >= pageStart && total < pageEnd) {
          paginated.push(product);
        }

        total += 1;
      });

      scanned += batch.length;
      if (batch.length < batchSize) break;
    }

    return res.json(jsonSafe({
      products: await annotateProducts(prisma, paginated),
      pagination: {
        total,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    }));
  } catch (error) {
    console.error('[server] products error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to fetch products' });
  }
});

app.get('/api/products/categories', async (_req, res) => {
  try {
    const categories = await prisma.product.findMany({
      where: {
        is_active: true,
      },
      select: {
        category: true,
      },
      distinct: ['category'],
    });

    const normalizedCategories = normalizeCategoryCollection(
      categories
        .map((item) => item.category)
        .filter(Boolean),
    ).sort((a, b) => a.localeCompare(b, 'uk'));

    return res.json({
      categories: normalizedCategories,
    });
  } catch (error) {
    console.error('[server] product categories error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to fetch product categories' });
  }
});

// Значення фільтрів з кількістю товарів по всій категорії (лише ті, що реально є): бренд, пам'ять, RAM, 5G, NFC.
// Рахуємо картки за кольором (без дублів кольорових варіантів).
app.get('/api/products/facets', async (req, res) => {
  try {
    const category = String(req.query.category || '').trim();
    const aliases = category && category !== 'all' ? getCategoryAliasCandidates(category) : [];
    const groups = await loadVariantGroups(prisma);
    const where = { is_active: true };
    if (aliases.length) where.OR = aliases.map((alias) => ({ category: { equals: alias, mode: 'insensitive' } }));
    if (groups.hiddenColorIds.length) where.id = { notIn: groups.hiddenColorIds };

    const products = await prisma.product.findMany({
      where,
      select: { brand: true, specs: true, storage_options: true, colors: true },
    });

    const tally = () => new Map();
    const brand = tally();
    const storage = tally();
    const ram = tally();
    const bump = (map, value) => {
      const key = String(value || '').trim();
      if (key) map.set(key, (map.get(key) || 0) + 1);
    };
    const boolCounts = { fiveG: { true: 0, false: 0 }, nfc: { true: 0, false: 0 } };

    for (const product of products) {
      const meta = normalizeProductForAdvancedFilters(product);
      bump(brand, product.brand);
      meta.storage.forEach((value) => bump(storage, value));
      meta.ram.forEach((value) => bump(ram, value));
      for (const key of ['fiveG', 'nfc']) {
        if (meta[key] === true) boolCounts[key].true += 1;
        else if (meta[key] === false) boolCounts[key].false += 1;
      }
    }

    const toList = (map, numeric = false) => [...map.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => (numeric
        ? parseNumericFromText(a.value) - parseNumericFromText(b.value) || a.value.localeCompare(b.value, 'uk')
        : b.count - a.count || a.value.localeCompare(b.value, 'uk')));

    return res.json({
      total: products.length,
      brand: toList(brand),
      storage: toList(storage, true),
      ram: toList(ram, true),
      fiveG: boolCounts.fiveG,
      nfc: boolCounts.nfc,
    });
  } catch (error) {
    console.error('[server] product facets error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to fetch facets' });
  }
});

app.get('/api/stores', async (_req, res) => {
  try {
    await ensurePhysicalStoresSeeded();

    const stores = await prisma.store.findMany({
      where: { is_active: true },
      orderBy: { name: 'asc' },
    });

    return res.json(jsonSafe({ stores }));
  } catch (error) {
    console.error('[server] stores error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to fetch stores' });
  }
});

// Усі товари, що є в наявності хоч в одному магазині (опційно лише в одному: ?storeId=).
// Для кожного товару повертається наявність по магазинах.
app.get('/api/store-products', async (req, res) => {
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
    return res.status(500).json({ error: error?.message || 'Failed to fetch store products' });
  }
});

// Наявність кошика по магазинах для самовивозу: ?items=ID:К-сть,ID:К-сть
// ready = у магазині є все (забрати сьогодні); інакше, якщо canFulfill, товар привезуть з іншого магазину (1-3 дні).
app.get('/api/pickup-availability', async (req, res) => {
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
    return res.status(500).json({ error: error?.message || 'Failed to check pickup availability' });
  }
});

// Зведення для головної сторінки: бренди з кількістю, магазини з кількістю товарів, мінімальна ціна.
app.get('/api/home-summary', async (_req, res) => {
  try {
    await ensurePhysicalStoresSeeded();

    const { modelCountByBrand } = await loadVariantGroups(prisma);
    const [brandRows, inventoryCounts, stores, priceStats] = await Promise.all([
      prisma.product.groupBy({
        by: ['brand'],
        where: { is_active: true, brand: { not: null } },
        _count: { _all: true },
      }),
      prisma.storeInventory.groupBy({
        by: ['store_id'],
        where: { stock_quantity: { gt: 0 }, product: { is_active: true } },
        _count: { _all: true },
      }),
      prisma.store.findMany({ where: { is_active: true }, orderBy: { name: 'asc' } }),
      prisma.product.aggregate({ where: { is_active: true, price: { gt: 0 } }, _min: { price: true }, _count: { _all: true } }),
    ]);

    const countByStore = new Map(inventoryCounts.map((row) => [row.store_id, row._count._all]));
    return res.json(jsonSafe({
      brands: brandRows
        .map((row) => ({ name: row.brand, count: modelCountByBrand.get(row.brand) ?? row._count._all }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'uk')),
      stores: stores.map((store) => ({
        id: store.id,
        name: store.name,
        address: store.address,
        productCount: countByStore.get(store.id) || 0,
      })),
      totalProducts: priceStats._count._all,
      minPrice: priceStats._min.price,
    }));
  } catch (error) {
    console.error('[server] home summary error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to fetch home summary' });
  }
});

app.get('/api/stores/:storeId/products', async (req, res) => {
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
    return res.status(500).json({ error: error?.message || 'Failed to fetch store products' });
  }
});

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

// --- SEO: robots.txt і sitemap.xml (SITE_URL = публічна адреса сайту, напр. https://mobi-luks.com.ua) ---
const SITE_URL = String(process.env.SITE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const xmlEscape = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

app.get('/robots.txt', (_req, res) => {
  res.type('text/plain').send([
    'User-agent: *',
    'Disallow: /admin',
    'Disallow: /cart',
    'Disallow: /checkout',
    'Disallow: /account',
    'Disallow: /api/',
    `Sitemap: ${SITE_URL}/sitemap.xml`,
    '',
  ].join('\n'));
});

app.get('/sitemap.xml', async (_req, res) => {
  try {
    const products = await prisma.product.findMany({
      where: { is_active: true },
      select: { id: true, slug: true, updated_at: true },
      orderBy: { id: 'asc' },
    });

    const staticPaths = ['/', '/shop', '/shop/smartphones', '/shop/phones', '/stores-products', '/delivery', '/contacts', '/about'];
    const urls = [
      ...staticPaths.map((path) => ({ loc: `${SITE_URL}${path}` })),
      ...products.map((product) => ({
        loc: `${SITE_URL}/product/${encodeURIComponent(product.slug || String(product.id))}`,
        lastmod: product.updated_at ? new Date(product.updated_at).toISOString() : null,
      })),
    ];

    const body = urls
      .map((url) => `  <url><loc>${xmlEscape(url.loc)}</loc>${url.lastmod ? `<lastmod>${url.lastmod}</lastmod>` : ''}</url>`)
      .join('\n');
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`);
  } catch (error) {
    console.error('[server] sitemap error:', error);
    res.status(500).type('text/plain').send('Failed to build sitemap');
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

app.get('/api/site-settings', async (_req, res) => {
  try {
    const homePage = await getHomePageSettings();
    return res.json({ homePage });
  } catch (error) {
    console.error('[server] public site settings error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to fetch site settings' });
  }
});

app.get('/api/products/:idOrSlug', async (req, res) => {
  try {
    const raw = String(req.params.idOrSlug || '').trim();
    const asNumber = Number(raw);

    const product = await prisma.product.findFirst({
      where: {
        is_active: true,
        OR: [
          Number.isFinite(asNumber) ? { id: BigInt(asNumber) } : undefined,
          { slug: raw },
        ].filter(Boolean),
      },
    });

    if (!product) return res.status(404).json({ error: 'Product not found' });

    // наявність по магазинах (з 1С): лише магазини, де товар є
    const inventories = await prisma.storeInventory.findMany({
      where: { product_id: product.id, stock_quantity: { gt: 0 }, store: { is_active: true } },
      include: { store: { select: { id: true, name: true, address: true } } },
      orderBy: { store: { name: 'asc' } },
    });
    const storeStock = inventories.map((row) => ({
      storeId: row.store.id,
      name: row.store.name,
      address: row.store.address,
      quantity: row.stock_quantity,
    }));

    // інші варіанти цієї моделі (колір, пам'ять) разом із самим товаром; порожньо, якщо варіант один
    const variants = await productVariants(prisma, product);

    return res.json(jsonSafe({ product, storeStock, variants }));
  } catch (error) {
    console.error('[server] product error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to fetch product' });
  }
});

// Відгуки клієнтів: на сайті показуємо лише схвалені (status = published); нові потрапляють як pending.
const reviewSubmitRateLimit = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 5, label: 'review-submit' });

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

app.post('/api/contact-messages', async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const email = normalizeEmail(req.body?.email);
    const subject = String(req.body?.subject || '').trim();
    const message = String(req.body?.message || '').trim();

    if (!name || !email || !subject || !message) {
      return res.status(400).json({ error: 'name, email, subject and message are required' });
    }

    await prisma.contactMessage.create({
      data: { name, email, subject, message },
    });

    return res.json({ ok: true });
  } catch (error) {
    console.error('[server] contact error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to create contact message' });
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

function buildLiqPayCheckoutResponse({ publicKey, privateKey, draft, requestBody = {} }) {
  const { paymentMethod, description, successUrl } = requestBody || {};
  let resultUrl = `${frontendUrl}/order-success?orderId=${encodeURIComponent(draft.orderNumber)}&source=liqpay`;

  if (String(successUrl || '').trim()) {
    let normalizedResultUrl;
    try {
      normalizedResultUrl = new URL(String(successUrl).trim(), frontendUrl);
    } catch {
      throw createHttpError('Некоректний successUrl для онлайн-оплати');
    }

    if (!allowedOrigins.has(normalizedResultUrl.origin)) {
      throw createHttpError('Некоректний домен повернення після онлайн-оплати');
    }
    if (!normalizedResultUrl.searchParams.get('orderId')) {
      normalizedResultUrl.searchParams.set('orderId', draft.orderNumber);
    }
    if (!normalizedResultUrl.searchParams.get('source')) {
      normalizedResultUrl.searchParams.set('source', 'liqpay');
    }
    resultUrl = normalizedResultUrl.toString();
  }

  const payload = {
    public_key: publicKey,
    version: process.env.LIQPAY_API_VERSION || '3',
    action: 'pay',
    amount: String(draft.total),
    currency: process.env.LIQPAY_CURRENCY || 'UAH',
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

  return {
    checkoutUrl: 'https://www.liqpay.ua/api/3/checkout',
    data,
    signature: buildLiqPaySignature(privateKey, data),
    orderNumber: draft.orderNumber,
  };
}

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



