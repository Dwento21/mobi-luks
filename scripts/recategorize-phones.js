/**
 * Розділяє категорію "Смартфони" на "Смартфони" і "Телефони" (кнопкові) для вже імпортованих товарів.
 * Нові товари розкладає синхронізація з 1С (server/commerceml/importer.js), тут та сама логіка.
 *
 *   node scripts/recategorize-phones.js            # застосувати
 *   node scripts/recategorize-phones.js --dry-run  # лише показати
 */
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { classifyPhoneCategory, isPhonesCategory, isSmartphonesCategory } from '../lib/category.js';

dotenv.config({ path: '.env.local' });
dotenv.config();

const dryRun = process.argv.includes('--dry-run');
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PG_SSL === 'true' ? { rejectUnauthorized: false } : false,
});
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

try {
  const products = await prisma.product.findMany({
    where: { bas_ref_key: { not: null } },
    select: { id: true, name: true, category: true },
  });

  const counts = { Смартфони: 0, Телефони: 0, changed: 0 };
  for (const product of products) {
    if (!isSmartphonesCategory(product.category) && !isPhonesCategory(product.category)) continue;
    const next = classifyPhoneCategory(product.name);
    counts[next] += 1;
    if (next === product.category) continue;
    counts.changed += 1;
    if (!dryRun) await prisma.product.update({ where: { id: product.id }, data: { category: next } });
  }

  console.log(dryRun ? '[dry-run]' : '', counts);
} finally {
  await prisma.$disconnect();
  await pool.end();
}
