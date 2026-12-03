/**
 * Привʼязує фото з public/uploads/products до активних товарів 1С (image_url + images).
 * Фото лежать у файлах, а у БД поки порожньо. Звірка — за моделлю й кольором із назви товару,
 * лише там, де файли точно відповідають моделі (інакше товар лишається без фото, а не з чужим).
 *
 *   node scripts/link-product-photos.js            # застосувати
 *   node scripts/link-product-photos.js --dry-run  # лише показати
 *
 * Нові фото: додайте файли в public/uploads/products і новий запис у PHOTO_SETS нижче.
 */
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';

dotenv.config({ path: '.env.local' });
dotenv.config();

const dryRun = process.argv.includes('--dry-run');
const UPLOADS_DIR = path.resolve(process.cwd(), 'public', 'uploads', 'products');
const PUBLIC_PREFIX = '/uploads/products/';

/**
 * match   — регулярний вираз для назви товару;
 * exclude — назви, які НЕ підходять (інша модифікація: 5G, Pro, c-версія);
 * colors  — файли за кольором (перший файл — головне фото), ключ — слово кольору з назви;
 * any     — файли для будь-якого кольору (групові знімки моделі).
 * Перший файл — головний (для картки каталогу), далі — галерея.
 */
const PHOTO_SETS = [
  {
    match: /samsung\s+a36\s+5g/i,
    colors: {
      lavender: ['001-galaxy-a36-5g-awesomelavender-front.jpg', '004-galaxy-a36-5g-awesomelavender-front-l30.jpg', '003-galaxy-a36-5g-awesomelavender-back.jpg', '007-galaxy-a36-5g-awesomelavender-back-r30.jpg'],
      black: ['012-galaxy-a36-5g-awesomeblack-back.jpg'],
      white: ['021-galaxy-a36-5g-awesomewhite-back.jpg'],
      lime: ['030-galaxy-a36-5g-awesomelime-back.jpg'],
    },
  },
  {
    match: /samsung\s+a06\s/i,
    any: ['samsung-galaxy-a06-11.jpg', 'samsung-galaxy-a06-12.jpg'],
  },
  {
    match: /samsung\s+a16\s/i,
    exclude: /5g/i,
    any: ['samsung-galaxy-a16-lte-1.jpg', 'samsung-galaxy-a16-lte-11.jpg'],
  },
  {
    match: /redmi\s+15\s/i,
    exclude: /15c|5g/i,
    colors: {
      black: ['redmi_15_black.webp', 'redmi_15-black-front_r3-wallpaper_result_1.webp', 'redmi_15-black-frontleft45_r2-wallpaper_result_1.webp', 'redmi_15-black-frontright45_r1-wallpaper_result_1.webp', 'redmi_15-black-back_r6_result_1.webp'],
      purple: ['redmi_15-purple-back_r5_result_1.webp'],
    },
  },
  {
    match: /redmi\s+note\s+14\s+5g/i,
    exclude: /pro/i,
    colors: {
      black: ['Xiaomi_Redmi_Note_14_5G_Black.webp', 'Xiaomi_Redmi_Note_14_5G-black-front-wallpaper_result_1.webp', 'Xiaomi_Redmi_Note_14_5G-black-frontleft45-wallpaper_result_1.webp', 'Xiaomi_Redmi_Note_14_5G-black-frontright45-wallpaper_result_1.webp', 'Xiaomi_Redmi_Note_14_5G-black-back_result_1.webp'],
      green: ['Xiaomi_Redmi_Note_14_5G-green-back_result_1.webp'],
      purple: ['Xiaomi_Redmi_Note_14_5G-purple-back_result_1.webp'],
    },
  },
  {
    match: /redmi\s+note\s+14\s+pro\s/i,
    exclude: /5g|\+|plus/i,
    colors: {
      black: ['Xiaomi_Redmi_Note_14_Pro_black.webp', 'Xiaomi_Redmi_Note_14_Pro_black_front_wallpaper_result.webp', 'Xiaomi_Redmi_Note_14_Pro_black_front_45_l_wallpaper_result.webp', 'Xiaomi_Redmi_Note_14_Pro_black_front_45_r_wallpaper_result.webp', 'Xiaomi_Redmi_Note_14_Pro_black_back_result.webp'],
      blue: ['Xiaomi_Redmi_Note_14_Pro_blue_back_result.webp'],
      purple: ['Xiaomi_Redmi_Note_14_Pro_purple_back_result.webp'],
    },
  },
  {
    // Redmi Note 15 без "5G" у назві — це 4G (правило магазину); файли note_15_* названі так само без 5g
    match: /redmi\s+note\s+15\s/i,
    exclude: /pro|5g/i,
    colors: {
      black: ['note_15_black.webp', 'note_15_black_front_wallpaper_result.webp', 'note_15_black_frontleft_wallpaper_result.webp', 'note_15_black_frontright_wallpaper_result.webp', 'note_15_black_back_result.webp'],
      blue: ['note_15_blue_back_result.webp'],
      purple: ['note_15_purple_back_result.webp'],
    },
  },
  {
    match: /redmi\s+note\s+15\s+pro\s/i,
    exclude: /5g|\+|plus/i,
    colors: {
      black: ['Note 15 pro_black_result.webp', 'Note 15 pro_black_front_wallpaper_result.webp', 'Note 15 pro_black_front_45_l_wallpaper_result.webp', 'Note 15 pro_black_front_45_r_wallpaper_result.webp', 'Note 15 pro_black_back_result.webp'],
      blue: ['Note 15 pro_blue_back_result.webp'],
    },
  },
  {
    match: /redmi\s+a7\s+pro/i,
    colors: {
      black: ['REDMI_A7_Pro_black.webp', 'REDMI_A7_Pro_black_front_wallpaper_result.webp', 'REDMI_A7_Pro_black_front_45_l_wallpaper_result.webp', 'REDMI_A7_Pro_black_front_45_r_wallpaper_result.webp', 'REDMI_A7_Pro_black_back_result.webp'],
      blue: ['REDMI_A7_Pro_blue_back_result.webp'],
      green: ['REDMI_A7_Pro_green_back_result.webp'],
    },
  },
];

