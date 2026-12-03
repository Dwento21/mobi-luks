import sharp from 'sharp';

/**
 * Обрізає порожні поля навколо телефона (прозорі або майже білі) і лишає невеликий відступ.
 * Без цього телефон на офіційному фото займає лише чверть кадру і в картці виглядає крихітним.
 * @param {Buffer|string} input  webp/png/jpg
 * @returns {Promise<Buffer>} webp
 */
export async function trimMargins(input, { margin = 0.04, quality = 84 } = {}) {
  const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const visible = data[i + 3] > 12 && !(data[i] > 244 && data[i + 1] > 244 && data[i + 2] > 244);
      if (!visible) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return sharp(input).webp({ quality }).toBuffer();

  const pad = Math.round(Math.max(maxX - minX, maxY - minY) * margin);
  const left = Math.max(0, minX - pad);
  const top = Math.max(0, minY - pad);
  const right = Math.min(width - 1, maxX + pad);
  const bottom = Math.min(height - 1, maxY + pad);
  return sharp(input)
    .extract({ left, top, width: right - left + 1, height: bottom - top + 1 })
    .webp({ quality })
    .toBuffer();
}
