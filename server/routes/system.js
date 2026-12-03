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
      'Disallow: /api/',
      `Sitemap: ${SITE_URL}/sitemap.xml`,
      '',
    ].join('\n'));
  });

  router.get('/sitemap.xml', async (_req, res) => {
    try {
      const products = await prisma.product.findMany({
        where: { is_active: true },
        select: { id: true, slug: true, updated_at: true },
        orderBy: { id: 'asc' },
      });

      const staticPaths = ['/', '/shop', '/shop/smartphones', '/shop/phones', '/stores-products', '/delivery', '/contacts', '/about'];
      const urls = [
        ...staticPaths.map((path) => ({ loc: `${SITE_URL}${path}` })),
        ...products.map((product) => ({
          loc: `${SITE_URL}/product/${encodeURIComponent(product.slug || String(product.id))}`,
          lastmod: product.updated_at ? new Date(product.updated_at).toISOString() : null,
        })),
      ];

      const body = urls
        .map((url) => `  <url><loc>${xmlEscape(url.loc)}</loc>${url.lastmod ? `<lastmod>${url.lastmod}</lastmod>` : ''}</url>`)
        .join('\n');
      res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`);
    } catch (error) {
      console.error('[server] sitemap error:', error);
      res.status(500).type('text/plain').send('Failed to build sitemap');
    }
  });

  return router;
}
