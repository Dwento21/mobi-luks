import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ShieldCheck, Truck, Star, Check, ChevronRight, Loader2, Heart } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Separator } from '@/components/ui/separator';
import { fetchProductByIdOrSlug, fetchProducts } from '@/lib/storeApi';
import { addToCart } from '@/lib/cart';
import { formatUAH } from '@/lib/currency';
import useFavorites from '@/hooks/useFavorites';

function formatSpecKey(key) {
  const map = {
    model: 'Модель',
    ram: 'ОЗП',
    processor: 'Процесор',
    screen: 'Діагональ',
    display_type: 'Тип матриці',
    resolution: 'Роздільна здатність',
    refresh_rate: 'Частота оновлення',
    camera: 'Камера',
    battery: 'Батарея',
    fast_charging: 'Швидка зарядка',
    nfc: 'NFC',
    fiveg: '5G',
    os: 'Операційна система',
    year: 'Рік випуску',
    compatibility: 'Сумісність',
    type: 'Тип',
    power: 'Потужність',
    connection: 'Підключення',
  };
  return map[key] || key;
}

function normalizeColorToken(value) {
  return String(value || '')
    .toLowerCase()
    .trim();
}

function getColorLabel(rawColor) {
  const token = normalizeColorToken(rawColor);
  if (token.includes('blue')) return 'Синій';
  if (token.includes('peach')) return 'Персиковий';
  if (token.includes('black')) return 'Чорний';
  if (token.includes('white') || token.includes('wight')) return 'Білий';
  return String(rawColor || '').trim();
}

export default function Product() {
  const { slug } = useParams();
  const [product, setProduct] = useState(null);
  const [relatedProducts, setRelatedProducts] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');

  const [activeImage, setActiveImage] = useState(0);
  const [selectedColor, setSelectedColor] = useState('');
  const [selectedStorage, setSelectedStorage] = useState('');
  const { isFavorite, toggleFavorite } = useFavorites();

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

        const all = await fetchProducts();
        const related = all.filter((p) => p.id !== item.id && p.category === item.category).slice(0, 4);

        if (!ignore) {
          const variants = Array.isArray(item?.specs?.variants) ? item.specs.variants : [];
          const firstVariant = variants[0] || null;

          setProduct(item);
          setRelatedProducts(related);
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

  const images = useMemo(() => {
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
    if (variants.length) return Array.from(new Set(variants.map((v) => v?.storage).filter(Boolean)));
    return product?.storage || [];
  }, [product, variants]);

  const selectedVariant = useMemo(() => {
    if (!variants.length) return null;
    return (
      variants.find((variant) => {
        const byColor = selectedColor ? variant?.color === selectedColor : true;
        const byStorage = selectedStorage ? variant?.storage === selectedStorage : true;
        return byColor && byStorage;
      }) || null
    );
  }, [variants, selectedColor, selectedStorage]);

  const currentPrice = Number(selectedVariant?.price ?? product?.price ?? 0);
  const inStock = (product?.stock || 0) > 0 && product?.inStock !== false;
  const selectedColorLabel = getColorLabel(selectedColor);

  const colorOptions = useMemo(() => {
    if (availableColors.length) {
      return availableColors.map((raw) => ({ raw, label: getColorLabel(raw) }));
    }
    return [];
  }, [availableColors]);

  useEffect(() => {
    if (!selectedVariant?.image || !images.length) return;
    const idx = images.findIndex((img) => img === selectedVariant.image);
    if (idx >= 0 && idx !== activeImage) setActiveImage(idx);
  }, [selectedVariant?.image, images, activeImage]);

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
          <div className="aspect-square bg-zinc-50 rounded-2xl border border-zinc-200 flex items-center justify-center p-8 relative">
            {product.oldPrice ? <Badge className="absolute top-4 left-4 bg-red-500 text-white border-none">Знижка</Badge> : null}
            <img src={images[activeImage]} alt={product.name} className="w-full h-full object-contain mix-blend-multiply" />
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
                <img src={img} alt="" className="w-full h-full object-contain mix-blend-multiply" />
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
            <div className={`flex items-center gap-1 font-medium ${inStock ? 'text-green-600' : 'text-red-500'}`}>
              <Check className="w-4 h-4" /> {inStock ? 'В наявності' : 'Немає в наявності'}
            </div>
          </div>

          <div className="flex items-end gap-3 mb-8">
            <span className="text-4xl font-bold text-zinc-900">{formatUAH(currentPrice)}</span>
            {product.oldPrice ? <span className="text-xl text-zinc-400 line-through mb-1">{formatUAH(product.oldPrice)}</span> : null}
          </div>

          <Separator className="mb-8" />

          <div className="space-y-6 mb-8">
            {availableColors.length ? (
              <div>
                <h3 className="font-medium text-zinc-900 mb-3">Колір: <span className="text-zinc-500">{selectedColorLabel || '—'}</span></h3>
                <div className="flex flex-wrap gap-3">
                  {colorOptions.map((color) => (
                    <button
                      key={color.raw}
                      onClick={() => setSelectedColor(color.raw)}
                      className={`px-4 py-2 rounded-lg border text-sm font-medium transition-all ${
                        selectedColor === color.raw ? 'border-zinc-900 bg-zinc-900 text-white' : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400'
                      }`}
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
                  {availableStorage.map((storage) => (
                    <button
                      key={storage}
                      onClick={() => setSelectedStorage(storage)}
                      className={`px-4 py-2 rounded-lg border text-sm font-medium transition-all ${
                        selectedStorage === storage ? 'border-zinc-900 bg-zinc-900 text-white' : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400'
                      }`}
                    >
                      {storage}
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
                disabled={!inStock}
                onClick={() => {
                  addToCart(
                    {
                      ...product,
                      price: currentPrice,
                      image: selectedVariant?.image || product.image,
                    },
                    {
                      color: selectedColor || null,
                      storage: selectedStorage || null,
                    },
                  );
                  toast.success(`${product.name} додано до кошика`);
                }}
                className="flex-1 bg-blue-600 hover:bg-blue-700 text-white h-14 text-lg rounded-xl shadow-lg shadow-blue-600/20 disabled:opacity-60"
              >
                {inStock ? 'В кошик' : 'Немає в наявності'}
              </Button>
              <Button
                type="button"
                variant="outline"
                className={`h-14 px-4 rounded-xl border-zinc-200 ${isFavorite(product.id) ? 'text-red-500 border-red-300 bg-red-50' : ''}`}
                onClick={async () => {
                  try {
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
            <p>{product.description || 'Опис товару відсутній.'}</p>
          </TabsContent>
          <TabsContent value="specs">
            {product.specs ? (
              <div className="border rounded-xl overflow-hidden">
                {Object.entries(product.specs)
                  .filter(([key]) => key !== 'variants')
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
                  <img src={item.image} alt={item.name} className="w-full h-full object-contain mix-blend-multiply group-hover:scale-105 transition-transform duration-500" />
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
