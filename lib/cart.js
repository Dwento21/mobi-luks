const CART_STORAGE_KEY = 'mobi_luks_cart';
const CART_UPDATED_EVENT = 'mobi_luks_cart_updated';

function isBrowser() {
  return typeof window !== 'undefined';
}

function parseCart(rawValue) {
  if (!rawValue) return [];

  try {
    const parsed = JSON.parse(rawValue);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function buildCartItemId(productId, color, storage, variantSku) {
  return [String(productId), variantSku || '-', color || '-', storage || '-'].join('__');
}

function resolveStockLimit(item) {
  const stockQuantity = Number(item?.stockQuantity ?? item?.stock_quantity ?? item?.stock);

  if (Number.isFinite(stockQuantity) && stockQuantity > 0) {
    return Math.max(1, Math.floor(stockQuantity));
  }

  // TODO: Remove this fallback when every cart item is guaranteed to include stock_quantity from the API.
  return 10;
}

function toCartItem(product, options = {}) {
  const color = options.color || null;
  const storage = options.storage || null;
  const variantSku = options.variantSku || product.variantSku || null;
  const variantName = options.variantName || product.variantName || null;
  const quantity = Number(options.quantity) > 0 ? Number(options.quantity) : 1;
  const stockLimit = resolveStockLimit(product);

  return {
    id: buildCartItemId(product.id, color, storage, variantSku),
    productId: product.id,
    name: variantName || product.name,
    productName: product.name,
    variantSku,
    variantName,
    slug: product.slug || null,
    category: product.category || null,
    price: Number(product.price) || 0,
    image: product.image || '',
    color,
    storage,
    stockQuantity: stockLimit,
    quantity: Math.min(quantity, stockLimit),
  };
}

function emitCartUpdate(items) {
  if (!isBrowser()) return;

  window.dispatchEvent(
    new CustomEvent(CART_UPDATED_EVENT, {
      detail: { items },
    }),
  );
}

export function getCartItems() {
  if (!isBrowser()) return [];
  return parseCart(window.localStorage.getItem(CART_STORAGE_KEY));
}

export function setCartItems(items) {
  if (!isBrowser()) return [];

  const safeItems = Array.isArray(items) ? items : [];
  window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(safeItems));
  emitCartUpdate(safeItems);
  return safeItems;
}

export function addToCart(product, options = {}) {
  const currentItems = getCartItems();
  const incomingItem = toCartItem(product, options);
  const incomingQuantity = incomingItem.quantity;
  const existingIndex = currentItems.findIndex((item) => item.id === incomingItem.id);

  if (existingIndex >= 0) {
    const nextItems = [...currentItems];
    const limit = resolveStockLimit(nextItems[existingIndex]);
    const nextQuantity = Math.min(limit, (Number(nextItems[existingIndex].quantity) || 0) + incomingQuantity);
    nextItems[existingIndex] = { ...nextItems[existingIndex], quantity: nextQuantity };
    return setCartItems(nextItems);
  }

  return setCartItems([...currentItems, incomingItem]);
}

export function removeFromCart(itemId) {
  return setCartItems(getCartItems().filter((item) => item.id !== itemId));
}

export function updateCartItemQuantity(itemId, quantity) {
  const nextQuantity = Number(quantity);
  if (!Number.isFinite(nextQuantity) || nextQuantity <= 0) {
    return removeFromCart(itemId);
  }

  const nextItems = getCartItems().map((item) => {
    if (item.id !== itemId) return item;

    const boundedQuantity = Math.min(resolveStockLimit(item), Math.max(1, Math.floor(nextQuantity)));
    return { ...item, quantity: boundedQuantity };
  });

  return setCartItems(nextItems);
}

export function getCartCount() {
  return getCartItems().reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
}

export function clearCart() {
  return setCartItems([]);
}

export function subscribeToCartUpdates(callback) {
  if (!isBrowser()) return () => {};

  const handler = (event) => {
    callback(event?.detail?.items || getCartItems());
  };

  window.addEventListener(CART_UPDATED_EVENT, handler);
  return () => window.removeEventListener(CART_UPDATED_EVENT, handler);
}
