import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, MapPin, PackageCheck, ShoppingCart, Store } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import PaginationControls from '@/components/PaginationControls';
import { addToCart } from '@/lib/cart';
import { formatUAH } from '@/lib/currency';
import { fetchStoreProductsPage, fetchStores } from '@/lib/storeApi';

const PAGE_SIZE = 12;

export default function StoresProducts() {
  const [stores, setStores] = useState([]);
  const [selectedStoreId, setSelectedStoreId] = useState('');
  const [products, setProducts] = useState([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalProducts, setTotalProducts] = useState(0);
  const [isLoadingStores, setIsLoadingStores] = useState(true);
  const [isLoadingProducts, setIsLoadingProducts] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [appendMode, setAppendMode] = useState(false);
  const [error, setError] = useState('');

  const selectedStore = useMemo(
    () => stores.find((store) => store.id === selectedStoreId) || null,
    [stores, selectedStoreId],
  );

  useEffect(() => {
    let ignore = false;

    async function loadStores() {
      setIsLoadingStores(true);
      setError('');

      try {
        const nextStores = await fetchStores();
        if (ignore) return;
        setStores(nextStores);
        setSelectedStoreId((current) => current || nextStores[0]?.id || '');
      } catch (loadError) {
        if (!ignore) setError(loadError?.message || 'Не вдалося завантажити магазини');
      } finally {
        if (!ignore) setIsLoadingStores(false);
      }
    }

    loadStores();
    return () => {
      ignore = true;
    };
  }, []);

  useEffect(() => {
    setPage(1);
    setAppendMode(false);
    setProducts([]);
  }, [selectedStoreId]);

  useEffect(() => {
    if (!selectedStoreId) return undefined;

    let ignore = false;

    async function loadProducts() {
      setError('');
      setIsLoadingProducts(page === 1 && !appendMode);
      setIsLoadingMore(page > 1 && appendMode);

      try {
        const payload = await fetchStoreProductsPage(selectedStoreId, {
          page,
          pageSize: PAGE_SIZE,
        });

        if (ignore) return;

        setProducts((currentProducts) => {
          if (!appendMode || page === 1) return payload.products;
          const seen = new Set(currentProducts.map((product) => String(product.id)));
          return [
            ...currentProducts,
            ...payload.products.filter((product) => !seen.has(String(product.id))),
          ];
        });
        setTotalPages(payload.totalPages);
        setTotalProducts(payload.total);
      } catch (loadError) {
        if (!ignore) setError(loadError?.message || 'Не вдалося завантажити товари магазину');
      } finally {
        if (!ignore) {
          setIsLoadingProducts(false);
          setIsLoadingMore(false);
        }
      }
    }

    loadProducts();
    return () => {
      ignore = true;
    };
  }, [appendMode, page, selectedStoreId]);

  const changeStore = (storeId) => {
    setSelectedStoreId(storeId);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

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
              Виберіть магазин, щоб побачити тільки ті товари, які реально є в наявності саме в цій точці.
            </p>
          </div>
        </div>
      </section>

      <div className="container mx-auto px-4 py-6">
        <div className="mb-5 rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm">
          <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-lg font-bold text-zinc-900">Оберіть магазин</h2>
              {selectedStore ? (
                <p className="mt-1 flex items-center gap-1 text-sm text-zinc-500">
                  <MapPin className="h-4 w-4 text-orange-500" />
                  {selectedStore.name}, {selectedStore.address}
                </p>
              ) : null}
            </div>

            <select
              value={selectedStoreId}
              onChange={(event) => changeStore(event.target.value)}
              className="h-11 rounded-xl border border-zinc-200 bg-white px-3 text-sm font-medium outline-none focus:border-orange-400"
              disabled={isLoadingStores || stores.length === 0}
            >
              {stores.map((store) => (
                <option key={store.id} value={store.id}>
                  {store.name} ({store.address})
                </option>
              ))}
            </select>
          </div>

          <div className="hidden flex-wrap gap-2 md:flex">
            {stores.map((store) => (
              <button
                key={store.id}
                type="button"
                onClick={() => changeStore(store.id)}
                className={`rounded-xl border px-4 py-2 text-sm font-semibold transition ${
                  store.id === selectedStoreId
                    ? 'border-orange-500 bg-orange-500 text-white shadow-sm shadow-orange-500/20'
                    : 'border-zinc-200 bg-white text-zinc-700 hover:border-orange-300 hover:text-orange-600'
                }`}
              >
                {store.name}
              </button>
            ))}
          </div>
        </div>

        <div className="mb-4 flex items-center justify-between rounded-2xl border border-zinc-200 bg-white p-4">
          <div className="flex items-center gap-2 text-sm text-zinc-600">
            <PackageCheck className="h-4 w-4 text-green-600" />
            Знайдено в цьому магазині: <span className="font-bold text-zinc-900">{totalProducts}</span>
          </div>
        </div>

        {isLoadingProducts || isLoadingStores ? (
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
            <h3 className="mb-2 text-lg font-bold text-zinc-900">У цьому магазині товарів поки немає</h3>
            <p className="text-zinc-500">Після синхронізації залишків з 1С тут з’являться актуальні товари.</p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
              {products.map((product) => (
                <article key={product.id} className="group overflow-hidden rounded-2xl border border-zinc-200 bg-white transition hover:shadow-lg">
                  <Link to={`/product/${product.id}`} className="block bg-zinc-50 p-3">
                    <img
                      src={product.image}
                      alt={product.name}
                      loading="lazy"
                      className="mx-auto h-36 w-full object-contain mix-blend-multiply transition duration-300 group-hover:scale-105 md:h-40"
                    />
                  </Link>
                  <div className="p-3">
                    <Link to={`/product/${product.id}`} className="line-clamp-2 min-h-[2.5rem] text-sm font-semibold text-zinc-900 hover:text-orange-600">
                      {product.name}
                    </Link>
                    <div className="mt-3 flex items-end justify-between gap-2">
                      <div>
                        <p className="text-lg font-black text-zinc-950">{formatUAH(product.price)}</p>
                        <p className="text-xs font-medium text-green-700">У магазині: {product.storeStock} шт.</p>
                      </div>
                      <Button
                        size="icon"
                        className="rounded-xl"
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
                  className="h-12 rounded-xl px-6 font-semibold text-blue-700 hover:bg-blue-50"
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
