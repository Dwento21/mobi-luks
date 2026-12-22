/**
 * Застосування даних 1С до бази сайту (формат CommerceML, файли import.xml / offers.xml).
 *   applyCatalog      - товари та групи (import.xml або каталог з OData, див. odata-sync.js)
 *   applyOfferPrices  - ціни товарів (offers.xml). Залишки сюди НЕ пишуться: файл обміну не містить
 *                       окремих апаратів (IMEI) із залишком, тому залишки йдуть з OData.
 * Товар зв'язується з 1С через products.bas_ref_key (Ref_Key / Ид товару), запасний варіант - sku (код 1С).
 */
import {
  HIDE_OUT_OF_STOCK_PRODUCTS,
  ONEC_ROOT_GROUP_TO_CATEGORY,
  PHYSICAL_STORES,
} from '../config/stores.js';
import { classifyPhoneCategory } from '../../lib/category.js';
import { recomputeAggregates } from './aggregates.js';
import { parseImportXml, parseOffersXml } from './parser.js';

const CATALOG_CHUNK = 500;
const PRICE_CHUNK = 2000;

function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/['’"`]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

function chunk(items, size) {
  const result = [];
  for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
  return result;
}

/** Ланцюжок груп від кореня до листка. */
export function groupChain(groups, groupId) {
  const chain = [];
  const seen = new Set();
  let current = groups.get(groupId);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    chain.unshift(current);
    current = current.parentId ? groups.get(current.parentId) : null;
  }
  return chain;
}

function describeProduct(groups, item) {
  const chain = groupChain(groups, item.groupId);
  // у CommerceML корінь - перша група ("Телефони"); в OData над нею є ще корінь "Номенклатура" без назви групи
  const meaningful = chain.filter((group) => group.name);
  const root = meaningful[0]?.name || '';
  let category = ONEC_ROOT_GROUP_TO_CATEGORY[root.toLowerCase()] || root || 'other';
  // у 1С смартфони й кнопкові телефони в одній групі "Телефони": на сайті це дві категорії
  if (category === 'Смартфони') category = classifyPhoneCategory(item.name);
  let brand = meaningful[1]?.name || null;
  // аксесуари розбиваємо на категорії за підгрупами 1С (чохли, скло, навушники тощо), а не одним кошиком
  if (root.toLowerCase() === 'аксесуари' && meaningful[1]?.name) {
    category = meaningful[1].name;
    brand = meaningful[2]?.name || null;
  }
  return {
    ref: item.id,
    sku: item.code || item.article || null,
    name: item.name,
    category,
    brand,
  };
}

export async function ensureStores(prisma) {
  for (const store of PHYSICAL_STORES) {
    await prisma.store.upsert({
      where: { id: store.id },
      create: store,
      update: { name: store.name, address: store.address, is_active: true },
    });
  }
}

