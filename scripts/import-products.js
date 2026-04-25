import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import xlsx from 'xlsx';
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
  const parsed = Number(String(value ?? '').replace(',', '.').trim());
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
  const category = normalizeCategory(getByAliases(row, COLUMN_ALIASES.category));
  const price = toNumber(getByAliases(row, COLUMN_ALIASES.price), NaN);

  if (!sku) return { error: 'SKU is required' };
  if (!name) return { error: `Name is required for SKU ${sku}` };
  if (!Number.isFinite(price) || price < 0) return { error: `Price is invalid for SKU ${sku}` };

  const oldPrice = toNumber(getByAliases(row, COLUMN_ALIASES.oldPrice), null);
  const stockQuantity = Math.max(0, Math.floor(toNumber(getByAliases(row, COLUMN_ALIASES.stockQuantity), 0) || 0));

  const imageUrl = String(getByAliases(row, COLUMN_ALIASES.imageUrl) || '').trim() || null;
  const images = toStringArray(getByAliases(row, COLUMN_ALIASES.images));
  const features = toStringArray(getByAliases(row, COLUMN_ALIASES.features));
  const colors = toStringArray(getByAliases(row, COLUMN_ALIASES.colors));
  const storageOptions = toStringArray(getByAliases(row, COLUMN_ALIASES.storageOptions));
  const specs = buildSpecs(row);
  const badge = String(getByAliases(row, COLUMN_ALIASES.badge) || '').trim() || null;
  const brand = String(getByAliases(row, COLUMN_ALIASES.brand) || '').trim() || null;
  const description = String(getByAliases(row, COLUMN_ALIASES.description) || '').trim() || null;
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
      image_url: imageUrl,
      images: images.length ? images : imageUrl ? [imageUrl] : [],
      badge,
      specs,
      features,
      colors,
      storage_options: storageOptions,
    },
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

  const workbook = xlsx.readFile(absolutePath, { cellDates: false, raw: false });
  const firstSheet = workbook.SheetNames[0];
  if (!firstSheet) throw new Error('No sheets found in file');

  const rows = xlsx.utils.sheet_to_json(workbook.Sheets[firstSheet], { defval: '' });
  if (!rows.length) {
    console.log('[products:import] No rows to import.');
    return;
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

  let { created, updated, errors } = await importRows(rows, 2);

  const onlyMissingSku =
    errors.length === rows.length &&
    errors.length > 0 &&
    errors.every((error) => error.includes('SKU is required'));

  if (onlyMissingSku) {
    const rawMatrix = xlsx.utils.sheet_to_json(workbook.Sheets[firstSheet], { header: 1, defval: '' });
    const rawRows = rawMatrix
      .map((row) => String(Array.isArray(row) ? row[0] : '').trim())
      .filter(Boolean)
      .map((line) => parseCsvLine(line));
    const wooRows = normalizeWooRows(rawRows);

    if (wooRows.length) {
      console.log(`[products:import] Fallback parser enabled (Woo rows: ${wooRows.length}).`);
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
