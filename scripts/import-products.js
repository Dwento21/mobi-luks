import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import xlsx from 'xlsx';
import { parse as parseCsv } from 'csv-parse/sync';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';

dotenv.config({ path: '.env.local' });
dotenv.config();

const { Pool } = pg;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PG_SSL === 'true' ? { rejectUnauthorized: false } : false,
});
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

const COLUMN_ALIASES = {
  sku: ['sku', 'артикул', 'код товару'],
  name: ['name', 'назва', 'title'],
  description: ['description', 'опис'],
  category: ['category', 'категорія'],
  brand: ['brand', 'бренд'],
  price: ['price', 'ціна', 'price_uah'],
  oldPrice: ['old_price', 'oldprice', 'стара ціна'],
  stockQuantity: ['stock_quantity', 'stock', 'кількість', 'залишок'],
  isActive: ['is_active', 'active', 'активний'],
  rating: ['rating', 'рейтинг'],
  reviewsCount: ['reviews_count', 'reviews', 'відгуки'],
  imageUrl: ['image_url', 'image', 'фото', 'imageurl'],
  images: ['images', 'галерея'],
  badge: ['badge', 'бейдж'],
  features: ['features', 'фічі', 'особливості'],
  colors: ['colors', 'кольори'],
  storageOptions: ['storage_options', 'storage', "пам'ять", 'обсяг памʼяті'],
  specs: ['specs', 'характеристики', 'json_specs'],
  model: ['model', 'модель'],
  ram: ['ram', 'озп'],
  processor: ['processor', 'процесор', 'cpu', 'chipset'],
  screen: ['screen', 'діагональ', 'display_size'],
  displayType: ['display_type', 'тип матриці', 'matrix_type'],
  resolution: ['resolution', 'роздільна здатність'],
  refreshRate: ['refresh_rate', 'частота оновлення', 'hz'],
  camera: ['camera', 'камера'],
  battery: ['battery', 'батарея', 'акумулятор'],
  fastCharging: ['fast_charging', 'швидка зарядка'],
  nfc: ['nfc'],
  fiveG: ['fiveg', '5g'],
  os: ['os', 'операційна система'],
  year: ['year', 'рік випуску'],
  compatibility: ['compatibility', 'сумісність'],
  type: ['type', 'тип товару'],
  power: ['power', 'потужність'],
  connection: ['connection', 'тип підключення', 'connector'],
};

