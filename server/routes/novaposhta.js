/**
 * Довідники Нової пошти: міста та відділення.
 */
import express from 'express';
import { novaPoshtaApiKey } from '../lib/config.js';

export function createNovaPoshtaRouter() {
  const router = express.Router();

  router.get('/api/novaposhta/cities', async (req, res) => {
    try {
      if (!novaPoshtaApiKey) {
        return res.status(500).json({ error: 'NOVA_POSHTA_API_KEY is not configured.' });
      }

      const query = String(req.query.query || '').trim();
      if (!query || query.length < 2) return res.json({ cities: [] });

      const npResponse = await fetch('https://api.novaposhta.ua/v2.0/json/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiKey: novaPoshtaApiKey,
          modelName: 'Address',
          calledMethod: 'searchSettlements',
          methodProperties: { CityName: query, Limit: 20 },
        }),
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

      return res.json({ cities });
    } catch (error) {
      console.error('[server] novaposhta cities error:', error);
      return res.status(500).json({ error: 'Failed to load cities from Nova Poshta.' });
    }
  });

  router.get('/api/novaposhta/warehouses', async (req, res) => {
    try {
      if (!novaPoshtaApiKey) {
        return res.status(500).json({ error: 'NOVA_POSHTA_API_KEY is not configured.' });
      }

      const cityRef = String(req.query.cityRef || '').trim();
      if (!cityRef) return res.status(400).json({ error: 'cityRef is required.' });

      const npResponse = await fetch('https://api.novaposhta.ua/v2.0/json/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiKey: novaPoshtaApiKey,
          modelName: 'AddressGeneral',
          calledMethod: 'getWarehouses',
          methodProperties: {
            CityRef: cityRef,
            Limit: 200,
          },
        }),
      });

      const payload = await npResponse.json();
      if (payload?.success === false) {
        return res.status(502).json({ error: payload?.errors?.[0] || 'Nova Poshta warehouses API error' });
      }

      const warehouses = (payload?.data || []).map((item) => ({
        ref: item.Ref,
        name: item.Description || item.ShortAddress || item.DescriptionRu || 'Warehouse',
      }));

      return res.json({ warehouses });
    } catch (error) {
      console.error('[server] novaposhta warehouses error:', error);
      return res.status(500).json({ error: 'Failed to load warehouses from Nova Poshta.' });
    }
  });

  return router;
}
