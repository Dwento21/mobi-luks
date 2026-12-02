/** Власна заглушка для товарів без фото (public/images/no-photo.svg) — без залежності від зовнішніх сервісів. */
export const NO_PHOTO_URL = '/images/no-photo.svg';

/** true, якщо src — справжнє фото товару, а не заглушка (власна чи стара з placehold.co). */
export function hasProductPhoto(src) {
  const value = String(src || '');
  return Boolean(value) && !value.includes('placehold.co') && !value.includes('no-photo.svg');
}
