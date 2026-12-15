/**
 * Автентифікація без доступу до БД: JWT, паролі, cookies, CSRF.
 */
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { jwtVerify, SignJWT } from 'jose';
import {
  authCookieName,
  csrfCookieName,
  csrfHeaderName,
  authCookieMaxAgeMs,
  isProduction,
  jwtSecretKey,
} from './config.js';

const pbkdf2Async = promisify(crypto.pbkdf2);

async function signToken(payload) {
  if (!jwtSecretKey) throw new Error('JWT secret is not configured');

  const expiresAt = Number(payload?.exp);
  const token = new SignJWT({
    email: payload?.email || '',
    isAdmin: payload?.isAdmin === true,
    // версія сесій користувача: зміна пароля збільшує її в БД і знецінює всі раніше видані токени
    tv: Math.max(0, Math.floor(Number(payload?.tokenVersion) || 0)),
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

// Асинхронно (thread pool), щоб хешування не блокувало event loop і весь сервер
async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const iterations = 120000;
  const hash = (await pbkdf2Async(password, salt, iterations, 64, 'sha512')).toString('hex');
  return `pbkdf2$${iterations}$${salt}$${hash}`;
}

async function verifyPassword(password, storedHash) {
  const [method, iterString, salt, originalHash] = String(storedHash || '').split('$');
  if (method !== 'pbkdf2' || !iterString || !salt || !originalHash) return false;
  const iterations = Number(iterString);
  if (!Number.isFinite(iterations) || iterations <= 0) return false;
  const hash = (await pbkdf2Async(password, salt, iterations, 64, 'sha512')).toString('hex');
  const expected = Buffer.from(originalHash, 'hex');
  const actual = Buffer.from(hash, 'hex');
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(actual, expected);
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

function extractBearer(req) {
  const auth = req.headers.authorization || '';
  if (!auth.toLowerCase().startsWith('bearer ')) return null;
  return auth.slice(7).trim();
}

function extractAuthToken(req) {
  const cookies = parseCookies(req.headers.cookie);
  return cookies[authCookieName] || extractBearer(req);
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

export {
  signToken,
  verifyToken,
  hashPassword,
  verifyPassword,
  setSessionCookies,
  clearSessionCookies,
  ensureSessionCsrfCookie,
  requireCsrf,
  extractAuthToken,
  toAuthPayload,
};
