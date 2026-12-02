const SMARTPHONES_ALIASES = ['Смартфони', 'Смартфон', 'smartphones', 'smartphone'];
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

export function isAccessoriesCategory(category) {
  const normalized = normalizeCategoryKey(category);
  return ['accessories', 'accessory'].includes(normalized) || normalized.includes('аксесуар');
}

export function getCategorySemanticType(category) {
  if (isSmartphonesCategory(category)) return 'smartphones';
  if (isAccessoriesCategory(category)) return 'accessories';
  return '';
}

export function resolveCategoryAlias(categories = [], type) {
  const list = categories
    .map((category) => String(category || '').trim())
    .filter(Boolean);

  const matcher = type === 'smartphones' ? isSmartphonesCategory : isAccessoriesCategory;
  const matched = list.filter((category) => matcher(category));
  if (!matched.length) return '';

  const preferred = matched.find((category) => /[А-Яа-яІіЇїЄєҐґ]/.test(category));
  return preferred || matched[0];
}

export function getCanonicalCategoryLabel(category) {
  const type = getCategorySemanticType(category);

  if (type === 'smartphones') return SMARTPHONES_ALIASES[0];
  if (type === 'accessories') return ACCESSORIES_ALIASES[0];

  return String(category || '').trim();
}

export function getCategoryAliasCandidates(category) {
  const normalized = String(category || '').trim();
  const type = getCategorySemanticType(normalized);

  if (type === 'smartphones') {
    return [...new Set([normalized, ...SMARTPHONES_ALIASES].map((item) => String(item || '').trim()).filter(Boolean))];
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

export function buildCategoryShopPath(category) {
  const normalized = getCanonicalCategoryLabel(category);
  if (!normalized || normalized === 'all') return '/shop';
  return `/shop/${encodeURIComponent(normalized)}`;
}
