/**
 * Тест синхронізації 1С -> сайт через сторінки OData (як їх надсилає агент).
 * Використовує реальні Ref_Key товарів з локальної БД і реальні GUID складів; пише у локальну БД.
 *   node scripts/test-onec-sync.mjs
 */
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';

dotenv.config({ path: '.env.local' });
process.env.ONE_C_EXCHANGE_USER = 'test_1c';
process.env.ONE_C_EXCHANGE_PASSWORD = 'test-pass-123';
process.env.ONE_C_EXCHANGE_DIR = path.join(os.tmpdir(), 'onec-exchange-test');
const { createCommerceMlRouter } = await import('../server/commerceml/exchange-router.js');
const { ONEC_WAREHOUSE_TO_STORE } = await import('../server/config/stores.js');

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
const app = express();
app.use(express.json({ limit: '25mb' }));
app.use('/api/1c/exchange', createCommerceMlRouter({ prisma, logger: { log() {}, error: console.error } }));
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}/api/1c/exchange/sync`;
const auth = 'Basic ' + Buffer.from('test_1c:test-pass-123').toString('base64');
const post = async (qs, body) => {
  const r = await fetch(`${base}?${qs}`, { method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  return [r.status, await r.json()];
};

const wh = Object.fromEntries(Object.entries(ONEC_WAREHOUSE_TO_STORE).map(([guid, store]) => [store, guid]));
const [a36] = await prisma.product.findMany({ where: { bas_ref_key: { not: null }, name: { contains: 'A36 5G 8/256 black' } }, take: 1 });
const [a07] = await prisma.product.findMany({ where: { bas_ref_key: { not: null }, name: { contains: 'A07 4/128 black' } }, take: 1 });
const ZERO = '00000000-0000-0000-0000-000000000000';
const row = (product, warehouse, characteristic, qty) => ({ 'СтруктурнаяЕдиница': warehouse, 'Номенклатура_Key': product.bas_ref_key, 'Характеристика_Key': characteristic, 'КоличествоBalance': qty });
const pages = [
  { value: [
    row(a36, wh['oven-technics'], '11111111-0000-0000-0000-000000000001', 1),   // IMEI на Технікс
    row(a36, wh['mobi-luks-1'], '11111111-0000-0000-0000-000000000002', 1),     // IMEI на Мобі-Люкс 1
    row(a36, wh['mobi-luks-1'], '11111111-0000-0000-0000-000000000003', 1),
    row(a07, wh['mobi-luks-2'], ZERO, 3),                                       // без характеристики
  ] },
  { value: [
    row(a36, wh['mobi-luks-1'], '11111111-0000-0000-0000-000000000003', 1),     // той самий IMEI на іншій сторінці (інша партія) -> підсумовується
    row(a07, '3f2a25c1-4151-11e8-8100-c025e91ea216', ZERO, 9),                  // Львів - ігнорується
    row(a07, wh['mobi-luks-2'], '11111111-0000-0000-0000-000000000009', 0),     // нульовий залишок - ігнорується
  ] },
];

console.log('без авторизації:', (await fetch(`${base}?mode=begin&kind=stock`, { method: 'POST' })).status);
console.log('невідомий kind :', (await post('mode=begin&kind=zzz'))[0]);
const [, begun] = await post('mode=begin&kind=stock');
for (const page of pages) await post(`mode=page&sync=${begun.sync}`, page);
console.log('commit (невірна кількість):', (await post(`mode=commit&sync=${begun.sync}&expected=999`))[0], '- нічого не застосовано');

const [, begun2] = await post('mode=begin&kind=stock');
for (const page of pages) await post(`mode=page&sync=${begun2.sync}`, page);
const [status, committed] = await post(`mode=commit&sync=${begun2.sync}&expected=7`);
console.log('commit:', status, JSON.stringify(committed));

const q = async (sql, params = []) => (await pool.query(sql, params)).rows;
console.log('\nA36 black по магазинах:', await q(`select store_id, stock_quantity from store_inventories where product_id=$1 and stock_quantity>0 order by 1`, [String(a36.id)]));
console.log('A07 4/128 black       :', await q(`select store_id, stock_quantity from store_inventories where product_id=$1 and stock_quantity>0 order by 1`, [String(a07.id)]));
console.log('товари:', await q(`select name, stock_quantity, is_active, price from products where id = any($1::bigint[]) order by name`, [[String(a36.id), String(a07.id)]]));
console.log('усього в наявності (товари з 1С):', (await q(`select count(*) filter (where is_active) active, coalesce(sum(stock_quantity),0) units from products where bas_ref_key is not null`))[0]);

server.close(); await prisma.$disconnect(); await pool.end();
