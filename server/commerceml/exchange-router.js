/**
 * Приймальня обміну 1С <-> сайт за стандартним протоколом обміну CommerceML (як для інтернет-магазинів):
 *   ?type=catalog&mode=checkauth | init | file&filename=... | import&filename=...
 *   ?type=sale   &mode=checkauth | init | query | success | file   (замовлення: поки заглушка)
 * 1С сама звертається на цю адресу за розкладом, тому відкривати порти на її боці не потрібно.
 *
 * Налаштування (.env): ONE_C_EXCHANGE_USER, ONE_C_EXCHANGE_PASSWORD, ONE_C_EXCHANGE_DIR (необов'язково).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { Router } from 'express';
import { applyOfferPrices, importCatalogStream } from './importer.js';
import { createOneCSyncService } from './odata-sync.js';

const SESSION_COOKIE = 'onec_exchange';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const FILE_LIMIT_BYTES = 100 * 1024 * 1024;

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function readCookie(req, name) {
  const header = String(req.headers.cookie || '');
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return '';
}

function text(res, status, lines) {
  res.status(status).type('text/plain; charset=utf-8').send(`${[].concat(lines).join('\n')}\n`);
}

export function createCommerceMlRouter({ prisma, logger = console }) {
  const router = Router();
  const user = String(process.env.ONE_C_EXCHANGE_USER || '').trim();
  const password = String(process.env.ONE_C_EXCHANGE_PASSWORD || '');
  const baseDir = path.resolve(process.env.ONE_C_EXCHANGE_DIR || 'storage/1c-exchange');
  const sessions = new Map();
  const sync = createOneCSyncService({ prisma, logger });

  function basicAuthOk(req) {
    const header = String(req.headers.authorization || '');
    if (!header.toLowerCase().startsWith('basic ')) return false;
    const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
    const index = decoded.indexOf(':');
    if (index < 0) return false;
    return safeEqual(decoded.slice(0, index), user) && safeEqual(decoded.slice(index + 1), password);
  }

  function sessionOk(req) {
    const token = readCookie(req, SESSION_COOKIE);
    const expires = token ? sessions.get(token) : 0;
    if (expires && expires > Date.now()) return true;
    if (token) sessions.delete(token);
    return false;
  }

  router.use((req, res, next) => {
    if (!user || !password) return text(res, 503, ['failure', 'ONE_C_EXCHANGE_USER / ONE_C_EXCHANGE_PASSWORD are not configured']);
    if (basicAuthOk(req) || sessionOk(req)) return next();
    res.setHeader('WWW-Authenticate', 'Basic realm="1C exchange", charset="UTF-8"');
    return text(res, 401, ['failure', 'Unauthorized']);
  });

  function exchangeDir(type) {
    const dir = path.join(baseDir, type === 'sale' ? 'sale' : 'catalog');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  function resolveFile(type, filename) {
    const name = path.basename(String(filename || ''));
    if (!name || !/^[\w.\-]+$/.test(name)) return null;
    return path.join(exchangeDir(type), name);
  }

  async function handle(req, res) {
    const type = String(req.query.type || '');
    const mode = String(req.query.mode || '');

    if (mode === 'checkauth') {
      const token = crypto.randomBytes(24).toString('hex');
      sessions.set(token, Date.now() + SESSION_TTL_MS);
      return text(res, 200, ['success', SESSION_COOKIE, token]);
    }

    if (type !== 'catalog' && type !== 'sale') return text(res, 400, ['failure', 'Unknown exchange type']);

    if (mode === 'init') {
      if (type === 'catalog') {
        for (const name of fs.readdirSync(exchangeDir(type))) fs.rmSync(path.join(exchangeDir(type), name), { force: true });
      }
      return text(res, 200, ['zip=no', `file_limit=${FILE_LIMIT_BYTES}`]);
    }

    if (mode === 'file') {
      const target = resolveFile(type, req.query.filename);
      if (!target) return text(res, 400, ['failure', 'Invalid filename']);
      if (/\.zip$/i.test(target)) return text(res, 400, ['failure', 'zip is not supported (init returned zip=no)']);
      await new Promise((resolve, reject) => {
        const out = fs.createWriteStream(target, { flags: 'a' });
        req.pipe(out);
        out.on('finish', resolve);
        out.on('error', reject);
        req.on('error', reject);
      });
      return text(res, 200, 'success');
    }

    if (type === 'catalog' && mode === 'import') {
      const target = resolveFile(type, req.query.filename);
      if (!target || !fs.existsSync(target)) return text(res, 400, ['failure', 'File not found']);
      const stream = fs.createReadStream(target, { encoding: 'utf8' });
      const name = path.basename(target).toLowerCase();
      let result;
      if (name.startsWith('import')) result = await importCatalogStream(prisma, stream);
      else if (name.startsWith('offers')) result = await applyOfferPrices(prisma, stream);
      else return text(res, 200, ['success', `Skipped ${name}`]);
      logger.log?.(`[1c-exchange] ${name} imported`, result);
      return text(res, 200, ['success']);
    }

    if (type === 'sale' && mode === 'query') {
      // Замовлення сайту -> 1С: буде реалізовано окремим кроком. Поки порожній документ.
      return res.status(200).type('application/xml; charset=utf-8')
        .send('<?xml version="1.0" encoding="UTF-8"?>\n<КоммерческаяИнформация ВерсияСхемы="2.08"></КоммерческаяИнформация>\n');
    }

    if (type === 'sale' && mode === 'success') return text(res, 200, 'success');

    return text(res, 400, ['failure', `Unsupported mode: ${mode}`]);
  }

  // Агент із сервера 1С передає сторінки OData: ?mode=begin&kind=catalog|stock, mode=page&sync=ID, mode=commit&sync=ID&expected=N
  router.post('/sync', express.json({ limit: '50mb' }), async (req, res) => {
    try {
      const mode = String(req.query.mode || '');
      if (mode === 'begin') return res.json({ ok: true, ...(await sync.begin(String(req.query.kind || ''))) });
      if (mode === 'page') return res.json({ ok: true, ...(await sync.addPage(req.query.sync, req.body)) });
      if (mode === 'commit') return res.json({ ok: true, ...(await sync.commit(req.query.sync, req.query.expected)) });
      return res.status(400).json({ ok: false, error: 'Unsupported mode' });
    } catch (error) {
      if (!error.status) logger.error?.('[1c-sync] error:', error);
      return res.status(error.status || 500).json({ ok: false, error: error.message || 'Internal error' });
    }
  });

  router.all('/', async (req, res) => {
    try {
      await handle(req, res);
    } catch (error) {
      logger.error?.('[1c-exchange] error:', error);
      if (!res.headersSent) text(res, 500, ['failure', error?.message || 'Internal error']);
    }
  });

  return router;
}
