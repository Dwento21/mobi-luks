/**
 * Обмеження частоти запитів (in-memory) та готові ліміти для чутливих ендпоінтів.
 *
 * IP клієнта береться з `req.ip`. Заголовок X-Forwarded-For враховується лише тоді, коли в
 * `payment-server.js` увімкнено `trust proxy` (змінна TRUST_PROXY): інакше клієнт міг би
 * підставляти будь-яке значення й обходити ліміти.
 */
const rateLimitStore = new Map();

const SWEEP_INTERVAL_MS = 10 * 60 * 1000;
const sweepTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of rateLimitStore) {
    if (now > entry.resetAt) rateLimitStore.delete(key);
  }
}, SWEEP_INTERVAL_MS);
sweepTimer.unref?.();

function getClientIp(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function createRateLimiter({ windowMs, max, label, keyFn = null }) {
  return (req, res, next) => {
    const subject = keyFn ? keyFn(req) : getClientIp(req);
    // keyFn може повернути порожнє значення (немає чого лімітувати) — тоді пропускаємо
    if (!subject) return next();

    const key = `${label}:${subject}`;
    const now = Date.now();
    const current = rateLimitStore.get(key);

    if (!current || now > current.resetAt) {
      rateLimitStore.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    if (current.count >= max) {
      res.setHeader('Retry-After', String(Math.ceil((current.resetAt - now) / 1000)));
      return res.status(429).json({ error: 'Забагато запитів. Спробуйте пізніше.' });
    }

    current.count += 1;
    return next();
  };
}

const loginRateLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 10, label: 'login' });
const registerRateLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 5, label: 'register' });
// Надсилання коду на конкретний email: окремий ліміт, щоб не закидати листами чужу поштову скриньку
const registerTargetRateLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 5,
  label: 'register-target',
  keyFn: (req) => String(req.body?.email || '').trim().toLowerCase().slice(0, 200),
});
// Введення коду підтвердження: ліміт і по IP, і окремо на email, щоб не можна було перебирати код
const registerVerifyRateLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 20, label: 'register-verify' });
const registerVerifyTargetRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  label: 'register-verify-target',
  keyFn: (req) => String(req.body?.email || '').trim().toLowerCase().slice(0, 200),
});
const orderRateLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 20, label: 'order' });
// Публічна перевірка статусу за номером замовлення (без входу) — ліміт, щоб номер не можна було перебирати
const orderStatusRateLimiter = createRateLimiter({ windowMs: 5 * 60 * 1000, max: 30, label: 'order-status' });
const paymentSessionRateLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 20, label: 'payment-session' });

// Скидання пароля: ліміт по IP, плюс окремий ліміт на конкретний акаунт, щоб не засипати власника листами.
const forgotPasswordRateLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 5, label: 'forgot-password' });
const forgotPasswordTargetRateLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 3,
  label: 'forgot-password-target',
  // телефон нормалізуємо до останніх 9 цифр, щоб формати +380…, 380…, 0… не обходили ліміт
  keyFn: (req) => {
    const raw = String(req.body?.identifier || req.body?.email || req.body?.phone || '').trim().toLowerCase().slice(0, 200);
    if (raw.includes('@')) return raw;
    const digits = raw.replace(/\D/g, '');
    return digits.length >= 9 ? digits.slice(-9) : raw;
  },
});
const resetPasswordRateLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 10, label: 'reset-password' });

// Форма зворотного зв'язку
const contactMessageRateLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 5, label: 'contact-message' });

// Відгуки клієнтів: на сайті показуємо лише схвалені (status = published); нові потрапляють як pending.
// довідники Нової пошти: захищає наш API-ключ від вичерпання лімітів
// Перебір промокодів
const promoValidateRateLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 30, label: 'promo-validate' });
const novaPoshtaRateLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 60, label: 'novaposhta' });
const reviewSubmitRateLimit = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 5, label: 'review-submit' });

export {
  loginRateLimiter,
  registerRateLimiter,
  registerTargetRateLimiter,
  registerVerifyRateLimiter,
  registerVerifyTargetRateLimiter,
  orderRateLimiter,
  orderStatusRateLimiter,
  paymentSessionRateLimiter,
  forgotPasswordRateLimiter,
  forgotPasswordTargetRateLimiter,
  resetPasswordRateLimiter,
  contactMessageRateLimiter,
  reviewSubmitRateLimit,
  novaPoshtaRateLimiter,
  promoValidateRateLimiter,
};
