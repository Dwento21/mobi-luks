const DEFAULT_STORE_CANDIDATES = [
  'Catalog_СтруктурніОдиниці',
  'Catalog_СтруктурныеЕдиницы',
];

const DEFAULT_PRICE_CANDIDATES = [
  'InformationRegister_ЦіниНоменклатури/SliceLast()',
  'InformationRegister_ЦеныНоменклатуры/SliceLast()',
  'InformationRegister_ЦіниНоменклатури',
  'InformationRegister_ЦеныНоменклатуры',
];

const DEFAULT_STOCK_CANDIDATES = [
  'AccumulationRegister_Запаси/Balance()',
  'AccumulationRegister_Запасы/Balance()',
  'AccumulationRegister_Запаси_Balance()',
  'AccumulationRegister_Запасы_Balance()',
];

const STORE_REF_ENV_BY_SITE_ID = {
  'mobi-luks-1': 'BAS_STORE_REF_MOBI_LUKS_1',
  'mobi-luks-2': 'BAS_STORE_REF_MOBI_LUKS_2',
  'mobi-luks-rynok': 'BAS_STORE_REF_MOBI_LUKS_RYNOK',
  'oven-technics': 'BAS_STORE_REF_OVEN_TECHNICS',
};

const STORE_NAME_MAPPING = Object.freeze({
  'городенка б1': 'Мобі Люкс',
  'мобі люкс 1': 'Мобі Люкс 1',
  'городенка мобі-люкс 1': 'Мобі Люкс 1',
  'мобі люкс 2': 'Мобі Люкс 2',
  'городенка мобі люкс 2': 'Мобі Люкс 2',
  'овен технікст': 'Овен Технікст',
  'городенка технікс': 'Овен Технікст',
});

const STORE_ID_BY_MAPPED_NAME = Object.freeze({
  'Мобі Люкс': 'mobi-luks-rynok',
  'Мобі Люкс 1': 'mobi-luks-1',
  'Мобі Люкс 2': 'mobi-luks-2',
  'Овен Технікст': 'oven-technics',
});

function splitCandidates(value, fallback) {
  const items = String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  return items.length ? items : fallback;
}

function normalizeBaseUrl(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

function normalizeRef(value) {
  return String(value || '').trim().toLowerCase();
}

function normalizeText(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[’'`"]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeStoreName(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function readODataRows(payload) {
  if (Array.isArray(payload?.value)) return payload.value;
  if (Array.isArray(payload?.d?.results)) return payload.d.results;
  if (Array.isArray(payload?.d)) return payload.d;
  if (Array.isArray(payload)) return payload;
  return [];
}

function firstValue(row, keys) {
  for (const key of keys) {
    const value = row?.[key];
    if (value == null) continue;
    if (typeof value === 'object' && value.Ref_Key) return value.Ref_Key;
    const normalized = String(value).trim();
    if (normalized) return normalized;
  }
  return '';
}

function toMoney(value) {
  const number = Number(String(value ?? '').replace(',', '.'));
  if (!Number.isFinite(number)) return null;
  return Math.max(0, Math.round(number * 100) / 100);
}

function toStock(value) {
  const number = Number(String(value ?? '').replace(',', '.'));
  if (!Number.isFinite(number)) return null;
  return Math.max(0, Math.floor(number));
}

function isGuidLike(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || '').trim());
}

