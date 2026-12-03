/**
 * Завантажує фото товарів з офіційних сайтів виробників у public/uploads/products
 * і пише маніфест data/photos/official.json (його читає scripts/link-product-photos.js).
 *
 *   node scripts/fetch-official-photos.mjs              # усі джерела
 *   node scripts/fetch-official-photos.mjs samsung      # лише Samsung (також: sigma)
 *   node scripts/fetch-official-photos.mjs --dry-run    # лише показати, що буде завантажено
 *
 * Колір фото береться з назви файлу/посилання на сторінці виробника. Ключ кольору в маніфесті — слово, яким
 * колір записано в назві товару у 1С ("black", "gray", "navy"); кілька синонімів через "|".
 * Фото кладуться у public/uploads/products (папка в git не потрапляє) — на сервер їх треба переносити окремо.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { trimMargins } from './lib/trim-margins.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const OUT_DIR = path.resolve('public/uploads/products');
const MANIFEST = path.resolve('data/photos/official.json');
const MAX_PER_COLOR = 5;

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const only = args.filter((arg) => !arg.startsWith('--'));

async function fetchText(url) {
  const res = await fetch(url, { headers: { 'user-agent': UA }, redirect: 'follow' });
  if (!res.ok) throw new Error(`${url} → ${res.status}`);
  return res.text();
}

async function download(url, baseName) {
  const res = await fetch(url, { headers: { 'user-agent': UA }, redirect: 'follow' });
  if (!res.ok) throw new Error(`${url} → ${res.status}`);
  const source = Buffer.from(await res.arrayBuffer());
  if (process.env.DEBUG_PHOTO) console.log('  raw', url.slice(-60), (await sharp(source).metadata()).width);
  if (source.length < 4000) throw new Error(`${url} → занадто малий файл (${source.length} Б)`);
  // джерела віддають і 16-МБ оригінали — стискаємо до webp ≤ 2400 px, обрізаємо поля, віддаємо ≤ 1100 px
  const resized = await sharp(source).rotate().resize(2400, 2400, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 90 }).toBuffer();
  // прибираємо порожні поля навколо телефона, щоб він займав кадр
  const trimmed = await trimMargins(resized, { quality: 90 });
  const buffer = await sharp(trimmed).resize(1100, 1100, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 86 }).toBuffer();
  const file = `${baseName}.webp`;
  await fs.writeFile(path.join(OUT_DIR, file), buffer);
  return file;
}

/* ───────────────────────── Samsung (samsung.com/ua) ───────────────────────── */

const SAMSUNG = [
  { id: 'a07', match: '^samsung\\s+a07\\s', seed: 'https://www.samsung.com/za/smartphones/galaxy-a/galaxy-a07-green-64gb-sm-a075fzgdafa/' },
  { id: 'a07s', match: '^samsung\\s+a07s\\s', seed: 'https://www.samsung.com/ua/smartphones/galaxy-a/galaxy-a07s-light-violet-128gb-sm-a077flvgsek/' },
  { id: 'a08', match: '^samsung\\s+a08\\s', seed: 'https://www.samsung.com/ua/smartphones/galaxy-a/galaxy-a08-dark-blue-128gb-sm-a085fdbgsek/' },
  { id: 'a17', match: '^samsung\\s+a17\\s', exclude: '5g', seed: 'https://www.samsung.com/ua/smartphones/galaxy-a/galaxy-a17-light-blue-256gb-sm-a175flbeeuc/' },
  { id: 'a27', match: '^samsung\\s+a27\\s', seed: 'https://www.samsung.com/ua/smartphones/galaxy-a/galaxy-a27-5g-black-256gb-sm-a276bzkceuc/' },
  { id: 'a37', match: '^samsung\\s+a37\\s', seed: 'https://www.samsung.com/ua/smartphones/galaxy-a/galaxy-a37-5g-awesome-lavender-256gb-sm-a376blvgeuc/' },
  { id: 'a57', match: '^samsung\\s+a57\\s', seed: 'https://www.samsung.com/ua/smartphones/galaxy-a/galaxy-a57-5g-awesome-navy-512gb-sm-a576bdbheuc/' },
];

/** колір зі slug сторінки Samsung → слово кольору в назві товару */
const SAMSUNG_COLORS = {
  black: 'black',
  gray: 'gray',
  grey: 'gray',
  'light-blue': 'blue',
  'dark-blue': 'blue',
  green: 'green',
  'light-violet': 'violet',
  'awesome-lavender': 'lavender',
  'awesome-graygreen': 'green',
  'awesome-charcoal': 'charcoal',
  'awesome-navy': 'navy',
  'awesome-gray': 'gray',
  'awesome-icyblue': 'iceblue',
  'awesome-lilac': 'lilac',
};

