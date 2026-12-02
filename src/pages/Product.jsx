import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ShieldCheck, Truck, Star, Check, ChevronLeft, ChevronRight, Loader2, Heart, Scale } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Separator } from '@/components/ui/separator';
import { fetchProductByIdOrSlug, fetchProductsPage } from '@/lib/storeApi';
import { addToCart } from '@/lib/cart';
import { setPreferredPickupStore } from '@/lib/pickup';
import { formatUAH } from '@/lib/currency';
import { setFavoriteVariant } from '@/lib/favorites';
import useFavorites from '@/hooks/useFavorites';
import useCompare from '@/hooks/useCompare';

// Підписи характеристик і порядок їх показу (невідомі ключі йдуть в кінці)
const SPEC_LABELS = {
  model: 'Модель',
  year: 'Рік випуску',
  screen: 'Діагональ екрана',
  display_type: 'Тип матриці',
  resolution: 'Роздільна здатність',
  refresh_rate: 'Частота оновлення',
  processor: 'Процесор',
  ram: 'Оперативна пам’ять',
  storage: 'Вбудована пам’ять',
  memory_card: 'Карта пам’яті',
  camera: 'Основна камера',
  front_camera: 'Фронтальна камера',
  battery: 'Акумулятор',
  fast_charging: 'Швидка зарядка',
  charging_power: 'Потужність зарядки',
  os: 'Операційна система',
  sim: 'SIM-карти',
  network: 'Стандарти зв’язку',
  fiveg: '5G',
  nfc: 'NFC',
  wifi: 'Wi-Fi',
  bluetooth: 'Bluetooth',
  usb: 'Роз’єм',
  biometrics: 'Біометрія',
  protection: 'Захист корпусу',
  glass: 'Захисне скло',
  body_material: 'Матеріал корпусу',
  dimensions: 'Розміри, мм',
  weight: 'Вага',
  warranty: 'Гарантія',
  compatibility: 'Сумісність',
  type: 'Тип',
  power: 'Потужність',
  connection: 'Підключення',
};
const SPEC_ORDER = Object.keys(SPEC_LABELS);

function formatSpecKey(key) {
  return SPEC_LABELS[key] || key;
}

function orderedSpecEntries(specs) {
  const rank = (key) => {
    const index = SPEC_ORDER.indexOf(key);
    return index === -1 ? SPEC_ORDER.length : index;
  };
  return Object.entries(specs || {})
    .filter(([key, value]) => key !== 'variants' && value != null && String(value).trim() !== '')
    .sort(([a], [b]) => rank(a) - rank(b));
}

function normalizeColorToken(value) {
  return String(value || '')
    .toLowerCase()
    .trim();
}

