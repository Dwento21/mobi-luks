const FAVORITES_STORAGE_KEY = 'mobi_luks_favorites';
const FAVORITE_VARIANTS_STORAGE_KEY = 'mobi_luks_favorite_variants';
const FAVORITES_UPDATED_EVENT = 'mobi_luks_favorites_updated';

function isBrowser() {
  return typeof window !== 'undefined';
}

function parseStoredFavorites(rawValue) {
  if (!rawValue) return [];
  try {
    const parsed = JSON.parse(rawValue);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => Number(item))
      .filter((item) => Number.isFinite(item) && item > 0)
      .map((item) => Math.floor(item));
  } catch {
    return [];
  }
}

function emitFavoritesUpdate(ids) {
  if (!isBrowser()) return;
  window.dispatchEvent(
    new CustomEvent(FAVORITES_UPDATED_EVENT, {
      detail: { ids },
    }),
  );
}

export function getLocalFavoriteProductIds() {
  if (!isBrowser()) return [];
  return parseStoredFavorites(window.localStorage.getItem(FAVORITES_STORAGE_KEY));
}

export function setLocalFavoriteProductIds(productIds) {
  if (!isBrowser()) return [];
  const unique = Array.from(new Set(parseStoredFavorites(JSON.stringify(productIds))));
  window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(unique));
  emitFavoritesUpdate(unique);
  return unique;
}

export function addLocalFavoriteProductId(productId) {
  const id = Number(productId);
  if (!Number.isFinite(id) || id <= 0) return getLocalFavoriteProductIds();
  const current = getLocalFavoriteProductIds();
  if (current.includes(id)) return current;
  return setLocalFavoriteProductIds([...current, Math.floor(id)]);
}

export function removeLocalFavoriteProductId(productId) {
  const id = Number(productId);
  if (!Number.isFinite(id) || id <= 0) return getLocalFavoriteProductIds();
  return setLocalFavoriteProductIds(getLocalFavoriteProductIds().filter((item) => item !== Math.floor(id)));
}

export function clearLocalFavorites() {
  return setLocalFavoriteProductIds([]);
}

function parseFavoriteVariants(rawValue) {
  if (!rawValue) return {};
  try {
    const parsed = JSON.parse(rawValue);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function getFavoriteVariant(productId) {
  if (!isBrowser()) return null;
  const id = Number(productId);
  if (!Number.isFinite(id) || id <= 0) return null;
  const variants = parseFavoriteVariants(window.localStorage.getItem(FAVORITE_VARIANTS_STORAGE_KEY));
  return variants[String(Math.floor(id))] || null;
}

export function setFavoriteVariant(productId, variant) {
  if (!isBrowser()) return null;
  const id = Number(productId);
  if (!Number.isFinite(id) || id <= 0) return null;

  const variants = parseFavoriteVariants(window.localStorage.getItem(FAVORITE_VARIANTS_STORAGE_KEY));
  const safeVariant = variant && typeof variant === 'object'
    ? {
        sku: variant.sku || null,
        name: variant.name || null,
        color: variant.color || null,
        storage: variant.storage || null,
        price: variant.price == null ? null : Number(variant.price),
        image: variant.image || null,
      }
    : null;

  if (safeVariant?.sku || safeVariant?.color || safeVariant?.storage) {
    variants[String(Math.floor(id))] = safeVariant;
  } else {
    delete variants[String(Math.floor(id))];
  }

  window.localStorage.setItem(FAVORITE_VARIANTS_STORAGE_KEY, JSON.stringify(variants));
  return safeVariant;
}

export function subscribeToFavoriteUpdates(callback) {
  if (!isBrowser()) return () => {};
  const handler = (event) => {
    callback(event?.detail?.ids || getLocalFavoriteProductIds());
  };
  window.addEventListener(FAVORITES_UPDATED_EVENT, handler);
  return () => window.removeEventListener(FAVORITES_UPDATED_EVENT, handler);
}