function buildBasicAuthHeader() {
  const explicitHeader = String(process.env.BAS_ODATA_AUTH_HEADER || '').trim();
  if (explicitHeader) return explicitHeader;

  const user = String(process.env.BAS_ODATA_USERNAME || '').trim();
  const password = String(process.env.BAS_ODATA_PASSWORD || '');
  if (!user || !password) return '';

  return `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
}

function buildStoreRefMapFromEnv() {
  return Object.fromEntries(
    Object.entries(STORE_REF_ENV_BY_SITE_ID)
      .map(([siteStoreId, envKey]) => [siteStoreId, normalizeRef(process.env[envKey])])
      .filter(([, ref]) => Boolean(ref)),
  );
}

function getBasStoreName(row) {
  return firstValue(row, [
    'Description',
    'Description_ru',
    'Наименование',
    'Найменування',
    'Name',
  ]);
}

function matchStoreByName(row, stores) {
  const basStoreName = getBasStoreName(row);
  const mappedSiteName = STORE_NAME_MAPPING[normalizeStoreName(basStoreName)];

  if (mappedSiteName) {
    const mappedStoreId = STORE_ID_BY_MAPPED_NAME[mappedSiteName];
    const mappedStore = stores.find((store) => (
      normalizeStoreName(store.name) === normalizeStoreName(mappedSiteName)
      || store.id === mappedStoreId
    ));

    if (mappedStore) return mappedStore;
  }

  const text = normalizeText([
    row.Description,
    row.Description_ru,
    row.Наименование,
    row.Найменування,
    row.Name,
    row.Адрес,
    row.Адреса,
  ].filter(Boolean).join(' '));

  if (!text) return null;

  return stores.find((store) => {
    const storeText = normalizeText(`${store.name} ${store.address}`);
    if (storeText && text.includes(storeText)) return true;
    if (store.id === 'mobi-luks-1') return text.includes('мобі') && (text.includes('мазеп') || text.includes(' 1'));
    if (store.id === 'mobi-luks-2') return text.includes('мобі') && (text.includes('шевченк') || text.includes(' 2'));
    if (store.id === 'mobi-luks-rynok') return text.includes('мобі') && text.includes('ринков');
    if (store.id === 'oven-technics') return text.includes('овен') || text.includes('oven');
    return false;
  }) || null;
}

function createBasODataClient({ logger = console } = {}) {
  const baseUrl = normalizeBaseUrl(process.env.BAS_ODATA_BASE_URL);
  const authHeader = buildBasicAuthHeader();
  const timeoutMs = Math.max(5000, Number(process.env.BAS_ODATA_TIMEOUT_MS || 30000) || 30000);

  function isConfigured() {
    return Boolean(baseUrl && authHeader);
  }

  function buildUrl(entityPath, params = {}) {
    const path = String(entityPath || '').replace(/^\/+/, '');
    const url = new URL(`${baseUrl}/${path}`);
    url.searchParams.set('$format', 'json');
    Object.entries(params).forEach(([key, value]) => {
      if (value == null || value === '') return;
      url.searchParams.set(key, String(value));
    });
    return url;
  }

  async function getJson(entityPath, params = {}) {
    if (!isConfigured()) throw new Error('BAS OData is not configured');

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(buildUrl(entityPath, params), {
        method: 'GET',
        headers: {
          Authorization: authHeader,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });

      const text = await response.text();
      let payload = {};
      try {
        payload = text ? JSON.parse(text) : {};
      } catch {
        payload = { raw: text };
      }

      if (!response.ok) {
        const message = payload?.error?.message?.value || payload?.error?.message || response.statusText;
        throw new Error(`BAS OData ${response.status}: ${message}`);
      }

      return payload;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function getFirstAvailable(candidates, params = {}) {
    let lastError = null;

    for (const candidate of candidates) {
      try {
        const payload = await getJson(candidate, params);
        return { entityPath: candidate, rows: readODataRows(payload) };
      } catch (error) {
        lastError = error;
        logger.warn?.(`[bas-odata] ${candidate} failed: ${error.message}`);
      }
    }

    throw lastError || new Error('No BAS OData entity candidates configured');
  }

  return {
    isConfigured,
    getFirstAvailable,
  };
}

export function createBasODataSyncService({ prisma, stores, logger = console } = {}) {
  const client = createBasODataClient({ logger });
  const storeCandidates = splitCandidates(process.env.BAS_ODATA_STORES_ENTITY, DEFAULT_STORE_CANDIDATES);
  const priceCandidates = splitCandidates(process.env.BAS_ODATA_PRICES_ENTITY, DEFAULT_PRICE_CANDIDATES);
  const stockCandidates = splitCandidates(process.env.BAS_ODATA_STOCK_ENTITY, DEFAULT_STOCK_CANDIDATES);
  const intervalMinutes = Math.max(1, Number(process.env.BAS_ODATA_SYNC_INTERVAL_MINUTES || 15) || 15);
  const isEnabled = String(process.env.BAS_ODATA_SYNC_ENABLED || 'false').toLowerCase() === 'true';
  const storeRefMapFromEnv = buildStoreRefMapFromEnv();
  let timer = null;
  let isRunning = false;

  async function syncStores() {
    const result = { entity: '', received: 0, linked: 0, skipped: 0 };
    if (!client.isConfigured()) return { ...result, skipped: stores.length, reason: 'not_configured' };

    const payload = await client.getFirstAvailable(storeCandidates, {
      '$select': 'Ref_Key,Description,Наименование,Найменування,Адрес,Адреса',
    });

    result.entity = payload.entityPath;
    result.received = payload.rows.length;

    const refToSiteStoreId = new Map(
      Object.entries(storeRefMapFromEnv).map(([siteStoreId, ref]) => [ref, siteStoreId]),
    );

    for (const row of payload.rows) {
      const refKey = firstValue(row, ['Ref_Key', 'RefKey', 'Ссылка_Key', 'Посилання_Key']);
      if (!refKey) {
        result.skipped += 1;
        continue;
      }

      const envStoreId = refToSiteStoreId.get(normalizeRef(refKey));
      const matchedStore = envStoreId
        ? stores.find((store) => store.id === envStoreId)
        : matchStoreByName(row, stores);

      if (!matchedStore) {
        result.skipped += 1;
        continue;
      }

      await prisma.store.update({
        where: { id: matchedStore.id },
        data: {
          external_ref_key: refKey,
          updated_at: new Date(),
        },
      });
      result.linked += 1;

      const basStoreName = getBasStoreName(row) || refKey;
      const mappedSiteName = STORE_NAME_MAPPING[normalizeStoreName(basStoreName)] || matchedStore.name;
      logger.log?.(
        `[BAS Sync] Магазин "${basStoreName}" успішно зв'язано з "${mappedSiteName}" на сайті.`,
      );
    }

    return result;
  }

  async function findProductByBasRef(tx, productRef) {
    const ref = String(productRef || '').trim();
    if (!ref) return null;
    const numericId = Number(ref);
    const idCondition = Number.isSafeInteger(numericId) && numericId > 0 ? { id: BigInt(numericId) } : null;

    const product = await tx.product.findFirst({
      where: {
        OR: [
          { bas_ref_key: ref },
          { sku: ref },
          isGuidLike(ref) ? undefined : idCondition,
        ].filter(Boolean),
      },
    });

    return product;
  }

  async function syncPrices() {
    const result = { entity: '', received: 0, updated: 0, skipped: 0 };
    if (!client.isConfigured()) return { ...result, reason: 'not_configured' };

    const payload = await client.getFirstAvailable(priceCandidates);
    result.entity = payload.entityPath;
    result.received = payload.rows.length;

    await prisma.$transaction(async (tx) => {
      for (const row of payload.rows) {
        const productRef = firstValue(row, ['Номенклатура_Key', 'НоменклатураKey', 'Номенклатура', 'Номенклатура_Key_GUID', 'Nomenclature_Key']);
        const price = toMoney(firstValue(row, ['Цена', 'Ціна', 'Price', 'Стоимость', 'Вартість']));
        if (!productRef || price == null) {
          result.skipped += 1;
          continue;
        }

        const product = await findProductByBasRef(tx, productRef);
        if (!product) {
          result.skipped += 1;
          continue;
        }

        await tx.product.update({
          where: { id: product.id },
          data: {
            bas_ref_key: product.bas_ref_key || productRef,
            price,
            updated_at: new Date(),
          },
        });
        result.updated += 1;
      }
    }, { timeout: 60000 });

    return result;
  }

  async function syncStock() {
    const result = { entity: '', received: 0, updated: 0, skipped: 0 };
    if (!client.isConfigured()) return { ...result, reason: 'not_configured' };

    const payload = await client.getFirstAvailable(stockCandidates);
    result.entity = payload.entityPath;
    result.received = payload.rows.length;

    await prisma.$transaction(async (tx) => {
      const storesWithRefs = await tx.store.findMany({
        where: { external_ref_key: { not: null } },
      });
      const storeByRef = new Map(storesWithRefs.map((store) => [normalizeRef(store.external_ref_key), store]));
      const changedProductIds = new Set();

      for (const row of payload.rows) {
        const productRef = firstValue(row, ['Номенклатура_Key', 'НоменклатураKey', 'Номенклатура', 'Nomenclature_Key']);
        const storeRef = firstValue(row, ['СтруктурнаОдиниця_Key', 'СтруктурнаяЕдиница_Key', 'СтруктурнаяЕдиницаKey', 'Склад_Key', 'Warehouse_Key']);
        const stock = toStock(firstValue(row, ['КоличествоОстаток', 'КількістьОстаток', 'QuantityBalance', 'Количество', 'Кількість']));
        const store = storeByRef.get(normalizeRef(storeRef));

        if (!productRef || !store || stock == null) {
          result.skipped += 1;
          continue;
        }

        const product = await findProductByBasRef(tx, productRef);
        if (!product) {
          result.skipped += 1;
          continue;
        }

        await tx.storeInventory.upsert({
          where: {
            store_id_product_id: {
              store_id: store.id,
              product_id: product.id,
            },
          },
          create: {
            store_id: store.id,
            product_id: product.id,
            stock_quantity: stock,
            external_product_id: productRef,
            external_updated_at: new Date(),
          },
          update: {
            stock_quantity: stock,
            external_product_id: productRef,
            external_updated_at: new Date(),
            updated_at: new Date(),
          },
        });

        if (!product.bas_ref_key) {
          await tx.product.update({
            where: { id: product.id },
            data: { bas_ref_key: productRef },
          });
        }

        changedProductIds.add(String(product.id));
        result.updated += 1;
      }

      for (const productId of changedProductIds) {
        const id = BigInt(productId);
        const aggregate = await tx.storeInventory.aggregate({
          where: { product_id: id },
          _sum: { stock_quantity: true },
        });
        await tx.product.update({
          where: { id },
          data: {
            stock_quantity: aggregate._sum.stock_quantity || 0,
            updated_at: new Date(),
          },
        });
      }
    }, { timeout: 90000 });

    return result;
  }

  async function runFullSync(reason = 'manual') {
    if (isRunning) return { ok: false, reason: 'already_running' };
    isRunning = true;

    try {
      const startedAt = new Date();
      const storesResult = await syncStores();
      const pricesResult = await syncPrices();
      const stockResult = await syncStock();
      const finishedAt = new Date();

      logger.log?.(`[bas-odata] sync ${reason} completed`, {
        stores: storesResult,
        prices: pricesResult,
        stock: stockResult,
      });

      return {
        ok: true,
        reason,
        startedAt,
        finishedAt,
        stores: storesResult,
        prices: pricesResult,
        stock: stockResult,
      };
    } finally {
      isRunning = false;
    }
  }

  function startScheduler() {
    if (!isEnabled || !client.isConfigured() || timer) return false;

    timer = setInterval(() => {
      runFullSync('scheduled').catch((error) => {
        logger.error?.('[bas-odata] scheduled sync failed:', error);
      });
    }, intervalMinutes * 60 * 1000);

    runFullSync('startup').catch((error) => {
      logger.error?.('[bas-odata] startup sync failed:', error);
    });

    return true;
  }

  function stopScheduler() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  return {
    isConfigured: client.isConfigured,
    isEnabled: () => isEnabled,
    syncStores,
    syncPrices,
    syncStock,
    runFullSync,
    startScheduler,
    stopScheduler,
  };
}
