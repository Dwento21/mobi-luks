import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const PRODUCT_UPLOADS_PUBLIC_DIR = '/uploads/products';
const PRODUCT_UPLOADS_ABSOLUTE_DIR = path.resolve(process.cwd(), 'public', 'uploads', 'products');

const mimeExtensions = new Map([
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
  ['image/avif', 'avif'],
]);

function slugifyFilePart(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[-\s]+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .toLowerCase() || 'product';
}

function ensureUploadsPathPrefix(value) {
  const normalized = String(value || '').trim();
  return normalized.startsWith(PRODUCT_UPLOADS_PUBLIC_DIR);
}

function isDataImage(value) {
  return String(value || '').startsWith('data:image/');
}

function parseDataImage(value) {
  const match = String(value || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) {
    throw new Error('invalid_image_payload');
  }

  const mimeType = match[1].toLowerCase();
  const extension = mimeExtensions.get(mimeType);
  if (!extension) {
    throw new Error('unsupported_image_type');
  }

  return {
    mimeType,
    extension,
    buffer: Buffer.from(match[2], 'base64'),
  };
}

export async function ensureProductUploadsDir() {
  await fs.mkdir(PRODUCT_UPLOADS_ABSOLUTE_DIR, { recursive: true });
}

async function persistDataImageToFile(dataImage, { slugHint = 'product' } = {}) {
  const parsed = parseDataImage(dataImage);
  const hash = crypto.createHash('sha1').update(parsed.buffer).digest('hex').slice(0, 20);
  const fileName = `${slugifyFilePart(slugHint)}-${hash}.${parsed.extension}`;
  const absolutePath = path.join(PRODUCT_UPLOADS_ABSOLUTE_DIR, fileName);

  await ensureProductUploadsDir();

  try {
    await fs.access(absolutePath);
  } catch {
    await fs.writeFile(absolutePath, parsed.buffer);
  }

  return `${PRODUCT_UPLOADS_PUBLIC_DIR}/${fileName}`;
}

function uniqueStrings(values = []) {
  return [...new Set(values.map((item) => String(item || '').trim()).filter(Boolean))];
}

export async function persistProductImages(imageValues = [], { slugHint = 'product' } = {}) {
  const normalizedInputs = uniqueStrings(imageValues);
  if (!normalizedInputs.length) {
    return [];
  }

  const persisted = [];

  for (const imageValue of normalizedInputs) {
    if (isDataImage(imageValue)) {
      persisted.push(await persistDataImageToFile(imageValue, { slugHint }));
      continue;
    }

    persisted.push(imageValue);
  }

  return uniqueStrings(persisted);
}

export async function migrateEmbeddedProductImagesToFiles(prisma) {
  const products = await prisma.product.findMany({
    select: {
      id: true,
      slug: true,
      name: true,
      image_url: true,
      images: true,
    },
  });

  let migratedCount = 0;

  for (const product of products) {
    const currentImages = uniqueStrings([
      product.image_url || '',
      ...(Array.isArray(product.images) ? product.images : []),
    ]);

    if (!currentImages.some(isDataImage)) {
      continue;
    }

    const persistedImages = await persistProductImages(currentImages, {
      slugHint: product.slug || product.name || `product-${product.id}`,
    });

    const nextImageUrl = persistedImages[0] || null;
    const changed =
      nextImageUrl !== (product.image_url || null) ||
      JSON.stringify(persistedImages) !== JSON.stringify(Array.isArray(product.images) ? product.images : []);

    if (!changed) {
      continue;
    }

    await prisma.product.update({
      where: { id: product.id },
      data: {
        image_url: nextImageUrl,
        images: persistedImages,
        updated_at: new Date(),
      },
    });

    migratedCount += 1;
  }

  return migratedCount;
}

export function getProductUploadsAbsoluteDir() {
  return PRODUCT_UPLOADS_ABSOLUTE_DIR;
}

export function getProductUploadsPublicDir() {
  return PRODUCT_UPLOADS_PUBLIC_DIR;
}

export function isStoredProductUpload(value) {
  return ensureUploadsPathPrefix(value);
}
