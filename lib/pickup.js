// Магазин самовивозу, який покупець обрав на сторінці товару ("Забрати тут"); підхоплюється на оформленні.
const KEY = 'mobi.pickupStore';

export function getPreferredPickupStore() {
  try {
    return window.localStorage.getItem(KEY) || '';
  } catch {
    return '';
  }
}

export function setPreferredPickupStore(storeId) {
  try {
    if (storeId) window.localStorage.setItem(KEY, storeId);
    else window.localStorage.removeItem(KEY);
  } catch {
    // сховище недоступне (приватний режим) - не критично
  }
}