async function collectSamsung(entry) {
  const seed = new URL(entry.seed);
  const region = seed.pathname.split('/')[1];
  const family = seed.pathname.match(/galaxy-a\/(galaxy-a\d+s?(?:-5g)?)-/)[1];
  const seedHtml = await fetchText(entry.seed);
  const links = new Set([seed.pathname]);
  for (const m of seedHtml.matchAll(new RegExp(`/${region}/smartphones/galaxy-a/${family}-[a-z0-9-]+/`, 'g'))) links.add(m[0]);

  const byColor = {};
  for (const link of links) {
    const slug = link.split('/').filter(Boolean).pop();
    const color = slug.replace(`${family}-`, '').replace(/-\d+gb-.*$/, '');
    const key = SAMSUNG_COLORS[color];
    if (!key) {
      console.log(`  ! ${entry.id}: невідомий колір "${color}" (${slug})`);
      continue;
    }
    if (byColor[key]) continue;
    const html = link === seed.pathname ? seedHtml : await fetchText(`${seed.origin}${link}`);
    const thumb = html.match(/p6pim\/[a-z]+\/sm-[a-z0-9]+\/gallery\/[^"\\ ?]*thumb-\d+/);
    if (thumb) byColor[key] = [`https://images.samsung.com/is/image/samsung/${thumb[0]}?wid=2400&hei=2400&fmt=png-alpha`];
  }
  return byColor;
}

/* ───────────────────────── Sigma (sigmamobile.ua / .net) ───────────────────────── */

const SIGMA = [
  { id: 'x-style-171-mini', page: 'https://sigmamobile.ua/x-style-171-mini', match: '^sigma\\s+x-style\\s+171\\s+mini', alias: { green: 'green|black-green', orange: 'orange|black-orange', red: 'red|black-red' } },
  { id: 'x-style-242-lucky', page: 'https://sigmamobile.ua/x-style-242-lucky', match: '^sigma\\s+x-style\\s+242\\s+lucky' },
  { id: 'x-style-281-clik', page: 'https://sigmamobile.ua/x-style-281-clik', match: '^sigma\\s+x-style\\s+281\\s' },
  { id: 'x-style-31-power', page: 'https://sigmamobile.ua/x-style-31-power-type-c', match: '^sigma\\s+x-style\\s+31\\s+power', alias: { magenta: 'magenta|purple' } },
  { id: 'x-style-310-force', page: 'https://sigmamobile.ua/x-style-310-force', match: '^sigma\\s+x-style\\s+310\\s+force' },
  { id: 'x-style-323-rain', page: 'https://sigmamobile.ua/x-style-323-rain', match: '^sigma\\s+x-style\\s+323\\s+rain' },
  { id: 'x-style-34-nrg', page: 'https://sigmamobile.ua/x-style-34-nrg-type-c', match: '^sigma\\s+x-style\\s+34\\s+nrg' },
  { id: 'x-style-341-bro', page: 'https://sigmamobile.ua/x-style-341-bro', match: '^sigma\\s+x-style\\s+341\\s+bro' },
  { id: 'x-style-353-trend', page: 'https://sigmamobile.ua/x-style-353-trend', match: '^sigma\\s+x-style\\s+353\\s+trend' },
  { id: 'comfort-50-cf115', page: 'https://sigmamobile.ua/comfort-50-cf115-easy', match: '^sigma\\s+comfort\\s+50\\s+cf115' },
  { id: 'comfort-50-cf212-grace', page: 'https://sigmamobile.ua/comfort-50-grace', match: '^sigma\\s+comfort\\s+50\\s+cf212' },
  { id: 'comfort-50-cf211-optima', page: 'https://sigmamobile.net/en/catalog/comfort-50-optima-type-c/', match: '^sigma\\s+comfort\\s+50\\s+cf211', colorOf: (name) => (/_red_/.test(name) ? 'red' : /_black_/.test(name) ? 'black' : null) },
  { id: 'comfort-50-shell-duo', page: 'https://sigmamobile.net/en/catalog/comfort-50-shell-duo-type-c/', match: '^sigma\\s+comfort\\s+50\\s+shell\\s+duo', colorOf: (name) => (/black_red/.test(name) ? 'black-red' : /_black_/.test(name) ? 'black' : null) },
  { id: 'x-treme-pq57', page: 'https://sigmamobile.ua/x-treme-pq57', match: '^sigma\\s+x-treme\\s+pq57', single: true },
  { id: 'x-treme-pq58', page: 'https://sigmamobile.net/en/catalog/x-treme-pq58/', match: '^sigma\\s+x-treme\\s+pq58', single: true },
];

const SIGMA_COLOR_RE = /(black_orange|black_red|black_green|black|blue|red|gr[ae]y|green|orange|magenta|mint|purple)/;

function sigmaColorOf(entry, fileName) {
  const lower = fileName.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  if (entry.colorOf) return entry.colorOf(`_${lower}_`);
  const token = lower.match(SIGMA_COLOR_RE)?.[1];
  if (!token) return null;
  return token.replace(/_/g, '-').replace('grey', 'gray');
}

async function collectSigma(entry) {
  const html = await fetchText(entry.page);
  const found = [...html.matchAll(/https:\/\/sigmamobile\.(?:ua|net)\/(?:image\/(?:cache\/)?catalog|wp-content\/uploads)\/[^"'\\ )]+\.(?:jpg|jpeg|png|webp)/gi)].map((m) => m[0]);
  // на сторінці є оригінали (до 16 МБ) і кеш-мініатюри; беремо найбільшу кеш-версію (~800 px), а не оригінал
  const best = new Map();
  for (const raw of found.filter((u) => !/logo|favicon|banner|icon|pagespeed/i.test(u))) {
    const key = raw.replace('/image/cache/catalog/', '/image/catalog/').replace(/-\d+x\d+(\.\w+)$/, '$1');
    const size = Number(raw.match(/-(\d+)x\d+\.\w+$/)?.[1] ?? 0);
    const prev = best.get(key);
    if (!prev || size > prev.size) best.set(key, { url: raw, size });
  }
  const urls = [...best.entries()].filter(([, v]) => v.size > 0 || /sigmamobile\.net/.test(v.url)).map(([key, v]) => ({ key, url: v.url }));

  const byColor = {};
  for (const { key: sourceKey, url } of urls) {
    const name = decodeURIComponent(sourceKey.split('/').pop());
    const raw = entry.single ? 'any' : sigmaColorOf(entry, name);
    if (!raw) continue;
    const key = entry.alias?.[raw] || raw;
    const order = Number(name.match(/_(\d+)(?:_\d+)?\.\w+$/)?.[1] ?? 99);
    (byColor[key] ||= []).push({ url, order });
  }
  const result = {};
  for (const [key, list] of Object.entries(byColor)) {
    list.sort((a, b) => a.order - b.order);
    result[key] = list.slice(0, MAX_PER_COLOR).map((item) => item.url);
  }
  return result;
}

/* ───────────────────────── запуск ───────────────────────── */

const jobs = [
  ...SAMSUNG.map((entry) => ({ brand: 'samsung', entry, collect: collectSamsung, prefix: `samsung-${entry.id}` })),
  ...SIGMA.map((entry) => ({ brand: 'sigma', entry, collect: collectSigma, prefix: `sigma-${entry.id}` })),
].filter((job) => !only.length || only.includes(job.brand));

await fs.mkdir(OUT_DIR, { recursive: true });
await fs.mkdir(path.dirname(MANIFEST), { recursive: true });

let manifest = { sets: [] };
try {
  manifest = JSON.parse(await fs.readFile(MANIFEST, 'utf8'));
} catch {
  /* перший запуск */
}
const keepSets = manifest.sets.filter((set) => !jobs.some((job) => job.prefix === set.id));

const newSets = [];
let downloaded = 0;
for (const job of jobs) {
  let byColor;
  try {
    byColor = await job.collect(job.entry);
  } catch (error) {
    console.log(`✗ ${job.prefix}: ${error.message}`);
    continue;
  }
  const colors = {};
  let any = null;
  for (const [key, urls] of Object.entries(byColor)) {
    const files = [];
    for (const [index, url] of urls.entries()) {
      const base = `${job.prefix}-${key.replace(/\|.*/, '').replace(/[^a-z0-9-]+/g, '_')}-${index + 1}`;
      if (dryRun) {
        files.push(`${base}.?`);
        continue;
      }
      try {
        files.push(await download(url, base));
        downloaded += 1;
      } catch (error) {
        console.log(`  ✗ ${error.message}`);
      }
    }
    if (!files.length) continue;
    if (key === 'any') any = files;
    else colors[key] = files;
  }
  console.log(`${job.prefix}: ${any ? `${any.length} фото (без кольору)` : Object.entries(colors).map(([k, v]) => `${k}×${v.length}`).join(', ') || 'нічого'}`);
  if (any || Object.keys(colors).length) {
    newSets.push({ id: job.prefix, brand: job.brand, match: job.entry.match, ...(job.entry.exclude ? { exclude: job.entry.exclude } : {}), ...(any ? { any } : { colors }) });
  }
}

if (!dryRun) {
  await fs.writeFile(MANIFEST, `${JSON.stringify({ sets: [...keepSets, ...newSets] }, null, 2)}\n`);
  console.log(`\nЗавантажено файлів: ${downloaded}. Маніфест: ${path.relative(process.cwd(), MANIFEST)}`);
}
