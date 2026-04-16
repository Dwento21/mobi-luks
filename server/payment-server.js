import express from 'express';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';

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
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

const serverPort = Number(process.env.PAYMENT_SERVER_PORT || 8787);
const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
const novaPoshtaApiKey = process.env.NOVA_POSHTA_API_KEY;
const jwtSecret = process.env.JWT_SECRET;
const ORDER_STATUS_PROCESSING = 'Очікує в обробці';
const ORDER_STATUS_DELIVERED = 'Доставлено';
const statusWhitelist = new Set([ORDER_STATUS_PROCESSING, ORDER_STATUS_DELIVERED]);
const resetTokenTtlMinutes = Number(process.env.PASSWORD_RESET_TTL_MINUTES || 60);
const emailRegex = /^\S+@\S+\.\S+$/;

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
  const digits = String(value || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('380')) return `+${digits.slice(0, 12)}`;
  if (digits.startsWith('0')) return `+38${digits.slice(0, 10)}`;
  if (digits.startsWith('38')) return `+${digits.slice(0, 12)}`;
  return `+38${digits.slice(0, 10)}`;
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

async function deliverPasswordResetLink(email, resetUrl) {
  const smtpConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
  if (smtpConfigured) {
    // Placeholder for SMTP provider integration.
    console.log(`[auth] SMTP integration placeholder. Send reset URL to ${email}: ${resetUrl}`);
    return;
  }
  console.log(`[auth] Password reset URL for ${email}: ${resetUrl}`);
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

function extractBearer(req) {
  const auth = req.headers.authorization || '';
  if (!auth.toLowerCase().startsWith('bearer ')) return null;
  return auth.slice(7).trim();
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
  const token = extractBearer(req);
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
    if (!auth) return res.status(401).json({ error: 'Unauthorized' });
    req.auth = auth;
    return next();
  } catch (error) {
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

app.post('/api/auth/register', async (req, res) => {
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

    return res.json({
      token,
      ...toAuthPayload(user),
    });
  } catch (error) {
    console.error('[server] register error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to register user' });
  }
});

app.post('/api/auth/login', async (req, res) => {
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

    return res.json({
      token,
      ...toAuthPayload({
        ...profile.user,
        profile: {
          first_name: profile.first_name,
          last_name: profile.last_name,
          phone: profile.phone,
        },
      }),
    });
  } catch (error) {
    console.error('[server] login error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to sign in' });
  }
});

app.post('/api/auth/forgot-password', async (req, res) => {
  try {
    const email = normalizeEmail(req.body?.email);
    if (!email || !emailRegex.test(email)) {
      return res.status(400).json({ error: 'Valid email is required' });
    }

    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true },
    });

    if (user) {
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = hashResetToken(rawToken);
      const expiresAt = new Date(Date.now() + resetTokenTtlMinutes * 60 * 1000);

      await prisma.$transaction([
        prisma.passwordResetToken.updateMany({
          where: { user_id: user.id, used_at: null },
          data: { used_at: new Date() },
        }),
        prisma.passwordResetToken.create({
          data: {
            user_id: user.id,
            token_hash: tokenHash,
            expires_at: expiresAt,
          },
        }),
      ]);

      const resetUrl = `${frontendUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;
      await deliverPasswordResetLink(email, resetUrl);
    }

    return res.json({
      ok: true,
      message: 'If this email exists, password reset instructions were sent.',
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

app.post('/api/auth/logout', requireAuth, (_req, res) => {
  return res.json({ ok: true });
});

app.get('/api/products', async (req, res) => {
  try {
    const search = String(req.query.search || '').trim();
    const where = search
      ? {
          is_active: true,
          OR: [
            { name: { contains: search, mode: 'insensitive' } },
            { category: { contains: search, mode: 'insensitive' } },
            { brand: { contains: search, mode: 'insensitive' } },
            { description: { contains: search, mode: 'insensitive' } },
          ],
        }
      : { is_active: true };

    const products = await prisma.product.findMany({
      where,
      orderBy: { created_at: 'desc' },
    });

    return res.json(jsonSafe({ products }));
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
      deliveryMethod,
      shipping,
      items,
      totalAmount,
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
    const total = toNumber(totalAmount);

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
          payment_method: paymentMethod || null,
          delivery_method: deliveryMethod || null,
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
    const orders = await prisma.order.findMany({
      where: { user_id: req.auth.user.id },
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
    const where = search
      ? {
          OR: [
            { name: { contains: search, mode: 'insensitive' } },
            { brand: { contains: search, mode: 'insensitive' } },
            { category: { contains: search, mode: 'insensitive' } },
          ],
        }
      : {};

    const products = await prisma.product.findMany({
      where,
      orderBy: { created_at: 'desc' },
    });

    return res.json(jsonSafe({ products }));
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

app.get('/api/admin/orders', requireAuth, requireAdmin, async (req, res) => {
  try {
    const search = String(req.query.search || '').trim();
    const status = String(req.query.status || '').trim();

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

    const orders = await prisma.order.findMany({
      where,
      include: {
        items: { orderBy: { id: 'asc' } },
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

    const updated = await prisma.order.update({
      where: { id: orderId },
      data: {
        status: ORDER_STATUS_DELIVERED,
        updated_at: new Date(),
      },
      select: {
        id: true,
        status: true,
      },
    });

    return res.json(jsonSafe({ ok: true, order: updated }));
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
