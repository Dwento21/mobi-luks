/**
 * Публічні налаштування сайту, промокоди, форма зворотного зв'язку.
 */
import express from 'express';
import { normalizeEmail } from '../lib/common.js';

export function createSiteRouter({ getHomePageSettings, prisma, resolvePromoConfig }) {
  const router = express.Router();

  router.post('/api/promotions/validate', async (req, res) => {
    try {
    const code = String(req.body?.code || '').trim();
    const promo = await resolvePromoConfig(code);

    if (!promo.valid) {
      return res.status(400).json({ error: 'РџСЂРѕРјРѕРєРѕРґ РЅРµРґС–Р№СЃРЅРёР№ Р°Р±Рѕ РЅРµР°РєС‚РёРІРЅРёР№' });
    }

    return res.json({
      code: promo.code,
      discountPercent: promo.discountPercent,
    });
    } catch (error) {
      console.error('[server] validate promotion error:', error);
      return res.status(500).json({ error: error?.message || 'Failed to validate promotion' });
    }
  });

  router.get('/api/site-settings', async (_req, res) => {
    try {
      const homePage = await getHomePageSettings();
      return res.json({ homePage });
    } catch (error) {
      console.error('[server] public site settings error:', error);
      return res.status(500).json({ error: error?.message || 'Failed to fetch site settings' });
    }
  });

  router.post('/api/contact-messages', async (req, res) => {
    try {
      const name = String(req.body?.name || '').trim();
      const email = normalizeEmail(req.body?.email);
      const subject = String(req.body?.subject || '').trim();
      const message = String(req.body?.message || '').trim();

      if (!name || !email || !subject || !message) {
        return res.status(400).json({ error: 'name, email, subject and message are required' });
      }

      await prisma.contactMessage.create({
        data: { name, email, subject, message },
      });

      return res.json({ ok: true });
    } catch (error) {
      console.error('[server] contact error:', error);
      return res.status(500).json({ error: error?.message || 'Failed to create contact message' });
    }
  });

  return router;
}
