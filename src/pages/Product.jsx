import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ShieldCheck, Truck, Star, Check, ChevronDown, ChevronLeft, ChevronRight, Loader2, Heart, Scale } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { fetchProductByIdOrSlug, fetchProductReviews, fetchProductsPage, submitProductReview } from '@/lib/storeApi';
import { addToCart } from '@/lib/cart';
import { setPreferredPickupStore } from '@/lib/pickup';
import { formatUAH } from '@/lib/currency';
import { setFavoriteVariant } from '@/lib/favorites';
import useFavorites from '@/hooks/useFavorites';
import useCompare from '@/hooks/useCompare';
import { buildProductJsonLd, useSeo } from '@/lib/seo';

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

// Розділи таблиці характеристик (як у Розетці); ключі поза списком потрапляють в «Інше»
const SPEC_GROUPS = [
  ['Загальне', ['model', 'year', 'type', 'os', 'warranty']],
  ['Дисплей', ['screen', 'display_type', 'resolution', 'refresh_rate', 'glass']],
  ['Процесор і памʼять', ['processor', 'ram', 'storage', 'memory_card']],
  ['Камери', ['camera', 'front_camera']],
  ['Акумулятор', ['battery', 'fast_charging', 'charging_power']],
  ['Звʼязок та інтерфейси', ['sim', 'network', 'fiveg', 'nfc', 'wifi', 'bluetooth', 'usb']],
  ['Корпус', ['biometrics', 'protection', 'body_material', 'dimensions', 'weight']],
];

function groupedSpecEntries(specs) {
  const entries = orderedSpecEntries(specs);
  const used = new Set();
  const groups = SPEC_GROUPS.map(([title, keys]) => {
    const rows = entries.filter(([key]) => keys.includes(key));
    rows.forEach(([key]) => used.add(key));
    return { title, rows };
  });
  groups.push({ title: 'Інше', rows: entries.filter(([key]) => !used.has(key)) });
  return groups.filter((group) => group.rows.length);
}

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

// Прості назви кольорів з 1С перекладаємо; фірмові ("awesome navy", "Light Green") лишаємо як є
const COLOR_LABELS = {
  black: 'Чорний',
  white: 'Білий',
  wight: 'Білий',
  blue: 'Синій',
  gray: 'Сірий',
  grey: 'Сірий',
  green: 'Зелений',
  red: 'Червоний',
  pink: 'Рожевий',
  purple: 'Фіолетовий',
  violet: 'Фіолетовий',
  gold: 'Золотий',
  silver: 'Сріблястий',
  yellow: 'Жовтий',
  orange: 'Помаранчевий',
  mint: 'М’ятний',
  'mint green': 'М’ятний',
  graphite: 'Графітовий',
  teal: 'Бірюзовий',
  titanium: 'Титановий',
  peach: 'Персиковий',
  lilac: 'Бузковий',
  lavender: 'Лавандовий',
  lime: 'Лаймовий',
  khaki: 'Хакі',
  navy: 'Темно-синій',
  charcoal: 'Графітовий',
  iceblue: 'Блакитний',
  'awesome navy': 'Темно-синій',
  'awesome gray': 'Сірий',
  'awesome charcoal': 'Графітовий',
  'awesome lavender': 'Лавандовий',
  'awesome lilac': 'Бузковий',
  'awesome black': 'Чорний',
  'awesome white': 'Білий',
  'light green': 'Світло-зелений',
  'light pink': 'Світло-рожевий',
  'light blue': 'Світло-блакитний',
  'black-red': 'Чорно-червоний',
  'black-orange': 'Чорно-помаранчевий',
  'black-green': 'Чорно-зелений',
  'black-khaki': 'Чорно-хакі',
};