// Набори з маніфестів (їх пише scripts/fetch-official-photos.mjs): data/photos/*.json
function loadManifestSets() {
  const dir = path.resolve(process.cwd(), 'data', 'photos');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((file) => file.endsWith('.json'))
    .flatMap((file) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')).sets || [])
    .map((set) => ({
      match: new RegExp(set.match, 'i'),
      exclude: set.exclude ? new RegExp(set.exclude, 'i') : null,
      any: set.any,
      // ключ кольору може мати синоніми через "|": "green|black-green"
      colors: set.colors && Object.fromEntries(Object.entries(set.colors).flatMap(([key, files]) => key.split('|').map((alias) => [alias, files]))),
    }));
}

const ALL_SETS = [...PHOTO_SETS, ...loadManifestSets()];

const COLOR_WORDS = ['black', 'blue', 'purple', 'green', 'white', 'lime', 'lavender', 'gold', 'silver', 'grey', 'gray', 'pink', 'navy', 'charcoal', 'lilac', 'iceblue', 'orange', 'red', 'magenta', 'mint', 'violet', 'yellow'];

/** Колір з назви: "black-orange" лишається складеним, "grey" = "gray", інакше — перше слово кольору в тексті. */
function colorOf(name) {
  const text = String(name).toLowerCase();
  const combo = text.match(/\bblack\s*-\s*(orange|red|green|blue)\b/);
  if (combo) return `black-${combo[1]}`;
  let best = '';
  let bestIndex = Infinity;
  for (const word of COLOR_WORDS) {
    const index = text.search(new RegExp(String.raw`\b${word}\b`));
    if (index !== -1 && index < bestIndex) {
      best = word;
      bestIndex = index;
    }
  }
  return best === 'grey' ? 'gray' : best;
}

function photosFor(product) {
  const set = ALL_SETS.find((candidate) => candidate.match.test(product.name) && !(candidate.exclude && candidate.exclude.test(product.name)));
  if (!set) return null;
  const files = set.any || (set.colors && set.colors[colorOf(product.name)]) || null;
  if (!files) return null;
  const existing = files.filter((file) => fs.existsSync(path.join(UPLOADS_DIR, file)));
  return existing.length ? existing.map((file) => PUBLIC_PREFIX + encodeURIComponent(file)) : null;
}

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PG_SSL === 'true' ? { rejectUnauthorized: false } : false,
});
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

try {
  const products = await prisma.product.findMany({
    where: { is_active: true },
    select: { id: true, name: true, image_url: true, images: true },
    orderBy: { id: 'asc' },
  });

  let linked = 0;
  let skipped = 0;
  const withoutPhoto = [];
  for (const product of products) {
    const photos = photosFor(product);
    if (!photos) {
      if (!product.image_url) withoutPhoto.push(product.name.replace(/\s+/g, ' '));
      continue;
    }
    if (product.image_url === photos[0] && product.images.join('|') === photos.join('|')) {
      skipped += 1;
      continue;
    }
    linked += 1;
    console.log(`${dryRun ? '[dry-run] ' : ''}${product.name.replace(/\s+/g, ' ')} → ${photos.length} фото (${decodeURIComponent(photos[0].replace(PUBLIC_PREFIX, ''))})`);
    if (!dryRun) await prisma.product.update({ where: { id: product.id }, data: { image_url: photos[0], images: photos } });
  }

  console.log(`\nПривʼязано: ${linked}, без змін: ${skipped}, без фото: ${withoutPhoto.length} з ${products.length}`);
} finally {
  await prisma.$disconnect();
  await pool.end();
}
