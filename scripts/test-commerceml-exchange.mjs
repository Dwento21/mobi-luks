/**
 * Смоук-тест приймальні обміну 1С: проганяє протокол (checkauth/init/file/import) на зразках samples/1c.
 * Запуск: node scripts/test-commerceml-exchange.mjs  (пише у локальну БД; логін/пароль тестові)
 */
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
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
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
const app = express();
app.use(express.json({ limit: '25mb' })); app.use(express.urlencoded({ extended: false }));
app.use('/api/1c/exchange', createCommerceMlRouter({ prisma }));
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}/api/1c/exchange`;
const auth = 'Basic ' + Buffer.from('test_1c:test-pass-123').toString('base64');
const call = async (qs, opts = {}) => { const r = await fetch(`${base}?${qs}`, { ...opts, headers: { Authorization: auth, ...(opts.headers||{}) } }); return [r.status, (await r.text()).trim().replace(/\n/g, ' | ')]; };
console.log('без авторизації     ', (await fetch(`${base}?type=catalog&mode=checkauth`)).status);
console.log('невірний пароль     ', (await fetch(`${base}?type=catalog&mode=checkauth`, { headers: { Authorization: 'Basic ' + Buffer.from('test_1c:bad').toString('base64') } })).status);
console.log('checkauth           ', await call('type=catalog&mode=checkauth'));
console.log('init                ', await call('type=catalog&mode=init'));
for (const f of ['import.xml', 'offers.xml']) {
  const body = fs.readFileSync('samples/1c/' + f);
  console.log('file ' + f.padEnd(12), await call(`type=catalog&mode=file&filename=${f}`, { method: 'POST', body, headers: { 'Content-Type': 'application/octet-stream' } }));
}
console.log('import import.xml   ', await call('type=catalog&mode=import&filename=import.xml'));
console.log('import offers.xml   ', await call('type=catalog&mode=import&filename=offers.xml'));
console.log('sale query          ', (await call('type=sale&mode=query'))[0]);
console.log('path traversal      ', await call('type=catalog&mode=file&filename=..%2F..%2Fx.xml', { method: 'POST', body: 'x' }));
const r = await pool.query("select count(*) n, sum(stock_quantity) units from products where bas_ref_key is not null");
console.log('БД після обміну     ', r.rows[0]);
server.close(); await prisma.$disconnect(); await pool.end();
