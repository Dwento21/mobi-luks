/**
 * Кошик: серіалізація позицій, варіанти товару, розрахунок позиції замовлення.
 */
import { roundCurrency } from '../../lib/utils.js';
import { toNumber, createHttpError } from './common.js';

function serializeCartItems(items) {
  return (Array.isArray(items) ? items : []).map((item) => ({
    productId: item?.productId == null ? null : String(item.productId),
    variantSku: String(item?.variantSku || item?.sku || '').trim() || null,
    quantity: Math.max(1, toNumber(item?.quantity, 1)),
    price: roundCurrency(Math.max(0, toNumber(item?.price, 0))),
    name: String(item?.name || 'Product').trim() || 'Product',
    image: String(item?.image || '').trim() || null,
    color: String(item?.color || '').trim() || null,
    storage: String(item?.storage || '').trim() || null,
  }));
}

function normalizeVariantOption(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/\s+/g, ' ');
}

function getProductVariants(product) {
  const variants = product?.specs?.variants;
  return Array.isArray(variants) ? variants.filter((variant) => variant && typeof variant === 'object') : [];
}

function getVariantStockQuantity(variant, fallbackStock = 0) {
  const stock = Number(variant?.stockQuantity ?? variant?.stock_quantity ?? variant?.stock);
  if (Number.isFinite(stock)) return Math.max(0, Math.floor(stock));
  return variant?.inStock === false || variant?.isActive === false ? 0 : Math.max(0, Math.floor(toNumber(fallbackStock, 0)));
}

function isVariantOrderable(variant, fallbackStock = 0) {
  if (!variant) return Math.max(0, Math.floor(toNumber(fallbackStock, 0))) > 0;
  if (variant.inStock === false || variant.isActive === false) return false;
  return getVariantStockQuantity(variant, fallbackStock) > 0;
}

function findProductVariant(product, item) {
  const variants = getProductVariants(product);
  if (!variants.length) return null;

  const variantSku = normalizeVariantOption(item?.variantSku);
  const color = normalizeVariantOption(item?.color);
  const storage = normalizeVariantOption(item?.storage);

  if (variantSku) {
    const bySku = variants.find((variant) => normalizeVariantOption(variant?.sku) === variantSku);
    if (bySku) return bySku;
    if (!color && !storage) return null;
  }

  const exact = (color || storage)
    ? variants.find((variant) => {
      const colorMatches = color ? normalizeVariantOption(variant?.color) === color : true;
      const storageMatches = storage ? normalizeVariantOption(variant?.storage) === storage : true;
      return colorMatches && storageMatches;
    })
    : null;

  if (exact) return exact;
  if (color) return variants.find((variant) => normalizeVariantOption(variant?.color) === color) || null;
  if (storage) return variants.find((variant) => normalizeVariantOption(variant?.storage) === storage) || null;
  return variants[0] || null;
}

function buildResolvedCartItem(product, item) {
  const productStock = Math.max(0, Math.floor(toNumber(product?.stock_quantity, 0)));
  const variant = findProductVariant(product, item);
  const hasVariants = getProductVariants(product).length > 0;
  const stockQuantity = variant ? getVariantStockQuantity(variant, productStock) : productStock;
  const quantity = Math.max(1, Math.floor(toNumber(item?.quantity, 1)));

  if (!product?.is_active) {
    throw createHttpError(`Товар "${product?.name || item?.name || item?.productId}" зараз недоступний`, 409);
  }

  if (hasVariants && !variant) {
    throw createHttpError(`Оберіть доступний варіант товару "${product.name}"`, 409);
  }

  if (variant && !isVariantOrderable(variant, productStock)) {
    throw createHttpError(`Варіант "${variant.name || product.name}" зараз немає в наявності`, 409);
  }

  if (stockQuantity < quantity) {
    throw createHttpError(`Недостатньо товару "${variant?.name || product.name}" на складі. Доступно: ${stockQuantity}`, 409);
  }

  const unitPrice = roundCurrency(Math.max(0, toNumber(variant?.price ?? product.price, 0)));
  if (unitPrice <= 0) {
    throw createHttpError(`Для товару "${product.name}" не задана коректна ціна`, 409);
  }

  const images = Array.isArray(variant?.images) ? variant.images.filter(Boolean) : [];
  const productImages = Array.isArray(product?.images) ? product.images.filter(Boolean) : [];

  return {
    productId: String(product.id),
    variantSku: variant?.sku ? String(variant.sku) : item?.variantSku || null,
    quantity,
    price: unitPrice,
    name: String(variant?.name || product.name || 'Product').trim() || 'Product',
    image: String(variant?.image || images[0] || product.image_url || productImages[0] || '').trim() || null,
    color: String(variant?.color || item?.color || '').trim() || null,
    storage: String(variant?.storage || item?.storage || '').trim() || null,
  };
}

export {
  serializeCartItems,
  normalizeVariantOption,
  getProductVariants,
  getVariantStockQuantity,
  buildResolvedCartItem,
};
