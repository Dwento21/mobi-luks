import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ShieldCheck, Truck, HeadphonesIcon, ArrowRight, Star, Loader2, Heart } from 'lucide-react';
import { fetchProducts } from '@/lib/storeApi';
import { addToCart } from '@/lib/cart';
import { formatUAH } from '@/lib/currency';
import useFavorites from '@/hooks/useFavorites';

function ProductCard({ product, isFavorite, onToggleFavorite }) {
  return (
    <Link to={`/product/${product.id}`} className="group">
      <Card className="h-full border-zinc-200 overflow-hidden hover:shadow-lg transition-all duration-300">
        <div className="relative aspect-square p-6 bg-zinc-50 flex items-center justify-center">
          {product.badge ? <Badge className="absolute top-4 left-4 bg-zinc-900 text-white z-10">{product.badge}</Badge> : null}
          <button
            type="button"
            onClick={async (event) => {
              event.preventDefault();
              event.stopPropagation();
              await onToggleFavorite(product.id);
            }}
            className={`absolute top-4 right-4 w-9 h-9 rounded-full border border-zinc-200 bg-white flex items-center justify-center transition-colors ${
              isFavorite ? 'text-red-500 bg-red-50' : 'text-zinc-500 hover:text-red-500 hover:bg-red-50'
            }`}
            title={isFavorite ? 'Прибрати з обраного' : 'Додати в обране'}
          >
            <Heart className={`w-4 h-4 ${isFavorite ? 'fill-red-500' : ''}`} />
          </button>
          <img src={product.image} alt={product.name} className="w-full h-full object-contain group-hover:scale-105 transition-transform duration-500 mix-blend-multiply" />
        </div>
        <CardContent className="p-5">
          <h3 className="font-semibold text-lg text-zinc-900 mb-2 line-clamp-1 group-hover:text-blue-600 transition-colors">{product.name}</h3>
          <div className="flex items-center gap-2 mb-4">
            <span className="text-xl font-bold text-zinc-900">{formatUAH(product.price)}</span>
            {product.oldPrice ? <span className="text-sm text-zinc-400 line-through">{formatUAH(product.oldPrice)}</span> : null}
          </div>
          <button
            onClick={(e) => {
              e.preventDefault();
              addToCart(product);
              toast.success(`${product.name} додано до кошика`);
            }}
            className="w-full bg-zinc-900 hover:bg-blue-600 text-white transition-colors h-9 inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-medium"
          >
            В кошик
          </button>
        </CardContent>
      </Card>
    </Link>
  );
}

