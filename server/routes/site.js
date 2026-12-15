/**
 * Публічні налаштування сайту, промокоди, форма зворотного зв'язку.
 */
import { publicErrorMessage } from '../lib/common.js';
import express from 'express';
import { normalizeEmail, isLikelyEmail } from '../lib/common.js';
import { contactMessageRateLimiter, promoValidateRateLimiter } from '../lib/rate-limit.js';

export function createSiteRouter({ getHomePageSettings, prisma, resolvePromoConfig }) {
  const router = express.Router();

  router.post('/api/promotions/validate', promoValidateRateLimiter, async (req, res) => {
    try {
    const code = String(req.body?.code || '').trim();
    const promo = await resolvePromoConfig(code);

    if (!promo.valid) {
      return res.status(400).json({ error: 'Промокод недійсний або неактивний' });
    }

    return res.json({
      code: promo.code,
      discountPercent: promo.discountPercent,
    });
    } catch (error) {
      console.error('[server] validate promotion error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to validate promotion') });
    }
  });

  router.get('/api/site-settings', async (_req, res) => {
    try {
      const homePage = await getHomePageSettings();
      return res.json({ homePage });
    } catch (error) {
      console.error('[server] public site settings error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to fetch site settings') });
    }
  });

  router.post('/api/contact-messages', contactMessageRateLimiter, async (req, res) => {
    try {
      const name = String(req.body?.name || '').trim();
      const email = normalizeEmail(req.body?.email);
      const subject = String(req.body?.subject || '').trim();
      const message = String(req.body?.message || '').trim();

      if (!name || !email || !subject || !message) {
        return res.status(400).json({ error: 'Заповніть імʼя, email, тему та повідомлення' });
      }
      if (!isLikelyEmail(email)) {
        return res.status(400).json({ error: 'Вкажіть коректний email' });
      }
      if (name.length > 100 || email.length > 200 || subject.length > 200 || message.length > 3000) {
        return res.status(400).json({ error: 'Занадто довгий текст: імʼя до 100, тема до 200, повідомлення до 3000 символів' });
      }

      await prisma.contactMessage.create({
        data: { name, email, subject, message },
      });

      return res.json({ ok: true });
    } catch (error) {
      console.error('[server] contact error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to create contact message') });
    }
  });

  return router;
}
