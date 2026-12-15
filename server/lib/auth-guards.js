/**
 * Middleware авторизації: сесія користувача, права адміна, токен інтеграції 1С.
 */
import crypto from 'node:crypto';
import { jwtSecret, oneCApiToken } from './config.js';
import { verifyToken, clearSessionCookies, extractAuthToken, toAuthPayload } from './security.js';

// Порівняння токенів за сталий час (без витоку довжини/позиції збігу через таймінг)
function safeEqual(a, b) {
  const left = crypto.createHash('sha256').update(String(a || '')).digest();
  const right = crypto.createHash('sha256').update(String(b || '')).digest();
  return crypto.timingSafeEqual(left, right);
}

function requireOneCApi(req, res, next) {
  if (!oneCApiToken) {
    return res.status(503).json({ error: 'ONE_C_API_TOKEN is not configured' });
  }

  const authHeader = String(req.headers.authorization || '').trim();
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  const headerToken = String(req.headers['x-1c-token'] || '').trim();

  if (!safeEqual(bearerToken, oneCApiToken) && !safeEqual(headerToken, oneCApiToken)) {
    return res.status(401).json({ error: 'Invalid 1C integration token' });
  }

  return next();
}

function requireAdmin(req, res, next) {
  if (req.auth?.profile?.is_admin !== true) return res.status(403).json({ error: 'Admin access required' });
  return next();
}

export function createAuthGuards({ prisma }) {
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

    // токен виданий до зміни пароля (версії не збігаються) — недійсний
    if ((Number(payload.tv) || 0) !== (user.token_version || 0)) return null;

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
    } catch {
      clearSessionCookies(res);
      return res.status(401).json({ error: 'Unauthorized' });
    }
  }

  // Не вимагає входу: якщо сесія валідна — заповнює req.auth, інакше пропускає як гостя
  async function optionalAuth(req, _res, next) {
    try {
      if (jwtSecret) {
        const auth = await authFromRequest(req);
        if (auth) req.auth = auth;
      }
    } catch {
      // гість
    }
    return next();
  }

  return { requireAuth, optionalAuth };
}

export { requireAdmin, requireOneCApi };
