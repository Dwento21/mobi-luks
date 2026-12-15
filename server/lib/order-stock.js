/**
 * Списання й повернення залишків товарів у межах транзакції замовлення.
 */
import { toNumber, parseProductId, createHttpError } from './common.js';
import { normalizeVariantOption, getProductVariants, getVariantStockQuantity } from './cart.js';

async function decrementProductStockForItem(tx, item) {
  const productId = parseProductId(item.productId);
  if (!productId) throw createHttpError('Некоректний товар у замовленні', 400);

  const quantity = Math.max(1, Math.floor(toNumber(item.quantity, 1)));
  const stockUpdate = await tx.product.updateMany({
    where: {
      id: productId,
      is_active: true,
      stock_quantity: { gte: quantity },
    },
    data: {
      stock_quantity: { decrement: quantity },
      updated_at: new Date(),
    },
  });

  if (stockUpdate.count !== 1) {
    throw createHttpError(`Товар "${item.name}" закінчився або його недостатньо на складі`, 409);
  }

  if (!item.variantSku && !item.color && !item.storage) return;

  const product = await tx.product.findUnique({
    where: { id: productId },
    select: { id: true, name: true, specs: true, stock_quantity: true },
  });
  const variants = getProductVariants(product);
  if (!variants.length) return;

  const variantSku = normalizeVariantOption(item.variantSku);
  const color = normalizeVariantOption(item.color);
  const storage = normalizeVariantOption(item.storage);
  const variantIndex = variants.findIndex((variant) => {
    if (variantSku && normalizeVariantOption(variant?.sku) !== variantSku) return false;
    if (color && normalizeVariantOption(variant?.color) !== color) return false;
    if (storage && normalizeVariantOption(variant?.storage) !== storage) return false;
    return variantSku || color || storage;
  });
  if (variantIndex < 0) return;

  const currentVariant = variants[variantIndex];
  const currentStock = getVariantStockQuantity(currentVariant, 0);
  if (currentStock < quantity) {
    throw createHttpError(`Варіант "${currentVariant.name || product.name}" закінчився або його недостатньо на складі`, 409);
  }

  const nextVariants = variants.map((variant, index) => {
    if (index !== variantIndex) return variant;
    const nextStock = Math.max(0, currentStock - quantity);
    return {
      ...variant,
      stockQuantity: nextStock,
      inStock: nextStock > 0,
    };
  });

  await tx.product.update({
    where: { id: productId },
    data: {
      specs: {
        ...(product.specs && typeof product.specs === 'object' ? product.specs : {}),
        variants: nextVariants,
      },
      updated_at: new Date(),
    },
  });
}

// Самовивіз: зменшуємо залишок саме обраного магазину, щоб наступний клієнт не бачив товар,
// якого там уже немає. Не нижче нуля; повна синхронізація залишків — з 1С.
async function adjustStoreInventory(tx, storeId, items, direction) {
  for (const item of items) {
    const productId = parseProductId(item.productId ?? item.product_id);
    if (!productId) continue;
    const quantity = Math.max(1, Math.floor(toNumber(item.quantity, 1)));
    if (direction < 0) {
      await tx.$executeRaw`UPDATE store_inventories SET stock_quantity = GREATEST(stock_quantity - ${quantity}, 0), updated_at = NOW() WHERE store_id = ${storeId} AND product_id = ${productId}`;
    } else {
      await tx.$executeRaw`UPDATE store_inventories SET stock_quantity = stock_quantity + ${quantity}, updated_at = NOW() WHERE store_id = ${storeId} AND product_id = ${productId}`;
    }
  }
}

async function decrementStoreInventory(tx, storeId, items) {
  await adjustStoreInventory(tx, storeId, items, -1);
}

async function restoreProductStockForOrder(tx, orderId) {
  const order = await tx.order.findUnique({
    where: { id: orderId },
    select: { delivery_method: true, shipping_city: true, shipping_branch: true },
  });
  const orderItems = await tx.orderItem.findMany({
    where: { order_id: orderId },
    select: {
      product_id: true,
      quantity: true,
      product_name: true,
      selected_color: true,
      selected_storage: true,
    },
  });

  for (const item of orderItems) {
    if (!item.product_id) continue;

    const quantity = Math.max(1, Math.floor(toNumber(item.quantity, 1)));
    await tx.product.updateMany({
      where: { id: item.product_id },
      data: {
        stock_quantity: { increment: quantity },
        updated_at: new Date(),
      },
    });

    if (!item.selected_color && !item.selected_storage) continue;

    const product = await tx.product.findUnique({
      where: { id: item.product_id },
      select: { specs: true },
    });
    const variants = getProductVariants(product);
    if (!variants.length) continue;

    const color = normalizeVariantOption(item.selected_color);
    const storage = normalizeVariantOption(item.selected_storage);
    const variantIndex = variants.findIndex((variant) => {
      if (color && normalizeVariantOption(variant?.color) !== color) return false;
      if (storage && normalizeVariantOption(variant?.storage) !== storage) return false;
      return color || storage;
    });
    if (variantIndex < 0) continue;

    const nextVariants = variants.map((variant, index) => {
      if (index !== variantIndex) return variant;
      const currentStock = getVariantStockQuantity(variant, 0);
      const nextStock = currentStock + quantity;
      return {
        ...variant,
        stockQuantity: nextStock,
        inStock: nextStock > 0,
      };
    });

    await tx.product.update({
      where: { id: item.product_id },
      data: {
        specs: {
          ...(product?.specs && typeof product.specs === 'object' ? product.specs : {}),
          variants: nextVariants,
        },
        updated_at: new Date(),
      },
    });
  }

  if (String(order?.delivery_method || '').toLowerCase().includes('pickup') || order?.delivery_method === 'Самовивіз') {
    const store = await tx.store.findFirst({
      where: { name: order.shipping_city || '', address: order.shipping_branch || '' },
      select: { id: true },
    });
    if (store) await adjustStoreInventory(tx, store.id, orderItems, 1);
  }
}

export { decrementProductStockForItem, decrementStoreInventory, restoreProductStockForOrder };
