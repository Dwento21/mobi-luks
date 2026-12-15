/**
 * Каталог: список товарів із фільтрами, категорії, фасети, картка товару, підсумок для головної.
 */
import { publicErrorMessage } from '../lib/common.js';
import express from 'express';
import { getCategoryAliasCandidates, normalizeCategoryCollection } from '../../lib/category.js';
import { annotateProducts, loadVariantGroups, productVariants } from '../variant-groups.js';
import { jsonSafe } from '../lib/common.js';
import {
  getMultiQueryValues,
  parseNumericFromText,
  parseBooleanLike,
  hasIntersection,
  matchesBooleanFilter,
  normalizeProductForAdvancedFilters,
  matchesTextOptions,
  matchesAvailabilityFilter,
  buildProductOrderBy,
} from '../lib/product-filters.js';

export function createProductsRouter({ ensurePhysicalStoresSeeded, prisma }) {
  const router = express.Router();

  router.get('/api/products', async (req, res) => {
    try {
      const search = String(req.query.search || '').trim();
      const category = String(req.query.category || '').trim();
      const sort = String(req.query.sort || 'new').trim().toLowerCase();
      const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
      const pageSize = Math.min(12, Math.max(1, Math.floor(Number(req.query.pageSize) || 12)));
      const brands = getMultiQueryValues(req, 'brand');
      const model = getMultiQueryValues(req, 'model');
      const storage = getMultiQueryValues(req, 'storage');
      const ram = getMultiQueryValues(req, 'ram');
      const color = getMultiQueryValues(req, 'color');
      const screen = getMultiQueryValues(req, 'screen');
      const displayType = getMultiQueryValues(req, 'displayType');
      const resolution = getMultiQueryValues(req, 'resolution');
      const refreshRate = getMultiQueryValues(req, 'refreshRate');
      const battery = getMultiQueryValues(req, 'battery');
      const camera = getMultiQueryValues(req, 'camera');
      const processor = getMultiQueryValues(req, 'processor');
      const fastCharging = getMultiQueryValues(req, 'fastCharging');
      const fiveG = getMultiQueryValues(req, 'fiveG');
      const nfc = getMultiQueryValues(req, 'nfc');
      const os = getMultiQueryValues(req, 'os');
      const year = getMultiQueryValues(req, 'year');
      const type = getMultiQueryValues(req, 'type');
      const compatibility = getMultiQueryValues(req, 'compatibility');
      const power = getMultiQueryValues(req, 'power');
      const connection = getMultiQueryValues(req, 'connection');
      const availability = getMultiQueryValues(req, 'availability');
      const deviceType = getMultiQueryValues(req, 'deviceType');
      const series = getMultiQueryValues(req, 'series');
      const screenSize = getMultiQueryValues(req, 'screenSize');
      const memoryCardSupport = getMultiQueryValues(req, 'memoryCardSupport');
      const memoryCardMax = getMultiQueryValues(req, 'memoryCardMax');
      const charging = getMultiQueryValues(req, 'charging');
      const chargingPower = getMultiQueryValues(req, 'chargingPower');
      const mainCamera = getMultiQueryValues(req, 'mainCamera');
      const frontCamera = getMultiQueryValues(req, 'frontCamera');
      const simCount = getMultiQueryValues(req, 'simCount');
      const simType = getMultiQueryValues(req, 'simType');
      const network = getMultiQueryValues(req, 'network');
      const wireless = getMultiQueryValues(req, 'wireless');
      const connector = getMultiQueryValues(req, 'connector');
      const biometrics = getMultiQueryValues(req, 'biometrics');
      const bodyMaterial = getMultiQueryValues(req, 'bodyMaterial');
      const packageFilter = getMultiQueryValues(req, 'package');
      const warranty = getMultiQueryValues(req, 'warranty');
      const features = getMultiQueryValues(req, 'features');
      const inStock = parseBooleanLike(req.query.inStock);

      const priceFromRaw = Number(req.query.priceFrom);
      const priceToRaw = Number(req.query.priceTo);
      const priceFrom = Number.isFinite(priceFromRaw) ? priceFromRaw : null;
      const priceTo = Number.isFinite(priceToRaw) ? priceToRaw : null;
      const advancedFiltersApplied = [
        model,
        storage,
        ram,
        color,
        screen,
        displayType,
        resolution,
        refreshRate,
        battery,
        camera,
        processor,
        fastCharging,
        fiveG,
        nfc,
        os,
        year,
        type,
        compatibility,
        power,
        connection,
        availability,
        deviceType,
        series,
        screenSize,
        memoryCardSupport,
        memoryCardMax,
        charging,
        chargingPower,
        mainCamera,
        frontCamera,
        simCount,
        simType,
        network,
        wireless,
        connector,
        biometrics,
        bodyMaterial,
        packageFilter,
        warranty,
        features,
      ].some((list) => list.length > 0);

      const where = { is_active: true };
      const categoryAliases = category && category !== 'all' ? getCategoryAliasCandidates(category) : [];
      if (categoryAliases.length === 1) {
        where.category = {
          equals: categoryAliases[0],
          mode: 'insensitive',
        };
      } else if (categoryAliases.length > 1) {
        where.AND = [
          ...(where.AND || []),
          {
            OR: categoryAliases.map((categoryAlias) => ({
              category: {
                equals: categoryAlias,
                mode: 'insensitive',
              },
            })),
          },
        ];
      }
      if (brands.length) where.brand = { in: brands };
      if (inStock === true) where.stock_quantity = { gt: 0 };

      // Варіанти одного товару (колір, пам'ять) показуємо однією карткою. Без фільтрів - одна картка на модель;
      // з фільтрами за ціною/пам'яттю/5G тощо - одна на колір (інакше головний варіант міг би не пройти фільтр);
      // пошук і фільтр за кольором бачать усе.
      if (!color.length) {
        const groups = await loadVariantGroups(prisma);
        const narrowed = Boolean(search) || advancedFiltersApplied || priceFrom != null || priceTo != null;
        const hiddenIds = narrowed ? groups.hiddenColorIds : groups.hiddenModelIds;
        if (hiddenIds.length) where.id = { notIn: hiddenIds };
      }

      if (priceFrom != null || priceTo != null) {
        where.price = {};
        if (priceFrom != null) where.price.gte = priceFrom;
        if (priceTo != null) where.price.lte = priceTo;
      }

      if (search) {
        where.AND = [
          ...(where.AND || []),
          {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { category: { contains: search, mode: 'insensitive' } },
              { brand: { contains: search, mode: 'insensitive' } },
              { description: { contains: search, mode: 'insensitive' } },
            ],
          },
        ];
      }

      if (!advancedFiltersApplied) {
        const [total, products] = await Promise.all([
          prisma.product.count({ where }),
          prisma.product.findMany({
            where,
            orderBy: buildProductOrderBy(sort),
            skip: (page - 1) * pageSize,
            take: pageSize,
          }),
        ]);

        return res.json(jsonSafe({
          products: await annotateProducts(prisma, products),
          pagination: {
            total,
            page,
            pageSize,
            totalPages: Math.max(1, Math.ceil(total / pageSize)),
          },
        }));
      }

      const matchesAdvancedFilters = (product) => {
        const meta = normalizeProductForAdvancedFilters(product);

        if (!hasIntersection(meta.model, model)) return false;
        if (!hasIntersection(meta.storage, storage)) return false;
        if (!hasIntersection(meta.ram, ram)) return false;
        if (!hasIntersection(meta.color, color)) return false;
        if (!hasIntersection(meta.screen, screen)) return false;
        if (!hasIntersection(meta.displayType, displayType)) return false;
        if (!hasIntersection(meta.resolution, resolution)) return false;
        if (!hasIntersection(meta.refreshRate, refreshRate)) return false;
        if (!hasIntersection(meta.battery, battery)) return false;
        if (!hasIntersection(meta.camera, camera)) return false;
        if (!hasIntersection(meta.processor, processor)) return false;
        if (!hasIntersection(meta.os, os)) return false;
        if (!hasIntersection(meta.year, year)) return false;
        if (!hasIntersection(meta.type, type)) return false;
        if (!hasIntersection(meta.compatibility, compatibility)) return false;
        if (!hasIntersection(meta.power, power)) return false;
        if (!hasIntersection(meta.connection, connection)) return false;
        if (!matchesBooleanFilter(meta.fastCharging, fastCharging)) return false;
        if (!matchesBooleanFilter(meta.fiveG, fiveG)) return false;
        if (!matchesBooleanFilter(meta.nfc, nfc)) return false;
        if (!matchesAvailabilityFilter(product, availability)) return false;
        if (!matchesTextOptions(product, deviceType)) return false;
        if (!matchesTextOptions(product, series)) return false;
        if (!matchesTextOptions(product, screenSize)) return false;
        if (!matchesTextOptions(product, memoryCardSupport)) return false;
        if (!matchesTextOptions(product, memoryCardMax)) return false;
        if (!matchesTextOptions(product, charging)) return false;
        if (!matchesTextOptions(product, chargingPower)) return false;
        if (!matchesTextOptions(product, mainCamera)) return false;
        if (!matchesTextOptions(product, frontCamera)) return false;
        if (!matchesTextOptions(product, simCount)) return false;
        if (!matchesTextOptions(product, simType)) return false;
        if (!matchesTextOptions(product, network)) return false;
        if (!matchesTextOptions(product, wireless)) return false;
        if (!matchesTextOptions(product, connector)) return false;
        if (!matchesTextOptions(product, biometrics)) return false;
        if (!matchesTextOptions(product, bodyMaterial)) return false;
        if (!matchesTextOptions(product, packageFilter)) return false;
        if (!matchesTextOptions(product, warranty)) return false;
        if (!matchesTextOptions(product, features)) return false;

        return true;
      };

      const batchSize = 100;
      const pageStart = (page - 1) * pageSize;
      const pageEnd = pageStart + pageSize;
      const paginated = [];
      let total = 0;
      let scanned = 0;

      while (true) {
        const batch = await prisma.product.findMany({
          where,
          orderBy: buildProductOrderBy(sort),
          skip: scanned,
          take: batchSize,
        });

        if (!batch.length) break;

        batch.forEach((product) => {
          if (!matchesAdvancedFilters(product)) return;

          if (total >= pageStart && total < pageEnd) {
            paginated.push(product);
          }

          total += 1;
        });

        scanned += batch.length;
        if (batch.length < batchSize) break;
      }

      return res.json(jsonSafe({
        products: await annotateProducts(prisma, paginated),
        pagination: {
          total,
          page,
          pageSize,
          totalPages: Math.max(1, Math.ceil(total / pageSize)),
        },
      }));
    } catch (error) {
      console.error('[server] products error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to fetch products') });
    }
  });

  router.get('/api/products/categories', async (_req, res) => {
    try {
      const categories = await prisma.product.findMany({
        where: {
          is_active: true,
        },
        select: {
          category: true,
        },
        distinct: ['category'],
      });

      const normalizedCategories = normalizeCategoryCollection(
        categories
          .map((item) => item.category)
          .filter(Boolean),
      ).sort((a, b) => a.localeCompare(b, 'uk'));

      return res.json({
        categories: normalizedCategories,
      });
    } catch (error) {
      console.error('[server] product categories error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to fetch product categories') });
    }
  });

  // Значення фільтрів з кількістю товарів по всій категорії (лише ті, що реально є): бренд, пам'ять, RAM, 5G, NFC.
  // Рахуємо картки за кольором (без дублів кольорових варіантів).
  router.get('/api/products/facets', async (req, res) => {
    try {
      const category = String(req.query.category || '').trim();
      const aliases = category && category !== 'all' ? getCategoryAliasCandidates(category) : [];
      const groups = await loadVariantGroups(prisma);
      const where = { is_active: true };
      if (aliases.length) where.OR = aliases.map((alias) => ({ category: { equals: alias, mode: 'insensitive' } }));
      if (groups.hiddenColorIds.length) where.id = { notIn: groups.hiddenColorIds };

      const products = await prisma.product.findMany({
        where,
        select: { brand: true, specs: true, storage_options: true, colors: true },
      });

      const tally = () => new Map();
      const brand = tally();
      const storage = tally();
      const ram = tally();
      const bump = (map, value) => {
        const key = String(value || '').trim();
        if (key) map.set(key, (map.get(key) || 0) + 1);
      };
      const boolCounts = { fiveG: { true: 0, false: 0 }, nfc: { true: 0, false: 0 } };

      for (const product of products) {
        const meta = normalizeProductForAdvancedFilters(product);
        bump(brand, product.brand);
        meta.storage.forEach((value) => bump(storage, value));
        meta.ram.forEach((value) => bump(ram, value));
        for (const key of ['fiveG', 'nfc']) {
          if (meta[key] === true) boolCounts[key].true += 1;
          else if (meta[key] === false) boolCounts[key].false += 1;
        }
      }

      const toList = (map, numeric = false) => [...map.entries()]
        .map(([value, count]) => ({ value, count }))
        .sort((a, b) => (numeric
          ? parseNumericFromText(a.value) - parseNumericFromText(b.value) || a.value.localeCompare(b.value, 'uk')
          : b.count - a.count || a.value.localeCompare(b.value, 'uk')));

      return res.json({
        total: products.length,
        brand: toList(brand),
        storage: toList(storage, true),
        ram: toList(ram, true),
        fiveG: boolCounts.fiveG,
        nfc: boolCounts.nfc,
      });
    } catch (error) {
      console.error('[server] product facets error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to fetch facets') });
    }
  });

  // Зведення для головної сторінки: бренди з кількістю, магазини з кількістю товарів, мінімальна ціна.
  router.get('/api/home-summary', async (_req, res) => {
    try {
      await ensurePhysicalStoresSeeded();

      const { modelCountByBrand } = await loadVariantGroups(prisma);
      const [brandRows, inventoryCounts, stores, priceStats] = await Promise.all([
        prisma.product.groupBy({
          by: ['brand'],
          where: { is_active: true, brand: { not: null } },
          _count: { _all: true },
        }),
        prisma.storeInventory.groupBy({
          by: ['store_id'],
          where: { stock_quantity: { gt: 0 }, product: { is_active: true } },
          _count: { _all: true },
        }),
        prisma.store.findMany({ where: { is_active: true }, orderBy: { name: 'asc' } }),
        prisma.product.aggregate({ where: { is_active: true, price: { gt: 0 } }, _min: { price: true }, _count: { _all: true } }),
      ]);

      const countByStore = new Map(inventoryCounts.map((row) => [row.store_id, row._count._all]));
      return res.json(jsonSafe({
        brands: brandRows
          .map((row) => ({ name: row.brand, count: modelCountByBrand.get(row.brand) ?? row._count._all }))
          .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'uk')),
        stores: stores.map((store) => ({
          id: store.id,
          name: store.name,
          address: store.address,
          productCount: countByStore.get(store.id) || 0,
        })),
        totalProducts: priceStats._count._all,
        minPrice: priceStats._min.price,
      }));
    } catch (error) {
      console.error('[server] home summary error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to fetch home summary') });
    }
  });

  router.get('/api/products/:idOrSlug', async (req, res) => {
    try {
      const raw = String(req.params.idOrSlug || '').trim();
      const asNumber = Number(raw);

      const product = await prisma.product.findFirst({
        where: {
          is_active: true,
          OR: [
            Number.isFinite(asNumber) ? { id: BigInt(asNumber) } : undefined,
            { slug: raw },
          ].filter(Boolean),
        },
      });

      if (!product) return res.status(404).json({ error: 'Product not found' });

      // наявність по магазинах (з 1С): лише магазини, де товар є
      const inventories = await prisma.storeInventory.findMany({
        where: { product_id: product.id, stock_quantity: { gt: 0 }, store: { is_active: true } },
        include: { store: { select: { id: true, name: true, address: true } } },
        orderBy: { store: { name: 'asc' } },
      });
      const storeStock = inventories.map((row) => ({
        storeId: row.store.id,
        name: row.store.name,
        address: row.store.address,
        quantity: row.stock_quantity,
      }));

      // інші варіанти цієї моделі (колір, пам'ять) разом із самим товаром; порожньо, якщо варіант один
      const variants = await productVariants(prisma, product);

      return res.json(jsonSafe({ product, storeStock, variants }));
    } catch (error) {
      console.error('[server] product error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to fetch product') });
    }
  });

  return router;
}
