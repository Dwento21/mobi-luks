import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ChevronRight, Filter, SlidersHorizontal, Star, Heart, ShoppingCart, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Checkbox } from '@/components/ui/checkbox';
import { Slider } from '@/components/ui/slider';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import PaginationControls from '@/components/PaginationControls';
import { fetchProducts, fetchProductsPage } from '@/lib/storeApi';
import { addToCart } from '@/lib/cart';
import { formatUAH } from '@/lib/currency';
import useFavorites from '@/hooks/useFavorites';

const CATEGORIES = {
  smartphones: 'Смартфони',
  accessories: 'Аксесуари',
  all: 'Всі товари',
};

const SORT_OPTIONS = [
  { value: 'popular', label: 'За популярністю' },
  { value: 'price-asc', label: 'Від дешевих до дорогих' },
  { value: 'price-desc', label: 'Від дорогих до дешевих' },
  { value: 'new', label: 'Спочатку новинки' },
];

const SMARTPHONE_FILTER_CONFIG = [
  { key: 'brand', label: 'Бренд' },
  { key: 'model', label: 'Модель' },
  { key: 'storage', label: "Пам'ять" },
  { key: 'ram', label: "Оперативна пам'ять" },
  { key: 'processor', label: 'Процесор' },
  { key: 'screen', label: 'Діагональ екрана' },
  { key: 'displayType', label: 'Тип матриці' },
  { key: 'resolution', label: 'Роздільна здатність' },
  { key: 'refreshRate', label: 'Частота оновлення' },
  { key: 'camera', label: 'Камера' },
  { key: 'battery', label: 'Батарея' },
  { key: 'fastCharging', label: 'Швидка зарядка', isBoolean: true },
  { key: 'nfc', label: 'NFC', isBoolean: true },
  { key: 'fiveG', label: '5G', isBoolean: true },
  { key: 'os', label: 'Операційна система' },
  { key: 'year', label: 'Рік випуску' },
  { key: 'color', label: 'Колір' },
];

const ACCESSORY_FILTER_CONFIG = [
  { key: 'type', label: 'Тип товару' },
  { key: 'brand', label: 'Бренд' },
  { key: 'compatibility', label: 'Сумісність' },
  { key: 'color', label: 'Колір' },
  { key: 'power', label: 'Потужність' },
  { key: 'connection', label: 'Тип підключення' },
];

const BOOLEAN_LABELS = {
  true: 'Так',
  false: 'Ні',
};

const PAGE_SIZE = 12;

function normalizeFilterValue(value) {
  return String(value || '').trim().toLowerCase();
}

function uniqueStrings(values) {
  const seen = new Set();
  const result = [];

  values
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .forEach((value) => {
      const key = normalizeFilterValue(value);
      if (!key || seen.has(key)) return;
      seen.add(key);
      result.push(value);
    });

  return result;
}

function toArray(value) {
  if (Array.isArray(value)) return value;
  if (value == null) return [];
  return [value];
}

function getSpecsValue(specs, keys) {
  for (const key of keys) {
    const value = specs?.[key];
    if (value == null) continue;
    const normalized = String(value).trim();
    if (normalized) return value;
  }
  return null;
}

function parseBooleanLike(value) {
  if (typeof value === 'boolean') return value;
  const normalized = normalizeFilterValue(value);
  if (!normalized) return null;
  if (['true', '1', 'yes', 'так', 'y'].includes(normalized)) return true;
  if (['false', '0', 'no', 'ні', 'n'].includes(normalized)) return false;
  return null;
}