function normalizeKey(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[_\-\s]+/g, ' ')
    .replace(/[’']/g, "'");
}

function getByAliases(row, aliases) {
  const entries = Object.entries(row || {});
  const normalizedMap = new Map(entries.map(([key, value]) => [normalizeKey(key), value]));
  for (const alias of aliases) {
    const val = normalizedMap.get(normalizeKey(alias));
    if (val != null && String(val).trim() !== '') return val;
  }
  return null;
}

function toBoolean(value, fallback = true) {
  if (typeof value === 'boolean') return value;
  const text = String(value ?? '').trim().toLowerCase();
  if (!text) return fallback;
  if (['1', 'true', 'yes', 'так', 'y'].includes(text)) return true;
  if (['0', 'false', 'no', 'ні', 'n'].includes(text)) return false;
  return fallback;
}

function toNumber(value, fallback = null) {
  const text = String(value ?? '').replace(',', '.').trim();
  if (!text) return fallback;

  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function toStringArray(value) {
  if (Array.isArray(value)) return value.map((v) => String(v || '').trim()).filter(Boolean);
  const text = String(value || '').trim();
  if (!text) return [];
  return text
    .split(/[,\n;|]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function safeJsonParse(value) {
  if (!value) return null;
  if (typeof value === 'object' && !Array.isArray(value)) return value;
  const text = String(value).trim();
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function normalizeCategory(value) {
  const rawCategory = String(value || '').trim();
  const normalizedCategory = rawCategory.toLowerCase();
  if (!normalizedCategory) return 'Інші товари';
  if (normalizedCategory.includes('smartphone') || normalizedCategory.includes('смартф') || normalizedCategory.includes('телефон')) return 'Смартфони';
  if (normalizedCategory.includes('accessor') || normalizedCategory.includes('аксес')) return 'Аксесуари';
  if (normalizedCategory.includes('headphone') || normalizedCategory.includes('навуш')) return 'Навушники';
  return rawCategory;

  const category = String(value || '').trim().toLowerCase();
  if (['smartphones', 'смартфони', 'телефони'].includes(category)) return 'smartphones';
  if (['accessories', 'аксесуари', 'аксессуары'].includes(category)) return 'accessories';
  return category || 'other';
}

function slugify(input) {
  return String(input || '')
    .toLowerCase()
    .trim()
    .replace(/['"`]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 180);
}

function parseCsvLine(line) {
  const rawLine = String(line || '').trim();
  const normalizedLine = rawLine.startsWith('"') && rawLine.endsWith('"') ? rawLine.slice(1, -1) : rawLine;
  const values = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < normalizedLine.length; i += 1) {
    const ch = normalizedLine[i];
    if (ch === '"') {
      if (inQuotes && normalizedLine[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (ch === ',' && !inQuotes) {
      values.push(current.trim());
      current = '';
      continue;
    }

    current += ch;
  }

  values.push(current.trim());
  return values;
}

function inferCategoryFromName(name) {
  const value = String(name || '').toLowerCase();
  const accessoryHints = ['charger', 'case', 'earbuds', 'headphones', 'cable', 'adapter', 'power bank'];
  return accessoryHints.some((hint) => value.includes(hint)) ? 'accessories' : 'smartphones';
}

function uniq(items) {
  return Array.from(new Set(items.filter(Boolean)));
}

function cleanProductName(name) {
  return String(name || '')
    .replace(/\s*\([^)]*\)\s*$/, '')
    .trim();
}

function normalizeWooRows(rawRows) {
  const variationRows = rawRows.filter((row) => row.some((cell) => String(cell || '').toLowerCase() === 'variation'));
  if (!variationRows.length) return [];

  const groups = new Map();

  for (const row of variationRows) {
    const typeIndex = row.findIndex((cell) => String(cell || '').toLowerCase() === 'variation');
    const slug = String(row[typeIndex - 1] || '').trim();
    const name = row.slice(0, Math.max(typeIndex - 1, 1)).join(', ').trim();
    const storage = row.map((v) => String(v || '').trim()).find((v) => /^\d+\s*gb$/i.test(v)) || '';
    const color = row.map((v) => String(v || '').trim()).find((v) => /(black|blue|white|peach|green|silver|gold|gray)/i.test(v)) || '';
    const parentSku = String(row[row.length - 3] || '').trim();
    const price = String(row[row.length - 2] || '').trim();
    const imageUrl = String(row[row.length - 1] || '').trim();
    const brand = name.split(' ')[0] || 'Unknown';
    const groupKey = parentSku || slugify(cleanProductName(name));
    const variantPrice = toNumber(price, null);

    if (!groups.has(groupKey)) {
      groups.set(groupKey, {
        groupKey,
        name: cleanProductName(name) || name,
        brand,
        category: inferCategoryFromName(name),
        variants: [],
      });
    }

    groups.get(groupKey).variants.push({
      sku: slug || null,
      name,
      color: color || null,
      storage: storage || null,
      price: variantPrice,
      image: imageUrl || null,
    });
  }

  return Array.from(groups.values()).map((group) => {
    const variants = group.variants.filter((v) => Number.isFinite(v.price));
    const basePrice = variants.length ? Math.min(...variants.map((v) => v.price)) : 0;
    const colors = uniq(variants.map((v) => v.color));
    const storageOptions = uniq(variants.map((v) => v.storage));
    const images = uniq(variants.map((v) => v.image));

    return {
      sku: group.groupKey,
      name: group.name,
      category: group.category,
      brand: group.brand,
      price: basePrice,
      image_url: images[0] || '',
      images: images.join('|'),
      colors: colors.join('|'),
      storage_options: storageOptions.join('|'),
      specs: {
        model: group.groupKey,
        variants,
      },
    };
  });
}

function getRowType(row) {
  return String(row?.Type || row?.type || '').trim().toLowerCase();
}

function getWooColor(row) {
  const name = String(row?.Name || '').trim();
  const match = name.match(/\((.*?),\s*[^,]+\)$/);
  return match ? match[1].trim() : String(row?.['Attribute 2 value(s)'] || '').trim();
}

function getWooStorage(row) {
  const name = String(row?.Name || '').trim();
  const match = name.match(/\([^,]+,\s*(.*?)\)$/);
  return match ? match[1].trim() : String(row?.['Attribute 1 value(s)'] || '').trim();
}

function getWooImages(row) {
  return toStringArray(row?.Images || row?.images);
}

function normalizeColorSearchText(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-zа-яіїєґ0-9]+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getColorSearchTokens(color) {
  const token = normalizeColorSearchText(color);
  const tokens = new Set([token]);

  if (token.includes('gray') || token.includes('grey') || token.includes('сір')) {
    tokens.add('gray');
    tokens.add('grey');
    tokens.add('silver');
  }
  if (token.includes('white') || token.includes('біл')) tokens.add('white');
  if (token.includes('black') || token.includes('чор')) tokens.add('black');
  if (token.includes('mint') || token.includes('мят')) tokens.add('mint');
  if (token.includes('blue') || token.includes('син')) tokens.add('blue');
  if (token.includes('green') || token.includes('зелен')) tokens.add('green');
  if (token.includes('purple') || token.includes('violet') || token.includes('фіолет')) {
    tokens.add('purple');
    tokens.add('violet');
  }
  if (token.includes('gold') || token.includes('золот')) tokens.add('gold');
  if (token.includes('red') || token.includes('черв')) tokens.add('red');
  if (token.includes('pink') || token.includes('рож')) tokens.add('pink');

  return Array.from(tokens).filter(Boolean);
}

function filterImagesByColor(images, color) {
  const tokens = getColorSearchTokens(color);
  if (!tokens.length) return images;

  const matched = images.filter((image) => {
    const normalizedImage = normalizeColorSearchText(image);
    return tokens.some((token) => normalizedImage.includes(token));
  });

  return matched;
}

function getImageModelSlug(image) {
  const filename = path.basename(String(image || ''), path.extname(String(image || '')));
  return slugify(filename);
}

function getModelSlugCandidates(name, sku) {
  return Array.from(new Set([
    slugify(cleanProductName(name)),
    slugify(sku),
  ].filter(Boolean)));
}

function imageMatchesModel(image, modelSlug) {
  if (!modelSlug) return false;

  const imageSlug = getImageModelSlug(image);
  if (!imageSlug.includes(modelSlug)) return false;

  const afterModel = imageSlug.slice(imageSlug.indexOf(modelSlug) + modelSlug.length);
  const disallowedSuffixes = ['-ultra', '-pro', '-plus', '-lite', '-civi', '-fold', '-flip', '-t'];
  return !disallowedSuffixes.some((suffix) => afterModel.startsWith(suffix));
}

function filterImagesByModel(images, name, sku) {
  const candidates = getModelSlugCandidates(name, sku);
  if (!candidates.length) return [];

  return images.filter((image) => candidates.some((candidate) => imageMatchesModel(image, candidate)));
}

function getWooPrice(row) {
  return toNumber(row?.['Regular price'] ?? row?.price, null);
}

function getWooStock(row) {
  return toNumber(row?.Stock ?? row?.stock ?? row?.stock_quantity ?? row?.['Stock quantity'], null);
}

function getWooInStock(row, stockQuantity = null) {
  const raw = String(row?.['In stock?'] ?? row?.in_stock ?? row?.is_active ?? '').trim().toLowerCase();
  if (['0', 'no', 'false', 'ні', 'немає', 'outofstock', 'out of stock'].includes(raw)) return false;
  if (['1', 'yes', 'true', 'так', 'instock', 'in stock'].includes(raw)) return true;
  return stockQuantity == null ? true : Number(stockQuantity) > 0;
}

function buildSpecsFromWooVariable(row) {
  const specs = {};
  for (let index = 3; index <= 8; index += 1) {
    const name = String(row?.[`Attribute ${index} name`] || '').trim();
    const value = String(row?.[`Attribute ${index} value(s)`] || '').trim();
    if (!name || !value) continue;
    specs[name] = value;
  }
  return specs;
}

function normalizeWooObjectRows(inputRows) {
  const rows = Array.isArray(inputRows) ? inputRows : [];
  const variableRows = rows.filter((row) => getRowType(row) === 'variable' && String(row?.SKU || '').trim());
  const variationRows = rows.filter((row) => getRowType(row) === 'variation' && String(row?.Parent || '').trim());
  if (!variableRows.length || !variationRows.length) return null;

  const variationsByParent = new Map();
  variationRows.forEach((row) => {
    const parentSku = String(row.Parent || '').trim();
    if (!variationsByParent.has(parentSku)) variationsByParent.set(parentSku, []);
    variationsByParent.get(parentSku).push(row);
  });

  return variableRows.map((variable) => {
    const sku = String(variable.SKU || '').trim();
    const variableName = String(variable.Name || '').trim();
    const variations = variationsByParent.get(sku) || [];
    const baseImages = filterImagesByModel(getWooImages(variable), variableName, sku);
    const variantData = variations.map((variation) => {
      const images = filterImagesByModel(getWooImages(variation), variableName, sku);
      const color = getWooColor(variation) || null;
      const colorImages = filterImagesByColor(images, color);
      const stockQuantity = getWooStock(variation);
      const safeStockQuantity = stockQuantity == null ? 5 : Math.max(0, Math.floor(stockQuantity));
      return {
        sku: String(variation.SKU || '').trim() || null,
        name: String(variation.Name || '').trim(),
        color,
        storage: getWooStorage(variation) || null,
        price: getWooPrice(variation),
        stockQuantity: safeStockQuantity,
        inStock: getWooInStock(variation, safeStockQuantity),
        image: colorImages[0] || null,
        images: colorImages,
      };
    });

    const variantPrices = variantData.map((variant) => variant.price).filter((price) => Number.isFinite(price));
    const variantImages = variantData.flatMap((variant) => variant.images || []);
    const allImages = Array.from(new Set([...baseImages, ...variantImages].filter(Boolean)));
    const colors = Array.from(new Set(variantData.map((variant) => variant.color).filter(Boolean)));
    const storageOptions = Array.from(new Set(variantData.map((variant) => variant.storage).filter(Boolean)));
    const basePrice = getWooPrice(variable);

    return {
      SKU: sku,
      Name: String(variable.Name || '').trim(),
      Categories: variable.Categories || variable.category || 'Смартфони',
      Brand: variable.Brand || variable.brand || '',
      Description: variable.Description || variable.description || '',
      'Short description': variable['Short description'] || '',
      'Regular price': Number.isFinite(basePrice) ? basePrice : variantPrices.length ? Math.min(...variantPrices) : 0,
      Images: allImages.join(', '),
      colors: colors.join('|'),
      storage_options: storageOptions.join('|'),
      stock_quantity: Math.max(0, variantData.reduce((sum, variant) => sum + (Number(variant.stockQuantity) || 0), 0)),
      specs: {
        ...buildSpecsFromWooVariable(variable),
        variants: variantData,
      },
    };
  });
}

function buildSpecs(row) {
  const parsedSpecs = safeJsonParse(getByAliases(row, COLUMN_ALIASES.specs));
  const base = parsedSpecs ? { ...parsedSpecs } : {};

  const map = [
    ['model', COLUMN_ALIASES.model],
    ['ram', COLUMN_ALIASES.ram],
    ['processor', COLUMN_ALIASES.processor],
    ['screen', COLUMN_ALIASES.screen],
    ['display_type', COLUMN_ALIASES.displayType],
    ['resolution', COLUMN_ALIASES.resolution],
    ['refresh_rate', COLUMN_ALIASES.refreshRate],
    ['camera', COLUMN_ALIASES.camera],
    ['battery', COLUMN_ALIASES.battery],
    ['fast_charging', COLUMN_ALIASES.fastCharging],
    ['nfc', COLUMN_ALIASES.nfc],
    ['fiveg', COLUMN_ALIASES.fiveG],
    ['os', COLUMN_ALIASES.os],
    ['year', COLUMN_ALIASES.year],
    ['compatibility', COLUMN_ALIASES.compatibility],
    ['type', COLUMN_ALIASES.type],
    ['power', COLUMN_ALIASES.power],
    ['connection', COLUMN_ALIASES.connection],
  ];

  for (const [specKey, aliases] of map) {
    const value = getByAliases(row, aliases);
    if (value == null || String(value).trim() === '') continue;
    base[specKey] = value;
  }

  return base;
}

function mapRowToProduct(row) {
  const sku = String(getByAliases(row, COLUMN_ALIASES.sku) || '').trim();
  const name = String(getByAliases(row, COLUMN_ALIASES.name) || '').trim();
  const category = normalizeCategory(getByAliases(row, COLUMN_ALIASES.category) || row.Categories);
  const price = toNumber(getByAliases(row, COLUMN_ALIASES.price) || row['Regular price'], NaN);

  if (!sku) return { error: 'SKU is required' };
  if (!name) return { error: `Name is required for SKU ${sku}` };
  if (!Number.isFinite(price) || price < 0) return { error: `Price is invalid for SKU ${sku}` };

  const oldPrice = toNumber(getByAliases(row, COLUMN_ALIASES.oldPrice), null);
  const stockQuantity = Math.max(0, Math.floor(toNumber(getByAliases(row, COLUMN_ALIASES.stockQuantity), 0) || 0));

  const imageUrl = String(getByAliases(row, COLUMN_ALIASES.imageUrl) || '').trim() || null;
  const images = toStringArray(getByAliases(row, COLUMN_ALIASES.images));
  const allImages = Array.from(new Set([imageUrl, ...images].filter(Boolean)));
  const features = toStringArray(getByAliases(row, COLUMN_ALIASES.features));
  const colors = toStringArray(getByAliases(row, COLUMN_ALIASES.colors));
  const storageOptions = toStringArray(getByAliases(row, COLUMN_ALIASES.storageOptions));
  const specs = buildSpecs(row);
  const badge = String(getByAliases(row, COLUMN_ALIASES.badge) || '').trim() || null;
  const brand = String(getByAliases(row, COLUMN_ALIASES.brand) || '').trim() || null;
  const description = String(getByAliases(row, COLUMN_ALIASES.description) || row.Description || row['Short description'] || '').trim() || null;
  const rating = toNumber(getByAliases(row, COLUMN_ALIASES.rating), 0) || 0;
  const reviewsCount = Math.max(0, Math.floor(toNumber(getByAliases(row, COLUMN_ALIASES.reviewsCount), 0) || 0));
  const isActive = toBoolean(getByAliases(row, COLUMN_ALIASES.isActive), true);

  const slugSource = `${name}-${sku}`;
  const slug = slugify(slugSource) || slugify(name) || slugify(sku);

  return {
    data: {
      sku,
      slug,
      name,
      description,
      category,
      brand,
      price,
      old_price: oldPrice,
      stock_quantity: stockQuantity,
      is_active: isActive,
      rating,
      reviews_count: reviewsCount,
      image_url: allImages[0] || null,
      images: allImages,
      badge,
      specs,
      features,
      colors,
      storage_options: storageOptions,
    },
  };
}

function loadSourceFile(absolutePath) {
  const extension = path.extname(absolutePath).toLowerCase();

  if (extension === '.csv') {
    const rawCsv = fs.readFileSync(absolutePath, 'utf8');
    const rawMatrix = parseCsv(rawCsv, {
      bom: true,
      skip_empty_lines: true,
      relax_column_count: true,
    });

    if (!rawMatrix.length) {
      return { rows: [], rawMatrix: [] };
    }

    const headers = rawMatrix[0].map((value) => String(value || '').trim());
    const rows = rawMatrix.slice(1).map((row) =>
      Object.fromEntries(headers.map((header, index) => [header, row[index] ?? ''])),
    );

    return { rows, rawMatrix };
  }

  // Читання через буфер (SheetJS 0.20 ESM без set_fs не вміє читати файли напряму)
  const workbook = xlsx.read(fs.readFileSync(absolutePath), { type: 'buffer', cellDates: false, raw: false });
  const firstSheet = workbook.SheetNames[0];
  if (!firstSheet) throw new Error('No sheets found in file');

  return {
    rows: xlsx.utils.sheet_to_json(workbook.Sheets[firstSheet], { defval: '' }),
    rawMatrix: xlsx.utils.sheet_to_json(workbook.Sheets[firstSheet], { header: 1, defval: '' }),
  };
}

async function main() {
  const sourcePath = process.argv[2];
  if (!sourcePath) {
    throw new Error('Usage: npm run products:import -- <path-to-file.xlsx|csv>');
  }

  const absolutePath = path.resolve(process.cwd(), sourcePath);
  if (!fs.existsSync(absolutePath)) {
    throw new Error(`File not found: ${absolutePath}`);
  }

  const { rows, rawMatrix } = loadSourceFile(absolutePath);
  if (!rows.length) {
    console.log('[products:import] No rows to import.');
    return;
  }

  const structuredWooRows = normalizeWooObjectRows(rows);
  const sourceRows = structuredWooRows || rows;
  if (structuredWooRows) {
    console.log(`[products:import] WooCommerce variable parser enabled. Products: ${structuredWooRows.length}, variations folded into specs.variants.`);
  }

  async function importRows(inputRows, rowOffset = 2) {
    const errors = [];
    let created = 0;
    let updated = 0;

    for (let index = 0; index < inputRows.length; index += 1) {
      const row = inputRows[index];
      const rowNumber = index + rowOffset;
      const mapped = mapRowToProduct(row);

      if (mapped.error) {
        errors.push(`Row ${rowNumber}: ${mapped.error}`);
        continue;
      }

      try {
        const sku = mapped.data.sku;
        const existing = await prisma.product.findUnique({
          where: { sku },
          select: { id: true },
        });

        await prisma.product.upsert({
          where: { sku },
          update: mapped.data,
          create: mapped.data,
        });

        if (existing) updated += 1;
        else created += 1;
      } catch (error) {
        errors.push(`Row ${rowNumber}: ${error?.message || 'Failed to upsert product'}`);
      }
    }

    return { created, updated, errors };
  }

  let { created, updated, errors } = await importRows(sourceRows, 2);

  const onlyMissingSku =
    !structuredWooRows &&
    errors.length === rows.length &&
    errors.length > 0 &&
    errors.every((error) => error.includes('SKU is required'));

  if (onlyMissingSku) {
    const rawRows = rawMatrix
      .filter((row) => Array.isArray(row) && row.some((cell) => String(cell || '').trim()));
    const wooRows = normalizeWooRows(rawRows);

    if (wooRows.length) {
      console.log(`[products:import] WooCommerce variation parser enabled (rows: ${wooRows.length}).`);
      ({ created, updated, errors } = await importRows(wooRows, 1));
    }
  }

  console.log(`[products:import] Done. Created: ${created}, Updated: ${updated}, Errors: ${errors.length}`);
  if (errors.length) {
    console.log('[products:import] Validation/Import errors:');
    errors.forEach((error) => console.log(`- ${error}`));
  }
}

main()
  .catch((error) => {
    console.error('[products:import] Failed:', error?.message || error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
