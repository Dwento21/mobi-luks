const PROMO_STORAGE_KEY = 'mobi_luks_promo';
const PROMO_UPDATED_EVENT = 'mobi_luks_promo_updated';

function isBrowser() {
  return typeof window !== 'undefined';
}

function parsePromo(rawValue) {
  if (!rawValue) return null;

  try {
    const parsed = JSON.parse(rawValue);
    const code = String(parsed?.code || '').trim();
    const discountPercent = Number(parsed?.discountPercent);

    if (!code || !Number.isFinite(discountPercent) || discountPercent <= 0) return null;
    return { code, discountPercent };
  } catch {
    return null;
  }
}

function emitPromoUpdate(promo) {
  if (!isBrowser()) return;

  window.dispatchEvent(
    new CustomEvent(PROMO_UPDATED_EVENT, {
      detail: { promo },
    }),
  );
}

export function getAppliedPromo() {
  if (!isBrowser()) return null;
  return parsePromo(window.localStorage.getItem(PROMO_STORAGE_KEY));
}

export function setAppliedPromo(promo) {
  if (!isBrowser()) return null;

  const safePromo = parsePromo(JSON.stringify(promo));
  if (!safePromo) {
    window.localStorage.removeItem(PROMO_STORAGE_KEY);
    emitPromoUpdate(null);
    return null;
  }

  window.localStorage.setItem(PROMO_STORAGE_KEY, JSON.stringify(safePromo));
  emitPromoUpdate(safePromo);
  return safePromo;
}

export function clearAppliedPromo() {
  if (!isBrowser()) return;
  window.localStorage.removeItem(PROMO_STORAGE_KEY);
  emitPromoUpdate(null);
}

export function subscribeToPromoUpdates(callback) {
  if (!isBrowser()) return () => {};

  const handler = (event) => {
    callback(event?.detail?.promo ?? getAppliedPromo());
  };

  window.addEventListener(PROMO_UPDATED_EVENT, handler);
  return () => window.removeEventListener(PROMO_UPDATED_EVENT, handler);
}
