import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ChevronRight, Filter, SlidersHorizontal, Star, Heart, ShoppingCart, Eye, X, Search } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Checkbox } from '@/components/ui/checkbox';
import { Slider } from '@/components/ui/slider';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { fetchProducts } from '@/lib/storeApi';
import { addToCart } from '@/lib/cart';
import { formatUAH } from '@/lib/currency';
import useFavorites from '@/hooks/useFavorites';

const MAX_PRICE = 5000;

export default function Shop() {
  const { category } = useParams();
  const [searchParams] = useSearchParams();
  const categoryParam = category || searchParams.get('category') || 'all';
  const searchQuery = (searchParams.get('q') || '').trim();
  const normalizedSearchQuery = searchQuery.toLowerCase();

  const [isLoading, setIsLoading] = useState(true);
  const [allProducts, setAllProducts] = useState([]);
  const [error, setError] = useState('');

  const [priceRange, setPriceRange] = useState([0, MAX_PRICE]);
  const [selectedBrands, setSelectedBrands] = useState([]);
  const [inStockOnly, setInStockOnly] = useState(false);
  const [sortBy, setSortBy] = useState('popular');
  const { isFavorite, toggleFavorite } = useFavorites();

  useEffect(() => {
    let ignore = false;

    async function loadProducts() {
      setIsLoading(true);
      setError('');
      try {
        const data = await fetchProducts();
        if (!ignore) setAllProducts(data);
      } catch (e) {
        if (!ignore) setError(e?.message || 'Не вдалося завантажити товари');
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    loadProducts();
    return () => {
      ignore = true;
    };
  }, []);

  const brands = useMemo(() => {
    return Array.from(new Set(allProducts.map((p) => p.brand).filter(Boolean))).sort((a, b) => a.localeCompare(b));
  }, [allProducts]);

  const products = useMemo(() => {
    let filtered = [...allProducts];

    if (categoryParam !== 'all') {
      filtered = filtered.filter((p) => p.category === categoryParam);
    }

    if (normalizedSearchQuery) {
      filtered = filtered.filter((p) => {
        const searchableText = [
          p.name,
          p.brand,
          p.description,
          p.category,
          ...(Array.isArray(p.features) ? p.features : []),
          ...Object.values(p.specs || {}),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();

        return searchableText.includes(normalizedSearchQuery);
      });
    }

    if (selectedBrands.length > 0) {
      filtered = filtered.filter((p) => selectedBrands.includes(p.brand));
    }

    if (inStockOnly) {
      filtered = filtered.filter((p) => p.inStock);
    }

    filtered = filtered.filter((p) => p.price >= priceRange[0] && p.price <= priceRange[1]);

    if (sortBy === 'price-asc') filtered.sort((a, b) => a.price - b.price);
    if (sortBy === 'price-desc') filtered.sort((a, b) => b.price - a.price);
    if (sortBy === 'new') filtered.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    if (sortBy === 'popular') filtered.sort((a, b) => b.rating - a.rating || b.reviews - a.reviews);

    return filtered;
  }, [allProducts, categoryParam, normalizedSearchQuery, selectedBrands, inStockOnly, priceRange, sortBy]);

  const toggleBrand = (brand) => {
    setSelectedBrands((prev) => (prev.includes(brand) ? prev.filter((b) => b !== brand) : [...prev, brand]));
  };

  const clearFilters = () => {
    setSelectedBrands([]);
    setInStockOnly(false);
    setPriceRange([0, MAX_PRICE]);
    setSortBy('popular');
  };

  const pageTitle =
    categoryParam === 'smartphones' ? 'Смартфони' : categoryParam === 'accessories' ? 'Аксесуари' : 'Всі товари';

  const pageDescription =
    categoryParam === 'smartphones'
      ? 'Найкращі смартфони від провідних брендів з офіційною гарантією.'
      : categoryParam === 'accessories'
        ? 'Якісні аксесуари для вашого смартфона: чохли, навушники, зарядки.'
        : 'Повний каталог смартфонів та аксесуарів у магазині Mobi-Luks.';

  const FilterContent = () => (
    <div className="space-y-8">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-lg flex items-center gap-2">
          <Filter className="w-5 h-5" /> Фільтри
        </h3>
        {(selectedBrands.length > 0 || inStockOnly || priceRange[0] > 0 || priceRange[1] < MAX_PRICE) && (
          <button onClick={clearFilters} className="text-sm text-blue-600 hover:underline">
            Очистити все
          </button>
        )}
      </div>

      <div className="space-y-4">
        <h4 className="font-medium text-zinc-900">Ціна (грн)</h4>
        <Slider
          min={0}
          max={MAX_PRICE}
          step={10}
          value={priceRange}
          onValueChange={(values) => setPriceRange([Math.min(...values), Math.max(...values)])}
          className="mt-6"
        />
        <div className="flex items-center justify-between text-sm text-zinc-500 pt-2">
          <span>{formatUAH(priceRange[0])}</span>
          <span>{formatUAH(priceRange[1])}</span>
        </div>
      </div>

      <div className="space-y-4">
        <h4 className="font-medium text-zinc-900">Бренд</h4>
        <div className="space-y-3">
          {brands.map((brand) => (
            <div key={brand} className="flex items-center space-x-2">
              <Checkbox id={`brand-${brand}`} checked={selectedBrands.includes(brand)} onCheckedChange={() => toggleBrand(brand)} />
              <label htmlFor={`brand-${brand}`} className="text-sm font-medium leading-none cursor-pointer">
                {brand}
              </label>
            </div>
          ))}
          {brands.length === 0 && <p className="text-sm text-zinc-500">Немає брендів для відображення</p>}
        </div>
      </div>

      <div className="space-y-4">
        <h4 className="font-medium text-zinc-900">Наявність</h4>
        <div className="flex items-center space-x-2">
          <Checkbox id="in-stock" checked={inStockOnly} onCheckedChange={(checked) => setInStockOnly(Boolean(checked))} />
          <label htmlFor="in-stock" className="text-sm font-medium leading-none cursor-pointer">
            Тільки в наявності
          </label>
        </div>
      </div>
    </div>
  );

  return (
    <div className="bg-zinc-50 min-h-screen pb-20">
      <div className="bg-white border-b border-zinc-200 pt-8 pb-12">
        <div className="container mx-auto px-4">
          <div className="flex items-center gap-2 text-sm text-zinc-500 mb-6">
            <Link to="/" className="hover:text-zinc-900 transition-colors">
              Головна
            </Link>
            <ChevronRight className="w-4 h-4" />
            <span className="text-zinc-900 font-medium">{pageTitle}</span>
          </div>
          <h1 className="text-4xl md:text-5xl font-bold text-zinc-900 mb-4">{pageTitle}</h1>
          <p className="text-lg text-zinc-500 max-w-2xl">{pageDescription}</p>
        </div>
      </div>

      <div className="container mx-auto px-4 py-8">
        <div className="flex flex-col lg:flex-row gap-8">
          <aside className="hidden lg:block w-64 shrink-0">
            <div className="sticky top-24 bg-white p-6 rounded-2xl border border-zinc-200 shadow-sm">
              <FilterContent />
            </div>
          </aside>

          <div className="flex-1 flex flex-col">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-8 bg-white p-4 rounded-2xl border border-zinc-200 shadow-sm">
              <div className="text-zinc-500 text-sm font-medium">Знайдено {products.length} товарів</div>
              <div className="flex items-center gap-4 w-full sm:w-auto">
                <Sheet>
                  <SheetTrigger render={<Button variant="outline" className="lg:hidden flex-1 sm:flex-none gap-2" />}>
                    <SlidersHorizontal className="w-4 h-4" /> Фільтри
                  </SheetTrigger>
                  <SheetContent side="left" className="w-full sm:w-[400px] overflow-y-auto">
                    <SheetHeader className="mb-6">
                      <SheetTitle>Фільтри товарів</SheetTitle>
                    </SheetHeader>
                    <FilterContent />
                  </SheetContent>
                </Sheet>

                <div className="flex items-center gap-2 flex-1 sm:flex-none">
                  <span className="text-sm text-zinc-500 hidden sm:inline">Сортувати:</span>
                  <Select value={sortBy} onValueChange={setSortBy}>
                    <SelectTrigger className="w-full sm:w-[180px]">
                      <SelectValue placeholder="Сортування" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="popular">За популярністю</SelectItem>
                      <SelectItem value="price-asc">Від дешевих до дорогих</SelectItem>
                      <SelectItem value="price-desc">Від дорогих до дешевих</SelectItem>
                      <SelectItem value="new">Новинки</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>

            {isLoading ? (
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
                {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
                  <div key={i} className="bg-white rounded-2xl p-4 border border-zinc-100 shadow-sm animate-pulse">
                    <div className="aspect-square bg-zinc-200 rounded-xl mb-4" />
                    <div className="h-4 bg-zinc-200 rounded w-3/4 mb-2" />
                    <div className="h-4 bg-zinc-200 rounded w-1/2 mb-4" />
                    <div className="h-8 bg-zinc-200 rounded-lg w-full" />
                  </div>
                ))}
              </div>
            ) : error ? (
              <div className="flex flex-col items-center justify-center py-20 bg-white rounded-2xl border border-red-200">
                <h3 className="text-xl font-bold text-red-600 mb-2">Помилка завантаження</h3>
                <p className="text-zinc-600 mb-6 text-center max-w-md">{error}</p>
                <Button onClick={() => window.location.reload()} variant="outline" size="lg">
                  Оновити сторінку
                </Button>
              </div>
            ) : products.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-20 bg-white rounded-2xl border border-zinc-200 border-dashed">
                <div className="w-20 h-20 bg-zinc-100 rounded-full flex items-center justify-center text-zinc-400 mb-6">
                  <Search className="w-10 h-10" />
                </div>
                <h3 className="text-2xl font-bold text-zinc-900 mb-2">Товарів не знайдено</h3>
                <p className="text-zinc-500 mb-6 text-center max-w-md">Спробуйте змінити фільтри або категорію.</p>
                <Button onClick={clearFilters} variant="outline" size="lg">
                  Скинути фільтри
                </Button>
              </div>
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
                {products.map((product) => (
                  <div key={product.id} className="group relative bg-white rounded-2xl border border-zinc-200 overflow-hidden hover:shadow-xl hover:border-blue-200 transition-all duration-300 flex flex-col">
                    <div className="absolute top-3 left-3 right-3 flex justify-between items-start z-10">
                      {product.badge ? (
                        <Badge className="bg-red-500 hover:bg-red-600 text-white border-none font-semibold">{product.badge}</Badge>
                      ) : (
                        <div />
                      )}
                      <div className={`flex flex-col gap-2 transition-opacity translate-x-4 group-hover:translate-x-0 duration-300 ${isFavorite(product.id) ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}>
                        <button
                          onClick={async (event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            try {
                              const nowFavorite = await toggleFavorite(product.id);
                              toast.success(nowFavorite ? 'Товар додано в обране' : 'Товар прибрано з обраного');
                            } catch (error) {
                              toast.error(error?.message || 'Не вдалося оновити обране');
                            }
                          }}
                          className={`w-8 h-8 bg-white rounded-full shadow-md flex items-center justify-center transition-colors ${
                            isFavorite(product.id) ? 'text-red-500 bg-red-50' : 'text-zinc-600 hover:text-red-500 hover:bg-red-50'
                          }`}
                        >
                          <Heart className={`w-4 h-4 ${isFavorite(product.id) ? 'fill-red-500' : ''}`} />
                        </button>
                        <button className="w-8 h-8 bg-white rounded-full shadow-md flex items-center justify-center text-zinc-600 hover:text-blue-600 hover:bg-blue-50 transition-colors">
                          <Eye className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <Link to={`/product/${product.id}`} className="relative aspect-[4/5] p-6 bg-zinc-50 flex items-center justify-center overflow-hidden">
                      <img src={product.image} alt={product.name} className="w-full h-full object-contain mix-blend-multiply group-hover:scale-110 transition-transform duration-500" loading="lazy" />
                    </Link>

                    <div className="p-4 sm:p-5 flex flex-col flex-1">
                      <div className="flex items-center gap-1 mb-2">
                        <Star className="w-3.5 h-3.5 fill-yellow-400 text-yellow-400" />
                        <span className="text-xs font-bold text-zinc-700">{product.rating.toFixed(1)}</span>
                        <span className="text-xs text-zinc-400">({product.reviews})</span>
                      </div>

                      <Link to={`/product/${product.id}`} className="block mb-1">
                        <h3 className="font-semibold text-sm sm:text-base text-zinc-900 line-clamp-2 group-hover:text-blue-600 transition-colors">
                          {product.name}
                        </h3>
                      </Link>

                      {product.specs && (
                        <div className="flex items-center gap-2 mt-2 mb-3 text-xs text-zinc-500">
                          {product.specs?.ram ? <span className="bg-zinc-100 px-2 py-1 rounded-md">{product.specs.ram}</span> : null}
                          {product.specs?.storage ? <span className="bg-zinc-100 px-2 py-1 rounded-md">{product.specs.storage}</span> : null}
                        </div>
                      )}

                      <div className="mt-auto pt-4 flex items-end justify-between gap-2">
                        <div>
                          {product.oldPrice ? <div className="text-xs text-zinc-400 line-through mb-0.5">{formatUAH(product.oldPrice)}</div> : null}
                          <div className="text-lg sm:text-xl font-bold text-zinc-900">{formatUAH(product.price)}</div>
                        </div>
                        <button
                          onClick={() => {
                            addToCart(product);
                            toast.success(`${product.name} додано до кошика`);
                          }}
                          className={`w-10 h-10 rounded-xl flex items-center justify-center transition-all ${
                            product.inStock ? 'bg-zinc-900 text-white hover:bg-blue-600 shadow-md hover:shadow-blue-600/20' : 'bg-zinc-100 text-zinc-400 cursor-not-allowed'
                          }`}
                          disabled={!product.inStock}
                          title={product.inStock ? 'Додати в кошик' : 'Немає в наявності'}
                        >
                          {product.inStock ? <ShoppingCart className="w-5 h-5" /> : <X className="w-5 h-5" />}
                        </button>
                      </div>

                      {!product.inStock ? <div className="text-xs text-red-500 font-medium mt-2">Немає в наявності</div> : null}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
