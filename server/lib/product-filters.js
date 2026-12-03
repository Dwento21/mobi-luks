/**
 * Розширена фільтрація, пошук і сортування товарів (чисті функції).
 */
import { toNumber } from './common.js';

function getMultiQueryValues(req, key) {
  const raw = req.query?.[key];
  if (raw == null) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  return list
    .flatMap((item) => String(item || '').split(','))
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeFilterValue(value) {
  return String(value || '')
    .trim()
    .toLowerCase();
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (value == null) return [];
  return [value];
}

function uniqueStrings(values) {
  const seen = new Set();
  const result = [];
  asArray(values)
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .forEach((value) => {
      const key = normalizeFilterValue(value);
      if (!key || seen.has(key)) return;
      seen.add(key);
      result.push(value);
    });
  return result;
}

function getSpecsValue(specs, keys) {
  for (const key of keys) {
    const value = specs?.[key];
    if (value == null) continue;
    if (typeof value === 'string' && !value.trim()) continue;
    return value;
  }
  return null;
}

function parseNumericFromText(value) {
  const text = String(value ?? '')
    .replace(',', '.')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  const match = text.match(/-?\d+(\.\d+)?/);
  if (!match) return null;
  const parsed = Number(match[0]);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseBooleanLike(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (value === 1) return true;
    if (value === 0) return false;
  }

  const normalized = normalizeFilterValue(value);
  if (!normalized) return null;
  if (['true', '1', 'yes', 'y', 'tak', 'так', 'on'].includes(normalized)) return true;
  if (['false', '0', 'no', 'n', 'ni', 'ні', 'off'].includes(normalized)) return false;
  return null;
}

function hasIntersection(candidateValues, selectedValues) {
  if (!selectedValues.length) return true;
  const candidateSet = new Set(candidateValues.map((value) => normalizeFilterValue(value)).filter(Boolean));
  return selectedValues.some((value) => candidateSet.has(normalizeFilterValue(value)));
}

function matchesBooleanFilter(value, selectedValues) {
  if (!selectedValues.length) return true;
  const selected = selectedValues
    .map((item) => parseBooleanLike(item))
    .filter((item) => item === true || item === false);
  if (!selected.length) return true;
  const normalizedValue = parseBooleanLike(value);
  if (normalizedValue == null) return false;
  return selected.includes(normalizedValue);
}

function normalizeProductForAdvancedFilters(product) {
  const specs = product?.specs && typeof product.specs === 'object' && !Array.isArray(product.specs) ? product.specs : {};

  const compatibilityRaw = getSpecsValue(specs, ['compatibility', 'compatible_with', 'phone_models']);
  const compatibilityValues = Array.isArray(compatibilityRaw)
    ? compatibilityRaw
    : String(compatibilityRaw || '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);

  const yearRaw = getSpecsValue(specs, ['year', 'release_year', 'model_year']);
  const yearValue = parseNumericFromText(yearRaw);

  return {
    model: uniqueStrings([getSpecsValue(specs, ['model'])]),
    storage: uniqueStrings([
      ...asArray(product?.storage_options),
      getSpecsValue(specs, ['storage', 'memory', 'rom', 'internal_memory']),
    ]),
    ram: uniqueStrings([getSpecsValue(specs, ['ram', 'memory_ram', 'operational_memory'])]),
    color: uniqueStrings([...asArray(product?.colors), getSpecsValue(specs, ['color', 'colour'])]),
    screen: uniqueStrings([getSpecsValue(specs, ['screen', 'display', 'display_size', 'screen_diagonal'])]),
    displayType: uniqueStrings([getSpecsValue(specs, ['display_type', 'matrix_type', 'screen_type'])]),
    resolution: uniqueStrings([getSpecsValue(specs, ['resolution', 'screen_resolution'])]),
    refreshRate: uniqueStrings([getSpecsValue(specs, ['refresh_rate', 'hz'])]),
    battery: uniqueStrings([getSpecsValue(specs, ['battery', 'battery_capacity'])]),
    camera: uniqueStrings([getSpecsValue(specs, ['camera', 'main_camera'])]),
    processor: uniqueStrings([getSpecsValue(specs, ['processor', 'cpu', 'chipset'])]),
    os: uniqueStrings([getSpecsValue(specs, ['os', 'operating_system'])]),
    year: yearValue == null ? [] : [String(Math.round(yearValue))],
    type: uniqueStrings([getSpecsValue(specs, ['type', 'product_type'])]),
    compatibility: uniqueStrings(compatibilityValues),
    power: uniqueStrings([getSpecsValue(specs, ['power', 'wattage', 'charging_power'])]),
    connection: uniqueStrings([getSpecsValue(specs, ['connection', 'connector', 'port'])]),
    fastCharging: parseBooleanLike(getSpecsValue(specs, ['fast_charging', 'quick_charge'])),
    // правило каталогу: якщо в назві немає "5G", то модель 4G
    fiveG: parseBooleanLike(getSpecsValue(specs, ['fiveg', '5g', 'network_5g'])) ?? (/\b5g\b/i.test(product?.name || '') ? true : /\b\d{1,2}\s*\/\s*\d{2,4}/.test(product?.name || '') ? false : null),
    nfc: parseBooleanLike(getSpecsValue(specs, ['nfc'])) ?? (/\bnfc\b/i.test(product?.name || '') ? true : null),
  };
}

function flattenFilterText(value, output = []) {
  if (value == null) return output;
  if (Array.isArray(value)) {
    value.forEach((item) => flattenFilterText(item, output));
    return output;
  }
  if (typeof value === 'object') {
    Object.entries(value).forEach(([key, item]) => {
      output.push(key);
      flattenFilterText(item, output);
    });
    return output;
  }
  output.push(String(value));
  return output;
}

function normalizeSearchText(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[’'"]/g, '')
    .replace(/[–—-]/g, ' ')
    .replace(/[^\p{L}\p{N}.+]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildProductSearchText(product) {
  const parts = [
    product?.name,
    product?.category,
    product?.brand,
    product?.description,
    ...asArray(product?.colors),
    ...asArray(product?.storage_options),
    ...asArray(product?.features),
    ...flattenFilterText(product?.specs),
  ];

  return normalizeSearchText(parts.filter(Boolean).join(' '));
}

function optionMatchesProductText(productText, option) {
  const normalizedOption = normalizeSearchText(option);
  if (!normalizedOption) return true;
  if (productText.includes(normalizedOption)) return true;

  const tokens = normalizedOption
    .split(' ')
    .map((token) => token.trim())
    .filter((token) => token.length > 1);

  if (!tokens.length) return false;

  const importantTokens = tokens.filter((token) => !['gb', 'гб', 'mp', 'мп', 'до', 'і', 'та', 'з', 'без'].includes(token));
  const requiredTokens = importantTokens.length ? importantTokens : tokens;
  return requiredTokens.every((token) => productText.includes(token));
}

function matchesTextOptions(product, selectedValues) {
  if (!selectedValues.length) return true;
  const productText = buildProductSearchText(product);
  return selectedValues.some((value) => optionMatchesProductText(productText, value));
}

function matchesAvailabilityFilter(product, selectedValues) {
  if (!selectedValues.length) return true;

  const stockQuantity = toNumber(product?.stock_quantity, 0);
  const productText = buildProductSearchText(product);

  return selectedValues.some((value) => {
    const normalized = normalizeFilterValue(value);
    if (normalized === 'in_stock') return stockQuantity > 0;
    if (normalized === 'out_of_stock') return stockQuantity <= 0;
    if (normalized === 'expected') return productText.includes('очікується') || productText.includes('expected');
    if (normalized === 'preorder') return productText.includes('під замовлення') || productText.includes('preorder');
    return optionMatchesProductText(productText, value);
  });
}

function buildProductOrderBy(sortValue) {
  const sort = String(sortValue || '').trim().toLowerCase();

  if (sort === 'price-asc') return [{ price: 'asc' }, { created_at: 'desc' }];
  if (sort === 'price-desc') return [{ price: 'desc' }, { created_at: 'desc' }];
  if (sort === 'popular') return [{ rating: 'desc' }, { reviews_count: 'desc' }, { created_at: 'desc' }];
  return [{ created_at: 'desc' }];
}

export {
  getMultiQueryValues,
  parseNumericFromText,
  parseBooleanLike,
  hasIntersection,
  matchesBooleanFilter,
  normalizeProductForAdvancedFilters,
  matchesTextOptions,
  matchesAvailabilityFilter,
  buildProductOrderBy,
};
