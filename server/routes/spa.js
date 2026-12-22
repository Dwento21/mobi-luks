/**
 * Віддача зібраного фронтенду (dist/) із серверною підстановкою SEO-даних.
 * Боти бачать унікальні title/description/canonical/Open Graph і JSON-LD вже в HTML, а невідомі адреси
 * повертають справжній статус 404. Для /product/:slug дані беруться з БД.
 *
 * Вмикається, коли існує dist/index.html і (NODE_ENV=production або SERVE_FRONTEND=1).
 * У розробці фронтенд віддає Vite.
 */
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { hasProductPhoto } from '../../lib/images.js';

const SITE_NAME = 'Мобі-Люкс';
const SHOP_PHONES = ['+380980203333', '+380680203333'];
const HOME_DESCRIPTION = 'Інтернет-магазин смартфонів Мобі-Люкс у Городенці: офіційна гарантія, самовивіз із 4 магазинів, доставка Новою поштою.';

const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Сторінки, що індексуються (тексти збігаються з useSeo на клієнті)
const PUBLIC_PAGES = {
  '/': { title: 'Мобі-Люкс — смартфони в Городенці: купити з гарантією та самовивозом', description: HOME_DESCRIPTION },
  '/shop': { title: 'Каталог смартфонів і телефонів', description: 'Каталог смартфонів і телефонів Мобі-Люкс: ціни, наявність у магазинах Городенки, самовивіз і доставка.' },
  '/stores-products': { title: 'Телефони в наявності в магазинах Городенки', description: 'Перегляньте, які смартфони є в наявності в кожному магазині Мобі-Люкс у Городенці, і заберіть замовлення без очікування.' },
  '/about': { title: 'Про магазин Мобі-Люкс', description: 'Мобі-Люкс — магазини смартфонів і техніки в Городенці: офіційна гарантія, чесна консультація, самовивіз і доставка.' },
  '/delivery': { title: 'Доставка та оплата', description: 'Доставка Новою поштою по Україні, безкоштовний самовивіз із магазинів у Городенці, оплата карткою або при отриманні.' },
  '/returns': { title: 'Повернення й обмін', description: 'Як повернути або обміняти товар у Мобі-Люкс: терміни, гарантійні випадки та до кого звернутися в Городенці.' },
  '/contacts': { title: 'Контакти та адреси магазинів у Городенці', description: 'Адреси, телефони та графік роботи магазинів Мобі-Люкс у Городенці. Щодня з 08:00 до 18:00.' },
  '/terms': { title: 'Умови використання', description: 'Умови використання сайту, оформлення замовлення, оплати, доставки, обміну та повернення в магазині Мобі-Люкс.' },
  '/privacy': { title: 'Політика конфіденційності', description: 'Як магазин Мобі-Люкс збирає, зберігає та захищає персональні дані покупців.' },
  '/cookies': { title: 'Політика використання cookies', description: 'Які cookies використовує сайт Мобі-Люкс і навіщо вони потрібні.' },
};
// Службові сторінки: відкриваються (200), але не індексуються
const NOINDEX_PATHS = new Set(['/cart', '/favorites', '/compare', '/login', '/register', '/forgot-password', '/reset-password', '/checkout', '/order-success']);

const snippet = (text, max = 160) => {
  const clean = String(text || '').replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  return `${cut.slice(0, cut.lastIndexOf(' ') > 80 ? cut.lastIndexOf(' ') : cut.length).replace(/[,.;:—-]+$/, '')}…`;
};

function classifyPath(pathname) {
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if (PUBLIC_PAGES[clean]) return { kind: 'page', path: clean };
  if (NOINDEX_PATHS.has(clean)) return { kind: 'noindex', path: clean };
  if (/^\/shop\/[^/]+(\/[^/]+)?$/.test(clean)) return { kind: 'page', path: '/shop', canonicalPath: clean };
  const product = clean.match(/^\/product\/([^/]+)$/);
  if (product) {
    let slug = product[1];
    try { slug = decodeURIComponent(slug); } catch { /* лишаємо як є */ }
    return { kind: 'product', slug };
  }
  if (clean === '/account' || clean.startsWith('/account/') || clean === '/admin' || clean.startsWith('/admin/')) return { kind: 'noindex', path: clean };
  return { kind: 'notfound' };
}

