/**
 * Фізичні магазини та залишки товарів (синхронізація з 1С).
 */
import { PHYSICAL_STORES } from '../config/stores.js';
import { knownStoreIds } from './config.js';
import { parseProductId } from './common.js';

function normalizeStoreId(value) {
  return String(value || '').trim();
}

function normalizeInventoryQuantity(value) {
  const quantity = Number(value);
  if (!Number.isFinite(quantity)) return null;
  return Math.max(0, Math.floor(quantity));
}

async function recalculateProductStock(tx, productIds) {
  const ids = [...new Set(productIds.map((id) => String(id)).filter(Boolean))];

  for (const id of ids) {
    const productId = BigInt(id);
    const aggregate = await tx.storeInventory.aggregate({
      where: { product_id: productId },
      _sum: { stock_quantity: true },
    });

    await tx.product.update({
      where: { id: productId },
      data: {
        stock_quantity: aggregate._sum.stock_quantity || 0,
        updated_at: new Date(),
      },
    });
  }
}

async function findProductForInventory(tx, item) {
  const productId = parseProductId(item?.productId || item?.product_id);
  if (productId) {
    const product = await tx.product.findUnique({ where: { id: productId } });
    if (product) return product;
  }

  const sku = String(item?.sku || item?.article || item?.code || '').trim();
  if (sku) {
    const product = await tx.product.findUnique({ where: { sku } });
    if (product) return product;
  }

  return null;
}

export function createInventoryService({ prisma }) {
  async function ensurePhysicalStoresSeeded() {
    await Promise.all(
      PHYSICAL_STORES.map((store) => prisma.store.upsert({
        where: { id: store.id },
        create: store,
        update: {
          name: store.name,
          address: store.address,
          is_active: true,
          updated_at: new Date(),
        },
      })),
    );
  }

  async function syncInventoryFromOneC(itemsInput) {
    const items = Array.isArray(itemsInput) ? itemsInput : [];
    const result = {
      received: items.length,
      updated: 0,
      skipped: 0,
      errors: [],
    };

    await prisma.$transaction(async (tx) => {
      const changedProductIds = [];

      for (const [index, item] of items.entries()) {
        const storeId = normalizeStoreId(item?.storeId || item?.store_id || item?.warehouseId || item?.warehouse_id);
        const stockQuantity = normalizeInventoryQuantity(item?.stockQuantity ?? item?.stock_quantity ?? item?.quantity ?? item?.stock);

        if (!knownStoreIds.has(storeId)) {
          result.skipped += 1;
          result.errors.push({ index, reason: 'unknown_store', storeId });
          continue;
        }

        if (stockQuantity == null) {
          result.skipped += 1;
          result.errors.push({ index, reason: 'invalid_stock_quantity' });
          continue;
        }

        const product = await findProductForInventory(tx, item);
        if (!product) {
          result.skipped += 1;
          result.errors.push({ index, reason: 'product_not_found', sku: item?.sku || item?.article || item?.code || null });
          continue;
        }

        const externalUpdatedAt = item?.updatedAt || item?.updated_at ? new Date(item.updatedAt || item.updated_at) : null;

        await tx.storeInventory.upsert({
          where: {
            store_id_product_id: {
              store_id: storeId,
              product_id: product.id,
            },
          },
          create: {
            store_id: storeId,
            product_id: product.id,
            stock_quantity: stockQuantity,
            external_product_id: item?.externalProductId || item?.external_product_id || null,
            external_updated_at: externalUpdatedAt && Number.isFinite(externalUpdatedAt.getTime()) ? externalUpdatedAt : null,
          },
          update: {
            stock_quantity: stockQuantity,
            external_product_id: item?.externalProductId || item?.external_product_id || null,
            external_updated_at: externalUpdatedAt && Number.isFinite(externalUpdatedAt.getTime()) ? externalUpdatedAt : null,
            updated_at: new Date(),
          },
        });

        changedProductIds.push(product.id);
        result.updated += 1;
      }

      await recalculateProductStock(tx, changedProductIds);
    }, { timeout: 30000 });

    return result;
  }

  return { ensurePhysicalStoresSeeded, syncInventoryFromOneC };
}

export { normalizeStoreId };
