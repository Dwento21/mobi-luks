/**
 * Обмеження частоти запитів (in-memory) та готові ліміти для чутливих ендпоінтів.
 */
const authRateLimitStore = new Map();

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

// Відгуки клієнтів: на сайті показуємо лише схвалені (status = published); нові потрапляють як pending.
const reviewSubmitRateLimit = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 5, label: 'review-submit' });

export {
  loginRateLimiter,
  registerRateLimiter,
  orderRateLimiter,
  paymentSessionRateLimiter,
  reviewSubmitRateLimit,
};
