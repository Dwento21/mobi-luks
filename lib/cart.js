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

function buildCartItemId(productId, color, storage) {
  return [String(productId), color || '-', storage || '-'].join('__');
}

function toCartItem(product, options = {}) {
  const color = options.color || null;
  const storage = options.storage || null;
  const quantity = Number(options.quantity) > 0 ? Number(options.quantity) : 1;

  return {
    id: buildCartItemId(product.id, color, storage),
    productId: product.id,
    name: product.name,
    price: Number(product.price) || 0,
    image: product.image || '',
    color,
    storage,
    quantity,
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
    const nextQuantity = Math.min(10, (Number(nextItems[existingIndex].quantity) || 0) + incomingQuantity);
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

  const boundedQuantity = Math.min(10, Math.max(1, Math.floor(nextQuantity)));
  const nextItems = getCartItems().map((item) =>
    item.id === itemId ? { ...item, quantity: boundedQuantity } : item,
  );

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
