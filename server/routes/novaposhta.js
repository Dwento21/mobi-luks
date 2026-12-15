/**
 * Довідники Нової пошти: міста та відділення.
 */
import express from 'express';
import { novaPoshtaApiKey } from '../lib/config.js';
import { novaPoshtaRateLimiter } from '../lib/rate-limit.js';

const NP_URL = 'https://api.novaposhta.ua/v2.0/json/';
const NP_TIMEOUT_MS = 10000;
const CITIES_TTL_MS = 10 * 60 * 1000;
const WAREHOUSES_TTL_MS = 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 500;

// Простий кеш у памʼяті: довідники змінюються рідко, а запитів при наборі міста багато
const cache = new Map();
function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}
function cacheSet(key, value, ttlMs) {
  if (cache.size >= CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value);
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

async function callNovaPoshta(body) {
  return fetch(NP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(NP_TIMEOUT_MS),
  });
}

export function createNovaPoshtaRouter() {
  const router = express.Router();

  router.get('/api/novaposhta/cities', novaPoshtaRateLimiter, async (req, res) => {
    try {
      if (!novaPoshtaApiKey) {
        return res.status(500).json({ error: 'NOVA_POSHTA_API_KEY is not configured.' });
      }

      const query = String(req.query.query || '').trim();
      if (!query || query.length < 2) return res.json({ cities: [] });

      const cacheKey = `cities:${query.toLowerCase()}`;
      const cached = cacheGet(cacheKey);
      if (cached) return res.json({ cities: cached });

      const npResponse = await callNovaPoshta({
        apiKey: novaPoshtaApiKey,
        modelName: 'Address',
        calledMethod: 'searchSettlements',
        methodProperties: { CityName: query.slice(0, 100), Limit: 20 },
      });

      const payload = await npResponse.json();
      if (payload?.success === false) {
        return res.status(502).json({ error: payload?.errors?.[0] || 'Nova Poshta cities API error' });
      }

      const addresses = payload?.data?.[0]?.Addresses || [];
      const cities = addresses.map((item) => ({
        ref: item.DeliveryCity || item.Ref,
        name: item.Present,
      }));

      cacheSet(cacheKey, cities, CITIES_TTL_MS);
      return res.json({ cities });
    } catch (error) {
      console.error('[server] novaposhta cities error:', error);
      return res.status(500).json({ error: 'Failed to load cities from Nova Poshta.' });
    }
  });

  router.get('/api/novaposhta/warehouses', novaPoshtaRateLimiter, async (req, res) => {
    try {
      if (!novaPoshtaApiKey) {
        return res.status(500).json({ error: 'NOVA_POSHTA_API_KEY is not configured.' });
      }

      const cityRef = String(req.query.cityRef || '').trim();
      if (!cityRef) return res.status(400).json({ error: 'cityRef is required.' });

      const cacheKey = `warehouses:${cityRef}`;
      const cached = cacheGet(cacheKey);
      if (cached) return res.json({ warehouses: cached });

      const npResponse = await callNovaPoshta({
        apiKey: novaPoshtaApiKey,
        modelName: 'AddressGeneral',
        calledMethod: 'getWarehouses',
        methodProperties: {
          CityRef: cityRef.slice(0, 64),
          Limit: 200,
        },
      });

      const payload = await npResponse.json();
      if (payload?.success === false) {
        return res.status(502).json({ error: payload?.errors?.[0] || 'Nova Poshta warehouses API error' });
      }

      const warehouses = (payload?.data || []).map((item) => ({
        ref: item.Ref,
        name: item.Description || item.ShortAddress || item.DescriptionRu || 'Warehouse',
      }));

      cacheSet(cacheKey, warehouses, WAREHOUSES_TTL_MS);
      return res.json({ warehouses });
    } catch (error) {
      console.error('[server] novaposhta warehouses error:', error);
      return res.status(500).json({ error: 'Failed to load warehouses from Nova Poshta.' });
    }
  });

  return router;
}
