/**
 * Адмінка: налаштування сайту, акції/промокоди, синхронізація з BAS.
 */
import { publicErrorMessage } from '../lib/common.js';
import express from 'express';
import crypto from 'node:crypto';
import { FREE_NOVA_POSHTA_THRESHOLD } from '../../lib/commerce.js';
import { novaPoshtaApiKey, allowedOrigins, isProduction } from '../lib/config.js';
import { jsonSafe } from '../lib/common.js';
import { requireCsrf } from '../lib/security.js';
import { normalizePromoCodeInput, normalizePromoDiscountPercent } from '../lib/site-settings.js';
import { requireAdmin } from '../lib/auth-guards.js';

export function createAdminSettingsRouter({ basODataSyncService, getHomePageSettings, getPromotionsSettings, requireAuth, saveHomePageSettings, savePromotionsSettings }) {
  const router = express.Router();

  router.get('/api/admin/settings', requireAuth, requireAdmin, async (req, res) => {
    try {
      const [homePage, promotions] = await Promise.all([
        getHomePageSettings(),
        getPromotionsSettings(),
      ]);
      const activePromotions = promotions.filter((promotion) => promotion.isActive);
      const firstActivePromotion = activePromotions[0] || null;

      return res.json({
        admin: {
          email: req.auth.user.email,
          firstName: req.auth.profile?.first_name || '',
          lastName: req.auth.profile?.last_name || '',
          isAdmin: req.auth.profile?.is_admin === true,
        },
        security: {
          cookieAuth: true,
          csrfProtection: true,
          sameSite: 'Lax',
          secureCookies: isProduction,
          allowedOrigins: Array.from(allowedOrigins),
        },
        integrations: {
          novaPoshtaConfigured: Boolean(novaPoshtaApiKey),
          liqPayConfigured: Boolean(process.env.LIQPAY_PUBLIC_KEY && process.env.LIQPAY_PRIVATE_KEY),
          promoConfigured: activePromotions.length > 0,
          basODataConfigured: basODataSyncService.isConfigured(),
          basODataSyncEnabled: basODataSyncService.isEnabled(),
        },
        commerce: {
          freeNovaPoshtaThreshold: FREE_NOVA_POSHTA_THRESHOLD,
          promoCode: firstActivePromotion?.code || null,
          promoDiscountPercent: firstActivePromotion?.discountPercent || 0,
          promoCodesCount: promotions.length,
          promoActiveCount: activePromotions.length,
        },
        homePage,
      });
    } catch (error) {
      console.error('[server] admin settings error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to fetch settings') });
    }
  });

  router.post('/api/admin/integrations/bas/sync', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const scope = String(req.body?.scope || 'all').trim().toLowerCase();
      if (!basODataSyncService.isConfigured()) {
        return res.status(503).json({ error: 'BAS OData is not configured' });
      }

      let result;
      if (scope === 'stores') result = await basODataSyncService.syncStores();
      else if (scope === 'prices') result = await basODataSyncService.syncPrices();
      else if (scope === 'stock') result = await basODataSyncService.syncStock();
      else result = await basODataSyncService.runFullSync('admin_manual');

      return res.json(jsonSafe({ ok: true, scope, result }));
    } catch (error) {
      console.error('[server] BAS sync error:', error);
      return res.status(500).json({ error: error?.message || 'Failed to sync BAS OData' });
    }
  });

  router.patch('/api/admin/settings/home-page', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const homePage = await saveHomePageSettings(req.body || {});
      return res.json({ ok: true, homePage });
    } catch (error) {
      console.error('[server] update home page settings error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to update home page settings') });
    }
  });

  router.get('/api/admin/promotions', requireAuth, requireAdmin, async (req, res) => {
    try {
      const promotions = await getPromotionsSettings();
      return res.json({ promotions });
    } catch (error) {
      console.error('[server] admin promotions error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to fetch promotions') });
    }
  });

  router.post('/api/admin/promotions', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const code = normalizePromoCodeInput(req.body?.code);
      const discountPercent = normalizePromoDiscountPercent(req.body?.discountPercent);
      const isActive = req.body?.isActive !== false;

      if (!code) return res.status(400).json({ error: 'Promo code is required' });
      if (discountPercent <= 0) return res.status(400).json({ error: 'Discount percent must be greater than 0' });

      const promotions = await getPromotionsSettings();
      if (promotions.some((promotion) => promotion.code === code)) {
        return res.status(409).json({ error: 'Такий промокод уже існує' });
      }

      const now = new Date().toISOString();
      const nextPromotions = await savePromotionsSettings([
        ...promotions,
        {
          id: crypto.randomUUID(),
          code,
          discountPercent,
          isActive,
          createdAt: now,
          updatedAt: now,
        },
      ]);

      return res.status(201).json({ promotions: nextPromotions });
    } catch (error) {
      console.error('[server] create admin promotion error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to create promotion') });
    }
  });

  router.patch('/api/admin/promotions/:promotionId', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const promotionId = String(req.params.promotionId || '').trim();
      const promotions = await getPromotionsSettings();
      const existing = promotions.find((promotion) => promotion.id === promotionId);
      if (!existing) return res.status(404).json({ error: 'Promotion not found' });

      const code = req.body?.code == null ? existing.code : normalizePromoCodeInput(req.body.code);
      const discountPercent = req.body?.discountPercent == null
        ? existing.discountPercent
        : normalizePromoDiscountPercent(req.body.discountPercent);
      const isActive = req.body?.isActive == null ? existing.isActive : req.body.isActive !== false;

      if (!code) return res.status(400).json({ error: 'Promo code is required' });
      if (discountPercent <= 0) return res.status(400).json({ error: 'Discount percent must be greater than 0' });
      if (promotions.some((promotion) => promotion.id !== promotionId && promotion.code === code)) {
        return res.status(409).json({ error: 'Такий промокод уже існує' });
      }

      const now = new Date().toISOString();
      const nextPromotions = await savePromotionsSettings(promotions.map((promotion) => (
        promotion.id === promotionId
          ? {
              ...promotion,
              code,
              discountPercent,
              isActive,
              updatedAt: now,
            }
          : promotion
      )));

      return res.json({ promotions: nextPromotions });
    } catch (error) {
      console.error('[server] update admin promotion error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to update promotion') });
    }
  });

  router.delete('/api/admin/promotions/:promotionId', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const promotionId = String(req.params.promotionId || '').trim();
      const promotions = await getPromotionsSettings();
      const nextPromotions = promotions.filter((promotion) => promotion.id !== promotionId);

      if (nextPromotions.length === promotions.length) {
        return res.status(404).json({ error: 'Promotion not found' });
      }

      const savedPromotions = await savePromotionsSettings(nextPromotions);
      return res.json({ ok: true, promotions: savedPromotions });
    } catch (error) {
      console.error('[server] delete admin promotion error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to delete promotion') });
    }
  });

  return router;
}
