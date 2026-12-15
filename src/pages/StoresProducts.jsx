import { useSeo } from '@/lib/seo';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, PackageCheck, ShoppingCart, Smartphone, Store } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import PaginationControls from '@/components/PaginationControls';
import { addToCart } from '@/lib/cart';
import { hasProductPhoto } from '@/lib/images';
import { formatUAH } from '@/lib/currency';
import { fetchHomeSummary, fetchProductsInStores } from '@/lib/storeApi';

const PAGE_SIZE = 24;
const ALL_STORES = '';

// Короткий рядок головних характеристик на картці (з'явиться, коли в товару заповнені характеристики)
function keySpecs(product) {
  const specs = product?.specs && typeof product.specs === 'object' ? product.specs : {};
  const pick = (...keys) => keys.map((key) => specs[key]).find((value) => value != null && String(value).trim() !== '');
  const memory = [pick('ram', 'RAM'), pick('storage', 'memory')].filter(Boolean).join('/');
  return [pick('screen', 'display'), memory, pick('battery'), pick('camera')].filter(Boolean).join(' · ');
}

function hasRealImage(product) {
  return hasProductPhoto(product?.image);
}

export default function StoresProducts() {
  useSeo({ title: 'Телефони в наявності в магазинах Городенки', description: 'Перегляньте, які смартфони є в наявності в кожному магазині Мобі-Люкс у Городенці, і заберіть замовлення без очікування.' });
  const [stores, setStores] = useState([]);
  const [totalInStores, setTotalInStores] = useState(null);
  const [selectedStoreId, setSelectedStoreId] = useState(ALL_STORES);
  const [products, setProducts] = useState([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalProducts, setTotalProducts] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [appendMode, setAppendMode] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    fetchHomeSummary()
      .then((summary) => setStores(summary.stores))
      .catch(() => {});
  }, []);

  useEffect(() => {
    setPage(1);
    setAppendMode(false);
  }, [selectedStoreId]);

  useEffect(() => {
    let ignore = false;

    async function load() {
      setError('');
      setIsLoading(page === 1 && !appendMode);
      setIsLoadingMore(page > 1 && appendMode);

      try {
        const payload = await fetchProductsInStores({ storeId: selectedStoreId }, { page, pageSize: PAGE_SIZE });
        if (ignore) return;

        setProducts((current) => {
          if (!appendMode || page === 1) return payload.products;
          const seen = new Set(current.map((product) => String(product.id)));
          return [...current, ...payload.products.filter((product) => !seen.has(String(product.id)))];
        });
        setTotalPages(payload.totalPages);
        setTotalProducts(payload.total);
        if (selectedStoreId === ALL_STORES) setTotalInStores(payload.total);
      } catch (loadError) {
        if (!ignore) setError(loadError?.message || 'Не вдалося завантажити товари');
      } finally {
        if (!ignore) {
          setIsLoading(false);
          setIsLoadingMore(false);
        }
      }
    }

    load();
    return () => {
      ignore = true;
    };
  }, [appendMode, page, selectedStoreId]);

  const selectStore = (storeId) => {
    setSelectedStoreId(storeId);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const chips = [
    { id: ALL_STORES, label: 'Усі магазини', count: totalInStores },
    ...stores.map((store) => ({ id: store.id, label: store.name, count: store.productCount })),
  ];
  const selectedStore = stores.find((store) => store.id === selectedStoreId);

  return (
    <div className="bg-zinc-50 pb-12">
      <section className="border-b border-zinc-200 bg-white">
        <div className="container mx-auto px-4 py-8">
          <div className="flex flex-col gap-3">
            <div className="inline-flex w-fit items-center gap-2 rounded-full bg-orange-50 px-3 py-1 text-sm font-medium text-orange-700">
              <Store className="h-4 w-4" />
              Наявність у фізичних магазинах
            </div>
            <h1 className="text-3xl font-black tracking-tight text-zinc-950 md:text-4xl">Товари в магазинах</h1>
            <p className="max-w-3xl text-zinc-600">
              Усе, що зараз є в наявності в наших магазинах. Відкрийте товар, щоб побачити, де саме його можна забрати.
            </p>
          </div>
        </div>
      </section>

      <div className="container mx-auto px-4 py-6">
        <div className="mb-4 flex flex-wrap gap-2">
          {chips.map((chip) => (
            <button
              key={chip.id || 'all'}
              type="button"
              onClick={() => selectStore(chip.id)}
              className={`rounded-xl border px-4 py-2 text-sm font-semibold transition ${
                chip.id === selectedStoreId
                  ? 'border-orange-500 bg-orange-500 text-white shadow-sm shadow-orange-500/20'
                  : 'border-zinc-200 bg-white text-zinc-700 hover:border-orange-300 hover:text-orange-600'
              }`}
            >
              {chip.label}
              {chip.count != null ? <span className={`ml-2 text-xs ${chip.id === selectedStoreId ? 'text-white/80' : 'text-zinc-400'}`}>{chip.count}</span> : null}
            </button>
          ))}
        </div>

        <div className="mb-4 flex items-center gap-2 rounded-2xl border border-zinc-200 bg-white p-4 text-sm text-zinc-600">
          <PackageCheck className="h-4 w-4 text-green-600" />
          {selectedStore ? <>У магазині «{selectedStore.name}», {selectedStore.address}: </> : <>Знайдено в магазинах: </>}
          <span className="font-bold text-zinc-900">{totalProducts}</span>
        </div>

        {isLoading ? (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
            {Array.from({ length: 8 }).map((_, index) => (
              <div key={index} className="animate-pulse rounded-2xl border border-zinc-200 bg-white p-3">
                <div className="mb-3 aspect-[4/3] rounded-xl bg-zinc-200" />
                <div className="mb-2 h-4 rounded bg-zinc-200" />
                <div className="h-4 w-2/3 rounded bg-zinc-200" />
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="rounded-2xl border border-red-200 bg-white p-8 text-center text-red-600">{error}</div>
        ) : products.length === 0 ? (
          <div className="rounded-2xl border border-zinc-200 bg-white p-10 text-center">
            <Store className="mx-auto mb-3 h-10 w-10 text-zinc-400" />
            <h3 className="mb-2 text-lg font-bold text-zinc-900">Товарів у наявності поки немає</h3>
            <p className="text-zinc-500">Після синхронізації залишків з 1С тут з’являться актуальні товари.</p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
              {products.map((product) => (
                <article key={product.id} className="group flex flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white transition hover:shadow-lg">
                  <Link to={`/product/${product.slug || product.id}`} className="flex h-40 items-center justify-center bg-zinc-50 p-3">
                    {hasRealImage(product) ? (
                      <img src={product.image} alt={product.name} loading="lazy" className="h-full w-full object-contain mix-blend-multiply transition duration-300 group-hover:scale-105" />
                    ) : (
                      <Smartphone className="h-14 w-14 text-zinc-300" strokeWidth={1.25} />
                    )}
                  </Link>
                  <div className="flex flex-1 flex-col p-3">
                    <Link to={`/product/${product.slug || product.id}`} className="line-clamp-2 min-h-[2.5rem] text-sm font-semibold text-zinc-900 hover:text-orange-600">
                      {product.name}
                    </Link>
                    {keySpecs(product) ? <p className="mt-2 line-clamp-2 text-xs text-zinc-500">{keySpecs(product)}</p> : null}
                    <div className="mt-auto flex items-end justify-between gap-2 pt-3">
                      <p className="text-lg font-black text-zinc-950">{formatUAH(product.price)}</p>
                      <Button
                        size="icon"
                        className="rounded-xl"
                        aria-label="В кошик"
                        onClick={() => {
                          addToCart(product);
                          toast.success('Товар додано в кошик');
                        }}
                      >
                        <ShoppingCart className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </article>
              ))}
            </div>

            <div className="mt-8 flex flex-col items-center gap-5">
              {page < totalPages ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="h-12 rounded-xl px-6 font-semibold text-orange-700 hover:bg-orange-50"
                  disabled={isLoadingMore}
                  onClick={() => {
                    setAppendMode(true);
                    setPage((currentPage) => Math.min(totalPages, currentPage + 1));
                  }}
                >
                  {isLoadingMore ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  Показати ще
                </Button>
              ) : null}

              <PaginationControls
                page={page}
                totalPages={totalPages}
                onPageChange={(nextPage) => {
                  setAppendMode(false);
                  setPage(nextPage);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