function getColorLabel(rawColor) {
  const raw = String(rawColor || '').trim();
  const token = normalizeColorToken(raw).replace(/\s*-\s*/g, '-');
  return COLOR_LABELS[token] || raw;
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
  const [accessories, setAccessories] = useState([]);
  const [reviewData, setReviewData] = useState({ reviews: [], count: 0, average: 0 });
  const [reviewForm, setReviewForm] = useState({ name: '', rating: 5, text: '' });
  const [isSubmittingReview, setIsSubmittingReview] = useState(false);
  const [specsExpanded, setSpecsExpanded] = useState(false);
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
      // схожі: та сама категорія й близька ціна (±35%); кольорові варіанти вже зведені в одну картку на сервері
      const price = Number(product.price) || 0;
      const priceRange = price > 0 ? { priceFrom: Math.floor(price * 0.65), priceTo: Math.ceil(price * 1.35) } : {};
      try {
        const [similarPayload, accessoriesPayload] = await Promise.all([
          fetchProductsPage({ category: product.category, inStock: true, ...priceRange }, { page: 1, pageSize: 12, sort: 'popular' }),
          fetchProductsPage({ category: 'Аксесуари', inStock: true }, { page: 1, pageSize: 8, sort: 'popular' }).catch(() => ({ products: [] })),
        ]);
        if (ignore) return;

        const ownGroup = new Set((product.variants || []).map((item) => String(item.id)));
        setRelatedProducts(
          similarPayload.products
            .filter((item) => String(item.id) !== String(product.id) && !ownGroup.has(String(item.id)))
            .slice(0, 4),
        );
        setAccessories(accessoriesPayload.products.filter((item) => String(item.id) !== String(product.id)).slice(0, 4));
      } catch {
        if (!ignore) {
          setRelatedProducts([]);
          setAccessories([]);
        }
      }
    };

    const idleCallback = window.requestIdleCallback || ((callback) => window.setTimeout(callback, 300));
    const cancelIdleCallback = window.cancelIdleCallback || window.clearTimeout;
    const idleId = idleCallback(loadRelatedProducts);

    return () => {
      ignore = true;
      cancelIdleCallback(idleId);
    };
  }, [product?.category, product?.id, product?.price, product?.variants]);

  useEffect(() => {
    if (!product?.id) return undefined;

    let ignore = false;
    fetchProductReviews(product.id)
      .then((data) => {
        if (!ignore) setReviewData(data);
      })
      .catch(() => {
        if (!ignore) setReviewData({ reviews: [], count: 0, average: 0 });
      });

    return () => {
      ignore = true;
    };
  }, [product?.id]);

  const submitReview = async (event) => {
    event.preventDefault();
    if (isSubmittingReview) return;

    setIsSubmittingReview(true);
    try {
      const result = await submitProductReview(product.id, reviewForm);
      toast.success(result?.message || 'Дякуємо за відгук!');
      setReviewForm({ name: '', rating: 5, text: '' });
    } catch (err) {
      toast.error(err?.message || 'Не вдалося надіслати відгук');
    } finally {
      setIsSubmittingReview(false);
    }
  };

  const scrollToSection = (id) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const seoPrice = Number(product?.price || 0);
  const seoRating = reviewData.count ? reviewData.average : Number(product?.rating || 0);
  const seoRatingCount = reviewData.count || Number(product?.reviews || 0);
  useSeo({
    title: product ? `${product.name} — купити${seoPrice > 0 ? ` за ${formatUAH(seoPrice)}` : ''}` : '',
    description: product
      ? product.description || `${product.name}: характеристики, ціна та наявність у магазинах Мобі-Люкс. Самовивіз і доставка.`
      : '',
    image: product ? (product.images?.[0] || product.image) : '',
    type: 'product',
    jsonLd: product
      ? buildProductJsonLd(product, { rating: seoRating, ratingCount: seoRatingCount, inStock: product.stock > 0 && product.inStock !== false, price: seoPrice })
      : null,
  });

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

  const chooseColor = (nextColor, slug) => {
    // кольори — окремі товари 1С: перемикаємося на сторінку обраного кольору
    if (slug) {
      navigate(`/product/${slug}`);
      return;
    }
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
    const all = Array.isArray(product?.variants) ? product.variants : [];
    const current = all.find((item) => String(item.id) === String(product?.id));
    // перемикач кольору - лише серед варіантів із такою ж пам'яттю
    const group = current?.memory ? all.filter((item) => item.memory === current.memory) : all;
    if (group.length > 1) {
      return group.map((item) => ({
        raw: item.color || item.slug,
        label: getColorLabel(item.color) || '—',
        available: item.stock > 0,
        slug: item.slug,
        isCurrent: String(item.id) === String(product.id),
      }));
    }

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
  }, [availableColors, inStock, product, productStock, selectedStorage, variants]);

  // перемикач пам'яті між окремими товарами 1С ("4/128", "8/256"): веде на варіант того ж кольору, якщо він є
  const memoryOptions = useMemo(() => {
    const all = Array.isArray(product?.variants) ? product.variants : [];
    const current = all.find((item) => String(item.id) === String(product?.id));
    const memories = [...new Set(all.map((item) => item.memory).filter(Boolean))];
    if (memories.length < 2) return [];

    const sortKey = (memory) => memory.split('/').map(Number).reverse();
    return memories
      .sort((a, b) => {
        const [romA, ramA] = sortKey(a);
        const [romB, ramB] = sortKey(b);
        return romA - romB || ramA - ramB;
      })
      .map((memory) => {
        const group = all.filter((item) => item.memory === memory);
        const target = group.find((item) => isSameVariantOption(item.color, current?.color)) || group.find((item) => item.stock > 0) || group[0];
        return { memory, label: `${memory} ГБ`, slug: target.slug, available: group.some((item) => item.stock > 0), isCurrent: memory === current?.memory };
      });
  }, [product]);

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
        <Loader2 className="w-8 h-8 animate-spin text-orange-600" />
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

  const specGroups = groupedSpecEntries(product.specs);
  const canCollapseSpecs = specGroups.reduce((sum, group) => sum + group.rows.length, 0) > 7;
  const ratingValue = reviewData.count ? reviewData.average : Number(product.rating || 0);
  const ratingCount = reviewData.count || product.reviews || 0;
  const optionButtonClass = (selected, available) => `min-h-[44px] px-4 py-2 sm:min-h-0 sm:px-3.5 sm:py-1.5 rounded-lg border text-sm font-medium transition-all ${
    selected ? 'border-zinc-900 bg-zinc-900 text-white' : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400'
  } ${available ? '' : 'line-through opacity-55 decoration-2 decoration-red-500'}`;

  return (
    <div className="container mx-auto px-4 py-6 pb-24 lg:pb-6">
      <div className="flex items-center gap-2 text-sm text-zinc-500 mb-4">
        <Link to="/" className="hover:text-zinc-900">Головна</Link>
        <ChevronRight className="w-4 h-4" />
        <Link to="/shop" className="hover:text-zinc-900">Каталог</Link>
        <ChevronRight className="w-4 h-4" />
        <span className="text-zinc-900 font-medium truncate">{product.name}</span>
      </div>

      <h1 className="text-2xl md:text-3xl font-bold text-zinc-900 mb-4">{product.name}</h1>

      {/* навігація по розділах сторінки, як у Розетці */}
      <nav className="flex gap-6 border-b border-zinc-200 mb-6 overflow-x-auto" aria-label="Розділи товару">
        {[
          ['about', 'Про товар'],
          ['specs', 'Характеристики'],
          ['reviews', `Відгуки${ratingCount ? ` ${ratingCount}` : ''}`],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => scrollToSection(id)}
            className="whitespace-nowrap border-b-2 border-transparent pb-3 text-[15px] font-medium text-zinc-600 transition-colors hover:border-orange-500 hover:text-zinc-900"
          >
            {label}
          </button>
        ))}
      </nav>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-10 mb-12">
        <div className="flex flex-col gap-3 lg:max-w-[85%]">
          <div className="aspect-square overflow-hidden bg-zinc-50 rounded-2xl border border-zinc-200 flex items-center justify-center relative">
            {product.oldPrice ? <Badge className="absolute top-4 left-4 border-none bg-brand-gold font-heading font-bold text-black">Знижка</Badge> : null}
            {canNavigateImages ? (
              <>
                <button
                  type="button"
                  onClick={showPrevImage}
                  className="absolute left-3 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/80 bg-white/95 text-zinc-700 shadow-md transition hover:bg-white hover:text-orange-600"
                  aria-label="Попереднє фото"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={showNextImage}
                  className="absolute right-3 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/80 bg-white/95 text-zinc-700 shadow-md transition hover:bg-white hover:text-orange-600"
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
              <div className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-white/90 px-3 py-1 text-xs font-medium text-zinc-700 shadow-sm">
                {activeImage + 1} / {images.length}
              </div>
            ) : null}
          </div>
          {canNavigateImages ? (
            <div className="grid grid-cols-5 gap-3">
              {images.map((img, idx) => (
                <button
                  key={`${img}-${idx}`}
                  onClick={() => setActiveImage(idx)}
                  className={`aspect-square bg-zinc-50 rounded-xl border-2 p-1.5 flex items-center justify-center transition-all ${
                    activeImage === idx ? 'border-orange-500' : 'border-transparent hover:border-zinc-300'
                  }`}
                >
                  <img src={img} alt="" className="product-image-contain-sm mix-blend-multiply" />
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="flex flex-col gap-5 lg:max-w-[460px]">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            {ratingCount > 0 ? (
              <button type="button" onClick={() => scrollToSection('reviews')} className="flex items-center gap-1 hover:text-orange-600">
                <Star className="w-4 h-4 fill-yellow-400 text-yellow-400" />
                <span className="font-bold text-zinc-900">{Number(ratingValue || 0).toFixed(1)}</span>
                <span className="text-zinc-500">({ratingCount} відгуків)</span>
              </button>
            ) : null}
            <div className={`flex items-center gap-1 font-medium ${canOrderSelectedVariant ? 'text-green-600' : 'text-red-500'}`}>
              <Check className="w-4 h-4" /> {canOrderSelectedVariant ? 'В наявності' : 'Немає в наявності'}
            </div>
          </div>

          {colorOptions.length ? (
            <div>
              <h3 className="text-sm font-medium text-zinc-900 mb-2">Колір: <span className="text-zinc-500">{selectedColorLabel || '—'}</span></h3>
              <div className="flex flex-wrap gap-2">
                {colorOptions.map((color) => (
                  <button
                    key={color.slug || color.raw}
                    onClick={() => chooseColor(color.raw, color.slug)}
                    className={optionButtonClass(color.slug ? color.isCurrent : selectedColor === color.raw, color.available)}
                    title={color.available ? '' : 'Цього кольору зараз немає в наявності'}
                  >
                    {color.label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {memoryOptions.length ? (
            <div>
              <h3 className="text-sm font-medium text-zinc-900 mb-2">Памʼять: <span className="text-zinc-500">{memoryOptions.find((option) => option.isCurrent)?.label || '—'}</span></h3>
              <div className="flex flex-wrap gap-2">
                {memoryOptions.map((option) => (
                  <button
                    key={option.memory}
                    onClick={() => navigate(`/product/${option.slug}`)}
                    className={optionButtonClass(option.isCurrent, option.available)}
                    title={option.available ? '' : 'Цієї конфігурації зараз немає в наявності'}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          ) : availableStorage.length ? (
            <div>
              <h3 className="text-sm font-medium text-zinc-900 mb-2">Памʼять: <span className="text-zinc-500">{selectedStorage || '—'}</span></h3>
              <div className="flex flex-wrap gap-2">
                {storageOptions.map((storage) => (
                  <button
                    key={storage.value}
                    onClick={() => chooseStorage(storage.value)}
                    className={optionButtonClass(selectedStorage === storage.value, storage.available)}
                    title={storage.available ? '' : 'Цієї памʼяті зараз немає в наявності'}
                  >
                    {storage.value}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {/* компактний блок покупки */}
          <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
            <div className="flex items-end gap-3 mb-3">
              <span className="text-3xl font-bold text-zinc-900">{formatUAH(currentPrice)}</span>
              {product.oldPrice ? <span className="text-lg text-zinc-400 line-through mb-0.5">{formatUAH(product.oldPrice)}</span> : null}
            </div>
            <div className="flex gap-2 mb-3">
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
                className="flex-1 bg-orange-500 hover:bg-orange-600 text-white h-12 text-base font-heading font-bold rounded-xl disabled:opacity-60"
              >
                {canOrderSelectedVariant ? 'Купити' : 'Немає в наявності'}
              </Button>
              <Button
                type="button"
                variant="outline"
                className={`h-12 px-3.5 rounded-xl border-zinc-200 ${isInCompare(product.id, selectedVariantSku || '') ? 'text-orange-600 border-orange-300 bg-orange-50' : ''}`}
                aria-label="Порівняти"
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
                className={`h-12 px-3.5 rounded-xl border-zinc-200 ${isFavorite(product.id) ? 'text-red-500 border-red-300 bg-red-50' : ''}`}
                aria-label="В обране"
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
            <div className="flex items-center justify-between gap-3 text-xs text-zinc-600">
              <span className="flex items-center gap-1.5"><Truck className="w-4 h-4" /> Швидка доставка</span>
              <span className="flex items-center gap-1.5"><ShieldCheck className="w-4 h-4" /> Гарантія 1 рік</span>
            </div>
          </div>

          {Array.isArray(product.storeStock) && product.storeStock.length > 0 ? (
            <div className="rounded-2xl border border-zinc-200 bg-zinc-50 p-4">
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

          {product.features?.length ? (
            <div>
              <h3 className="font-semibold text-zinc-900 mb-3">Ключові особливості</h3>
              <ul className="space-y-2">
                {product.features.map((feature, idx) => (
                  <li key={`${feature}-${idx}`} className="flex items-start gap-2 text-sm text-zinc-700">
                    <Check className="w-4 h-4 text-orange-500 shrink-0 mt-0.5" />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </div>

      {accessories.length ? (
        <ProductShelf title="Купуйте разом з цим товаром" items={accessories} />
      ) : null}

      {relatedProducts.length ? (
        <ProductShelf title="Схожі товари" items={relatedProducts} />
      ) : null}

      <div className="max-w-4xl">
        <section id="about" className="scroll-mt-24 mb-12">
          <h2 className="text-2xl font-bold text-zinc-900 mb-5">Про товар</h2>
          <div className="text-zinc-700 leading-relaxed">{renderDescriptionContent(product.description)}</div>
        </section>

        <section id="specs" className="scroll-mt-24 mb-12 lg:grid lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-10">
          <h2 className="text-2xl font-bold text-zinc-900 mb-5">Характеристики</h2>
          {specGroups.length ? (
            <div>
              {/* згорнуто до кількох рядків з плавним затуханням; «Усі характеристики» розгортає повністю */}
              <div
                className={canCollapseSpecs && !specsExpanded ? 'max-h-[340px] overflow-hidden' : ''}
                style={canCollapseSpecs && !specsExpanded ? { maskImage: 'linear-gradient(to bottom, #000 65%, transparent)', WebkitMaskImage: 'linear-gradient(to bottom, #000 65%, transparent)' } : undefined}
              >
                {specGroups.map((group) => (
                  <div key={group.title} className="mb-6 last:mb-0">
                    <h3 className="mb-3 text-lg font-bold text-zinc-900">{group.title}</h3>
                    <dl className="space-y-2.5">
                      {group.rows.map(([key, value]) => (
                        <div key={key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-end gap-4 text-[15px]">
                          <dt className="flex items-end gap-2 text-zinc-600">
                            <span className="shrink-0">{formatSpecKey(key)}</span>
                            <span className="mb-1 flex-1 border-b border-dotted border-zinc-300" aria-hidden="true" />
                          </dt>
                          <dd className="text-zinc-900">{String(value)}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                ))}
              </div>
              {canCollapseSpecs ? (
                <button
                  type="button"
                  onClick={() => {
                    if (specsExpanded) scrollToSection('specs');
                    setSpecsExpanded((value) => !value);
                  }}
                  className="mt-3 flex items-center gap-1 font-semibold text-orange-600 hover:text-orange-700"
                >
                  {specsExpanded ? 'Згорнути' : 'Усі характеристики'}
                  <ChevronDown className={`h-4 w-4 transition-transform ${specsExpanded ? 'rotate-180' : ''}`} />
                </button>
              ) : null}
              <p className="mt-6 text-xs text-zinc-400">
                Характеристики та комплектація можуть змінюватися виробником без повідомлення. Обʼєм доступної памʼяті залежить від встановленого ПЗ.
              </p>
            </div>
          ) : (
            <p className="text-zinc-500">Характеристики поки не заповнені.</p>
          )}
        </section>

        <section id="reviews" className="scroll-mt-24 mb-16">
          <h2 className="text-2xl font-bold text-zinc-900 mb-5">Відгуки покупців{reviewData.count ? ` (${reviewData.count})` : ''}</h2>

          <div className="grid gap-8 md:grid-cols-[220px_minmax(0,1fr)]">
            <div className="rounded-2xl border border-zinc-200 bg-zinc-50 p-5 h-fit text-center">
              <div className="text-4xl font-bold text-zinc-900">{reviewData.count ? reviewData.average.toFixed(1) : '—'}</div>
              <div className="mt-2 flex justify-center gap-0.5">
                {[1, 2, 3, 4, 5].map((n) => (
                  <Star key={n} className={`w-5 h-5 ${n <= Math.round(reviewData.average) ? 'fill-yellow-400 text-yellow-400' : 'text-zinc-300'}`} />
                ))}
              </div>
              <div className="mt-2 text-sm text-zinc-500">{reviewData.count ? `${reviewData.count} відгуків` : 'Відгуків ще немає'}</div>
            </div>

            <div>
              {reviewData.reviews.length ? (
                <ul className="space-y-4 mb-8">
                  {reviewData.reviews.map((review) => (
                    <li key={review.id} className="rounded-xl border border-zinc-200 p-4">
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-semibold text-zinc-900">{review.name}</span>
                        <span className="text-xs text-zinc-400">{new Date(review.createdAt).toLocaleDateString('uk-UA')}</span>
                      </div>
                      <div className="mt-1 flex gap-0.5">
                        {[1, 2, 3, 4, 5].map((n) => (
                          <Star key={n} className={`w-4 h-4 ${n <= review.rating ? 'fill-yellow-400 text-yellow-400' : 'text-zinc-300'}`} />
                        ))}
                      </div>
                      <p className="mt-2 whitespace-pre-line text-zinc-700">{review.text}</p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mb-8 text-zinc-500">Поки немає відгуків про цей товар. Станьте першим!</p>
              )}

              <form onSubmit={submitReview} className="rounded-2xl border border-zinc-200 p-5 space-y-4">
                <h3 className="font-semibold text-zinc-900">Залишити відгук</h3>
                <div className="flex items-center gap-1" role="radiogroup" aria-label="Оцінка">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      role="radio"
                      aria-checked={reviewForm.rating === n}
                      aria-label={`${n} з 5`}
                      onClick={() => setReviewForm((prev) => ({ ...prev, rating: n }))}
                    >
                      <Star className={`w-7 h-7 ${n <= reviewForm.rating ? 'fill-yellow-400 text-yellow-400' : 'text-zinc-300'}`} />
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={reviewForm.name}
                  onChange={(event) => setReviewForm((prev) => ({ ...prev, name: event.target.value }))}
                  placeholder="Ваше імʼя"
                  className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm outline-none focus:border-orange-500"
                />
                <textarea
                  required
                  minLength={5}
                  maxLength={2000}
                  rows={4}
                  value={reviewForm.text}
                  onChange={(event) => setReviewForm((prev) => ({ ...prev, text: event.target.value }))}
                  placeholder="Ваші враження від товару"
                  className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm outline-none focus:border-orange-500"
                />
                <Button type="submit" disabled={isSubmittingReview} className="bg-orange-500 hover:bg-orange-600 text-white rounded-xl">
                  {isSubmittingReview ? 'Надсилаємо…' : 'Надіслати відгук'}
                </Button>
                <p className="text-xs text-zinc-400">Відгук зʼявиться на сайті після перевірки.</p>
              </form>
            </div>
          </div>
        </section>
      </div>

      {/* Липка панель купівлі на телефоні: ціна й кнопка завжди під рукою */}
      <div className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-3 border-t border-zinc-200 bg-white/95 px-4 py-3 shadow-[0_-4px_16px_rgba(0,0,0,0.08)] backdrop-blur lg:hidden" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
        <div className="min-w-0">
          <div className="text-xl font-bold leading-tight text-zinc-900">{formatUAH(currentPrice)}</div>
          {product.oldPrice ? <div className="text-xs text-zinc-400 line-through">{formatUAH(product.oldPrice)}</div> : null}
        </div>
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
          className="h-12 flex-1 rounded-xl bg-orange-500 font-heading text-base font-bold text-white hover:bg-orange-600 disabled:opacity-60"
        >
          {canOrderSelectedVariant ? 'Купити' : 'Немає в наявності'}
        </Button>
      </div>
    </div>
  );
}

/** Горизонтальна полиця карток ("Схожі товари", "Купуйте разом") */
function ProductShelf({ title, items }) {
  return (
    <section className="mb-12">
      <h2 className="text-2xl font-bold text-zinc-900 mb-5">{title}</h2>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {items.map((item) => (
          <Link key={item.id} to={`/product/${item.slug || item.id}`} className="group rounded-2xl border border-zinc-200 bg-white p-3 transition-shadow hover:shadow-md">
            <div className="aspect-square bg-zinc-50 rounded-xl p-4 mb-3 flex items-center justify-center overflow-hidden">
              <img src={item.image} alt={item.name} className="product-image-contain mix-blend-multiply group-hover:scale-105 transition-transform duration-500" />
            </div>
            <h3 className="text-sm font-medium text-zinc-900 mb-1 group-hover:text-orange-600 transition-colors line-clamp-2 min-h-[2.5rem]">{item.name}</h3>
            <div className="font-bold text-zinc-900">{formatUAH(item.price)}</div>
          </Link>
        ))}
      </div>
    </section>
  );
}