export function createSpaRouter({ prisma, distDir, siteUrl }) {
  const router = express.Router();
  const indexPath = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexPath)) return null;

  const template = fs.readFileSync(indexPath, 'utf8');
  const origin = String(siteUrl || '').replace(/\/+$/, '');
  const abs = (value) => {
    if (!value) return null;
    try { return new URL(value, `${origin}/`).toString(); } catch { return null; }
  };

  function renderHtml({ title, description, canonicalPath, image, type = 'website', noindex = false, jsonLd = [] }) {
    const fullTitle = title.includes(SITE_NAME) ? title : `${title} | ${SITE_NAME}`;
    const desc = snippet(description);
    const canonical = abs(canonicalPath);
    const extra = [
      `<link rel="canonical" href="${escapeHtml(canonical)}" />`,
      `<meta name="twitter:card" content="summary_large_image" />`,
      `<meta property="og:type" content="${escapeHtml(type)}" />`,
      `<meta property="og:url" content="${escapeHtml(canonical)}" />`,
      image ? `<meta property="og:image" content="${escapeHtml(image)}" />` : '',
      noindex ? '<meta name="robots" content="noindex, nofollow" />' : '',
      // "<" екранується, щоб текст із БД не міг закрити тег script
      ...jsonLd.map((block) => `<script type="application/ld+json">${JSON.stringify(block).replace(/</g, '\\u003c')}</script>`),
    ].filter(Boolean).join('\n    ');

    let html = template
      .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(fullTitle)}</title>`)
      .replace(/<meta\s+name="description"[\s\S]*?\/>/i, `<meta name="description" content="${escapeHtml(desc)}" />`)
      .replace(/<meta\s+property="og:title"[\s\S]*?\/>/i, `<meta property="og:title" content="${escapeHtml(fullTitle)}" />`)
      .replace(/<meta\s+property="og:description"[\s\S]*?\/>/i, `<meta property="og:description" content="${escapeHtml(desc)}" />`);
    html = html.replace('</head>', `    ${extra}\n  </head>`);
    return html;
  }

  function send(res, status, html) {
    // API має суворий CSP (default-src 'none'); для сторінок його замінюємо
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'");
    res.setHeader('Cache-Control', 'no-cache');
    res.status(status).type('html').send(html);
  }

  function productJsonLd(product, url) {
    const images = [product.image_url, ...(product.images || [])].filter(hasProductPhoto).map(abs).filter(Boolean);
    const unique = [...new Set(images)];
    const price = Number(product.price || 0);
    const rating = Number(product.rating || 0);
    return [
      {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: product.name,
        ...(unique.length ? { image: unique } : {}),
        ...(product.description ? { description: snippet(product.description, 500) } : {}),
        ...(product.sku ? { sku: product.sku } : {}),
        ...(product.brand && product.brand !== 'Unknown' ? { brand: { '@type': 'Brand', name: product.brand } } : {}),
        offers: {
          '@type': 'Offer',
          url,
          priceCurrency: 'UAH',
          price,
          availability: product.stock_quantity > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
          itemCondition: 'https://schema.org/NewCondition',
          seller: { '@type': 'Organization', name: SITE_NAME },
        },
        ...(product.reviews_count > 0 && rating > 0
          ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: rating.toFixed(1), reviewCount: product.reviews_count } }
          : {}),
      },
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Головна', item: abs('/') },
          { '@type': 'ListItem', position: 2, name: 'Каталог', item: abs('/shop') },
          { '@type': 'ListItem', position: 3, name: product.name, item: url },
        ],
      },
    ];
  }

  // Статичні файли (assets із хешем кешуються надовго; index.html — ні)
  router.use(express.static(distDir, {
    index: false,
    setHeaders(res, filePath) {
      if (filePath.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    },
  }));

  router.get('*', async (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path === '/api') return next();
    // запит файлу з розширенням, якого немає на диску — справжній 404, а не HTML
    if (/\.[a-z0-9]{2,5}$/i.test(req.path)) return res.status(404).type('text/plain').send('Not found');

    const route = classifyPath(req.path);
    try {
      if (route.kind === 'page') {
        const meta = PUBLIC_PAGES[route.path];
        const jsonLd = [];
        if (route.path === '/') {
          jsonLd.push(
            { '@context': 'https://schema.org', '@type': 'Organization', name: SITE_NAME, url: origin, logo: abs('/images/logo.svg'), telephone: SHOP_PHONES[0], areaServed: 'UA' },
            {
              '@context': 'https://schema.org', '@type': 'WebSite', name: SITE_NAME, url: origin, inLanguage: 'uk-UA',
              potentialAction: { '@type': 'SearchAction', target: `${origin}/shop?q={search_term_string}`, 'query-input': 'required name=search_term_string' },
            },
          );
        }
        // /shop?q=… — результати пошуку не індексуємо (як і на клієнті)
        const noindex = typeof req.query.q === 'string' && req.query.q.trim() !== '';
        return send(res, 200, renderHtml({ ...meta, canonicalPath: route.canonicalPath || route.path, noindex, jsonLd }));
      }

      if (route.kind === 'noindex') {
        return send(res, 200, renderHtml({ title: 'Мобі-Люкс', description: HOME_DESCRIPTION, canonicalPath: route.path, noindex: true }));
      }

      if (route.kind === 'product') {
        const asNumber = Number(route.slug);
        const product = await prisma.product.findFirst({
          where: {
            is_active: true,
            OR: [Number.isInteger(asNumber) && asNumber > 0 ? { id: BigInt(asNumber) } : undefined, { slug: route.slug }].filter(Boolean),
          },
        });
        if (!product) {
          return send(res, 404, renderHtml({ title: 'Товар не знайдено', description: 'Такого товару немає в каталозі Мобі-Люкс.', canonicalPath: req.path, noindex: true }));
        }
        const url = abs(`/product/${encodeURIComponent(product.slug || String(product.id))}`);
        const price = Number(product.price || 0);
        const priceText = price > 0 ? ` за ${new Intl.NumberFormat('uk-UA').format(price)} ₴` : '';
        const image = [product.image_url, ...(product.images || [])].filter(hasProductPhoto).map(abs).find(Boolean) || null;
        return send(res, 200, renderHtml({
          title: `${product.name} — купити${priceText}`,
          description: product.description || `${product.name}: характеристики, ціна та наявність у магазинах Мобі-Люкс. Самовивіз і доставка.`,
          canonicalPath: new URL(url).pathname,
          image,
          type: 'product',
          jsonLd: productJsonLd(product, url),
        }));
      }

      // невідома адреса: SPA покаже сторінку 404, а бот отримає статус 404
      return send(res, 404, renderHtml({ title: 'Сторінку не знайдено', description: 'Такої сторінки не існує.', canonicalPath: req.path, noindex: true }));
    } catch (error) {
      console.error('[spa] render error:', error);
      return next(error);
    }
  });

  return router;
}