export default function Home() {
  const [isLoading, setIsLoading] = useState(true);
  const [products, setProducts] = useState([]);
  const { isFavorite, toggleFavorite } = useFavorites();

  const handleToggleFavorite = async (productId) => {
    try {
      const nowFavorite = await toggleFavorite(productId);
      toast.success(nowFavorite ? 'Товар додано в обране' : 'Товар прибрано з обраного');
    } catch (error) {
      toast.error(error?.message || 'Не вдалося оновити обране');
    }
  };

  useEffect(() => {
    let ignore = false;

    async function load() {
      setIsLoading(true);
      try {
        const data = await fetchProducts();
        if (!ignore) setProducts(data);
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    load();
    return () => {
      ignore = true;
    };
  }, []);

  const latestProducts = useMemo(() => {
    return [...products].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)).slice(0, 4);
  }, [products]);

  const bestProducts = useMemo(() => {
    return [...products].sort((a, b) => b.rating - a.rating || b.reviews - a.reviews).slice(0, 4);
  }, [products]);

  const accessories = useMemo(() => products.filter((p) => p.category === 'accessories').slice(0, 3), [products]);

  return (
    <div className="flex flex-col gap-16 pb-16">
      <section className="relative bg-zinc-950 text-white overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-r from-blue-900/20 to-zinc-900/20 z-0" />
        <div className="container mx-auto px-4 py-20 md:py-32 relative z-10 flex flex-col md:flex-row items-center gap-12">
          <div className="flex-1 space-y-6 text-center md:text-left">
            <Badge className="bg-blue-600 hover:bg-blue-700 text-white border-none px-3 py-1 text-sm">Весняний розпродаж розпочато</Badge>
            <h1 className="text-5xl md:text-7xl font-bold tracking-tight leading-[1.1]">
              Оновіть своє <br className="hidden md:block" />
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-orange-400 to-orange-600">техно-життя.</span>
            </h1>
            <p className="text-lg md:text-xl text-zinc-400 max-w-lg mx-auto md:mx-0">
              Світ мобільного спілкування
            </p>
            <div className="flex flex-col sm:flex-row gap-4 justify-center md:justify-start pt-4">
              <Link to="/shop?category=smartphones">
                <Button size="lg" className="w-full sm:w-auto bg-blue-600 hover:bg-blue-700 text-white h-14 px-8 text-lg rounded-full">
                  Купити зараз
                </Button>
              </Link>
              <Link to="/shop">
                <Button size="lg" variant="outline" className="w-full sm:w-auto h-14 px-8 text-lg rounded-full border-zinc-700 text-zinc-300 hover:bg-zinc-800 hover:text-white">
                  Дивитись каталог
                </Button>
              </Link>
            </div>
          </div>

          <div className="flex-1 w-full max-w-md lg:max-w-lg group">
            <div className="relative transition-transform duration-500 ease-out rotate-[-6deg] group-hover:rotate-0">
              <div className="absolute -inset-4 bg-gradient-to-r from-blue-500/15 to-cyan-400/15 blur-2xl rounded-[2rem]" />
              <div className="relative bg-white/95 rounded-[2rem] p-3 sm:p-4 border border-white/40 shadow-2xl">
                <img
                  src="https://images.unsplash.com/photo-1625842268584-8f3296236761?auto=format&fit=crop&q=80&w=1400"
                  alt="Смартфони, ноутбук та сучасна техніка"
                  className="w-full aspect-[16/10] object-cover rounded-2xl"
                />
                <div className="grid grid-cols-2 gap-3 mt-3">
                  <img
                    src="https://images.unsplash.com/photo-1598327105666-5b89351aff97?auto=format&fit=crop&q=80&w=900"
                    alt="Сучасний смартфон"
                    className="w-full aspect-[4/3] object-cover rounded-xl"
                  />
                  <img
                    src="https://images.unsplash.com/photo-1545127398-14699f92334b?auto=format&fit=crop&q=80&w=900"
                    alt="Навушники та аксесуари"
                    className="w-full aspect-[4/3] object-cover rounded-xl"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="container mx-auto px-4 -mt-24 relative z-20">
        <div className="bg-white rounded-2xl shadow-xl border border-zinc-100 p-6 md:p-8">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-6 md:gap-8">
            <div className="flex flex-col items-center text-center gap-3">
              <div className="w-12 h-12 bg-blue-50 text-blue-600 rounded-full flex items-center justify-center"><ShieldCheck className="w-6 h-6" /></div>
              <div><h3 className="font-semibold text-zinc-900">Офіційна продукція</h3><p className="text-sm text-zinc-500">100% оригінал</p></div>
            </div>
            <div className="flex flex-col items-center text-center gap-3">
              <div className="w-12 h-12 bg-blue-50 text-blue-600 rounded-full flex items-center justify-center"><ShieldCheck className="w-6 h-6" /></div>
              <div><h3 className="font-semibold text-zinc-900">Гарантія 1 рік</h3><p className="text-sm text-zinc-500">Повне покриття</p></div>
            </div>
            <div className="flex flex-col items-center text-center gap-3">
              <div className="w-12 h-12 bg-blue-50 text-blue-600 rounded-full flex items-center justify-center"><Truck className="w-6 h-6" /></div>
              <div><h3 className="font-semibold text-zinc-900">Швидка доставка</h3><p className="text-sm text-zinc-500">Відправка наступного дня</p></div>
            </div>
            <div className="flex flex-col items-center text-center gap-3">
              <div className="w-12 h-12 bg-blue-50 text-blue-600 rounded-full flex items-center justify-center"><HeadphonesIcon className="w-6 h-6" /></div>
              <div><h3 className="font-semibold text-zinc-900">Підтримка 24/7</h3><p className="text-sm text-zinc-500">Завжди готові допомогти</p></div>
            </div>
          </div>
        </div>
      </section>

      <section className="container mx-auto px-4">
        <div className="flex justify-between items-end mb-8">
          <div>
            <h2 className="text-3xl font-bold tracking-tight text-zinc-900 mb-2">Нові смартфони</h2>
            <p className="text-zinc-500">Товари з бази даних у реальному часі.</p>
          </div>
          <Link to="/shop?category=smartphones" className="hidden md:flex items-center gap-2 text-blue-600 font-medium hover:text-blue-700">
            Дивитись всі <ArrowRight className="w-4 h-4" />
          </Link>
        </div>

        {isLoading ? (
          <div className="h-56 flex items-center justify-center">
            <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {latestProducts.map((product) => (
              <ProductCard
                key={`latest-${product.id}`}
                product={product}
                isFavorite={isFavorite(product.id)}
                onToggleFavorite={handleToggleFavorite}
              />
            ))}
          </div>
        )}
      </section>

      <section className="container mx-auto px-4">
        <div className="flex justify-between items-end mb-8">
          <div>
            <h2 className="text-3xl font-bold tracking-tight text-zinc-900 mb-2">Хіти продажу</h2>
            <p className="text-zinc-500">Формується за рейтингом і відгуками з БД.</p>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {bestProducts.map((product) => (
            <ProductCard
              key={`best-${product.id}`}
              product={product}
              isFavorite={isFavorite(product.id)}
              onToggleFavorite={handleToggleFavorite}
            />
          ))}
        </div>
      </section>

      <section className="bg-zinc-100 py-20">
        <div className="container mx-auto px-4">
          <div className="text-center max-w-2xl mx-auto mb-12">
            <h2 className="text-3xl font-bold tracking-tight text-zinc-900 mb-4">Необхідні аксесуари</h2>
            <p className="text-zinc-500 text-lg">Також завантажуються з бази даних.</p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {accessories.map((acc) => (
              <Link to={`/product/${acc.id}`} key={acc.id} className="group relative overflow-hidden rounded-2xl aspect-[4/5]">
                <img src={acc.image} alt={acc.name} className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-700" />
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
                <div className="absolute bottom-0 left-0 right-0 p-8">
                  <p className="text-blue-400 font-medium mb-2 uppercase tracking-wider text-sm">{acc.brand}</p>
                  <h3 className="text-2xl font-bold text-white mb-4">{acc.name}</h3>
                  <span className="inline-flex items-center gap-2 text-white font-medium group-hover:gap-3 transition-all">Купити зараз <ArrowRight className="w-4 h-4" /></span>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="container mx-auto px-4">
        <div className="text-center mb-12">
          <h2 className="text-3xl font-bold tracking-tight text-zinc-900 mb-4">Улюбленці клієнтів</h2>
          <div className="flex items-center justify-center gap-2 text-zinc-900 font-bold text-xl">
            4.9 <Star className="w-5 h-5 fill-yellow-400 text-yellow-400" /> рейтинг
          </div>
        </div>
      </section>
    </div>
  );
}
