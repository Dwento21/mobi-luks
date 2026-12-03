/**
 * Обрізає порожні поля в усіх фото з маніфестів data/photos/*.json (та їх файлах у public/uploads/products).
 *   node scripts/trim-photo-margins.mjs [--dry-run]
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { trimMargins } from './lib/trim-margins.mjs';

const DIR = path.resolve('public/uploads/products');
const dryRun = process.argv.includes('--dry-run');

const manifestDir = path.resolve('data/photos');
const files = new Set();
for (const name of (await fs.readdir(manifestDir)).filter((f) => f.endsWith('.json'))) {
  const { sets = [] } = JSON.parse(await fs.readFile(path.join(manifestDir, name), 'utf8'));
  for (const set of sets) {
    for (const file of set.any || []) files.add(file);
    for (const list of Object.values(set.colors || {})) for (const file of list) files.add(file);
  }
}

let changed = 0;
for (const file of files) {
  const full = path.join(DIR, file);
  try {
    const source = await fs.readFile(full); // з буфера: sharp на Windows інакше блокує файл і запис падає
    const before = await sharp(source).metadata();
    const buffer = await trimMargins(source);
    const after = await sharp(buffer).metadata();
    if (after.width * after.height >= before.width * before.height * 0.97) continue;
    changed += 1;
    console.log(`${file}: ${before.width}x${before.height} → ${after.width}x${after.height}`);
    if (!dryRun) await fs.writeFile(full, buffer);
  } catch (error) {
    console.log(`${file}: пропущено (${error.message})`);
  }
}
console.log(`\nОбрізано: ${changed} з ${files.size}${dryRun ? ' (dry-run)' : ''}`);
