/**
 * Захисні HTTP-заголовки для API (аналог helmet без залежності).
 * Фронтенд віддається окремо (хостинг/CDN) — його CSP задається там; тут лише відповіді API.
 */
export function securityHeaders({ hsts = process.env.NODE_ENV === 'production' } = {}) {
  return function applySecurityHeaders(req, res, next) {
    res.removeHeader('X-Powered-By');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(self)');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    // API віддає JSON/зображення, а не сторінки: забороняємо вбудовування та виконання будь-чого з відповіді
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    if (hsts) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  };
}
