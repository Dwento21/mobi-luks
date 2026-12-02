/**
 * Імпорт файлів обміну 1С (CommerceML) у базу сайту.
 *
 *   node scripts/import-commerceml.js                       # з папки samples/1c
 *   node scripts/import-commerceml.js --dir <папка>         # з іншої папки (import.xml, offers.xml)
 *   node scripts/import-commerceml.js --dry-run             # лише розбір і підрахунок, база не змінюється
 */
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { applyOfferPrices, ensureStores, importCatalogStream } from '../server/commerceml/importer.js';

dotenv.config({ path: '.env.local' });
dotenv.config();

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const dirIndex = args.indexOf('--dir');
const dir = path.resolve(dirIndex >= 0 ? args[dirIndex + 1] : 'samples/1c');

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PG_SSL === 'true' ? { rejectUnauthorized: false } : false,
});
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

function openIfExists(name) {
  const file = path.join(dir, name);
  return fs.existsSync(file) ? fs.createReadStream(file, { encoding: 'utf8' }) : null;
}

try {
  console.log(`Папка: ${dir}${dryRun ? '  (dry-run, база не змінюється)' : ''}`);
  if (!dryRun) await ensureStores(prisma);

  const importStream = openIfExists('import.xml');
  if (importStream) {
    console.log('\n== import.xml (товари) ==');
    console.log(await importCatalogStream(prisma, importStream, { dryRun }));
  }

  const offersStream = openIfExists('offers.xml');
  if (offersStream) {
    console.log('\n== offers.xml (ціни) ==');
    console.log(await applyOfferPrices(prisma, offersStream, { dryRun }));
  }

  if (!importStream && !offersStream) console.log('Не знайдено import.xml / offers.xml');
} finally {
  await prisma.$disconnect();
  await pool.end();
}
