/**
 * Службові ендпоінти: health-check, robots.txt, sitemap.xml.
 */
import express from 'express';

// --- SEO: robots.txt і sitemap.xml (SITE_URL = публічна адреса сайту, напр. https://mobi-luks.com.ua) ---
const SITE_URL = String(process.env.SITE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const xmlEscape = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function createSystemRouter({ prisma }) {
  const router = express.Router();

  router.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  router.get('/api/payments/health', (_req, res) => {
    res.json({ ok: true });
  });

  router.get('/robots.txt', (_req, res) => {
    res.type('text/plain').send([
      'User-agent: *',
      'Disallow: /admin',
      'Disallow: /cart',
      'Disallow: /checkout',
      'Disallow: /account',
      'Disallow: /order-success',
      'Disallow: /login',
      'Disallow: /register',
      'Disallow: /forgot-password',
      'Disallow: /reset-password',
      'Disallow: /compare',
      'Disallow: /favorites',
      'Disallow: /*?q=',
      'Disallow: /*?sort=',
      'Disallow: /api/',
      `Sitemap: ${SITE_URL}/sitemap.xml`,
      '',
    ].join('\n'));
  });

  const SITEMAP_CHUNK = 5000; // ліміт протоколу 50 000; беремо менше, щоб відповідь була швидкою
  const staticPaths = ['/', '/shop', '/shop/smartphones', '/shop/phones', '/stores-products', '/delivery', '/returns', '/contacts', '/about', '/terms', '/privacy', '/cookies'];
  const renderUrlset = (urls) => {
    const body = urls
      .map((url) => `  <url><loc>${xmlEscape(url.loc)}</loc>${url.lastmod ? `<lastmod>${url.lastmod}</lastmod>` : ''}</url>`)
      .join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
  };
  const staticUrls = () => staticPaths.map((path) => ({ loc: `${SITE_URL}${path}` }));
  const productUrls = (products) => products.map((product) => ({
    loc: `${SITE_URL}/product/${encodeURIComponent(product.slug || String(product.id))}`,
    lastmod: product.updated_at ? new Date(product.updated_at).toISOString() : null,
  }));
  const productSelect = { id: true, slug: true, updated_at: true };

  // До SITEMAP_CHUNK товарів — один sitemap; більше — sitemap-index із частинами.
  router.get('/sitemap.xml', async (_req, res) => {
    try {
      const total = await prisma.product.count({ where: { is_active: true } });
      if (total <= SITEMAP_CHUNK) {
        const products = await prisma.product.findMany({ where: { is_active: true }, select: productSelect, orderBy: { id: 'asc' } });
        return res.type('application/xml').send(renderUrlset([...staticUrls(), ...productUrls(products)]));
      }
      const parts = Math.ceil(total / SITEMAP_CHUNK);
      const items = [`${SITE_URL}/sitemap-static.xml`, ...Array.from({ length: parts }, (_, i) => `${SITE_URL}/sitemap-products-${i + 1}.xml`)]
        .map((loc) => `  <sitemap><loc>${xmlEscape(loc)}</loc></sitemap>`)
        .join('\n');
      return res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${items}\n</sitemapindex>\n`);
    } catch (error) {
      console.error('[server] sitemap error:', error);
      return res.status(500).type('text/plain').send('Failed to build sitemap');
    }
  });

  router.get('/sitemap-static.xml', (_req, res) => {
    res.type('application/xml').send(renderUrlset(staticUrls()));
  });

  router.get('/sitemap-products-:part.xml', async (req, res) => {
    try {
      const part = Number.parseInt(req.params.part, 10);
      if (!Number.isInteger(part) || part < 1) return res.status(404).type('text/plain').send('Not found');
      const products = await prisma.product.findMany({
        where: { is_active: true },
        select: productSelect,
        orderBy: { id: 'asc' },
        skip: (part - 1) * SITEMAP_CHUNK,
        take: SITEMAP_CHUNK,
      });
      if (!products.length) return res.status(404).type('text/plain').send('Not found');
      return res.type('application/xml').send(renderUrlset(productUrls(products)));
    } catch (error) {
      console.error('[server] sitemap part error:', error);
      return res.status(500).type('text/plain').send('Failed to build sitemap');
    }
  });

  return router;
}
