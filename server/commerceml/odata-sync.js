/**
 * Синхронізація з 1С через OData-сторінки, які надсилає агент із сервера 1С
 * (scripts/onec-agent.ps1). Агент читає OData локально й передає сторінки сюди:
 *
 *   begin(kind)           -> відкриває сесію (kind: catalog | stock | prices)
 *   addPage(sync, json)   -> одна сторінка відповіді OData ({ "value": [...] })
 *   commit(sync, expected) -> застосовує дані, лише якщо отримано рівно expected рядків
 *
 * Дані застосовуються в кінці й лише за збігу кількості рядків, тож обрив зв'язку посеред
 * синхронізації не залишає базу в напівоновленому стані.
 */
import crypto from 'node:crypto';
import { ONEC_SYNC_ROOT_GROUPS, ONEC_WAREHOUSE_TO_STORE } from '../config/stores.js';
import { recomputeAggregates } from './aggregates.js';
import { applyCatalog, applyPrices, ensureStores, groupChain } from './importer.js';

const ZERO_GUID = '00000000-0000-0000-0000-000000000000';
const SESSION_TTL_MS = 60 * 60 * 1000;
const WRITE_CHUNK = 2000;
const KINDS = new Set(['catalog', 'stock', 'prices']);

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

const normalizeRef = (value) => String(value || '').trim().toLowerCase();

