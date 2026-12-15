import { useSeo } from '@/lib/seo';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Heart, ShoppingCart, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { useAuth } from '@/lib/AuthContext';
import { addToCart } from '@/lib/cart';
import { formatUAH } from '@/lib/currency';
import { getFavoriteVariant } from '@/lib/favorites';
import { fetchFavorites, fetchProducts } from '@/lib/storeApi';
import useFavorites from '@/hooks/useFavorites';

function applyPreferredVariant(product) {
  const preferred = getFavoriteVariant(product.id);
  const variants = Array.isArray(product?.specs?.variants) ? product.specs.variants : [];
  const matchedVariant = preferred
    ? variants.find((variant) =>
        (preferred.sku && variant?.sku === preferred.sku) ||
        (variant?.color === preferred.color && variant?.storage === preferred.storage),
      ) || preferred
    : null;

  if (!matchedVariant) return product;

  return {
    ...product,
    name: matchedVariant.name || product.name,
    productName: product.name,
    price: matchedVariant.price == null ? product.price : Number(matchedVariant.price),
    image: matchedVariant.image || product.image,
    variantSku: matchedVariant.sku || null,
    variantName: matchedVariant.name || product.name,
    selectedColor: matchedVariant.color || null,
    selectedStorage: matchedVariant.storage || null,
  };
}

export default function Favorites() {
  useSeo({ title: 'Обране', description: 'Ваші обрані товари в магазині Мобі-Люкс.', noindex: true });
  const { user } = useAuth();
  const { favoriteIds, isFavorite, toggleFavorite, isAuthorized } = useFavorites();
  const [isLoading, setIsLoading] = useState(true);
  const [authFavoriteProducts, setAuthFavoriteProducts] = useState([]);
  const [allProducts, setAllProducts] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    let ignore = false;

    async function load() {
      setIsLoading(true);
      setError('');
      try {
        if (isAuthorized) {
          const favorites = await fetchFavorites();
          if (!ignore) setAuthFavoriteProducts(favorites);
        } else {
          const products = await fetchProducts();
          if (!ignore) setAllProducts(products);
        }
      } catch (err) {
        if (!ignore) setError(err?.message || 'Не вдалося завантажити обране');
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    load();
    return () => {
      ignore = true;
    };
  }, [isAuthorized]);

  const guestFavorites = useMemo(() => {
    if (isAuthorized) return [];
    const set = new Set(favoriteIds.map((id) => Number(id)));
    return allProducts.filter((product) => set.has(Number(product.id)));
  }, [allProducts, favoriteIds, isAuthorized]);

  const items = (isAuthorized ? authFavoriteProducts : guestFavorites).map(applyPreferredVariant);

  const removeFromFavorites = async (product) => {
    try {
      const nowFavorite = await toggleFavorite(product.id);
      if (!nowFavorite) {
        setAuthFavoriteProducts((prev) => prev.filter((item) => Number(item.id) !== Number(product.id)));
        toast.success('Товар прибрано з обраного');
      } else {
        toast.success('Товар додано в обране');
      }
    } catch (errorMessage) {
      toast.error(errorMessage?.message || 'Не вдалося оновити обране');
    }
  };

  if (isLoading) {
    return (
      <div className="container mx-auto px-4 py-10">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3].map((item) => (
            <div key={item} className="h-64 rounded-2xl border border-zinc-200 bg-white animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="container mx-auto px-4 py-10">
        <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-red-600">{error}</div>
      </div>
    );
  }

  return (
    <div className="container mx-auto px-4 py-10">
      <div className="flex items-center justify-between gap-4 mb-8">
        <div>
          <h1 className="text-3xl font-bold text-zinc-900">Обране</h1>
          <p className="text-zinc-500 mt-2">Тут зібрані товари, які вам сподобались.</p>
        </div>
        {!user ? (
          <Link to="/login" className="text-sm text-orange-600 hover:underline">
            Увійдіть, щоб зберігати обране в акаунті
          </Link>
        ) : null}
      </div>

      {items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-300 bg-white p-12 text-center">
          <div className="mx-auto w-14 h-14 rounded-full bg-zinc-100 flex items-center justify-center text-zinc-500 mb-4">
            <Heart className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-semibold text-zinc-900 mb-2">Список обраного порожній</h2>
          <p className="text-zinc-500 mb-6">Додайте товари з каталогу за допомогою сердечка.</p>
          <Link to="/shop">
            <Button className="bg-orange-500 hover:bg-orange-600 text-white">Перейти в каталог</Button>
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4 sm:gap-5">
          {items.map((product) => (
            <Card key={product.id} className="group border-zinc-200 overflow-hidden hover:shadow-lg transition-shadow">
              <Link to={`/product/${product.slug || product.id}`} className="block aspect-[4/5] bg-zinc-50 p-4">
                <img
                  src={product.image}
                  alt={product.name}
                  className="product-image-contain mix-blend-multiply group-hover:scale-105 transition-transform duration-300"
                />
              </Link>
              <CardContent className="p-4">
                {product.badge ? <Badge className="mb-2 bg-brand-gold font-heading font-bold text-black">{product.badge}</Badge> : null}
                <Link to={`/product/${product.slug || product.id}`} className="block min-h-11 font-medium text-zinc-900 hover:text-orange-600 line-clamp-2">
                  {product.name}
                </Link>
                {(product.selectedColor || product.selectedStorage) ? (
                  <div className="mt-2 text-xs text-zinc-500">
                    {[product.selectedColor, product.selectedStorage].filter(Boolean).join(' / ')}
                  </div>
                ) : null}
                <div className="mt-4 mb-4 text-lg font-bold text-zinc-900">{formatUAH(product.price)}</div>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    className="flex-1 bg-zinc-900 hover:bg-zinc-700 text-white"
                    onClick={() => {
                      addToCart(product, {
                        color: product.selectedColor || null,
                        storage: product.selectedStorage || null,
                        variantSku: product.variantSku || null,
                        variantName: product.variantName || product.name,
                      });
                      toast.success(`${product.name} додано в кошик`);
                    }}
                  >
                    <ShoppingCart className="w-4 h-4 mr-2" />
                    В кошик
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant={isFavorite(product.id) ? 'default' : 'outline'}
                    className={isFavorite(product.id) ? 'bg-red-500 hover:bg-red-600 text-white' : ''}
                    onClick={() => removeFromFavorites(product)}
                  >
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
