/**
 * Спільні дрібні утиліти сервера: числа, email/телефон, slug, парсинг, JSON-серіалізація, HTTP-помилки.
 */
import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { normalizeUaPhone } from '../../lib/utils.js';
import { emailRegex } from './config.js';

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
  return String(crypto.randomInt(min, max + 1));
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

function createHttpError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

// Текст помилки для клієнта: повідомлення віддаємо лише для навмисних HTTP-помилок (createHttpError),
// а внутрішні (Prisma, мережа, баг у коді) ховаємо за нейтральним текстом і лишаємо тільки в логах сервера.
function publicErrorMessage(error, fallback) {
  return error?.statusCode ? error.message : fallback;
}

export {
  toNumber,
  normalizeEmail,
  normalizePhone,
  isLikelyEmail,
  isLikelyPhone,
  createNumericCode,
  parseProductId,
  slugifyName,
  hashResetToken,
  sanitizeArray,
  uniqueStringArray,
  parseSpecs,
  jsonSafe,
  createHttpError,
  publicErrorMessage,
};