function normalizeVariantOption(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/гігабайт(и|ів)?/g, 'gb')
    .replace(/гб/g, 'gb')
    .replace(/gb/g, 'gb')
    .replace(/терабайт(и|ів)?/g, 'tb')
    .replace(/тб/g, 'tb')
    .replace(/\s+(gb|tb)\b/g, '$1')
    .replace(/[’']/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isSameVariantOption(a, b) {
  return normalizeVariantOption(a) === normalizeVariantOption(b);
}

function getColorLabel(rawColor) {
  const token = normalizeColorToken(rawColor);
  if (token.includes('blue')) return 'Синій';
  if (token.includes('peach')) return 'Персиковий';
  if (token.includes('black')) return 'Чорний';
  if (token.includes('white') || token.includes('wight')) return 'Білий';
  return String(rawColor || '').trim();
}

function getColorSearchTokens(rawColor) {
  const token = normalizeColorToken(rawColor);
  const tokens = new Set([token]);

  if (token.includes('gray') || token.includes('grey') || token.includes('сір')) {
    tokens.add('gray');
    tokens.add('grey');
    tokens.add('silver');
  }
  if (token.includes('white') || token.includes('білий') || token.includes('біл')) tokens.add('white');
  if (token.includes('black') || token.includes('чор')) tokens.add('black');
  if (token.includes('mint') || token.includes('мʼят') || token.includes('мят')) tokens.add('mint');
  if (token.includes('blue') || token.includes('син')) tokens.add('blue');
  if (token.includes('green') || token.includes('зелен')) tokens.add('green');
  if (token.includes('purple') || token.includes('violet') || token.includes('фіолет')) {
    tokens.add('purple');
    tokens.add('violet');
  }
  if (token.includes('gold') || token.includes('золот')) tokens.add('gold');
  if (token.includes('red') || token.includes('черв')) tokens.add('red');
  if (token.includes('pink') || token.includes('рож')) tokens.add('pink');

  return Array.from(tokens).filter(Boolean);
}

function getImagesForColor(images, rawColor) {
  const tokens = getColorSearchTokens(rawColor);
  if (!tokens.length) return [];

  return (Array.isArray(images) ? images : [])
    .filter(Boolean)
    .filter((image) => {
      const normalizedImage = normalizeColorToken(image);
      return tokens.some((token) => normalizedImage.includes(token));
    });
}

function getVariantStock(variant, fallbackStock = 0) {
  if (!variant) return fallbackStock;
  const stock = Number(variant.stockQuantity ?? variant.stock_quantity ?? variant.stock);
  if (Number.isFinite(stock)) return Math.max(0, Math.floor(stock));
  return variant.inStock === false ? 0 : fallbackStock;
}

function isVariantAvailable(variant, fallbackStock = 0) {
  if (!variant) return fallbackStock > 0;
  if (variant.inStock === false || variant.isActive === false) return false;
  return getVariantStock(variant, fallbackStock) > 0;
}

function renderDescriptionContent(description) {
  const text = String(description || '').trim();
  if (!text) {
    return <p>Опис товару відсутній.</p>;
  }

  const imagePattern = /!\[([^\]]*)\]\(([^)]+)\)/g;
  const parts = [];
  let lastIndex = 0;
  let match;

  while ((match = imagePattern.exec(text)) !== null) {
    const before = text.slice(lastIndex, match.index).trim();
    if (before) {
      parts.push({ type: 'text', value: before });
    }
    parts.push({ type: 'image', alt: match[1] || 'Фото товару', src: match[2] });
    lastIndex = match.index + match[0].length;
  }

  const after = text.slice(lastIndex).trim();
  if (after) {
    parts.push({ type: 'text', value: after });
  }

  return parts.map((part, index) => {
    if (part.type === 'image') {
      return (
        <figure key={`description-image-${part.src}-${index}`} className="my-6 overflow-hidden rounded-2xl border border-zinc-200 bg-zinc-50 p-4">
          <img src={part.src} alt={part.alt} className="mx-auto max-h-[520px] w-full object-contain" />
          {part.alt ? <figcaption className="mt-3 text-center text-sm text-zinc-500">{part.alt}</figcaption> : null}
        </figure>
      );
    }

    return part.value.split(/\n{2,}/).map((paragraph, paragraphIndex) => (
      <p key={`description-text-${index}-${paragraphIndex}`} className="mb-4 whitespace-pre-line">
        {paragraph}
      </p>
    ));
  });
}