function normalizeForFilters(product) {
  const specs = product?.specs && typeof product.specs === 'object' ? product.specs : {};
  const compatibilityRaw = getSpecsValue(specs, ['compatibility', 'compatible_with', 'phone_models']);
  const compatibility = Array.isArray(compatibilityRaw)
    ? compatibilityRaw
    : String(compatibilityRaw || '')
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);

  const yearValue = getSpecsValue(specs, ['year', 'release_year', 'model_year']);
  const year = yearValue == null ? [] : [String(yearValue)];

  return {
    brand: uniqueStrings([product?.brand]),
    model: uniqueStrings([getSpecsValue(specs, ['model'])]),
    storage: uniqueStrings([...toArray(product?.storage), getSpecsValue(specs, ['storage', 'memory', 'rom', 'internal_memory'])]),
    ram: uniqueStrings([getSpecsValue(specs, ['ram', 'memory_ram', 'operational_memory'])]),
    processor: uniqueStrings([getSpecsValue(specs, ['processor', 'cpu', 'chipset'])]),
    screen: uniqueStrings([getSpecsValue(specs, ['screen', 'display', 'display_size', 'screen_diagonal'])]),
    displayType: uniqueStrings([getSpecsValue(specs, ['display_type', 'matrix_type', 'screen_type'])]),
    resolution: uniqueStrings([getSpecsValue(specs, ['resolution', 'screen_resolution'])]),
    refreshRate: uniqueStrings([getSpecsValue(specs, ['refresh_rate', 'hz'])]),
    camera: uniqueStrings([getSpecsValue(specs, ['camera', 'main_camera'])]),
    battery: uniqueStrings([getSpecsValue(specs, ['battery', 'battery_capacity'])]),
    fastCharging: parseBooleanLike(getSpecsValue(specs, ['fast_charging', 'quick_charge'])),
    nfc: parseBooleanLike(getSpecsValue(specs, ['nfc'])),
    fiveG: parseBooleanLike(getSpecsValue(specs, ['fiveg', '5g', 'network_5g'])),
    os: uniqueStrings([getSpecsValue(specs, ['os', 'operating_system'])]),
    year: uniqueStrings(year),
    color: uniqueStrings([...toArray(product?.colors), getSpecsValue(specs, ['color', 'colour'])]),
    type: uniqueStrings([getSpecsValue(specs, ['type', 'product_type'])]),
    compatibility: uniqueStrings(compatibility),
    power: uniqueStrings([getSpecsValue(specs, ['power', 'wattage', 'charging_power'])]),
    connection: uniqueStrings([getSpecsValue(specs, ['connection', 'connector', 'port'])]),
  };
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function isSameRange(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length < 2 || b.length < 2) return false;
  return Number(a[0]) === Number(b[0]) && Number(a[1]) === Number(b[1]);
}

