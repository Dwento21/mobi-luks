/**
 * Перерахунок залишків магазинів і наявності товарів із onec_offer_stocks.
 * onec_offer_stocks: одна позиція (товар або товар#характеристика, напр. IMEI) у магазині.
 */
import { Prisma } from '@prisma/client';
import { HIDE_OUT_OF_STOCK_PRODUCTS, HIDDEN_BRAND_PATTERN } from '../config/stores.js';

/**
 * productIds: масив BigInt/рядків або null (усі товари з прив'язкою до 1С).
 * Оновлює store_inventories, а також products.stock_quantity, price (лише якщо відома) та is_active.
 */
export async function recomputeAggregates(prisma, productIds = null) {
  const ids = Array.isArray(productIds) ? productIds.map((id) => String(id)) : null;
  const inventoryFilter = ids ? Prisma.sql`AND o.product_id = ANY(${ids}::bigint[])` : Prisma.empty;
  const productFilter = ids ? Prisma.sql`AND p.id = ANY(${ids}::bigint[])` : Prisma.empty;

  await prisma.$executeRaw`
    INSERT INTO store_inventories (store_id, product_id, stock_quantity, external_updated_at, created_at, updated_at)
    SELECT o.store_id, o.product_id, SUM(o.quantity)::int, now(), now(), now()
    FROM onec_offer_stocks o
    WHERE true ${inventoryFilter}
    GROUP BY o.store_id, o.product_id
    ON CONFLICT (store_id, product_id) DO UPDATE
      SET stock_quantity = EXCLUDED.stock_quantity, external_updated_at = now(), updated_at = now()`;

  await prisma.$executeRaw`
    UPDATE store_inventories si
    SET stock_quantity = 0, updated_at = now()
    FROM products p
    WHERE p.id = si.product_id AND p.bas_ref_key IS NOT NULL AND si.stock_quantity <> 0
      ${productFilter}
      AND NOT EXISTS (
        SELECT 1 FROM onec_offer_stocks o WHERE o.product_id = si.product_id AND o.store_id = si.store_id AND o.quantity > 0
      )`;

  await prisma.$executeRaw`
    UPDATE products p
    SET stock_quantity = COALESCE((SELECT SUM(si.stock_quantity) FROM store_inventories si WHERE si.product_id = p.id), 0)::int,
        -- у каталозі лише товари з наявністю та ціною (без ціни на сайті було б «0 грн»), без прихованих груп (уживані)
        is_active = CASE WHEN ${HIDE_OUT_OF_STOCK_PRODUCTS}
          THEN p.price > 0 AND COALESCE((SELECT SUM(si.stock_quantity) FROM store_inventories si WHERE si.product_id = p.id), 0) > 0
            AND (p.brand IS NULL OR p.brand NOT ILIKE ${HIDDEN_BRAND_PATTERN})
          ELSE p.is_active END,
        updated_at = now()
    WHERE p.bas_ref_key IS NOT NULL ${productFilter}`;
}