export default function Product() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const [product, setProduct] = useState(null);
  const [relatedProducts, setRelatedProducts] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');

  const [activeImage, setActiveImage] = useState(0);
  const [selectedColor, setSelectedColor] = useState('');
  const [selectedStorage, setSelectedStorage] = useState('');
  const [zoomOrigin, setZoomOrigin] = useState('50% 50%');
  const [isImageZooming, setIsImageZooming] = useState(false);
  const { isFavorite, toggleFavorite } = useFavorites();
  const { isInCompare, toggleCompare } = useCompare();

  useEffect(() => {
    let ignore = false;

    async function load() {
      setIsLoading(true);
      setError('');
      try {
        const item = await fetchProductByIdOrSlug(slug);
        if (!item) {
          if (!ignore) setError('Товар не знайдено');
          return;
        }

        if (!ignore) {
          const variants = Array.isArray(item?.specs?.variants) ? item.specs.variants : [];
          const firstVariant = variants[0] || null;

          setProduct(item);
          setRelatedProducts([]);
          setActiveImage(0);
          setSelectedColor(firstVariant?.color || item.colors?.[0] || '');
          setSelectedStorage(firstVariant?.storage || item.storage?.[0] || '');
        }
      } catch (e) {
        if (!ignore) setError(e?.message || 'Не вдалося завантажити товар');
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    load();
    return () => {
      ignore = true;
    };
  }, [slug]);

  useEffect(() => {
    if (!product?.category || !product?.id) return undefined;

    let ignore = false;
    const loadRelatedProducts = async () => {
      try {
        const relatedPayload = await fetchProductsPage({ category: product.category }, { page: 1, pageSize: 5, sort: 'popular' });
        if (ignore) return;

        setRelatedProducts(relatedPayload.products.filter((item) => item.id !== product.id).slice(0, 4));
      } catch {
        if (!ignore) setRelatedProducts([]);
      }
    };

    const idleCallback = window.requestIdleCallback || ((callback) => window.setTimeout(callback, 300));
    const cancelIdleCallback = window.cancelIdleCallback || window.clearTimeout;
    const idleId = idleCallback(loadRelatedProducts);

    return () => {
      ignore = true;
      cancelIdleCallback(idleId);
    };
  }, [product?.category, product?.id]);

  const baseImages = useMemo(() => {
    if (!product) return [];
    return product.images?.length ? product.images : [product.image];
  }, [product]);

  const variants = useMemo(() => {
    const raw = product?.specs?.variants;
    return Array.isArray(raw) ? raw : [];
  }, [product]);

  const availableColors = useMemo(() => {
    if (variants.length) return Array.from(new Set(variants.map((v) => v?.color).filter(Boolean)));
    return product?.colors || [];
  }, [product, variants]);

  const availableStorage = useMemo(() => {
    if (variants.length) {
      return Array.from(new Set(variants.map((v) => v?.storage).filter(Boolean)));
    }
    return product?.storage || [];
  }, [product, variants]);

  const selectedVariant = useMemo(() => {
    if (!variants.length) return null;
    return (
      variants.find((variant) => {
        const byColor = selectedColor ? isSameVariantOption(variant?.color, selectedColor) : true;
        const byStorage = selectedStorage ? isSameVariantOption(variant?.storage, selectedStorage) : true;
        return byColor && byStorage;
      }) ||
      variants.find((variant) => (selectedColor ? isSameVariantOption(variant?.color, selectedColor) : false)) ||
      variants.find((variant) => (selectedStorage ? isSameVariantOption(variant?.storage, selectedStorage) : false)) ||
      variants[0] ||
      null
    );
  }, [variants, selectedColor, selectedStorage]);

  const currentPrice = Number(selectedVariant?.price ?? product?.price ?? 0);
  const productStock = Number(product?.stock || 0);
  const selectedVariantStock = getVariantStock(selectedVariant, productStock);
  const inStock = (productStock > 0 && product?.inStock !== false);
  const canOrderSelectedVariant = inStock && isVariantAvailable(selectedVariant, productStock);
  const selectedColorLabel = getColorLabel(selectedColor);
  const selectedVariantName = selectedVariant?.name || product?.name || '';
  const selectedVariantSku = selectedVariant?.sku || null;

  const selectedColorImageVariant = useMemo(() => {
    if (!variants.length || !selectedColor) return selectedVariant;

    return (
      variants.find((variant) => (
        isSameVariantOption(variant?.color, selectedColor) &&
        (variant?.image || (Array.isArray(variant?.images) && variant.images.some(Boolean)))
      )) ||
      variants.find((variant) => isSameVariantOption(variant?.color, selectedColor)) ||
      selectedVariant
    );
  }, [selectedColor, selectedVariant, variants]);

  const selectedColorImages = useMemo(() => {
    const variantImages = Array.isArray(selectedColorImageVariant?.images)
      ? selectedColorImageVariant.images.filter(Boolean)
      : [];
    const allKnownImages = Array.from(new Set([...variantImages, selectedColorImageVariant?.image, ...baseImages].filter(Boolean)));
    const colorMatchedImages = getImagesForColor(allKnownImages, selectedColor);

    return colorMatchedImages.length ? colorMatchedImages : variantImages;
  }, [baseImages, selectedColor, selectedColorImageVariant?.image, selectedColorImageVariant?.images]);

  const images = useMemo(() => {
    const merged = Array.from(new Set([...selectedColorImages, selectedColorImageVariant?.image, ...baseImages].filter(Boolean)));
    return merged.length ? merged : baseImages;
  }, [baseImages, selectedColorImageVariant?.image, selectedColorImages]);

  const selectedVariantProduct = useMemo(() => ({
    ...product,
    name: selectedVariantName,
    productName: product?.name,
    price: currentPrice,
    image: selectedColorImageVariant?.image || images[0] || product?.image,
    variantSku: selectedVariantSku,
    variantName: selectedVariantName,
    selectedColor,
    selectedStorage,
    storageValue: selectedStorage,
    stock: selectedVariantStock,
    stockQuantity: selectedVariantStock,
  }), [currentPrice, images, product, selectedColor, selectedStorage, selectedColorImageVariant?.image, selectedVariantName, selectedVariantSku, selectedVariantStock]);

  // «Забрати тут»: кладе товар у кошик, запам'ятовує магазин і веде на оформлення із самовивозом
  const pickUpHere = (store) => {
    addToCart(selectedVariantProduct, {
      color: selectedColor || null,
      storage: selectedStorage || null,
      variantSku: selectedVariantSku,
      variantName: selectedVariantName,
    });
    setPreferredPickupStore(store.storeId);
    toast.success(`${product.name}: забрати в магазині «${store.name}»`);
    navigate('/checkout');
  };

  const canNavigateImages = images.length > 1;

  const showPrevImage = () => {
    if (!images.length) return;
    setActiveImage((prev) => (prev - 1 + images.length) % images.length);
  };

  const showNextImage = () => {
    if (!images.length) return;
    setActiveImage((prev) => (prev + 1) % images.length);
  };

  const chooseColor = (nextColor) => {
    setSelectedColor(nextColor);

    if (!variants.length || !selectedStorage) return;
    const exactVariant = variants.find((variant) => (
      isSameVariantOption(variant?.color, nextColor) &&
      isSameVariantOption(variant?.storage, selectedStorage)
    ));

    if (!exactVariant) {
      const firstColorVariant = variants.find((variant) => isSameVariantOption(variant?.color, nextColor));
      if (firstColorVariant?.storage) setSelectedStorage(firstColorVariant.storage);
    }
  };

  const chooseStorage = (nextStorage) => {
    setSelectedStorage(nextStorage);

    if (!variants.length || !selectedColor) return;
    const exactVariant = variants.find((variant) => (
      isSameVariantOption(variant?.color, selectedColor) &&
      isSameVariantOption(variant?.storage, nextStorage)
    ));

    if (!exactVariant) {
      const firstStorageVariant = variants.find((variant) => isSameVariantOption(variant?.storage, nextStorage));
      if (firstStorageVariant?.color) setSelectedColor(firstStorageVariant.color);
    }
  };

  const colorOptions = useMemo(() => {
    if (availableColors.length) {
      return availableColors.map((raw) => {
        const colorVariants = variants.filter((variant) => isSameVariantOption(variant?.color, raw));
        const exactVariant = selectedStorage
          ? colorVariants.find((variant) => isSameVariantOption(variant?.storage, selectedStorage))
          : null;
        const available = colorVariants.length
          ? exactVariant
            ? isVariantAvailable(exactVariant, productStock)
            : colorVariants.some((variant) => isVariantAvailable(variant, productStock))
          : inStock;
        return { raw, label: getColorLabel(raw), available };
      });
    }
    return [];
  }, [availableColors, inStock, productStock, selectedStorage, variants]);

  const storageOptions = useMemo(() => {
    return availableStorage.map((storage) => {
      const variant = variants.find((item) => {
        const byColor = selectedColor ? isSameVariantOption(item?.color, selectedColor) : true;
        return byColor && isSameVariantOption(item?.storage, storage);
      });
      return {
        value: storage,
        available: variant ? isVariantAvailable(variant, productStock) : inStock,
      };
    });
  }, [availableStorage, inStock, productStock, selectedColor, variants]);

  const handleMainImageMouseMove = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * 100;
    const y = ((event.clientY - rect.top) / rect.height) * 100;
    setZoomOrigin(`${x}% ${y}%`);
    setIsImageZooming(true);
  };

  useEffect(() => {
    setActiveImage(0);
  }, [selectedVariantSku]);

  useEffect(() => {
    setActiveImage(0);
  }, [selectedColor, selectedColorImageVariant?.image]);

  useEffect(() => {
    if (!availableStorage.length) return;
    if (!selectedStorage || !availableStorage.includes(selectedStorage)) {
      setSelectedStorage(availableStorage[0] || '');
    }
  }, [availableStorage, selectedStorage]);

  if (isLoading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }

  if (error || !product) {
    return (
      <div className="container mx-auto px-4 py-12">
        <div className="bg-white rounded-2xl border border-red-200 p-8 text-center">
          <h1 className="text-2xl font-bold text-red-600 mb-2">Помилка</h1>
          <p className="text-zinc-600 mb-6">{error || 'Товар не знайдено'}</p>
          <Link to="/shop">
            <Button variant="outline">Повернутися в каталог</Button>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="container mx-auto px-4 py-8">
      <div className="flex items-center gap-2 text-sm text-zinc-500 mb-8">
        <Link to="/" className="hover:text-zinc-900">Головна</Link>
        <ChevronRight className="w-4 h-4" />
        <Link to="/shop" className="hover:text-zinc-900">Каталог</Link>
        <ChevronRight className="w-4 h-4" />
        <span className="text-zinc-900 font-medium truncate">{product.name}</span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 mb-16">
        <div className="flex flex-col gap-4">
          <div className="aspect-square overflow-hidden bg-zinc-50 rounded-2xl border border-zinc-200 flex items-center justify-center relative">
            {product.oldPrice ? <Badge className="absolute top-4 left-4 bg-red-500 text-white border-none">Знижка</Badge> : null}
            {canNavigateImages ? (
              <>
                <button
                  type="button"
                  onClick={showPrevImage}
                  className="absolute left-4 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/80 bg-white/95 text-zinc-700 shadow-md transition hover:bg-white hover:text-orange-600"
                  aria-label="Попереднє фото"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={showNextImage}
                  className="absolute right-4 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/80 bg-white/95 text-zinc-700 shadow-md transition hover:bg-white hover:text-orange-600"
                  aria-label="Наступне фото"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              </>
            ) : null}
            <img
              src={images[activeImage]}
              alt={product.name}
              className={`product-image-contain-lg mix-blend-multiply transition-transform duration-300 ease-out ${
                isImageZooming ? 'scale-[1.85] cursor-zoom-in' : 'scale-100 cursor-zoom-in'
              }`}
              style={{ transformOrigin: zoomOrigin }}
              onMouseMove={handleMainImageMouseMove}
              onMouseLeave={() => {
                setZoomOrigin('50% 50%');
                setIsImageZooming(false);
              }}
            />
            {canNavigateImages ? (
              <div className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-white/90 px-3 py-1 text-xs font-medium text-zinc-700 shadow-sm">
                {activeImage + 1} / {images.length}
              </div>
            ) : null}
          </div>
          <div className="grid grid-cols-4 gap-4">
            {images.map((img, idx) => (
              <button
                key={`${img}-${idx}`}
                onClick={() => setActiveImage(idx)}
                className={`aspect-square bg-zinc-50 rounded-xl border-2 p-2 flex items-center justify-center transition-all ${
                  activeImage === idx ? 'border-blue-600' : 'border-transparent hover:border-zinc-300'
                }`}
              >
                <img src={img} alt="" className="product-image-contain-sm mix-blend-multiply" />
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col">
          <h1 className="text-3xl md:text-4xl font-bold text-zinc-900 mb-4">{product.name}</h1>
          <div className="flex items-center gap-4 mb-6">
            <div className="flex items-center gap-1">
              <Star className="w-5 h-5 fill-yellow-400 text-yellow-400" />
              <span className="font-bold text-zinc-900">{Number(product.rating || 0).toFixed(1)}</span>
              <span className="text-zinc-500">({product.reviews || 0} відгуків)</span>
            </div>
            <div className="w-1 h-1 bg-zinc-300 rounded-full" />
            <div className={`flex items-center gap-1 font-medium ${canOrderSelectedVariant ? 'text-green-600' : 'text-red-500'}`}>
              <Check className="w-4 h-4" /> {canOrderSelectedVariant ? 'В наявності' : 'Немає в наявності'}
            </div>
          </div>

          <div className="flex items-end gap-3 mb-8">
            <span className="text-4xl font-bold text-zinc-900">{formatUAH(currentPrice)}</span>
            {product.oldPrice ? <span className="text-xl text-zinc-400 line-through mb-1">{formatUAH(product.oldPrice)}</span> : null}
          </div>

          {Array.isArray(product.storeStock) && product.storeStock.length > 0 ? (
            <div className="mb-8 rounded-xl border border-zinc-200 bg-zinc-50 p-4">
              <div className="mb-3 text-sm font-semibold text-zinc-900">Наявність у магазинах</div>
              <ul className="space-y-2">
                {product.storeStock.map((store) => (
                  <li key={store.storeId} className="flex items-center justify-between gap-3 text-sm">
                    <span className="text-zinc-800">
                      {store.name}
                      <span className="block text-xs text-zinc-500">{store.address}</span>
                    </span>
                    <span className="flex items-center gap-3">
                      <span className="whitespace-nowrap font-medium text-green-600">{store.quantity} шт.</span>
                      <button
                        type="button"
                        onClick={() => pickUpHere(store)}
                        className="rounded-lg border border-orange-500 px-3 py-1.5 text-xs font-semibold text-orange-600 transition-colors hover:bg-orange-500 hover:text-white"
                      >
                        Забрати тут
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <Separator className="mb-8" />

          <div className="space-y-6 mb-8">
            {availableColors.length ? (
              <div>
                <h3 className="font-medium text-zinc-900 mb-3">Колір: <span className="text-zinc-500">{selectedColorLabel || '—'}</span></h3>
                <div className="flex flex-wrap gap-3">
                  {colorOptions.map((color) => (
                    <button
                      key={color.raw}
                      onClick={() => chooseColor(color.raw)}
                      className={`px-4 py-2 rounded-lg border text-sm font-medium transition-all ${
                        selectedColor === color.raw ? 'border-zinc-900 bg-zinc-900 text-white' : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400'
                      } ${color.available ? '' : 'line-through opacity-55 decoration-2 decoration-red-500'}`}
                      title={color.available ? '' : 'Цього кольору зараз немає в наявності'}
                    >
                      {color.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {availableStorage.length ? (
              <div>
                <h3 className="font-medium text-zinc-900 mb-3">Памʼять: <span className="text-zinc-500">{selectedStorage || '—'}</span></h3>
                <div className="flex flex-wrap gap-3">
                  {storageOptions.map((storage) => (
                    <button
                      key={storage.value}
                      onClick={() => chooseStorage(storage.value)}
                      className={`px-4 py-2 rounded-lg border text-sm font-medium transition-all ${
                        selectedStorage === storage.value ? 'border-zinc-900 bg-zinc-900 text-white' : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400'
                      } ${storage.available ? '' : 'line-through opacity-55 decoration-2 decoration-red-500'}`}
                      title={storage.available ? '' : 'Цієї памʼяті зараз немає в наявності'}
                    >
                      {storage.value}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          <div className="bg-zinc-50 p-6 rounded-2xl border border-zinc-100 mb-8">
            <div className="flex gap-3 mb-4">
              <Button
                size="lg"
                disabled={!canOrderSelectedVariant}
                onClick={() => {
                  addToCart(selectedVariantProduct, {
                    color: selectedColor || null,
                    storage: selectedStorage || null,
                    variantSku: selectedVariantSku,
                    variantName: selectedVariantName,
                  });
                  toast.success(`${product.name} додано до кошика`);
                }}
                className="flex-1 bg-blue-600 hover:bg-blue-700 text-white h-14 text-lg rounded-xl shadow-lg shadow-blue-600/20 disabled:opacity-60"
              >
                {canOrderSelectedVariant ? 'В кошик' : 'Немає в наявності'}
              </Button>
              <Button
                type="button"
                variant="outline"
                className={`h-14 px-4 rounded-xl border-zinc-200 ${isInCompare(product.id, selectedVariantSku || '') ? 'text-blue-600 border-blue-300 bg-blue-50' : ''}`}
                onClick={() => {
                  const result = toggleCompare(selectedVariantProduct);

                  if (result.reason === 'added') toast.success('Товар додано до порівняння');
                  else if (result.reason === 'removed') toast.success('Товар прибрано з порівняння');
                  else if (result.reason === 'limit') toast.error('У порівнянні може бути до 5 товарів');
                }}
              >
                <Scale className="w-5 h-5" />
              </Button>
              <Button
                type="button"
                variant="outline"
                className={`h-14 px-4 rounded-xl border-zinc-200 ${isFavorite(product.id) ? 'text-red-500 border-red-300 bg-red-50' : ''}`}
                onClick={async () => {
                  try {
                    setFavoriteVariant(product.id, selectedVariant || {
                      sku: selectedVariantSku,
                      name: selectedVariantName,
                      color: selectedColor,
                      storage: selectedStorage,
                      price: currentPrice,
                      image: selectedVariantProduct.image,
                    });
                    const nowFavorite = await toggleFavorite(product.id);
                    toast.success(nowFavorite ? 'Товар додано в обране' : 'Товар прибрано з обраного');
                  } catch (err) {
                    toast.error(err?.message || 'Не вдалося оновити обране');
                  }
                }}
              >
                <Heart className={`w-5 h-5 ${isFavorite(product.id) ? 'fill-red-500' : ''}`} />
              </Button>
            </div>
            <div className="flex items-center justify-center gap-6 text-sm text-zinc-600">
              <span className="flex items-center gap-1.5"><Truck className="w-4 h-4" /> Швидка доставка</span>
              <span className="flex items-center gap-1.5"><ShieldCheck className="w-4 h-4" /> Гарантія 1 рік</span>
            </div>
          </div>

          {product.features?.length ? (
            <div>
              <h3 className="font-semibold text-zinc-900 mb-4 text-lg">Ключові особливості</h3>
              <ul className="space-y-2">
                {product.features.map((feature, idx) => (
                  <li key={`${feature}-${idx}`} className="flex items-start gap-2 text-zinc-700">
                    <Check className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </div>

      <div className="max-w-4xl">
        <Tabs defaultValue="description" className="w-full">
          <TabsList className="w-full justify-start border-b rounded-none h-auto p-0 bg-transparent mb-8">
            <TabsTrigger value="description" className="rounded-none border-b-2 border-transparent data-[state=active]:border-blue-600 data-[state=active]:bg-transparent data-[state=active]:shadow-none py-4 px-6 text-base">Опис</TabsTrigger>
            <TabsTrigger value="specs" className="rounded-none border-b-2 border-transparent data-[state=active]:border-blue-600 data-[state=active]:bg-transparent data-[state=active]:shadow-none py-4 px-6 text-base">Характеристики</TabsTrigger>
          </TabsList>
          <TabsContent value="description" className="text-zinc-700 leading-relaxed text-lg">
            {renderDescriptionContent(product.description)}
          </TabsContent>
          <TabsContent value="specs">
            {product.specs ? (
              <div className="border rounded-xl overflow-hidden">
                {orderedSpecEntries(product.specs)
                  .map(([key, value], idx) => (
                    <div key={key} className={`flex flex-col sm:flex-row sm:items-center p-4 ${idx % 2 === 0 ? 'bg-zinc-50' : 'bg-white'}`}>
                      <span className="w-48 font-medium text-zinc-900">{formatSpecKey(key)}</span>
                      <span className="text-zinc-600">{String(value)}</span>
                    </div>
                  ))}
              </div>
            ) : (
              <p className="text-zinc-500">Характеристики поки не заповнені.</p>
            )}
          </TabsContent>
        </Tabs>
      </div>

      {relatedProducts.length ? (
        <div className="mt-24 mb-16">
          <h2 className="text-2xl font-bold text-zinc-900 mb-8">Вам також може сподобатись</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {relatedProducts.map((item) => (
              <Link key={item.id} to={`/product/${item.id}`} className="group cursor-pointer">
                <div className="aspect-square bg-zinc-50 rounded-2xl border border-zinc-200 p-6 mb-4 flex items-center justify-center relative overflow-hidden">
                  <img src={item.image} alt={item.name} className="product-image-contain mix-blend-multiply group-hover:scale-105 transition-transform duration-500" />
                </div>
                <h3 className="font-semibold text-zinc-900 mb-1 group-hover:text-blue-600 transition-colors line-clamp-1">{item.name}</h3>
                <div className="font-bold text-zinc-900">{formatUAH(item.price)}</div>
              </Link>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