export default function Shop() {
  const { category: routeCategory } = useParams();
  const [searchParams] = useSearchParams();
  const searchText = (searchParams.get('q') || '').trim();
  const normalizedRouteCategory = String(routeCategory || '').trim().toLowerCase();
  const activeCategory = CATEGORIES[normalizedRouteCategory] ? normalizedRouteCategory : 'all';

  const [baseProducts, setBaseProducts] = useState([]);
  const [products, setProducts] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalProducts, setTotalProducts] = useState(0);

  const [sortBy, setSortBy] = useState('popular');
  const [inStockOnly, setInStockOnly] = useState(false);
  const [selectedFilters, setSelectedFilters] = useState({});
  const [uiPriceRange, setUiPriceRange] = useState([0, 0]);
  const [priceRange, setPriceRange] = useState([0, 0]);
  const [priceInput, setPriceInput] = useState({ from: '0', to: '0' });
  const { isFavorite, toggleFavorite } = useFavorites();

  const categoryDescription =
    activeCategory === 'smartphones'
      ? 'Смартфони з детальними характеристиками та гнучкою фільтрацією.'
      : activeCategory === 'accessories'
        ? 'Аксесуари з точними параметрами сумісності й підключення.'
        : 'Повний каталог товарів Mobi-Luks.';

  const filterConfig =
    activeCategory === 'smartphones'
      ? SMARTPHONE_FILTER_CONFIG
      : activeCategory === 'accessories'
        ? ACCESSORY_FILTER_CONFIG
        : [];

  useEffect(() => {
    let ignore = false;

    async function loadBaseProducts() {
      try {
        const data = await fetchProducts({
          category: activeCategory,
          search: searchText,
        });

        if (!ignore) setBaseProducts(data);
      } catch {
        if (!ignore) setBaseProducts([]);
      }
    }

    loadBaseProducts();
    return () => {
      ignore = true;
    };
  }, [activeCategory, searchText]);

  const priceBounds = useMemo(() => {
    if (!baseProducts.length) return { min: 0, max: 0 };

    const prices = baseProducts.map((item) => Number(item.price) || 0);
    return {
      min: Math.floor(Math.min(...prices)),
      max: Math.ceil(Math.max(...prices)),
    };
  }, [baseProducts]);

  const priceStep = useMemo(() => {
    const diff = Math.max(0, priceBounds.max - priceBounds.min);

    if (diff <= 5000) return 50;
    if (diff <= 20000) return 100;
    if (diff <= 100000) return 500;
    return 1000;
  }, [priceBounds.max, priceBounds.min]);

  useEffect(() => {
    setSelectedFilters({});
    setInStockOnly(false);
    setSortBy('popular');
    setPage(1);

    const nextRange = [priceBounds.min, priceBounds.max];
    setUiPriceRange(nextRange);
    setPriceRange(nextRange);
    setPriceInput({
      from: String(priceBounds.min),
      to: String(priceBounds.max),
    });
  }, [priceBounds.min, priceBounds.max, activeCategory, searchText]);

  useEffect(() => {
    setPage(1);
  }, [activeCategory, searchText, inStockOnly, selectedFilters, priceRange, sortBy]);

  useEffect(() => {
    let ignore = false;

    async function loadFilteredProducts() {
      setIsLoading(true);
      setError('');

      try {
        const filters = {
          category: activeCategory,
          search: searchText,
          inStock: inStockOnly ? 'true' : undefined,
          priceFrom: priceRange[0],
          priceTo: priceRange[1],
        };

        Object.entries(selectedFilters).forEach(([key, values]) => {
          if (Array.isArray(values) && values.length) {
            filters[key] = values;
          }
        });

        const payload = await fetchProductsPage(filters, {
          page,
          pageSize: PAGE_SIZE,
          sort: sortBy,
        });

        if (!ignore) {
          setProducts(payload.products);
          setTotalPages(payload.totalPages);
          setTotalProducts(payload.total);

          if (page > payload.totalPages) {
            setPage(payload.totalPages);
          }
        }
      } catch (e) {
        if (!ignore) {
          setError(e?.message || 'Не вдалося завантажити товари');
          setProducts([]);
          setTotalPages(1);
          setTotalProducts(0);
        }
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    loadFilteredProducts();
    return () => {
      ignore = true;
    };
  }, [activeCategory, searchText, inStockOnly, selectedFilters, priceRange, sortBy, page]);

  const filterOptions = useMemo(() => {
    const options = {};

    filterConfig.forEach((config) => {
      const counter = new Map();

      baseProducts.forEach((product) => {
        const normalized = normalizeForFilters(product);

        if (config.isBoolean) {
          const boolValue = normalized[config.key];
          if (boolValue == null) return;

          const key = String(boolValue);
          counter.set(key, (counter.get(key) || 0) + 1);
          return;
        }

        (normalized[config.key] || []).forEach((value) => {
          const key = String(value);
          counter.set(key, (counter.get(key) || 0) + 1);
        });
      });

      options[config.key] = [...counter.entries()]
        .map(([value, count]) => ({ value, count }))
        .sort((a, b) => a.value.localeCompare(b.value, 'uk'));
    });

    return options;
  }, [baseProducts, filterConfig]);

  const hasAnyActiveFilter = useMemo(() => {
    if (inStockOnly) return true;
    if (uiPriceRange[0] !== priceBounds.min || uiPriceRange[1] !== priceBounds.max) return true;

    return Object.values(selectedFilters).some((value) => Array.isArray(value) && value.length > 0);
  }, [inStockOnly, uiPriceRange, priceBounds.min, priceBounds.max, selectedFilters]);

  const activeFilterChips = useMemo(() => {
    const chips = [];

    Object.entries(selectedFilters).forEach(([key, values]) => {
      (values || []).forEach((value) => chips.push({ key, value }));
    });

    if (inStockOnly) chips.push({ key: 'stock', value: 'Тільки в наявності' });

    if (uiPriceRange[0] !== priceBounds.min || uiPriceRange[1] !== priceBounds.max) {
      chips.push({
        key: 'price',
        value: `${formatUAH(uiPriceRange[0])} - ${formatUAH(uiPriceRange[1])}`,
      });
    }

    return chips;
  }, [selectedFilters, inStockOnly, uiPriceRange, priceBounds.min, priceBounds.max]);

  const selectedSortLabel = useMemo(() => {
    return SORT_OPTIONS.find((option) => option.value === sortBy)?.label || 'За популярністю';
  }, [sortBy]);

  const updateRange = (nextMin, nextMax) => {
    const min = clamp(Math.round(nextMin), priceBounds.min, priceBounds.max);
    const max = clamp(Math.round(nextMax), priceBounds.min, priceBounds.max);
    const safe = [Math.min(min, max), Math.max(min, max)];

    setUiPriceRange(safe);
    setPriceInput({
      from: String(safe[0]),
      to: String(safe[1]),
    });
  };

  const commitRange = (nextMin, nextMax) => {
    const min = clamp(Math.round(nextMin), priceBounds.min, priceBounds.max);
    const max = clamp(Math.round(nextMax), priceBounds.min, priceBounds.max);
    const safe = [Math.min(min, max), Math.max(min, max)];

    setUiPriceRange(safe);
    setPriceRange((prev) => (isSameRange(prev, safe) ? prev : safe));
    setPriceInput({
      from: String(safe[0]),
      to: String(safe[1]),
    });
  };

  const toggleFilterValue = (key, value) => {
    setSelectedFilters((prev) => {
      const next = { ...prev };
      const current = Array.isArray(next[key]) ? next[key] : [];

      if (current.includes(value)) {
        next[key] = current.filter((item) => item !== value);
      } else {
        next[key] = [...current, value];
      }

      if (!next[key].length) delete next[key];
      return next;
    });
  };

  const clearFilters = () => {
    setSelectedFilters({});
    setInStockOnly(false);
    commitRange(priceBounds.min, priceBounds.max);
  };

  const FilterPanel = () => (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-lg flex items-center gap-2">
          <Filter className="w-4 h-4" />
          Фільтри
        </h2>
        {hasAnyActiveFilter ? (
          <button type="button" className="text-sm text-blue-600 hover:underline" onClick={clearFilters}>
            Очистити
          </button>
        ) : null}
      </div>

      <div className="space-y-3">
        <p className="text-sm font-medium text-zinc-900">Ціна, грн</p>

        <Slider
          min={priceBounds.min}
          max={priceBounds.max}
          step={priceStep}
          value={uiPriceRange}
          onValueChange={(values) => updateRange(values[0], values[1])}
          onValueCommit={(values) => commitRange(values[0], values[1])}
        />

        <div className="grid grid-cols-2 gap-2">
          <Input
            type="number"
            min={priceBounds.min}
            max={priceBounds.max}
            step={priceStep}
            value={priceInput.from}
            onChange={(event) => {
              const raw = event.target.value;
              setPriceInput((prev) => ({ ...prev, from: raw }));
              if (raw === '') return;
              const num = Number(raw);
              if (!Number.isFinite(num)) return;
              updateRange(num, uiPriceRange[1]);
            }}
            onBlur={() => {
              const num = Number(priceInput.from);
              if (!Number.isFinite(num)) {
                commitRange(priceBounds.min, uiPriceRange[1]);
                return;
              }
              commitRange(num, uiPriceRange[1]);
            }}
            placeholder="Від"
          />

          <Input
            type="number"
            min={priceBounds.min}
            max={priceBounds.max}
            step={priceStep}
            value={priceInput.to}
            onChange={(event) => {
              const raw = event.target.value;
              setPriceInput((prev) => ({ ...prev, to: raw }));
              if (raw === '') return;
              const num = Number(raw);
              if (!Number.isFinite(num)) return;
              updateRange(uiPriceRange[0], num);
            }}
            onBlur={() => {
              const num = Number(priceInput.to);
              if (!Number.isFinite(num)) {
                commitRange(uiPriceRange[0], priceBounds.max);
                return;
              }
              commitRange(uiPriceRange[0], num);
            }}
            placeholder="До"
          />
        </div>
      </div>

      <div className="flex items-center gap-2">
        <Checkbox checked={inStockOnly} onCheckedChange={(checked) => setInStockOnly(Boolean(checked))} id="in-stock-only" />
        <label htmlFor="in-stock-only" className="text-sm cursor-pointer">
          Тільки в наявності
        </label>
      </div>

      {filterConfig.map((config) => (
        <div key={config.key} className="space-y-2">
          <p className="text-sm font-medium text-zinc-900">{config.label}</p>

          <div className="space-y-2 max-h-56 overflow-auto pr-1">
            {(filterOptions[config.key] || []).map((option) => {
              const value = option.value;
              const checked = (selectedFilters[config.key] || []).includes(value);
              const label = config.isBoolean ? (BOOLEAN_LABELS[value] || value) : value;

              return (
                <label key={`${config.key}-${value}`} className="flex items-center justify-between gap-2 text-sm cursor-pointer">
                  <span className="flex items-center gap-2 min-w-0">
                    <Checkbox checked={checked} onCheckedChange={() => toggleFilterValue(config.key, value)} />
                    <span className="truncate">{label}</span>
                  </span>
                  <span className="text-zinc-400 text-xs">{option.count}</span>
                </label>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );

  return (
    <div className="bg-zinc-50 min-h-screen pb-16">
      <div className="bg-white border-b border-zinc-200 pt-8 pb-10">
        <div className="container mx-auto px-4">
          <div className="flex items-center gap-2 text-sm text-zinc-500 mb-4">
            <Link to="/" className="hover:text-zinc-900">Головна</Link>
            <ChevronRight className="w-4 h-4" />
            <span className="text-zinc-900">{CATEGORIES[activeCategory]}</span>
          </div>

          <h1 className="text-3xl md:text-4xl font-bold text-zinc-900">{CATEGORIES[activeCategory]}</h1>
          <p className="text-zinc-500 mt-2">{categoryDescription}</p>
        </div>
      </div>

      <div className="container mx-auto px-4 py-6">
        <div className="flex flex-col lg:flex-row gap-6">
          <aside className="hidden lg:block w-80 shrink-0">
            <div className="bg-white rounded-2xl border border-zinc-200 p-5 sticky top-24">
              <FilterPanel />
            </div>
          </aside>

          <section className="flex-1">
            <div className="bg-white rounded-2xl border border-zinc-200 p-4 mb-4 flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
              <div className="text-sm text-zinc-500">Знайдено: {totalProducts}</div>

              <div className="flex gap-2 w-full sm:w-auto">
                <Sheet>
                  <SheetTrigger render={<Button variant="outline" className="lg:hidden flex-1 gap-2" />}>
                    <SlidersHorizontal className="w-4 h-4" /> Фільтри
                  </SheetTrigger>

                  <SheetContent side="left" className="w-full sm:w-[420px] overflow-y-auto">
                    <SheetHeader className="mb-4">
                      <SheetTitle>Фільтрація</SheetTitle>
                    </SheetHeader>
                    <FilterPanel />
                  </SheetContent>
                </Sheet>

                <Select value={sortBy} onValueChange={setSortBy}>
                  <SelectTrigger className="w-full sm:w-[220px]">
                    <span>{selectedSortLabel}</span>
                  </SelectTrigger>
                  <SelectContent>
                    {SORT_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {activeFilterChips.length > 0 ? (
              <div className="flex flex-wrap gap-2 mb-4">
                {activeFilterChips.map((chip) => (
                  <Badge key={`${chip.key}-${chip.value}`} variant="secondary" className="px-3 py-1 rounded-full">
                    {chip.value}
                  </Badge>
                ))}
              </div>
            ) : null}

            {isLoading ? (
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
                {[1, 2, 3, 4, 5, 6, 7, 8].map((item) => (
                  <div key={item} className="bg-white rounded-2xl border border-zinc-200 p-4 animate-pulse">
                    <div className="aspect-square rounded-xl bg-zinc-200 mb-3" />
                    <div className="h-4 bg-zinc-200 rounded mb-2" />
                    <div className="h-4 bg-zinc-200 rounded w-2/3" />
                  </div>
                ))}
              </div>
            ) : error ? (
              <div className="bg-white rounded-2xl border border-red-200 p-8 text-center">
                <h3 className="text-red-600 font-semibold mb-2">Помилка завантаження</h3>
                <p className="text-zinc-600">{error}</p>
              </div>
            ) : products.length === 0 ? (
              <div className="bg-white rounded-2xl border border-zinc-200 p-12 text-center">
                <Search className="w-10 h-10 text-zinc-400 mx-auto mb-3" />
                <h3 className="font-semibold text-zinc-900 mb-2">Нічого не знайдено</h3>
                <p className="text-zinc-500 mb-4">Змініть фільтри або пошуковий запит.</p>
                <Button variant="outline" onClick={clearFilters}>
                  Скинути фільтри
                </Button>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-5">
                  {products.map((product) => (
                    <article key={product.id} className="group bg-white rounded-2xl border border-zinc-200 overflow-hidden hover:shadow-lg transition-shadow">
                      <Link to={`/product/${product.id}`} className="block bg-zinc-50 p-4 aspect-[4/5]">
                        <img
                          src={product.image}
                          alt={product.name}
                          className="w-full h-full object-contain mix-blend-multiply group-hover:scale-105 transition-transform duration-300"
                        />
                      </Link>

                      <div className="p-4">
                        <div className="flex items-center justify-between mb-1">
                          <div className="flex items-center gap-1 text-xs text-zinc-500">
                            <Star className="w-3 h-3 fill-yellow-400 text-yellow-400" />
                            <span>{product.rating.toFixed(1)}</span>
                            <span>({product.reviews})</span>
                          </div>

                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const nowFavorite = await toggleFavorite(product.id);
                                toast.success(nowFavorite ? 'Додано в обране' : 'Прибрано з обраного');
                              } catch (favError) {
                                toast.error(favError?.message || 'Не вдалося оновити обране');
                              }
                            }}
                            className={`w-8 h-8 rounded-full border flex items-center justify-center ${
                              isFavorite(product.id)
                                ? 'text-red-500 border-red-200 bg-red-50'
                                : 'text-zinc-500 border-zinc-200 hover:text-red-500'
                            }`}
                          >
                            <Heart className={`w-4 h-4 ${isFavorite(product.id) ? 'fill-red-500' : ''}`} />
                          </button>
                        </div>

                        <Link to={`/product/${product.id}`} className="font-medium text-zinc-900 line-clamp-2 hover:text-blue-600">
                          {product.name}
                        </Link>

                        {product.specs ? (
                          <div className="mt-2 flex flex-wrap gap-1">
                            {product.specs.ram ? <Badge variant="secondary">{String(product.specs.ram)}</Badge> : null}
                            {product.specs.storage ? <Badge variant="secondary">{String(product.specs.storage)}</Badge> : null}
                          </div>
                        ) : null}

                        <div className="mt-4 flex items-end justify-between gap-2">
                          <div>
                            {product.oldPrice ? (
                              <p className="text-xs line-through text-zinc-400">{formatUAH(product.oldPrice)}</p>
                            ) : null}
                            <p className="text-lg font-bold text-zinc-900">{formatUAH(product.price)}</p>
                          </div>

                          <Button
                            size="icon"
                            disabled={!product.inStock}
                            onClick={() => {
                              addToCart(product);
                              toast.success('Товар додано в кошик');
                            }}
                            className="rounded-xl"
                            title={product.inStock ? 'Додати в кошик' : 'Немає в наявності'}
                          >
                            {product.inStock ? <ShoppingCart className="w-4 h-4" /> : <X className="w-4 h-4" />}
                          </Button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>

                <PaginationControls page={page} totalPages={totalPages} onPageChange={setPage} className="mt-8" />
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