export function createOneCSyncService({ prisma, logger = console }) {
  const sessions = new Map();

  function cleanup() {
    const limit = Date.now() - SESSION_TTL_MS;
    for (const [id, session] of sessions) if (session.createdAt < limit) sessions.delete(id);
  }

  function getSession(id) {
    const session = sessions.get(String(id || ''));
    if (!session) throw httpError(404, 'Sync session not found or expired');
    return session;
  }

  async function begin(kind) {
    if (!KINDS.has(kind)) throw httpError(400, 'kind must be catalog, stock or prices');
    cleanup();
    const session = {
      id: crypto.randomUUID(),
      kind,
      createdAt: Date.now(),
      startedAt: new Date(),
      received: 0,
      rows: [],
      stock: new Map(),
      priceBase: new Map(),
      priceLowest: new Map(),
      productByRef: null,
      skipped: { unmappedWarehouse: 0, unknownProduct: 0, noStock: 0 },
    };
    if (kind === 'stock') {
      const products = await prisma.product.findMany({ where: { bas_ref_key: { not: null } }, select: { id: true, bas_ref_key: true } });
      session.productByRef = new Map(products.map((p) => [normalizeRef(p.bas_ref_key), p.id]));
    }
    sessions.set(session.id, session);
    return { sync: session.id };
  }

  function addStockRow(session, row) {
    const storeId = ONEC_WAREHOUSE_TO_STORE[normalizeRef(row['СтруктурнаяЕдиница'])];
    if (!storeId) return void (session.skipped.unmappedWarehouse += 1);

    const quantity = Math.floor(Number(row['КоличествоBalance']));
    if (!(quantity > 0)) return void (session.skipped.noStock += 1);

    const productRef = normalizeRef(row['Номенклатура_Key']);
    const productId = session.productByRef.get(productRef);
    if (!productId) return void (session.skipped.unknownProduct += 1);

    const characteristic = normalizeRef(row['Характеристика_Key']);
    const offerRef = characteristic && characteristic !== ZERO_GUID ? `${productRef}#${characteristic}` : productRef;
    const key = `${offerRef}|${storeId}`;
    const current = session.stock.get(key);
    if (current) current.quantity += quantity;
    else session.stock.set(key, { offerRef, storeId, productId, quantity });
  }

  function addPriceRow(session, row) {
    const price = Number(row['Цена']);
    if (!(price > 0)) return;
    const productRef = normalizeRef(row['Номенклатура_Key']);
    if (!productRef) return;
    const characteristic = normalizeRef(row['Характеристика_Key']);
    if (!characteristic || characteristic === ZERO_GUID) {
      session.priceBase.set(productRef, price);
    } else {
      const current = session.priceLowest.get(productRef);
      if (current == null || price < current) session.priceLowest.set(productRef, price);
    }
  }

  async function addPage(id, payload) {
    const session = getSession(id);
    const rows = Array.isArray(payload?.value) ? payload.value : [];
    session.received += rows.length;
    if (session.kind === 'catalog') for (const row of rows) session.rows.push(row);
    else if (session.kind === 'stock') for (const row of rows) addStockRow(session, row);
    else for (const row of rows) addPriceRow(session, row);
    return { received: session.received };
  }

  async function commitCatalog(session) {
    const groups = new Map();
    for (const row of session.rows) {
      if (row.IsFolder !== true || row.DeletionMark === true) continue;
      const parent = normalizeRef(row.Parent_Key);
      groups.set(row.Ref_Key, {
        id: row.Ref_Key,
        name: String(row.Description || '').trim(),
        parentId: parent && parent !== ZERO_GUID ? row.Parent_Key : null,
      });
    }

    const allowed = new Set(ONEC_SYNC_ROOT_GROUPS);
    const products = [];
    for (const row of session.rows) {
      if (row.IsFolder === true || row.DeletionMark === true) continue;
      const root = groupChain(groups, row.Parent_Key)[0]?.name.toLowerCase();
      if (!root || !allowed.has(root)) continue;
      products.push({
        id: row.Ref_Key,
        code: String(row.Code || '').trim(),
        article: String(row['Артикул'] || '').trim(),
        name: String(row.Description || '').trim(),
        groupId: row.Parent_Key,
      });
    }
    return { groups: groups.size, ...(await applyCatalog(prisma, { groups, products })) };
  }

  async function commitStock(session) {
    await ensureStores(prisma);
    const rows = [...session.stock.values()];
    const stamp = session.startedAt;

    for (let i = 0; i < rows.length; i += WRITE_CHUNK) {
      const part = rows.slice(i, i + WRITE_CHUNK);
      await prisma.$executeRaw`
        INSERT INTO onec_offer_stocks (offer_ref, store_id, product_id, quantity, price, updated_at)
        SELECT t.offer_ref, t.store_id, t.product_id, t.quantity, 0, ${stamp}::timestamptz
        FROM unnest(
          ${part.map((r) => r.offerRef)}::text[],
          ${part.map((r) => r.storeId)}::text[],
          ${part.map((r) => String(r.productId))}::bigint[],
          ${part.map((r) => r.quantity)}::int[]
        ) AS t(offer_ref, store_id, product_id, quantity)
        ON CONFLICT (offer_ref, store_id) DO UPDATE
          SET product_id = EXCLUDED.product_id, quantity = EXCLUDED.quantity, updated_at = EXCLUDED.updated_at`;
    }

    // повний знімок: усе, чого не було в цій синхронізації, більше не в наявності
    const removed = await prisma.$executeRaw`DELETE FROM onec_offer_stocks WHERE updated_at < ${stamp}::timestamptz`;
    await recomputeAggregates(prisma, null);
    return { units: rows.reduce((sum, r) => sum + r.quantity, 0), positions: rows.length, removed };
  }

  async function commitPrices(session) {
    const priceByRef = new Map(session.priceBase);
    for (const [ref, price] of session.priceLowest) if (!priceByRef.has(ref)) priceByRef.set(ref, price);
    return applyPrices(prisma, priceByRef);
  }

  async function commit(id, expected) {
    const session = getSession(id);
    sessions.delete(session.id);
    if (expected != null && expected !== '' && Number(expected) !== session.received) {
      throw httpError(409, `Received ${session.received} rows, expected ${expected}; nothing was applied`);
    }
    const result = session.kind === 'catalog'
      ? await commitCatalog(session)
      : session.kind === 'stock'
        ? await commitStock(session)
        : await commitPrices(session);
    const summary = { kind: session.kind, received: session.received, ...result };
    if (session.kind === 'stock') summary.skipped = session.skipped;
    logger.log?.('[1c-sync] committed', summary);
    return summary;
  }

  return { begin, addPage, commit };
}
