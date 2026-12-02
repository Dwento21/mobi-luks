const COMPARE_STORAGE_KEY = 'mobi_luks_compare';
const COMPARE_UPDATED_EVENT = 'mobi_luks_compare_updated';
const MAX_COMPARE_ITEMS = 5;

function isBrowser() {
  return typeof window !== 'undefined';
}

function parseCompare(rawValue) {
  if (!rawValue) return [];

  try {
    const parsed = JSON.parse(rawValue);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function normalizeCompareKey(product) {
  const productId = Number(product?.id);
  if (!Number.isFinite(productId) || productId <= 0) return '';
  const variantSku = String(product?.variantSku || '').trim();
  return variantSku ? `${Math.floor(productId)}__${variantSku}` : String(Math.floor(productId));
}

function normalizeCompareItem(product) {
  const variantSku = String(product?.variantSku || '').trim() || null;
  const variantName = String(product?.variantName || '').trim() || null;

  return {
    id: product.id,
    compareId: normalizeCompareKey(product),
    productId: product.id,
    variantSku,
    variantName,
    name: product.name,
    productName: product.productName || product.name,
    selectedColor: product.color || product.selectedColor || null,
    selectedStorage: product.storageValue || product.selectedStorage || null,
    slug: product.slug || null,
    category: product.category || null,
    brand: product.brand || null,
    price: Number(product.price) || 0,
    oldPrice: product.oldPrice == null ? null : Number(product.oldPrice),
    image: product.image || '',
    stock: Number(product.stock) || 0,
    inStock: product.inStock !== false,
    colors: Array.isArray(product.colors) ? product.colors : [],
    storage: Array.isArray(product.storage) ? product.storage : [],
    specs: product.specs && typeof product.specs === 'object' ? product.specs : {},
  };
}

function emitCompareUpdate(items) {
  if (!isBrowser()) return;

  window.dispatchEvent(
    new CustomEvent(COMPARE_UPDATED_EVENT, {
      detail: { items },
    }),
  );
}

export function getCompareItems() {
  if (!isBrowser()) return [];
  return parseCompare(window.localStorage.getItem(COMPARE_STORAGE_KEY));
}

export function setCompareItems(items) {
  if (!isBrowser()) return [];

  const safeItems = Array.isArray(items) ? items.slice(0, MAX_COMPARE_ITEMS) : [];
  window.localStorage.setItem(COMPARE_STORAGE_KEY, JSON.stringify(safeItems));
  emitCompareUpdate(safeItems);
  return safeItems;
}

export function addToCompare(product) {
  const normalizedId = Number(product?.id);
  if (!Number.isFinite(normalizedId) || normalizedId <= 0) {
    return { ok: false, reason: 'invalid' };
  }

  const currentItems = getCompareItems();
  const compareId = normalizeCompareKey(product);
  if (currentItems.some((item) => String(item.compareId || item.id) === compareId)) {
    return { ok: true, reason: 'exists', items: currentItems };
  }

  if (currentItems.length >= MAX_COMPARE_ITEMS) {
    return { ok: false, reason: 'limit', items: currentItems };
  }

  const nextItems = [...currentItems, normalizeCompareItem(product)];
  setCompareItems(nextItems);
  return { ok: true, reason: 'added', items: nextItems };
}

export function removeFromCompare(productId) {
  const identifier = String(productId || '').trim();
  if (!identifier) return getCompareItems();

  const normalizedId = Number(identifier);
  return setCompareItems(
    getCompareItems().filter((item) => {
      if (item.compareId && String(item.compareId) === identifier) return false;
      if (Number.isFinite(normalizedId) && Number(item.id) === Math.floor(normalizedId)) return false;
      return true;
    }),
  );
}

export function clearCompare() {
  return setCompareItems([]);
}

export function getCompareCount() {
  return getCompareItems().length;
}

export function subscribeToCompareUpdates(callback) {
  if (!isBrowser()) return () => {};

  const handler = (event) => {
    callback(event?.detail?.items || getCompareItems());
  };

  window.addEventListener(COMPARE_UPDATED_EVENT, handler);
  return () => window.removeEventListener(COMPARE_UPDATED_EVENT, handler);
}
