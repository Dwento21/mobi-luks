/**
 * Записує характеристики та описи товарів з data/specs/*.json у базу.
 *
 *   node scripts/apply-specs.js                 # усі файли data/specs/*.json
 *   node scripts/apply-specs.js samsung         # один файл
 *   node scripts/apply-specs.js --dry-run       # лише показати, що буде змінено
 *   node scripts/apply-specs.js --force-description   # перезаписати й існуючі описи
 *
 * Формат файлу: { "brand": "Samsung", "models": [ { "match": "A57 5G", "source": "<url>", "specs": {...}, "description": "..." } ] }
 * Модель зіставляється з товаром за початком назви: "<brand> <match> ..." (регістр і подвійні пробіли не важливі).
 * RAM, пам'ять і колір беруться з самої назви товару ("8/256 black"), решта специфікації з файлу.
 */
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';

dotenv.config({ path: '.env.local' });
dotenv.config();

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const forceDescription = args.includes('--force-description');
const only = args.filter((arg) => !arg.startsWith('--'));
const dir = path.resolve('data/specs');

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PG_SSL === 'true' ? { rejectUnauthorized: false } : false,
});
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

const normalize = (value) => String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();

/** "Samsung  A57 5G 12/512 awesome gray" -> { ram: "12 ГБ", storage: "512 ГБ", color: "awesome gray" } */
function parseVariant(name) {
  // одиниця пам'яті ("g", "gb", "гб") лише якщо вона не початок слова ("Green")
  const match = String(name).match(/(\d{1,2})\s*\/\s*(\d{2,4})\s*(?:gb|гб|g(?![a-z]))?\s*(.*)$/i);
  if (!match) {
    // кнопкові телефони без "RAM/ROM": беремо лише колір ("Nokia 150 2023 black", "black-orange")
    const colorOnly = String(name).match(/\b(?:black|graphite|blue|gr[ae]y|red|green|teal|orange|purple|violet|pink|white|gold|silver|yellow|mint|khaki|lilac|peach|cyan)(?:-(?:black|blue|red|green|orange|gr[ae]y))?\b/i);
    return colorOnly ? { color: colorOnly[0] } : {};
  }
  const storageNumber = Number(match[2]);
  return {
    // у назвах Doogee/Oukitel "36/256" = реальна + віртуальна RAM, тому значення понад 24 ГБ не беремо з назви
    ram: Number(match[1]) <= 24 ? `${match[1]} ГБ` : undefined,
    storage: storageNumber >= 1024 ? `${storageNumber / 1024} ТБ` : `${storageNumber} ГБ`,
    color: match[3]
      .replace(/\+\s*мзп|\+\s*блок\s*\d+\s*w|\bwith charger\b|\bcolor\b/gi, '') // комплектація, не колір
      .replace(/\b(nfc|5g)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim(),
    // у 1С NFC позначено в назві варіанта ("8/256 black NFC"); якщо не позначено, не стверджуємо ні так, ні ні
    nfc: /\bnfc\b/i.test(name),
  };
}

try {
  const files = fs.readdirSync(dir).filter((file) => file.endsWith('.json') && (!only.length || only.includes(file.replace('.json', ''))));
  if (!files.length) console.log('Немає файлів у data/specs');

  const stats = { files: files.length, modelsMatched: 0, modelsWithoutProducts: [], productsUpdated: 0 };

  for (const file of files) {
    const data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    const products = await prisma.product.findMany({
      where: { bas_ref_key: { not: null }, brand: { equals: data.brand, mode: 'insensitive' } },
      select: { id: true, name: true, specs: true, description: true, colors: true, storage_options: true },
    });

    for (const model of data.models) {
      const prefix = `${normalize(data.brand)} ${normalize(model.match)} `;
      // "exclude": регулярний вираз; товари з такою назвою пропускаємо (напр. "A16" не має чіпати "A16 5G")
      const excluded = model.exclude ? new RegExp(model.exclude, 'i') : null;
      // "include": регулярний вираз; беремо лише товари, у назві яких він є (напр. лише рік "2023")
      const included = model.include ? new RegExp(model.include, 'i') : null;
      const matched = products.filter(
        (product) =>
          `${normalize(product.name)} `.startsWith(prefix) &&
          !(excluded && excluded.test(product.name)) &&
          !(included && !included.test(product.name)),
      );
      if (!matched.length) {
        stats.modelsWithoutProducts.push(`${data.brand} ${model.match}`);
        continue;
      }
      stats.modelsMatched += 1;

      for (const product of matched) {
        const variant = parseVariant(product.name);
        const current = product.specs && typeof product.specs === 'object' ? product.specs : {};
        const nextSpecs = {
          ...current,
          ...model.specs,
          ...(variant.ram ? { ram: variant.ram } : {}),
          ...(variant.storage ? { storage: variant.storage } : {}),
          ...(variant.nfc ? { nfc: 'Так' } : {}),
        };
        const data2 = { specs: nextSpecs };
        if (variant.color) data2.colors = [variant.color];
        if (variant.storage) data2.storage_options = [variant.storage];
        if (model.description && (forceDescription || !String(product.description || '').trim())) data2.description = model.description;

        console.log(`${dryRun ? '[dry-run] ' : ''}${product.name}  ->  ${Object.keys(model.specs).length} хар., ${variant.ram || '?'}/${variant.storage || '?'}, ${variant.color || '-'}`);
        if (!dryRun) await prisma.product.update({ where: { id: product.id }, data: { ...data2, updated_at: new Date() } });
        stats.productsUpdated += 1;
      }
    }
  }

  console.log('\nПідсумок:', stats);
} finally {
  await prisma.$disconnect();
  await pool.end();
}
