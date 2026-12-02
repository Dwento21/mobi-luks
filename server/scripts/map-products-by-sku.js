import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDirectory, '../..');

// Keep the same environment-file priority as the main server.
dotenv.config({ path: path.join(projectRoot, '.env.local') });
dotenv.config({ path: path.join(projectRoot, '.env') });

const { Pool } = pg;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PG_SSL === 'true' ? { rejectUnauthorized: false } : false,
});
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

const DEFAULT_PRODUCT_ENTITIES = ['Catalog_Номенклатура'];

function normalizeValue(value) {
  return String(value ?? '').trim();
}

function normalizeSku(value) {
  return normalizeValue(value).toLocaleLowerCase('uk-UA');
}

function splitCandidates(value, fallback) {
  const candidates = String(value || '')
    .split(',')
    .map(normalizeValue)
    .filter(Boolean);

  return candidates.length ? [...new Set(candidates)] : fallback;
}

function getAuthHeader() {
  const explicitHeader = normalizeValue(process.env.BAS_ODATA_AUTH_HEADER);
  if (explicitHeader) return explicitHeader;

  const username = normalizeValue(process.env.BAS_ODATA_USERNAME);
  const password = String(process.env.BAS_ODATA_PASSWORD || '');
  if (!username || !password) return '';

  return `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
}

function readRows(payload) {
  if (Array.isArray(payload?.value)) return payload.value;
  if (Array.isArray(payload?.d?.results)) return payload.d.results;
  if (Array.isArray(payload?.d)) return payload.d;
  if (Array.isArray(payload)) return payload;
  return [];
}

function readNextLink(payload) {
  return payload?.['@odata.nextLink']
    || payload?.['odata.nextLink']
    || payload?.d?.__next
    || '';
}

function firstNonEmpty(row, keys) {
  for (const key of keys) {
    const value = normalizeValue(row?.[key]);
    if (value) return value;
  }
  return '';
}

async function fetchPage(url, authHeader, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: authHeader,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    const responseText = await response.text();
    let payload = {};

    try {
      payload = responseText ? JSON.parse(responseText) : {};
    } catch {
      const contentType = response.headers.get('content-type') || 'unknown content type';
      const preview = responseText.replace(/\s+/g, ' ').trim().slice(0, 160);
      throw new Error(
        `BAS returned invalid JSON (HTTP ${response.status}, ${contentType})${preview ? `: ${preview}` : ''}`,
      );
    }

    if (!response.ok) {
      const message = payload?.error?.message?.value
        || payload?.error?.message
        || response.statusText;
      throw new Error(`BAS OData ${response.status}: ${message}`);
    }

    return payload;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchAllBasProducts(baseUrl, entityPath, authHeader, timeoutMs) {
  const firstUrl = new URL(`${baseUrl}/${entityPath.replace(/^\/+/, '')}`);
  firstUrl.searchParams.set('$format', 'json');

  const rows = [];
  let nextUrl = firstUrl;

  while (nextUrl) {
    const payload = await fetchPage(nextUrl, authHeader, timeoutMs);
    rows.push(...readRows(payload));

    const nextLink = readNextLink(payload);
    nextUrl = nextLink ? new URL(nextLink, nextUrl) : null;
  }

  return rows;
}

async function fetchFromFirstAvailableEntity(baseUrl, entities, authHeader, timeoutMs) {
  let lastError;

  for (const entity of entities) {
    try {
      const rows = await fetchAllBasProducts(baseUrl, entity, authHeader, timeoutMs);
      return { entity, rows };
    } catch (error) {
      lastError = error;
      console.warn(`[map-products] BAS entity "${entity}" failed: ${error.message}`);
    }
  }

  throw lastError || new Error('No BAS product entity is configured');
}

async function main() {
  const baseUrl = normalizeValue(process.env.BAS_ODATA_BASE_URL).replace(/\/+$/, '');
  const authHeader = getAuthHeader();
  const timeoutMs = Math.max(5000, Number(process.env.BAS_ODATA_TIMEOUT_MS || 30000) || 30000);
  const entities = splitCandidates(
    process.env.BAS_ODATA_PRODUCTS_ENTITY,
    DEFAULT_PRODUCT_ENTITIES,
  );

  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
  if (!baseUrl) throw new Error('BAS_ODATA_BASE_URL is not configured');
  if (!authHeader) {
    throw new Error(
      'BAS authorization is not configured. Set BAS_ODATA_AUTH_HEADER or BAS_ODATA_USERNAME/BAS_ODATA_PASSWORD.',
    );
  }

  console.log(`[map-products] Loading BAS products from ${entities.join(', ')}...`);
  const { entity, rows: basProducts } = await fetchFromFirstAvailableEntity(
    baseUrl,
    entities,
    authHeader,
    timeoutMs,
  );
  console.log(`[map-products] Received ${basProducts.length} products from ${entity}.`);

  const siteProducts = await prisma.product.findMany({
    where: {
      bas_ref_key: null,
      sku: { not: null },
    },
    select: {
      id: true,
      sku: true,
    },
  });

  const productsBySku = new Map();
  const ambiguousSiteSkus = new Set();

  for (const product of siteProducts) {
    const sku = normalizeSku(product.sku);
    if (!sku) continue;
    if (productsBySku.has(sku)) ambiguousSiteSkus.add(sku);
    else productsBySku.set(sku, product);
  }

  for (const sku of ambiguousSiteSkus) productsBySku.delete(sku);

  let linked = 0;
  let skipped = 0;
  const consumedProductIds = new Set();

  for (let index = 0; index < basProducts.length; index += 1) {
    const basProduct = basProducts[index];
    const refKey = firstNonEmpty(basProduct, ['Ref_Key', 'RefKey']);
    const sku = normalizeSku(firstNonEmpty(basProduct, ['Артикул', 'Код', 'Article', 'Code']));
    const siteProduct = productsBySku.get(sku);
    const productId = siteProduct ? String(siteProduct.id) : '';

    if (!refKey || !sku || !siteProduct || consumedProductIds.has(productId)) {
      skipped += 1;
    } else {
      try {
        const result = await prisma.product.updateMany({
          where: {
            id: siteProduct.id,
            bas_ref_key: null,
          },
          data: {
            bas_ref_key: refKey,
            updated_at: new Date(),
          },
        });

        if (result.count === 1) {
          linked += 1;
          consumedProductIds.add(productId);
        } else {
          skipped += 1;
        }
      } catch (error) {
        skipped += 1;
        console.warn(
          `[map-products] Skipped BAS product ${refKey} (SKU: ${sku}): ${error.message}`,
        );
      }
    }

    const processed = index + 1;
    if (processed % 100 === 0 || processed === basProducts.length) {
      console.log(
        `[map-products] Progress: ${processed}/${basProducts.length}; linked: ${linked}; skipped: ${skipped}.`,
      );
    }
  }

  console.log('[map-products] Mapping completed.');
  console.log(`[map-products] Total processed: ${basProducts.length}`);
  console.log(`[map-products] Successfully linked: ${linked}`);
  console.log(`[map-products] Skipped: ${skipped}`);

  if (ambiguousSiteSkus.size) {
    console.warn(
      `[map-products] ${ambiguousSiteSkus.size} normalized site SKU(s) were ambiguous and were not mapped.`,
    );
  }
}

main()
  .catch((error) => {
    console.error('[map-products] Mapping failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
