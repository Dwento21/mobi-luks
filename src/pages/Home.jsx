import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { ShieldCheck, Truck, HeadphonesIcon, ArrowRight, Star, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { buildCategoryShopPath, getCanonicalCategoryLabel, getCategoryAliasCandidates, isAccessoriesCategory, isSmartphonesCategory, resolveCategoryAlias } from '@/lib/category';
import { fetchProductCategories, fetchProductsPage, fetchSiteSettings } from '@/lib/storeApi';
import { addToCart } from '@/lib/cart';
import { formatUAH } from '@/lib/currency';

function ProductCard({ product }) {
  return (
    <Link to={`/product/${product.id}`} className="group">
      <Card className="h-full overflow-hidden border-zinc-200 transition-all duration-300 hover:shadow-lg">
        <div className="relative aspect-square bg-zinc-50 p-6 flex items-center justify-center">
          {product.badge ? <Badge className="absolute top-4 left-4 z-10 bg-zinc-900 text-white">{product.badge}</Badge> : null}
          <img
            src={product.image}
            alt={product.name}
              className="product-image-contain mix-blend-multiply transition-transform duration-500 group-hover:scale-105"
          />
        </div>
        <CardContent className="p-5">
          <h3 className="mb-2 line-clamp-1 text-lg font-semibold text-zinc-900 transition-colors group-hover:text-blue-600">{product.name}</h3>
          <div className="mb-4 flex items-center gap-2">
            <span className="text-xl font-bold text-zinc-900">{formatUAH(product.price)}</span>
            {product.oldPrice ? <span className="text-sm text-zinc-400 line-through">{formatUAH(product.oldPrice)}</span> : null}
          </div>
          <button
            onClick={(event) => {
              event.preventDefault();
              addToCart(product);
              toast.success(`${product.name} додано до кошика`);
            }}
            className="inline-flex h-9 w-full items-center justify-center rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-600"
          >
            В кошик
          </button>
        </CardContent>
      </Card>
    </Link>
  );
}

const HOME_ACCESSORY_KEYWORDS = [
  'accessories',
  'accessory',
  'charger',
  'charge',
  'headphone',
  'headphones',
  'airpods',
  'cable',
  'adapter',
  'case',
  'аксесуар',
  'аксесуари',
  'навуш',
  'заряд',
  'кабель',
  'перехідник',
  'адаптер',
  'чохол',
];

function isHomeAccessoryProduct(product) {
  const haystack = [
    product?.category,
    product?.name,
    product?.brand,
    product?.description,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  return isAccessoriesCategory(product?.category) || HOME_ACCESSORY_KEYWORDS.some((keyword) => haystack.includes(keyword));
}

function productMatchesCategory(product, category) {
  const aliases = getCategoryAliasCandidates(category).map((item) => item.toLowerCase());
  const productCategory = String(product?.category || '').trim().toLowerCase();
  return aliases.some((alias) => alias === productCategory);
}

function pickHomeCategoryProducts(products, categories) {
  const pickedIds = new Set();
  const selected = [];

  categories.forEach((category) => {
    const product = products.find((item) => !pickedIds.has(String(item.id)) && productMatchesCategory(item, category));
    if (!product) return;

    pickedIds.add(String(product.id));
    selected.push(product);
  });

  if (selected.length >= 3) return selected.slice(0, 3);

  products
    .filter(isHomeAccessoryProduct)
    .forEach((product) => {
      if (selected.length >= 3 || pickedIds.has(String(product.id))) return;
      pickedIds.add(String(product.id));
      selected.push(product);
    });

  return selected.slice(0, 3);
}

async function fetchHomeProductsSample(filters = {}, sort = 'new', pageSize = 12) {
  const payload = await fetchProductsPage(filters, { page: 1, pageSize, sort });
  return payload.products || [];
}

async function fetchHomeAccessories(categories = []) {
  const categoryCandidates = categories.length ? categories : [getCanonicalCategoryLabel('accessories')];
  const batches = await Promise.all(
    categoryCandidates.slice(0, 3).map((category) => (
      fetchHomeProductsSample({ category }, 'popular', 3).catch(() => [])
    )),
  );

  const products = batches.flat();
  if (products.length) return products;

  return fetchHomeProductsSample({}, 'popular', 12);
}

export default function Home() {
  const [isLoading, setIsLoading] = useState(true);
  const [sections, setSections] = useState({
    latestProducts: [],
    bestProducts: [],
    accessories: [],
  });
  const [sectionCategories, setSectionCategories] = useState({
    smartphones: '',
    accessories: '',
  });

  useEffect(() => {
    let ignore = false;

    async function load() {
      setIsLoading(true);

      try {
        const [categories, siteSettings] = await Promise.all([
          fetchProductCategories().catch(() => []),
          fetchSiteSettings().catch(() => ({ homePage: { homeAccessoryCategories: [] } })),
        ]);
        const smartphonesCategory = resolveCategoryAlias(categories, 'smartphones');
        const homeAccessoryCategories = siteSettings?.homePage?.homeAccessoryCategories || [];

        const [latestPayload, bestPayload, accessoryCandidates] = await Promise.all([
          fetchProductsPage(
            smartphonesCategory ? { category: smartphonesCategory } : {},
            { page: 1, pageSize: smartphonesCategory ? 4 : 12, sort: 'new' },
          ),
          fetchProductsPage(
            smartphonesCategory ? { category: smartphonesCategory } : {},
            { page: 1, pageSize: smartphonesCategory ? 4 : 12, sort: 'popular' },
          ),
          fetchHomeAccessories(homeAccessoryCategories),
        ]);

        const latestProducts = smartphonesCategory
          ? latestPayload.products
          : latestPayload.products.filter((product) => isSmartphonesCategory(product.category)).slice(0, 4);

        const bestProducts = smartphonesCategory
          ? bestPayload.products
          : bestPayload.products.filter((product) => isSmartphonesCategory(product.category)).slice(0, 4);

        const accessoriesProducts = pickHomeCategoryProducts(accessoryCandidates, homeAccessoryCategories);

        if (!ignore) {
          setSections({
            latestProducts,
            bestProducts,
            accessories: accessoriesProducts,
          });
          setSectionCategories({
            smartphones: smartphonesCategory || (latestProducts.length || bestProducts.length ? getCanonicalCategoryLabel('smartphones') : ''),
            accessories: homeAccessoryCategories[0] || (accessoriesProducts.length ? getCanonicalCategoryLabel('accessories') : ''),
          });
        }
      } catch (error) {
        if (!ignore) {
          setSections({
            latestProducts: [],
            bestProducts: [],
            accessories: [],
          });
          setSectionCategories({
            smartphones: '',
            accessories: '',
          });
          toast.error(error?.message || 'Не вдалося завантажити товари для головної сторінки');
        }
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    load();
    return () => {
      ignore = true;
    };
  }, []);

  const smartphonesPath = buildCategoryShopPath(sectionCategories.smartphones);

  return (
    <div className="flex flex-col gap-16 pb-16">
      <section className="relative overflow-hidden bg-zinc-950 text-white">
        <div className="absolute inset-0 z-0 bg-gradient-to-r from-blue-900/20 to-zinc-900/20" />
        <div className="container relative z-10 mx-auto flex flex-col items-center gap-12 px-6 py-20 md:px-7 md:flex-row md:py-32 xl:px-9">
          <div className="flex-1 space-y-6 text-center md:text-left">
            <Badge className="border-none bg-blue-600 px-3 py-1 text-sm text-white hover:bg-blue-700">Весняний розпродаж розпочато</Badge>
            <h1 className="text-5xl font-bold leading-[1.1] tracking-tight md:text-7xl">
              Оновіть своє <br className="hidden md:block" />
              <span className="bg-gradient-to-r from-orange-400 to-orange-600 bg-clip-text text-transparent">техно-життя.</span>
            </h1>
            <p className="mx-auto max-w-lg text-lg text-zinc-400 md:mx-0 md:text-xl">Світ мобільного спілкування та корисних аксесуарів в одному магазині.</p>
            <div className="flex flex-col justify-center gap-4 pt-4 sm:flex-row md:justify-start">
              <Link to={smartphonesPath}>
                <Button size="lg" className="animated-buy-border h-14 w-full rounded-full bg-blue-600 px-8 text-lg text-white hover:bg-blue-700 sm:w-auto">
                  Купити зараз
                </Button>
              </Link>
              <Link to="/shop">
                <Button
                  size="lg"
                  variant="outline"
                  className="h-14 w-full rounded-full border-zinc-700 bg-white px-8 text-lg text-zinc-900 hover:bg-zinc-800 hover:text-white sm:w-auto"
                >
                  Дивитися каталог
                </Button>
              </Link>
            </div>
          </div>

          <div className="group w-full max-w-lg flex-1 lg:-ml-24 lg:max-w-2xl xl:-ml-32">
            <div className="relative rotate-[-6deg] transition-transform duration-500 ease-out group-hover:rotate-0">
              <div className="absolute -inset-4 rounded-[2rem] bg-gradient-to-r from-blue-500/15 to-cyan-400/15 blur-2xl" />
              <div className="relative rounded-[2rem] border-2 border-orange-500 bg-white/95 p-1 shadow-2xl sm:p-3">
                <img
                  src="/home-photo.gif"
                  alt="Смартфон, навушники та сучасна техніка"
                  className="aspect-[16/10] w-full rounded-2xl object-cover"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="container relative z-20 mx-auto -mt-24 px-4">
        <div className="rounded-2xl border border-zinc-100 bg-white p-6 shadow-xl md:p-8">
          <div className="grid grid-cols-2 gap-6 md:grid-cols-4 md:gap-8">
            <div className="flex flex-col items-center gap-3 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-blue-50 text-blue-600">
                <ShieldCheck className="h-6 w-6" />
              </div>
              <div>
                <h3 className="font-semibold text-zinc-900">Офіційна продукція</h3>
                <p className="text-sm text-zinc-500">100% оригінал</p>
              </div>
            </div>
            <div className="flex flex-col items-center gap-3 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-blue-50 text-blue-600">
                <ShieldCheck className="h-6 w-6" />
              </div>
              <div>
                <h3 className="font-semibold text-zinc-900">Гарантія 1 рік</h3>
                <p className="text-sm text-zinc-500">Повне покриття</p>
              </div>
            </div>
            <div className="flex flex-col items-center gap-3 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-blue-50 text-blue-600">
                <Truck className="h-6 w-6" />
              </div>
              <div>
                <h3 className="font-semibold text-zinc-900">Швидка доставка</h3>
                <p className="text-sm text-zinc-500">Відправка наступного дня</p>
              </div>
            </div>
            <div className="flex flex-col items-center gap-3 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-blue-50 text-blue-600">
                <HeadphonesIcon className="h-6 w-6" />
              </div>
              <div>
                <h3 className="font-semibold text-zinc-900">Підтримка 24/7</h3>
                <p className="text-sm text-zinc-500">Завжди готові допомогти</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="container mx-auto px-6 md:px-7 xl:px-9">
        <div className="mb-9 flex items-end justify-between">
          <div>
            <h2 className="mb-2 text-3xl font-bold tracking-tight text-zinc-900">Нові смартфони</h2>
            <p className="text-zinc-500">Товари з бази даних у реальному часі.</p>
          </div>
          <Link to={smartphonesPath} className="hidden items-center gap-2 font-medium text-blue-600 hover:text-blue-700 md:flex">
            Дивитись всі <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        {isLoading ? (
          <div className="flex h-56 items-center justify-center">
            <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
          </div>
        ) : sections.latestProducts.length ? (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {sections.latestProducts.map((product) => (
              <ProductCard key={`latest-${product.id}`} product={product} />
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center text-zinc-500">
            Смартфони поки не додані до цієї категорії.
          </div>
        )}
      </section>

      <section className="container mx-auto px-5 md:px-6 xl:px-8">
        <div className="mb-8 flex items-end justify-between">
          <div>
            <h2 className="mb-2 text-3xl font-bold tracking-tight text-zinc-900">Хіти продажу</h2>
            <p className="text-zinc-500">Формуються за рейтингом і відгуками клієнтів.</p>
          </div>
        </div>

        {sections.bestProducts.length ? (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {sections.bestProducts.map((product) => (
              <ProductCard key={`best-${product.id}`} product={product} />
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center text-zinc-500">
            Для цієї категорії ще немає популярних товарів.
          </div>
        )}
      </section>

      <section className="bg-zinc-100 py-12">
        <div className="container mx-auto px-5 md:px-6 xl:px-8">
          <div className="mx-auto mb-8 max-w-xl text-center">
            <h2 className="mb-3 text-2xl font-bold tracking-tight text-zinc-900">Необхідні аксесуари</h2>
            <p className="text-base text-zinc-500">Добірка корисних аксесуарів до ваших покупок.</p>
          </div>

          {sections.accessories.length ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {sections.accessories.map((acc) => (
                <Link to={`/product/${acc.id}`} key={acc.id} className="group relative aspect-[16/10] overflow-hidden rounded-xl bg-white">
                  <img src={acc.image} alt={acc.name} className="absolute inset-0 h-full w-full object-contain p-5 transition-transform duration-700 group-hover:scale-105" />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent" />
                  <div className="absolute right-0 bottom-0 left-0 p-5">
                    <p className="mb-1 text-xs font-medium uppercase tracking-wider text-blue-300">{acc.brand}</p>
                    <h3 className="mb-3 line-clamp-2 text-lg font-bold text-white">{acc.name}</h3>
                    <span className="inline-flex items-center gap-2 text-sm font-medium text-white transition-all group-hover:gap-3">
                      Купити зараз <ArrowRight className="h-4 w-4" />
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center text-zinc-500">
              Аксесуари поки не додані до окремої категорії.
            </div>
          )}
        </div>
      </section>

      <section className="container mx-auto px-6 md:px-7 xl:px-9">
        <div className="mb-12 text-center">
          <h2 className="mb-4 text-3xl font-bold tracking-tight text-zinc-900">Улюбленці клієнтів</h2>
          <div className="flex items-center justify-center gap-2 text-xl font-bold text-zinc-900">
            4.9 <Star className="h-5 w-5 fill-yellow-400 text-yellow-400" /> рейтинг
          </div>
        </div>
      </section>
    </div>
  );
}
