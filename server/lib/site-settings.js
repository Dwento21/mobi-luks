/**
 * Налаштування сайту в БД (головна сторінка, акції/промокоди).
 */
import crypto from 'node:crypto';
import { configuredPromoCode, configuredPromoDiscountPercent } from './config.js';

const SITE_SETTINGS_KEY_HOME_ACCESSORY_CATEGORIES = 'home_accessory_categories';
const SITE_SETTINGS_KEY_PROMOTIONS = 'promotions';
const DEFAULT_HOME_ACCESSORY_CATEGORIES = [];

function sanitizeHomeAccessoryCategories(value) {
  return []
    .concat(value || [])
    .map((category) => String(category || '').trim())
    .filter(Boolean)
    .filter((category, index, list) => list.findIndex((item) => item.toLowerCase() === category.toLowerCase()) === index)
    .slice(0, 3);
}

function normalizePromoCodeInput(code) {
  return String(code || '').trim().toUpperCase();
}

function normalizePromoDiscountPercent(value) {
  const percent = Number(value);
  if (!Number.isFinite(percent)) return 0;
  return Math.min(100, Math.max(0, Math.round(percent * 100) / 100));
}

function getEnvPromotionFallback() {
  if (!configuredPromoCode || configuredPromoDiscountPercent <= 0) return [];

  return [{
    id: `env-${configuredPromoCode.toLowerCase()}`,
    code: configuredPromoCode,
    discountPercent: configuredPromoDiscountPercent,
    isActive: true,
    createdAt: null,
    updatedAt: null,
  }];
}

function normalizePromotionRecord(value) {
  const code = normalizePromoCodeInput(value?.code);
  const discountPercent = normalizePromoDiscountPercent(value?.discountPercent);
  if (!code || discountPercent <= 0) return null;

  return {
    id: String(value?.id || crypto.randomUUID()),
    code,
    discountPercent,
    isActive: value?.isActive !== false,
    createdAt: value?.createdAt || null,
    updatedAt: value?.updatedAt || null,
  };
}

function normalizePromotionCollection(value) {
  const seen = new Set();
  const rawPromotions = Array.isArray(value?.promotions) ? value.promotions : Array.isArray(value) ? value : [];

  return rawPromotions
    .map((item) => normalizePromotionRecord(item))
    .filter(Boolean)
    .filter((item) => {
      if (seen.has(item.code)) return false;
      seen.add(item.code);
      return true;
    });
}

function normalizeSiteSettingsValue(rowValue) {
  if (!rowValue || typeof rowValue !== 'object') return {};
  return rowValue;
}

function isMissingSiteSettingsTableError(error) {
  return error?.code === '42P01'
    || String(error?.message || '').includes('site_settings')
    || String(error?.meta?.message || '').includes('site_settings');
}

export function createSiteSettingsService({ prisma }) {
  async function ensureSiteSettingsTable() {
    await prisma.$executeRaw`
    create table if not exists public.site_settings (
      key text primary key,
      value jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )
  `;

    await prisma.$executeRaw`
    create or replace function public.set_updated_at()
    returns trigger
    language plpgsql
    as $$
    begin
      new.updated_at = now();
      return new;
    end;
    $$
  `;

    await prisma.$executeRaw`drop trigger if exists trg_site_settings_updated_at on public.site_settings`;
    await prisma.$executeRaw`
    create trigger trg_site_settings_updated_at
    before update on public.site_settings
    for each row execute function public.set_updated_at()
  `;
  }

  async function getHomePageSettings() {
    try {
      const rows = await prisma.$queryRaw`
      select value
      from public.site_settings
      where key = ${SITE_SETTINGS_KEY_HOME_ACCESSORY_CATEGORIES}
      limit 1
    `;
      const saved = normalizeSiteSettingsValue(rows?.[0]?.value);

      return {
        homeAccessoryCategories: sanitizeHomeAccessoryCategories(saved.homeAccessoryCategories),
      };
    } catch (error) {
      if (isMissingSiteSettingsTableError(error)) {
        await ensureSiteSettingsTable().catch(() => {});
        return {
          homeAccessoryCategories: DEFAULT_HOME_ACCESSORY_CATEGORIES,
        };
      }

      throw error;
    }
  }

  async function saveHomePageSettings(input) {
    const homeAccessoryCategories = sanitizeHomeAccessoryCategories(input?.homeAccessoryCategories);
    const value = { homeAccessoryCategories };
    const valueJson = JSON.stringify(value);

    async function upsertHomePageSettings() {
      await prisma.$executeRaw`
      insert into public.site_settings (key, value)
      values (${SITE_SETTINGS_KEY_HOME_ACCESSORY_CATEGORIES}, ${valueJson}::jsonb)
      on conflict (key)
      do update set value = excluded.value, updated_at = now()
    `;
    }

    try {
      await upsertHomePageSettings();
    } catch (error) {
      if (!isMissingSiteSettingsTableError(error)) {
        throw error;
      }

      await ensureSiteSettingsTable();
      await upsertHomePageSettings();
    }

    return value;
  }

  async function getPromotionsSettings() {
    try {
      const rows = await prisma.$queryRaw`
      select value
      from public.site_settings
      where key = ${SITE_SETTINGS_KEY_PROMOTIONS}
      limit 1
    `;
      if (rows?.[0]) {
        const saved = normalizeSiteSettingsValue(rows[0].value);
        return normalizePromotionCollection(saved);
      }

      return getEnvPromotionFallback();
    } catch (error) {
      if (isMissingSiteSettingsTableError(error)) {
        await ensureSiteSettingsTable().catch(() => {});
        return getEnvPromotionFallback();
      }

      throw error;
    }
  }

  async function savePromotionsSettings(promotionsInput) {
    const promotions = normalizePromotionCollection(promotionsInput);
    const now = new Date().toISOString();
    const value = {
      promotions: promotions.map((promotion) => ({
        ...promotion,
        createdAt: promotion.createdAt || now,
        updatedAt: promotion.updatedAt || now,
      })),
    };
    const valueJson = JSON.stringify(value);

    async function upsertPromotionsSettings() {
      await prisma.$executeRaw`
      insert into public.site_settings (key, value)
      values (${SITE_SETTINGS_KEY_PROMOTIONS}, ${valueJson}::jsonb)
      on conflict (key)
      do update set value = excluded.value, updated_at = now()
    `;
    }

    try {
      await upsertPromotionsSettings();
    } catch (error) {
      if (!isMissingSiteSettingsTableError(error)) {
        throw error;
      }

      await ensureSiteSettingsTable();
      await upsertPromotionsSettings();
    }

    return value.promotions;
  }

  async function resolvePromoConfig(code) {
    const normalizedCode = normalizePromoCodeInput(code);

    if (!normalizedCode) {
      return {
        valid: false,
        code: normalizedCode,
        discountPercent: 0,
      };
    }

    const promotions = await getPromotionsSettings();
    const promo = promotions.find((item) => item.isActive && item.code === normalizedCode && item.discountPercent > 0);

    return {
      valid: Boolean(promo),
      code: normalizedCode,
      discountPercent: promo?.discountPercent || 0,
    };
  }

  return {
    getHomePageSettings,
    saveHomePageSettings,
    getPromotionsSettings,
    savePromotionsSettings,
    resolvePromoConfig,
  };
}

export { normalizePromoCodeInput, normalizePromoDiscountPercent };