/** parsed: { groups: Map(id -> {id,name,parentId}), products: [{id,code,article,name,groupId}] } */
export async function applyCatalog(prisma, parsed, { dryRun = false } = {}) {
  const stats = { received: parsed.products.length, created: 0, updated: 0, unchanged: 0, linkedBySku: 0, skipped: 0 };
  const described = parsed.products
    .filter((item) => item.name)
    .map((item) => describeProduct(parsed.groups, item));
  stats.skipped = stats.received - described.length;

  for (const part of chunk(described, CATALOG_CHUNK)) {
    const refs = part.map((item) => item.ref);
    const skus = part.map((item) => item.sku).filter(Boolean);
    const existing = await prisma.product.findMany({
      where: { OR: [{ bas_ref_key: { in: refs } }, ...(skus.length ? [{ sku: { in: skus } }] : [])] },
      select: { id: true, sku: true, slug: true, bas_ref_key: true, name: true, brand: true, category: true },
    });
    const byRef = new Map(existing.filter((p) => p.bas_ref_key).map((p) => [p.bas_ref_key, p]));
    const bySku = new Map(existing.filter((p) => p.sku).map((p) => [p.sku, p]));

    const toCreate = [];
    const updates = [];
    const claimedSkus = new Set();

    for (const item of part) {
      let current = byRef.get(item.ref);
      let link = false;
      if (!current && item.sku) {
        const candidate = bySku.get(item.sku);
        if (candidate && !candidate.bas_ref_key) {
          current = candidate;
          link = true;
        }
      }

      if (current) {
        const next = {};
        if (link) next.bas_ref_key = item.ref;
        if (current.name !== item.name) next.name = item.name;
        if (current.brand !== item.brand) next.brand = item.brand;
        if (current.category !== item.category) next.category = item.category;
        if (item.sku && current.sku !== item.sku && !bySku.has(item.sku)) next.sku = item.sku;
        if (Object.keys(next).length) {
          updates.push({ id: current.id, data: next });
          if (link) stats.linkedBySku += 1;
        } else {
          stats.unchanged += 1;
        }
      } else {
        const skuTaken = item.sku && (bySku.has(item.sku) || claimedSkus.has(item.sku));
        if (item.sku && !skuTaken) claimedSkus.add(item.sku);
        toCreate.push({ ...item, sku: skuTaken ? null : item.sku });
      }
    }

    if (toCreate.length) {
      const bases = toCreate.map((item) => slugify(item.name) || `product-${slugify(item.sku) || slugify(item.ref).slice(0, 8)}`);
      const takenRows = await prisma.product.findMany({ where: { slug: { in: bases } }, select: { slug: true } });
      const taken = new Set(takenRows.map((row) => row.slug));
      const rows = toCreate.map((item, index) => {
        let slug = bases[index];
        if (taken.has(slug)) slug = `${slug}-${slugify(item.sku) || slugify(item.ref).slice(0, 8)}`;
        let counter = 2;
        const base = slug;
        while (taken.has(slug)) slug = `${base}-${counter++}`;
        taken.add(slug);
        return {
          bas_ref_key: item.ref,
          sku: item.sku,
          slug,
          name: item.name,
          category: item.category,
          brand: item.brand,
          price: 0,
          stock_quantity: 0,
          is_active: !HIDE_OUT_OF_STOCK_PRODUCTS,
        };
      });
      if (!dryRun) await prisma.product.createMany({ data: rows, skipDuplicates: true });
      stats.created += rows.length;
    }

    if (!dryRun) {
      for (const update of updates) await prisma.product.update({ where: { id: update.id }, data: update.data });
    }
    stats.updated += updates.length;
  }

  return stats;
}

/** Оновлює products.price. Ціна товару = ціна загальної пропозиції (без характеристики), інакше мінімальна додатна. */
export async function applyPrices(prisma, priceByRef, { dryRun = false } = {}) {
  const refs = [...priceByRef.keys()];
  const stats = { productsPriced: refs.length, updated: 0 };
  if (dryRun || !refs.length) return stats;

  for (const part of chunk(refs, PRICE_CHUNK)) {
    const prices = part.map((ref) => String(priceByRef.get(ref)));
    stats.updated += await prisma.$executeRaw`
      UPDATE products p SET price = t.price, updated_at = now()
      FROM unnest(${part}::text[], ${prices}::numeric[]) AS t(ref, price)
      WHERE p.bas_ref_key = t.ref AND p.price IS DISTINCT FROM t.price`;
  }
  // нова ціна може зробити товар видимим (або навпаки)
  if (stats.updated) await recomputeAggregates(prisma, null);
  return stats;
}

export async function applyOfferPrices(prisma, stream, options = {}) {
  const stats = { offers: 0, onlyChanges: false };
  const base = new Map();
  const lowest = new Map();

  const meta = await parseOffersXml(stream, (offer) => {
    stats.offers += 1;
    if (!(offer.price > 0)) return;
    const [productRef, characteristic] = offer.ref.split('#');
    if (!characteristic) base.set(productRef, offer.price);
    const current = lowest.get(productRef);
    if (current == null || offer.price < current) lowest.set(productRef, offer.price);
  });
  stats.onlyChanges = meta.onlyChanges;

  const priceByRef = new Map();
  for (const [ref, min] of lowest) priceByRef.set(ref, base.get(ref) ?? min);
  return { ...stats, ...(await applyPrices(prisma, priceByRef, options)) };
}

export async function importCatalogStream(prisma, stream, options) {
  const parsed = await parseImportXml(stream);
  const stats = await applyCatalog(prisma, parsed, options);
  return { ...stats, groups: parsed.groups.size, onlyChanges: parsed.onlyChanges };
}
