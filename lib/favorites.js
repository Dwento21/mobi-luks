const FAVORITES_STORAGE_KEY = 'mobi_luks_favorites';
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

export function subscribeToFavoriteUpdates(callback) {
  if (!isBrowser()) return () => {};
  const handler = (event) => {
    callback(event?.detail?.ids || getLocalFavoriteProductIds());
  };
  window.addEventListener(FAVORITES_UPDATED_EVENT, handler);
  return () => window.removeEventListener(FAVORITES_UPDATED_EVENT, handler);
}
