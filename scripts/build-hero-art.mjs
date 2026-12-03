/**
 * Збирає зображення для головного банера (public/images/hero-phones.webp) з офіційних фото Samsung:
 * два телефони з тінями на прозорому тлі (кладеться поверх помаранчевого градієнта).
 *
 *   node scripts/build-hero-art.mjs
 *
 * Потребує завантажених фото (node scripts/fetch-official-photos.mjs samsung).
 */
import path from 'node:path';
import sharp from 'sharp';

const SRC = path.resolve('public/uploads/products');
const OUT = path.resolve('public/images/hero-phones.webp');

const LAYERS = [
  { file: 'samsung-a37-charcoal-1.webp', width: 640, angle: -9, left: 180, top: 320 },
  { file: 'samsung-a57-lilac-1.webp', width: 760, angle: 7, left: 510, top: 210 },
];

const CANVAS = { width: 1600, height: 1300 };

async function prepare({ file, width, angle }) {
  const trimmed = await sharp(path.join(SRC, file)).trim({ threshold: 4 }).toBuffer();
  const resized = await sharp(trimmed).resize({ width }).toBuffer();
  return sharp(resized).rotate(angle, { background: { r: 0, g: 0, b: 0, alpha: 0 } }).toBuffer();
}

const composites = [];
for (const layer of LAYERS) {
  const image = await prepare(layer);
  // поле навколо, щоб розмита тінь не обрізалась по краю картинки
  const PAD = 70;
  const padded = await sharp(image).extend({ top: PAD, bottom: PAD, left: PAD, right: PAD, background: { r: 0, g: 0, b: 0, alpha: 0 } }).toBuffer();
  const shadow = await sharp(padded).linear([0, 0, 0, 0.45], [0, 0, 0, 0]).blur(22).toBuffer();
  composites.push({ input: shadow, left: layer.left - PAD, top: layer.top - PAD + 34 });
  composites.push({ input: image, left: layer.left, top: layer.top });
}

const composed = await sharp({ create: { ...CANVAS, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  .composite(composites)
  .png()
  .toBuffer();

// обрізаємо по прозорості (alpha > 8), щоб без порожніх полів
const alpha = await sharp(composed).extractChannel(3).threshold(8).toBuffer({ resolveWithObject: true });
const { info } = await sharp(alpha.data).trim({ background: '#000000', threshold: 1 }).toBuffer({ resolveWithObject: true });
await sharp(composed)
  .extract({ left: -info.trimOffsetLeft, top: -info.trimOffsetTop, width: info.width, height: info.height })
  .webp({ quality: 88 })
  .toFile(OUT);

const meta = await sharp(OUT).metadata();
console.log(`hero-phones.webp: ${meta.width}x${meta.height}`);
