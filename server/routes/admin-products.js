/**
 * Адмінка: керування товарами та зображеннями.
 */
import { publicErrorMessage } from '../lib/common.js';
import express from 'express';
import { getCategoryAliasCandidates } from '../../lib/category.js';
import { persistProductImages } from '../product-image-storage.js';
import {
  toNumber,
  parseProductId,
  slugifyName,
  sanitizeArray,
  uniqueStringArray,
  parseSpecs,
  jsonSafe,
} from '../lib/common.js';
import { requireCsrf } from '../lib/security.js';
import { requireAdmin } from '../lib/auth-guards.js';

function mapVariantImagesToPersistedFiles(specs, sourceImages, persistedImages) {
  if (!specs || typeof specs !== 'object' || !Array.isArray(specs.variants)) return specs;

  const imageMap = new Map();
  sourceImages.forEach((source, index) => {
    if (source && persistedImages[index]) imageMap.set(source, persistedImages[index]);
  });

  if (!imageMap.size) return specs;

  return {
    ...specs,
    variants: specs.variants.map((variant) => {
      if (!variant || typeof variant !== 'object') return variant;
      const nextImages = Array.isArray(variant.images)
        ? uniqueStringArray(variant.images.map((image) => imageMap.get(image) || image))
        : [];
      const nextImage = imageMap.get(variant.image) || variant.image || nextImages[0] || null;

      return {
        ...variant,
        image: nextImage,
        images: uniqueStringArray([nextImage, ...nextImages]),
      };
    }),
  };
}

