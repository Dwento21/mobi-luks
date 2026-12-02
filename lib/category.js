const SMARTPHONES_ALIASES = ['Смартфони', 'Смартфон', 'smartphones', 'smartphone'];
const PHONES_ALIASES = ['Телефони', 'Телефон', 'Кнопкові телефони', 'phones', 'feature phones'];
const ACCESSORIES_ALIASES = ['Аксесуари', 'Аксесуар', 'accessories', 'accessory'];

export function normalizeCategoryKey(category) {
  return String(category || '')
    .trim()
    .toLowerCase()
    .replace(/\+/g, ' ');
}

export function isSmartphonesCategory(category) {
  const normalized = normalizeCategoryKey(category);
  return normalized === 'smartphones' || normalized === 'smartphone' || normalized.includes('смартфон');
}

/** Кнопкові телефони ("Телефони") - окрема категорія від смартфонів. */
export function isPhonesCategory(category) {
  return ['телефони', 'телефон', 'кнопкові телефони', 'кнопковий телефон', 'phones', 'phone', 'feature phones'].includes(normalizeCategoryKey(category));
}

/**
 * Смартфон чи кнопковий телефон. У 1С вони в одній групі "Телефони", тому розрізняємо за назвою:
 * у смартфонів є конфігурація пам'яті "RAM/ROM" ("8/256"), у кнопкових її немає.
 */
export function classifyPhoneCategory(name) {
  return /\b\d{1,2}\s*\/\s*\d{2,4}/.test(String(name || '')) ? 'Смартфони' : 'Телефони';
}

export function isAccessoriesCategory(category) {
  const normalized = normalizeCategoryKey(category);
  return ['accessories', 'accessory'].includes(normalized) || normalized.includes('аксесуар');
}

export function getCategorySemanticType(category) {
  if (isSmartphonesCategory(category)) return 'smartphones';
  if (isPhonesCategory(category)) return 'phones';
  if (isAccessoriesCategory(category)) return 'accessories';
  return '';
}

export function resolveCategoryAlias(categories = [], type) {
  const list = categories
    .map((category) => String(category || '').trim())
    .filter(Boolean);

  const matcher = type === 'smartphones' ? isSmartphonesCategory : type === 'phones' ? isPhonesCategory : isAccessoriesCategory;
  const matched = list.filter((category) => matcher(category));
  if (!matched.length) return '';

  const preferred = matched.find((category) => /[А-Яа-яІіЇїЄєҐґ]/.test(category));
  return preferred || matched[0];
}

export function getCanonicalCategoryLabel(category) {
  const type = getCategorySemanticType(category);

  if (type === 'smartphones') return SMARTPHONES_ALIASES[0];
  if (type === 'phones') return PHONES_ALIASES[0];
  if (type === 'accessories') return ACCESSORIES_ALIASES[0];

  return String(category || '').trim();
}

export function getCategoryAliasCandidates(category) {
  const normalized = String(category || '').trim();
  const type = getCategorySemanticType(normalized);

  if (type === 'smartphones') {
    return [...new Set([normalized, ...SMARTPHONES_ALIASES].map((item) => String(item || '').trim()).filter(Boolean))];
  }

  if (type === 'phones') {
    return [...new Set([normalized, ...PHONES_ALIASES].map((item) => String(item || '').trim()).filter(Boolean))];
  }

  if (type === 'accessories') {
    return [...new Set([normalized, ...ACCESSORIES_ALIASES].map((item) => String(item || '').trim()).filter(Boolean))];
  }

  return normalized ? [normalized] : [];
}

export function normalizeCategoryCollection(categories = []) {
  const seen = new Set();
  const result = [];

  categories
    .map((category) => getCanonicalCategoryLabel(category))
    .map((category) => String(category || '').trim())
    .filter(Boolean)
    .filter((category) => !/^\d+$/.test(category))
    .forEach((category) => {
      const key = normalizeCategoryKey(category);
      if (!key || seen.has(key)) return;
      seen.add(key);
      result.push(category);
    });

  return result;
}

const CATEGORY_PATH_SLUGS = { smartphones: 'smartphones', phones: 'phones', accessories: 'accessories' };

/** Адреса категорії: для відомих типів латиницею (/shop/smartphones), для решти - назва як є. */
export function buildCategoryShopPath(category) {
  const normalized = getCanonicalCategoryLabel(category);
  if (!normalized || normalized === 'all') return '/shop';
  const slug = CATEGORY_PATH_SLUGS[getCategorySemanticType(normalized)];
  return `/shop/${encodeURIComponent(slug || normalized)}`;
}
