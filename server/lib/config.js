/**
 * Налаштування сервера з env (dotenv завантажується тут, до читання змінних) і спільні константи.
 */
import dotenv from 'dotenv';
import { PAYMENT_PROVIDER } from '../payment-provider.js';
import { PHYSICAL_STORES } from '../config/stores.js';

dotenv.config({ path: '.env.local' });
dotenv.config();

// PORT — стандартна змінна, через яку Phusion Passenger (cPanel) повідомляє порт застосунку.
const serverPort = Number(process.env.PAYMENT_SERVER_PORT || process.env.PORT || 8787);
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
const resetTokenTtlMinutes = Number(process.env.PASSWORD_RESET_TTL_MINUTES || 30);
const registrationCodeTtlMinutes = Number(process.env.REGISTRATION_CODE_TTL_MINUTES || 15);
const emailRegex = /^\S+@\S+\.\S+$/;
const isProduction = process.env.NODE_ENV === 'production';
if (isProduction) {
  // У production не стартуємо з конфігом, що ламає SEO або безпеку сесій.
  const siteUrl = String(process.env.SITE_URL || '').trim();
  if (!siteUrl || /localhost|127\.0\.0\.1|\[::1\]/i.test(siteUrl)) {
    console.error('[config] SITE_URL має бути публічною адресою сайту (не localhost): sitemap, robots і canonical залежать від неї');
    process.exit(1);
  }
  const secret = String(jwtSecret || '');
  if (secret && (secret.length < 32 || /replace-with|change-?me|your-?secret/i.test(secret))) {
    console.error('[config] JWT_SECRET занадто слабкий: потрібно щонайменше 32 випадкові символи, не плейсхолдер з .env.example');
    process.exit(1);
  }
}
// Діагностика скидання пароля (токен у відповіді API / посилання в консолі). Лише явно і лише поза production.
const debugPasswordResetEnabled = !isProduction && String(process.env.ENABLE_DEBUG_RESET || '').trim().toLowerCase() === 'true';
// Те саме для коду підтвердження реєстрації (поки SMTP не налаштовано локально) — лише поза production.
const debugRegistrationCodeEnabled = !isProduction
  && String(process.env.ENABLE_DEBUG_REGISTER || process.env.ENABLE_DEBUG_RESET || '').trim().toLowerCase() === 'true';

// TRUST_PROXY: скільки reverse-proxy стоїть перед Node (1 для nginx). Порожньо/0/false — заголовку X-Forwarded-For не вірити.
function parseTrustProxy(rawValue) {
  const value = String(rawValue ?? '').trim().toLowerCase();
  if (!value || value === 'false' || value === '0') return false;
  if (value === 'true') return true;
  const hops = Number(value);
  if (Number.isInteger(hops) && hops > 0) return hops;
  return String(rawValue).trim(); // 'loopback', підмережі тощо — як у Express
}
const trustProxy = parseTrustProxy(process.env.TRUST_PROXY);

const jwtSecretKey = jwtSecret ? new TextEncoder().encode(jwtSecret) : null;
const telegramBotToken = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
const telegramAdminChatId = String(process.env.TELEGRAM_ADMIN_CHAT_ID || '').trim();

const oneCApiToken = String(process.env.ONE_C_API_TOKEN || '').trim();
const knownStoreIds = new Set(PHYSICAL_STORES.map((store) => store.id));

export {
  serverPort,
  frontendUrl,
  novaPoshtaApiKey,
  jwtSecret,
  authCookieName,
  csrfCookieName,
  csrfHeaderName,
  authCookieMaxAgeMs,
  allowedOrigins,
  configuredPromoCode,
  configuredPromoDiscountPercent,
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
  PAYMENT_STATE_PENDING,
  PAYMENT_STATE_SUCCEEDED,
  PAYMENT_STATE_FAILED,
  PAYMENT_STATE_CANCELLED,
  ONLINE_PAYMENT_PROVIDER,
  onlinePaymentMethodKeys,
  statusWhitelist,
  resetTokenTtlMinutes,
  registrationCodeTtlMinutes,
  emailRegex,
  isProduction,
  debugPasswordResetEnabled,
  debugRegistrationCodeEnabled,
  trustProxy,
  jwtSecretKey,
  telegramBotToken,
  telegramAdminChatId,
  oneCApiToken,
  knownStoreIds,
};