export function createAdminProductsRouter({ prisma, requireAuth }) {
  const router = express.Router();

  async function resolveUniqueProductSlug(name, tx = prisma) {
    const base = slugifyName(name) || `product-${Date.now()}`;
    for (let i = 0; i < 100; i += 1) {
      const candidate = i === 0 ? base : `${base}-${i + 1}`;
      const existing = await tx.product.findUnique({
        where: { slug: candidate },
        select: { id: true },
      });
      if (!existing) return candidate;
    }
    return `${base}-${Date.now()}`;
  }

  router.get('/api/admin/products', requireAuth, requireAdmin, async (req, res) => {
    try {
      const search = String(req.query.search || '').trim();
      const category = String(req.query.category || '').trim();
      const priceFrom = toNumber(req.query.priceFrom, NaN);
      const priceTo = toNumber(req.query.priceTo, NaN);
      const stockStatuses = []
        .concat(req.query.stockStatus || [])
        .map((value) => String(value || '').trim().toLowerCase())
        .filter(Boolean);
      const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
      const pageSize = Math.min(100, Math.max(1, Math.floor(Number(req.query.pageSize) || 20)));
      const where = {};

      if (search) {
        where.OR = [
          { name: { contains: search, mode: 'insensitive' } },
          { brand: { contains: search, mode: 'insensitive' } },
          { category: { contains: search, mode: 'insensitive' } },
        ];
      }

      if (category && category !== 'all') {
        const categoryAliases = getCategoryAliasCandidates(category);
        if (categoryAliases.length === 1) {
          where.category = {
            equals: categoryAliases[0],
            mode: 'insensitive',
          };
        } else if (categoryAliases.length > 1) {
          where.AND = [
            ...(where.AND || []),
            {
              OR: categoryAliases.map((categoryAlias) => ({
                category: {
                  equals: categoryAlias,
                  mode: 'insensitive',
                },
              })),
            },
          ];
        }
      }

      if (Number.isFinite(priceFrom) || Number.isFinite(priceTo)) {
        where.price = {};
        if (Number.isFinite(priceFrom)) where.price.gte = priceFrom;
        if (Number.isFinite(priceTo)) where.price.lte = priceTo;
      }

      if (stockStatuses.length > 0 && stockStatuses.length < 3) {
        const stockConditions = [];

        if (stockStatuses.includes('in_stock')) {
          stockConditions.push({
            is_active: true,
            stock_quantity: { gt: 10 },
          });
        }

        if (stockStatuses.includes('low_stock')) {
          stockConditions.push({
            is_active: true,
            stock_quantity: { gt: 0, lte: 10 },
          });
        }

        if (stockStatuses.includes('out_of_stock')) {
          stockConditions.push({
            OR: [
              { stock_quantity: { lte: 0 } },
              { is_active: false },
            ],
          });
        }

        if (stockConditions.length > 0) {
          where.AND = [...(where.AND || []), { OR: stockConditions }];
        }
      }

      const [total, products] = await Promise.all([
        prisma.product.count({ where }),
        prisma.product.findMany({
          where,
          orderBy: { created_at: 'desc' },
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
      ]);

      return res.json(jsonSafe({
        products,
        pagination: {
          total,
          page,
          pageSize,
          totalPages: Math.max(1, Math.ceil(total / pageSize)),
        },
      }));
    } catch (error) {
      console.error('[server] admin products error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to fetch admin products') });
    }
  });

  router.post('/api/admin/product-description-images', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const imageBase64 = String(req.body?.imageBase64 || '').trim();
      const slugHint = String(req.body?.slugHint || 'description').trim() || 'description';

      if (!imageBase64.startsWith('data:image/')) {
        return res.status(400).json({ error: 'Valid image is required' });
      }

      const images = await persistProductImages([imageBase64], { slugHint: `${slugHint}-description` });
      const imageUrl = images[0] || '';

      if (!imageUrl) {
        return res.status(400).json({ error: 'Image was not saved' });
      }

      return res.status(201).json(jsonSafe({ imageUrl }));
    } catch (error) {
      console.error('[server] upload description image error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to upload description image') });
    }
  });

  router.post('/api/admin/products', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const name = String(req.body?.name || '').trim();
      const description = String(req.body?.description || '').trim();
      const category = String(req.body?.category || 'other').trim() || 'other';
      const brand = String(req.body?.brand || '').trim();
      const price = toNumber(req.body?.price, NaN);
      const oldPriceRaw = req.body?.oldPrice;
      const oldPrice = oldPriceRaw === '' || oldPriceRaw == null ? null : toNumber(oldPriceRaw, NaN);
      const stockQuantity = Math.max(0, Math.floor(toNumber(req.body?.stockQuantity, 0)));
      const isActive = req.body?.isActive !== false;
      const imageUrlInput = String(req.body?.imageUrl || '').trim();
      const imageBase64 = String(req.body?.imageBase64 || '').trim();
      const imagesInput = sanitizeArray(req.body?.images);
      const imageBase64s = sanitizeArray(req.body?.imageBase64s).filter((image) => image.startsWith('data:image/'));
      const features = sanitizeArray(req.body?.features);
      const colors = sanitizeArray(req.body?.colors);
      const storageOptions = sanitizeArray(req.body?.storageOptions);
      const specs = parseSpecs(req.body?.specs);
      const badge = String(req.body?.badge || '').trim() || null;

      if (!name) return res.status(400).json({ error: 'Product name is required' });
      if (!Number.isFinite(price) || price < 0) return res.status(400).json({ error: 'Valid product price is required' });
      if (oldPrice != null && (!Number.isFinite(oldPrice) || oldPrice < 0)) {
        return res.status(400).json({ error: 'Old price is invalid' });
      }

      const incomingImages = uniqueStringArray([
        ...imagesInput,
        ...imageBase64s,
        imageBase64.startsWith('data:image/') ? imageBase64 : '',
        imageUrlInput,
      ]);
      const slug = await resolveUniqueProductSlug(name);
      const images = await persistProductImages(incomingImages, { slugHint: slug || name });
      const specsWithPersistedVariantImages = mapVariantImagesToPersistedFiles(specs, incomingImages, images);
      const imageUrl = images[0] || null;

      const product = await prisma.product.create({
        data: {
          slug,
          name,
          description: description || null,
          category,
          brand: brand || null,
          price,
          old_price: oldPrice,
          stock_quantity: stockQuantity,
          is_active: isActive,
          image_url: imageUrl,
          images,
          badge,
          specs: specsWithPersistedVariantImages,
          features,
          colors,
          storage_options: storageOptions,
        },
      });

      return res.status(201).json(jsonSafe({ product }));
    } catch (error) {
      console.error('[server] create admin product error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to create product') });
    }
  });

  router.patch('/api/admin/products/:productId', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const productId = parseProductId(req.params.productId);
      if (!productId) return res.status(400).json({ error: 'Valid product id is required' });

      const existing = await prisma.product.findUnique({
        where: { id: productId },
        select: { id: true, slug: true, name: true, image_url: true, images: true },
      });
      if (!existing) return res.status(404).json({ error: 'Product not found' });

      const name = String(req.body?.name || '').trim();
      const description = String(req.body?.description || '').trim();
      const category = String(req.body?.category || 'other').trim() || 'other';
      const brand = String(req.body?.brand || '').trim();
      const price = toNumber(req.body?.price, NaN);
      const oldPriceRaw = req.body?.oldPrice;
      const oldPrice = oldPriceRaw === '' || oldPriceRaw == null ? null : toNumber(oldPriceRaw, NaN);
      const stockQuantity = Math.max(0, Math.floor(toNumber(req.body?.stockQuantity, 0)));
      const isActive = req.body?.isActive !== false;
      const imageUrlInput = String(req.body?.imageUrl || '').trim();
      const imageBase64 = String(req.body?.imageBase64 || '').trim();
      const imagesInput = sanitizeArray(req.body?.images);
      const imageBase64s = sanitizeArray(req.body?.imageBase64s).filter((image) => image.startsWith('data:image/'));
      const features = sanitizeArray(req.body?.features);
      const colors = sanitizeArray(req.body?.colors);
      const storageOptions = sanitizeArray(req.body?.storageOptions);
      const specs = parseSpecs(req.body?.specs);
      const badge = String(req.body?.badge || '').trim() || null;

      if (!name) return res.status(400).json({ error: 'Product name is required' });
      if (!Number.isFinite(price) || price < 0) return res.status(400).json({ error: 'Valid product price is required' });
      if (oldPrice != null && (!Number.isFinite(oldPrice) || oldPrice < 0)) {
        return res.status(400).json({ error: 'Old price is invalid' });
      }

      const nextImages = uniqueStringArray([
        ...imagesInput,
        ...imageBase64s,
        imageBase64.startsWith('data:image/') ? imageBase64 : '',
        imageUrlInput,
      ]);
      const nextSlug = name === existing.name ? existing.slug : await resolveUniqueProductSlug(name);
      const sourceImages = nextImages.length ? nextImages : uniqueStringArray([existing.image_url || '', ...(existing.images || [])]);
      const images = await persistProductImages(sourceImages, { slugHint: nextSlug || name });
      const specsWithPersistedVariantImages = mapVariantImagesToPersistedFiles(specs, sourceImages, images);
      const imageUrl = images[0] || null;

      const product = await prisma.product.update({
        where: { id: productId },
        data: {
          slug: nextSlug,
          name,
          description: description || null,
          category,
          brand: brand || null,
          price,
          old_price: oldPrice,
          stock_quantity: stockQuantity,
          is_active: isActive,
          image_url: imageUrl,
          images,
          badge,
          specs: specsWithPersistedVariantImages,
          features,
          colors,
          storage_options: storageOptions,
          updated_at: new Date(),
        },
      });

      return res.json(jsonSafe({ product }));
    } catch (error) {
      console.error('[server] update admin product error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to update product') });
    }
  });

  router.delete('/api/admin/products/:productId', requireAuth, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const productId = parseProductId(req.params.productId);
      if (!productId) return res.status(400).json({ error: 'Valid product id is required' });

      const existing = await prisma.product.findUnique({
        where: { id: productId },
        select: { id: true },
      });
      if (!existing) return res.status(404).json({ error: 'Product not found' });

      await prisma.$transaction(async (tx) => {
        await tx.favorite.deleteMany({
          where: { product_id: productId },
        });

        await tx.orderItem.updateMany({
          where: { product_id: productId },
          data: { product_id: null },
        });

        await tx.product.delete({
          where: { id: productId },
        });
      });

      return res.json({ ok: true, deleted: true });
    } catch (error) {
      console.error('[server] delete admin product error:', error);
      return res.status(500).json({ error: publicErrorMessage(error, 'Failed to delete product') });
    }
  });

  return router;
}
