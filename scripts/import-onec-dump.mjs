/**
 * Застосовує знімки OData (папки page-*.json, зроблені агентом з -DumpDir) через сервіс синхронізації,
 * без HTTP. Для перевірки на реальних даних і для ручного заливання.
 *   node scripts/import-onec-dump.mjs [папка=samples/onec-dump]
 */
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { createOneCSyncService } from '../server/commerceml/odata-sync.js';

dotenv.config({ path: '.env.local' });
dotenv.config();
const root = path.resolve(process.argv[2] || 'samples/onec-dump');
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.PG_SSL === 'true' ? { rejectUnauthorized: false } : false });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
const sync = createOneCSyncService({ prisma, logger: { log() {}, error: console.error } });

try {
  for (const kind of ['catalog', 'stock']) {
    const dir = path.join(root, kind);
    if (!fs.existsSync(dir)) continue;
    const started = Date.now();
    const { sync: id } = await sync.begin(kind);
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
      await sync.addPage(id, JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')));
    }
    const result = await sync.commit(id);
    console.log(`\n== ${kind} (${((Date.now() - started) / 1000).toFixed(1)} с) ==`);
    console.log(result);
  }
} finally {
  await prisma.$disconnect();
  await pool.end();
}
