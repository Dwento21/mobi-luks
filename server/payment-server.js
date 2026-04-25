import express from 'express';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { getDeliveryCost, normalizeDeliveryMethodKey, calculateCartSubtotal, calculateDiscountAmount } from '../lib/commerce.js';
import { normalizeUaPhone, roundCurrency } from '../lib/utils.js';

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

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false }));

app.use((req, res, next) => {
  const origin = String(req.headers.origin || '').trim();

  if (origin && allowedOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  }

  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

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
const authCookieMaxAgeMs = 1000 * 60 * 60 * 24 * 30;
const allowedOrigins = new Set(
  [frontendUrl, 'http://localhost:3000', 'http://127.0.0.1:3000', ...(process.env.ALLOWED_ORIGINS || '').split(',')]
    .map((origin) => origin.trim())
    .filter(Boolean),
);
const configuredPromoCode = String(process.env.PROMO_CODE || '').trim().toUpperCase();
const configuredPromoDiscountPercent = Math.max(0, Number(process.env.PROMO_DISCOUNT_PERCENT || 20) || 0);
const ORDER_STATUS_PROCESSING = 'Очікує в обробці';
const ORDER_STATUS_PROCESSED = 'Оброблено';
const ORDER_STATUS_DELIVERED = 'Доставлено';
const statusWhitelist = new Set([ORDER_STATUS_PROCESSING, ORDER_STATUS_PROCESSED, ORDER_STATUS_DELIVERED]);
const resetTokenTtlMinutes = Number(process.env.PASSWORD_RESET_TTL_MINUTES || 60);
const emailRegex = /^\S+@\S+\.\S+$/;
const isProduction = process.env.NODE_ENV === 'production';
const authRateLimitStore = new Map();

if (!process.env.DATABASE_URL) {
  console.error('[server] DATABASE_URL is not configured');
}

if (!jwtSecret) {
  console.error('[server] JWT_SECRET is not configured');
}

async function ensureFavoritesSchema() {
  await prisma.$executeRawUnsafe(`
    DO $$
    DECLARE
      has_zero_columns boolean;
    BEGIN
      SELECT EXISTS (
        SELECT 1
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname = 'favorites'
          AND c.relkind = 'r'
          AND c.relnatts = 0
      ) INTO has_zero_columns;

      IF has_zero_columns THEN
        DROP TABLE public.favorites;
      END IF;
    END $$;
  `);

  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "favorites" (
      "id" BIGSERIAL PRIMARY KEY,
      "user_id" UUID NOT NULL,
      "product_id" BIGINT NOT NULL,
      "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await prisma.$executeRawUnsafe(`
    ALTER TABLE "favorites"
    ADD COLUMN IF NOT EXISTS "user_id" UUID
  `);

  await prisma.$executeRawUnsafe(`
    ALTER TABLE "favorites"
    ADD COLUMN IF NOT EXISTS "product_id" BIGINT
  `);

  await prisma.$executeRawUnsafe(`
    ALTER TABLE "favorites"
    ADD COLUMN IF NOT EXISTS "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
  `);

  await prisma.$executeRawUnsafe(`
    CREATE UNIQUE INDEX IF NOT EXISTS "favorites_user_id_product_id_key"
    ON "favorites"("user_id", "product_id")
  `);

  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "idx_favorites_user_id"
    ON "favorites"("user_id")
  `);

  await prisma.$executeRawUnsafe(`
    CREATE INDEX IF NOT EXISTS "idx_favorites_product_id"
    ON "favorites"("product_id")
  `);

  await prisma.$executeRawUnsafe(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'favorites_user_id_fkey'
      ) THEN
        ALTER TABLE "favorites"
        ADD CONSTRAINT "favorites_user_id_fkey"
        FOREIGN KEY ("user_id") REFERENCES "users"("id")
        ON DELETE CASCADE
        ON UPDATE NO ACTION;
      END IF;
    END $$;
  `);

  await prisma.$executeRawUnsafe(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'favorites_product_id_fkey'
      ) THEN
        ALTER TABLE "favorites"
        ADD CONSTRAINT "favorites_product_id_fkey"
        FOREIGN KEY ("product_id") REFERENCES "products"("id")
        ON DELETE CASCADE
        ON UPDATE NO ACTION;
      END IF;
    END $$;
  `);
}

async function ensureOrderStatusSchema() {
  await prisma.$executeRawUnsafe(`
    DO $$
    BEGIN
      IF to_regclass('public.orders') IS NULL THEN
        RETURN;
      END IF;

      ALTER TABLE public.orders
      DROP CONSTRAINT IF EXISTS orders_status_check;

      UPDATE public.orders
      SET status = CASE
        WHEN lower(coalesce(status, '')) IN ('delivered', 'доставлено') THEN 'Доставлено'
        WHEN lower(coalesce(status, '')) IN ('processed', 'оброблено') THEN 'Оброблено'
        ELSE 'Очікує в обробці'
      END;

      ALTER TABLE public.orders
      ALTER COLUMN status SET DEFAULT 'Очікує в обробці';

      ALTER TABLE public.orders
      ADD CONSTRAINT orders_status_check
      CHECK (status IN ('Очікує в обробці', 'Оброблено', 'Доставлено'));
    END $$;
  `);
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
    .replace(/['’"`]/g, '')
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

function resolvePayTypes(method) {
  if (method === 'apple_pay') return 'apay';
  if (method === 'google_pay') return 'gpay';
  return 'card';
}

function mapLiqPayStatusToOrderStatus(liqpayStatus) {
  const status = String(liqpayStatus || '').toLowerCase();
  if (['success', 'sandbox', 'subscribed', 'wait_accept', 'wait_secure', 'processing', 'hold_wait', 'cash_wait'].includes(status)) {
    return ORDER_STATUS_PROCESSING;
  }
  return ORDER_STATUS_PROCESSING;
}

function base64url(input) {
  return Buffer.from(input).toString('base64url');
}

function signToken(payload) {
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64url(JSON.stringify(payload));
  const signature = crypto.createHmac('sha256', jwtSecret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${signature}`;
}

function verifyToken(token) {
  try {
    const [header, body, signature] = String(token || '').split('.');
    if (!header || !body || !signature) return null;

    const expected = crypto.createHmac('sha256', jwtSecret).update(`${header}.${body}`).digest('base64url');
    if (signature !== expected) return null;

    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload?.sub || !payload?.exp) return null;
    if (Date.now() >= payload.exp * 1000) return null;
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

function setAuthCookie(res, token) {
  res.setHeader(
    'Set-Cookie',
    serializeCookie(authCookieName, token, {
      maxAge: authCookieMaxAgeMs / 1000,
      path: '/',
      httpOnly: true,
      sameSite: 'Lax',
      secure: isProduction,
    }),
  );
}

function clearAuthCookie(res) {
  res.setHeader(
    'Set-Cookie',
    serializeCookie(authCookieName, '', {
      maxAge: 0,
      path: '/',
      httpOnly: true,
      sameSite: 'Lax',
      secure: isProduction,
    }),
  );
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

function resolvePromoConfig(code) {
  const normalizedCode = String(code || '').trim().toUpperCase();

  if (!normalizedCode || !configuredPromoCode || normalizedCode !== configuredPromoCode) {
    return {
      valid: false,
      code: normalizedCode,
      discountPercent: 0,
    };
  }

  return {
    valid: configuredPromoDiscountPercent > 0,
    code: normalizedCode,
    discountPercent: configuredPromoDiscountPercent,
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
  if (typeof value === 'bigint') return Number(value);
  if (value instanceof Prisma.Decimal) return Number(value);
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, jsonSafe(v)]));
  }
  return value;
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
  return method.includes('nova') || method.includes('нова') || method.includes('novaposhta');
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
  if (['true', '1', 'yes', 'y', 'tak', 'on'].includes(normalized)) return true;
  if (['false', '0', 'no', 'n', 'ni', 'off'].includes(normalized)) return false;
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
    fiveG: parseBooleanLike(getSpecsValue(specs, ['fiveg', '5g', 'network_5g'])),
    nfc: parseBooleanLike(getSpecsValue(specs, ['nfc'])),
  };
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
    const existing = await prisma.order.findUnique({
      where: { order_number: candidate },
      select: { id: true },
    });
    if (!existing) return candidate;
  }
  return `ML-${Date.now()}`;
}

async function authFromRequest(req) {
  const token = extractAuthToken(req);
  if (!token) return null;

  const payload = verifyToken(token);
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
      clearAuthCookie(res);
      return res.status(401).json({ error: 'Unauthorized' });
    }
    req.auth = auth;
    return next();
  } catch (error) {
    clearAuthCookie(res);
    return res.status(401).json({ error: error?.message || 'Unauthorized' });
  }
}

function requireAdmin(req, res, next) {
  if (!req.auth?.user?.isAdmin) return res.status(403).json({ error: 'Admin access required' });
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

    const token = signToken({
      sub: user.id,
      email: user.email,
      isAdmin: false,
      exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 30,
    });

    setAuthCookie(res, token);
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

    const token = signToken({
      sub: profile.user.id,
      email: profile.user.email,
      isAdmin: profile.user.is_admin === true,
      exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 30,
    });

    setAuthCookie(res, token);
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

app.post('/api/promotions/validate', (req, res) => {
  const code = String(req.body?.code || '').trim();
  const promo = resolvePromoConfig(code);

  if (!promo.valid) {
    return res.status(400).json({ error: 'Промокод недійсний або неактивний' });
  }

  return res.json({
    code: promo.code,
    discountPercent: promo.discountPercent,
  });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  return res.json({
    user: req.auth.user,
    profile: req.auth.profile,
  });
});

app.patch('/api/account/profile', requireAuth, async (req, res) => {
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

app.post('/api/auth/logout', (_req, res) => {
  clearAuthCookie(res);
  return res.json({ ok: true });
});

app.get('/api/products', async (req, res) => {
  try {
    const search = String(req.query.search || '').trim();
    const category = String(req.query.category || '').trim().toLowerCase();
    const sort = String(req.query.sort || 'new').trim().toLowerCase();
    const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
    const pageSize = Math.min(48, Math.max(1, Math.floor(Number(req.query.pageSize) || 12)));
    const categoryWhitelist = new Set(['smartphones', 'accessories']);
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
    ].some((list) => list.length > 0);

    const where = { is_active: true };
    if (category && category !== 'all') {
      if (!categoryWhitelist.has(category)) {
        return res.json(jsonSafe({
          products: [],
          pagination: { total: 0, page, pageSize, totalPages: 1 },
        }));
      }
      where.category = category;
    }
    if (brands.length) where.brand = { in: brands };
    if (inStock === true) where.stock_quantity = { gt: 0 };

    if (priceFrom != null || priceTo != null) {
      where.price = {};
      if (priceFrom != null) where.price.gte = priceFrom;
      if (priceTo != null) where.price.lte = priceTo;
    }

    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { category: { contains: search, mode: 'insensitive' } },
        { brand: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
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
        products,
        pagination: {
          total,
          page,
          pageSize,
          totalPages: Math.max(1, Math.ceil(total / pageSize)),
        },
      }));
    }

    const products = await prisma.product.findMany({
      where,
      orderBy: buildProductOrderBy(sort),
    });

    const filtered = products.filter((product) => {
      if (category && category !== 'all' && String(product.category || '').toLowerCase() !== category) return false;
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

      return true;
    });

    const total = filtered.length;
    const paginated = filtered.slice((page - 1) * pageSize, page * pageSize);

    return res.json(jsonSafe({
      products: paginated,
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
    return res.json(jsonSafe({ product }));
  } catch (error) {
    console.error('[server] product error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to fetch product' });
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

app.post('/api/favorites', requireAuth, async (req, res) => {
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

app.delete('/api/favorites/:productId', requireAuth, async (req, res) => {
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

app.post('/api/orders/create', async (req, res) => {
  try {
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
    } = req.body || {};

    const safeItems = Array.isArray(items) ? items : [];
    if (safeItems.length === 0) return res.status(400).json({ error: 'Cart is empty' });

    const normalizedEmail = normalizeEmail(customerEmail);
    if (!customerName || !normalizedEmail) {
      return res.status(400).json({ error: 'customerName and customerEmail are required' });
    }

    const shippingCity = String(shipping?.city || '').trim();
    const shippingBranch = String(shipping?.branch || '').trim();
    const shippingCityRef = String(shipping?.cityRef || '').trim();
    const shippingWarehouseRef = String(shipping?.warehouseRef || '').trim();

    const hasNpRefs = Boolean(shippingCityRef || shippingWarehouseRef);
    if (isNovaPoshtaMethod(deliveryMethod) || hasNpRefs) {
      if (!shippingCityRef || !shippingWarehouseRef || !shippingCity || !shippingBranch) {
        return res.status(400).json({ error: 'Nova Poshta delivery requires city and warehouse selection' });
      }
    }

    const itemsCount = safeItems.reduce((sum, item) => sum + Math.max(1, toNumber(item.quantity, 1)), 0);
    const orderNumber = await resolveUniqueOrderNumber();
    const normalizedDeliveryMethod = normalizeDeliveryMethodKey(deliveryMethodKey || deliveryMethod);
    const promo = resolvePromoConfig(promoCode);
    const subtotal = calculateCartSubtotal(safeItems);
    const discountAmount = promo.valid ? calculateDiscountAmount(subtotal, promo.discountPercent) : 0;
    const deliveryCost = getDeliveryCost(normalizedDeliveryMethod, subtotal);
    const total = roundCurrency(subtotal - discountAmount + deliveryCost);

    const createdOrder = await prisma.$transaction(async (tx) => {
      let safeUserId = null;
      if (userId) {
        const user = await tx.user.findUnique({
          where: { id: String(userId) },
          select: { id: true },
        });
        safeUserId = user?.id || null;
      }

      const order = await tx.order.create({
        data: {
          order_number: orderNumber,
          user_id: safeUserId,
          customer_name: customerName || null,
          customer_email: normalizedEmail || null,
          customer_phone: customerPhone || null,
          payment_method: paymentMethod || paymentMethodKey || null,
          delivery_method: deliveryMethod || deliveryMethodKey || normalizedDeliveryMethod,
          shipping_city: shippingCity || null,
          shipping_branch: shippingBranch || null,
          shipping_city_ref: shippingCityRef || null,
          shipping_warehouse_ref: shippingWarehouseRef || null,
          shipping_street: shipping?.street || null,
          shipping_house: shipping?.house || null,
          shipping_apt: shipping?.apt || null,
          status: ORDER_STATUS_PROCESSING,
          total_amount: total,
          items_count: itemsCount,
        },
      });

      const orderItems = safeItems.map((item) => ({
        order_id: order.id,
        product_id: Number.isFinite(Number(item.productId)) ? BigInt(Number(item.productId)) : null,
        quantity: Math.max(1, toNumber(item.quantity, 1)),
        price: toNumber(item.price, 0),
        product_name: item.name || 'Product',
        product_image: item.image || null,
        selected_color: item.color || null,
        selected_storage: item.storage || null,
      }));

      if (orderItems.length > 0) {
        await tx.orderItem.createMany({
          data: orderItems,
        });
      }

      return order;
    });

    return res.json(
      jsonSafe({
        id: createdOrder.id,
        orderNumber: createdOrder.order_number,
        status: createdOrder.status,
        subtotal,
        discountAmount,
        deliveryCost,
        total: createdOrder.total_amount,
        createdAt: createdOrder.created_at,
      }),
    );
  } catch (error) {
    console.error('[server] create order error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to create order' });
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
    const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
    const pageSize = Math.min(100, Math.max(1, Math.floor(Number(req.query.pageSize) || 20)));
    const where = search
      ? {
          OR: [
            { name: { contains: search, mode: 'insensitive' } },
            { brand: { contains: search, mode: 'insensitive' } },
            { category: { contains: search, mode: 'insensitive' } },
          ],
        }
      : {};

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

app.post('/api/admin/products', requireAuth, requireAdmin, async (req, res) => {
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

    const imageUrl = imageBase64.startsWith('data:image/') ? imageBase64 : imageUrlInput || null;
    const slug = await resolveUniqueProductSlug(name);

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
        images: imageUrl ? [imageUrl] : [],
        badge,
        specs,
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

app.patch('/api/admin/products/:productId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const productId = parseProductId(req.params.productId);
    if (!productId) return res.status(400).json({ error: 'Valid product id is required' });

    const existing = await prisma.product.findUnique({
      where: { id: productId },
      select: { id: true, slug: true, name: true },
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

    const imageUrl = imageBase64.startsWith('data:image/') ? imageBase64 : imageUrlInput || null;
    const nextSlug = name === existing.name ? existing.slug : await resolveUniqueProductSlug(name);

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
        images: imageUrl ? [imageUrl] : [],
        badge,
        specs,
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

app.delete('/api/admin/products/:productId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const productId = parseProductId(req.params.productId);
    if (!productId) return res.status(400).json({ error: 'Valid product id is required' });

    const existing = await prisma.product.findUnique({
      where: { id: productId },
      select: { id: true },
    });
    if (!existing) return res.status(404).json({ error: 'Product not found' });

    await prisma.product.update({
      where: { id: productId },
      data: {
        is_active: false,
        updated_at: new Date(),
      },
    });

    return res.json({ ok: true });
  } catch (error) {
    console.error('[server] delete admin product error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to delete product' });
  }
});

app.get('/api/admin/orders', requireAuth, requireAdmin, async (req, res) => {
  try {
    const search = String(req.query.search || '').trim();
    const status = String(req.query.status || '').trim();
    const pickupStore = String(req.query.pickupStore || '').trim();
    const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
    const pageSize = Math.min(100, Math.max(1, Math.floor(Number(req.query.pageSize) || 20)));

    const where = {};
    if (status && status !== 'all') {
      if (!statusWhitelist.has(status)) {
        return res.status(400).json({ error: 'Unsupported status filter' });
      }
      where.status = status;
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
        in: ['Самовивіз', 'РЎР°РјРѕРІРёРІС–Р·', 'Pickup'],
      };
      where.shipping_city = {
        equals: pickupStore,
        mode: 'insensitive',
      };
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

app.patch('/api/admin/orders/:orderId/mark-delivered', requireAuth, requireAdmin, async (req, res) => {
  try {
    const orderIdRaw = Number(String(req.params.orderId || '').trim());
    if (!Number.isFinite(orderIdRaw) || orderIdRaw <= 0) {
      return res.status(400).json({ error: 'Valid orderId is required' });
    }

    const orderId = BigInt(Math.floor(orderIdRaw));
    const existing = await prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true, status: true },
    });
    if (!existing) return res.status(404).json({ error: 'Order not found' });

    if (existing.status === ORDER_STATUS_DELIVERED) {
      return res.json(jsonSafe({ ok: true, alreadyDelivered: true, status: ORDER_STATUS_DELIVERED }));
    }

    const nextStatus = existing.status === ORDER_STATUS_PROCESSED ? ORDER_STATUS_DELIVERED : ORDER_STATUS_PROCESSED;

    const updated = await prisma.order.update({
      where: { id: orderId },
      data: {
        status: nextStatus,
        updated_at: new Date(),
      },
      select: {
        id: true,
        status: true,
      },
    });

    return res.json(jsonSafe({ ok: true, previousStatus: existing.status, order: updated }));
  } catch (error) {
    console.error('[server] mark delivered error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to update order status' });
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

app.post('/api/payments/liqpay/create-session', (req, res) => {
  const publicKey = process.env.LIQPAY_PUBLIC_KEY;
  const privateKey = process.env.LIQPAY_PRIVATE_KEY;

  if (!publicKey || !privateKey) {
    return res.status(500).json({ error: 'LiqPay keys are not configured on payment server.' });
  }

  const { orderId, amount, paymentMethod, description, successUrl, serverUrl } = req.body || {};
  if (!orderId || !amount) {
    return res.status(400).json({ error: 'orderId and amount are required.' });
  }

  const payload = {
    public_key: publicKey,
    version: '3',
    action: 'pay',
    amount: String(amount),
    currency: 'UAH',
    description: description || `Order payment ${orderId}`,
    order_id: String(orderId),
    result_url: successUrl || `${frontendUrl}/order-success?orderId=${encodeURIComponent(String(orderId))}`,
    server_url: serverUrl || process.env.LIQPAY_SERVER_URL || undefined,
    paytypes: resolvePayTypes(paymentMethod),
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
  });
});

app.post('/api/payments/liqpay/webhook', async (req, res) => {
  try {
    const privateKey = process.env.LIQPAY_PRIVATE_KEY;
    const data = req.body?.data;
    const signature = req.body?.signature;
    if (!privateKey || !data || !signature) {
      return res.status(400).send('invalid');
    }

    const expected = buildLiqPaySignature(privateKey, data);
    if (expected !== signature) return res.status(401).send('invalid_signature');

    const decoded = JSON.parse(Buffer.from(data, 'base64').toString('utf8'));
    const orderNumber = String(decoded?.order_id || '');
    const status = mapLiqPayStatusToOrderStatus(decoded?.status);
    if (!orderNumber) return res.status(400).send('missing_order_id');
    if (!statusWhitelist.has(status)) return res.status(400).send('invalid_status');

    await prisma.order.updateMany({
      where: { order_number: orderNumber },
      data: { status },
    });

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
  try {
    await ensureFavoritesSchema();
    await ensureOrderStatusSchema();
    app.listen(serverPort, () => {
      console.log(`[server] Running on http://localhost:${serverPort}`);
    });
  } catch (error) {
    console.error('[server] Failed to initialize database compatibility:', error);
    process.exit(1);
  }
}

startServer();

const shutdown = async () => {
  await prisma.$disconnect();
  await pool.end();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
