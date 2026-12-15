import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ChevronDown, ChevronLeft, ChevronRight, Filter, SlidersHorizontal, Star, Heart, ShoppingCart, Search, X, Scale } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import { Checkbox } from '@/components/ui/checkbox';
import { Slider } from '@/components/ui/slider';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import PaginationControls from '@/components/PaginationControls';
import {
  buildCategoryShopPath as buildCanonicalCategoryShopPath,
  getCanonicalCategoryLabel as getCanonicalCategoryDisplayLabel,
  getCategorySemanticType,
} from '@/lib/category';
import { fetchProductCategories, fetchProductFacets, fetchProductsPage } from '@/lib/storeApi';
import { addToCart } from '@/lib/cart';
import { formatUAH } from '@/lib/currency';
import useFavorites from '@/hooks/useFavorites';
import useCompare from '@/hooks/useCompare';
import { getFilterOptionLabel } from '@/lib/filterConfig';
import { useSeo } from '@/lib/seo';

const SORT_OPTIONS = [
  { value: 'popular', label: 'За популярністю' },
  { value: 'price-asc', label: 'Від дешевих до дорогих' },
  { value: 'price-desc', label: 'Від дорогих до дешевих' },
  { value: 'new', label: 'Спочатку новинки' },
];

// Фільтри лише за тим, що реально заповнено в каталозі (значення й кількість приходять з /api/products/facets)
const SMARTPHONE_FILTER_CONFIG = [
  { key: 'brand', label: 'Бренд', type: 'checkbox', searchable: true },
  { key: 'storage', label: "Пам'ять", type: 'checkbox' },
  { key: 'ram', label: "Оперативна пам'ять", type: 'checkbox' },
  { key: 'fiveG', label: '5G', type: 'checkbox', isBoolean: true },
  { key: 'nfc', label: 'NFC', type: 'checkbox', isBoolean: true },
];

const BRAND_ONLY_FILTER_CONFIG = [{ key: 'brand', label: 'Бренд', type: 'checkbox', searchable: true }];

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

function flattenText(value, output = []) {
  if (value == null) return output;
  if (Array.isArray(value)) {
    value.forEach((item) => flattenText(item, output));
    return output;
  }
  if (typeof value === 'object') {
    Object.entries(value).forEach(([key, item]) => {
      output.push(key);
      flattenText(item, output);
    });
    return output;
  }
  output.push(String(value));
  return output;
}

function normalizeSearchText(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[’'"]/g, '')
    .replace(/[–—-]/g, ' ')
    .replace(/[^\p{L}\p{N}.+]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildProductFilterText(product) {
  return normalizeSearchText([
    product?.name,
    product?.category,
    product?.brand,
    product?.description,
    ...toArray(product?.colors),
    ...toArray(product?.storage),
    ...toArray(product?.features),
    ...flattenText(product?.specs),
  ].filter(Boolean).join(' '));
}

function optionMatchesProduct(product, option) {
  const productText = buildProductFilterText(product);
  const optionText = normalizeSearchText(option);
  if (!optionText) return true;
  if (productText.includes(optionText)) return true;

  const tokens = optionText
    .split(' ')
    .map((token) => token.trim())
    .filter((token) => token.length > 1 && !['до', 'і', 'та', 'з', 'без', 'гб', 'мп'].includes(token));

  return tokens.length ? tokens.every((token) => productText.includes(token)) : false;
}

function productMatchesAvailability(product, value) {
  const normalized = normalizeFilterValue(value);
  const text = buildProductFilterText(product);
  if (normalized === 'in_stock') return product.inStock;
  if (normalized === 'out_of_stock') return !product.inStock;
  if (normalized === 'expected') return text.includes('очікується') || text.includes('expected');
  if (normalized === 'preorder') return text.includes('під замовлення') || text.includes('preorder');
  return optionMatchesProduct(product, value);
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

function formatCategoryLabel(category) {
  const normalized = getCanonicalCategoryDisplayLabel(category);
  if (!normalized || normalized === 'all') return 'Всі товари';
  return normalized
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function normalizeCategoryKey(category) {
  return String(category || '')
    .trim()
    .toLowerCase()
    .replace(/\+/g, ' ');
}

function isSmartphonesCategory(category) {
  const normalized = normalizeCategoryKey(category);
  return normalized === 'smartphones' || normalized.includes('смартфон');
}

function isPhonesCategory(category) {
  return ['телефони', 'phones', 'кнопкові телефони'].includes(normalizeCategoryKey(category));
}

function isAccessoriesCategory(category) {
  const normalized = normalizeCategoryKey(category);
  return ['accessories', 'accessory'].includes(normalized) || normalized.includes('аксесуар');
}

function getCategoryDescription(category) {
  if (isSmartphonesCategory(category)) {
    return 'Смартфони з детальними характеристиками та гнучкою фільтрацією.';
  }

  if (isPhonesCategory(category)) {
    return 'Кнопкові телефони: прості, надійні, з довгою автономністю.';
  }

  if (isAccessoriesCategory(category)) {
    return 'Аксесуари з точними параметрами сумісності й підключення.';
  }

  if (category === 'all') {
      return 'Повний список усіх товарів Мобі-Люкс з фільтрацією за категоріями.';
  }

  return `Добірка товарів у категорії "${formatCategoryLabel(category)}".`;
}

export default function Shop({ isHomeCatalog = false }) {
  const navigate = useNavigate();
  const { category: routeCategory } = useParams();
  const [searchParams] = useSearchParams();
  const searchText = (searchParams.get('q') || '').trim();
  const queryCategory = (searchParams.get('category') || '').trim();
  const activeCategory = String(routeCategory || queryCategory || 'all').trim() || 'all';
  const activeCategoryOptionValue = activeCategory === 'all' ? 'all' : getCanonicalCategoryDisplayLabel(activeCategory);

  const [allCategories, setAllCategories] = useState([]);
  const [baseProducts, setBaseProducts] = useState([]);
  const [products, setProducts] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [appendPage, setAppendPage] = useState(false);
  const [totalPages, setTotalPages] = useState(1);
  const [totalProducts, setTotalProducts] = useState(0);
  const [catalogRefreshKey, setCatalogRefreshKey] = useState(0);

  // початкові значення з адреси (посилання з головної: ?brand=Samsung, ?sort=price-asc)
  const urlBrand = (searchParams.get('brand') || '').trim();
  const urlSort = (searchParams.get('sort') || '').trim();
  const initialSort = SORT_OPTIONS.some((option) => option.value === urlSort) ? urlSort : 'popular';
  const initialFilters = urlBrand ? { brand: [urlBrand] } : {};
  const [sortBy, setSortBy] = useState(initialSort);
  const [inStockOnly, setInStockOnly] = useState(false);
  const [selectedFilters, setSelectedFilters] = useState(initialFilters);
  const [activeFilterGroup, setActiveFilterGroup] = useState('');
  const [collapsedFilters, setCollapsedFilters] = useState({});
  const [filterSearch, setFilterSearch] = useState({});
  const [uiPriceRange, setUiPriceRange] = useState([0, 0]);
  const [priceRange, setPriceRange] = useState([0, 0]);
  const [priceInput, setPriceInput] = useState({ from: '0', to: '0' });
  const { isFavorite, toggleFavorite } = useFavorites();
  const { isInCompare, toggleCompare } = useCompare();
  const categoriesRequestIdRef = useRef(0);

  const loadCategories = useCallback(async () => {
    const requestId = categoriesRequestIdRef.current + 1;
    categoriesRequestIdRef.current = requestId;
    const isLatestRequest = () => categoriesRequestIdRef.current === requestId;

    try {
      const categories = await fetchProductCategories();
      if (isLatestRequest()) setAllCategories(categories);
    } catch {
      if (isLatestRequest()) setAllCategories([]);
    }
  }, []);

  useEffect(() => {
    let isMounted = true;

    function handleCategoriesUpdated() {
      if (!isMounted) return;
      setCatalogRefreshKey((value) => value + 1);
      loadCategories();
    }

    loadCategories();
    window.addEventListener('mobi-luks:categories-updated', handleCategoriesUpdated);

    return () => {
      isMounted = false;
      categoriesRequestIdRef.current += 1;
      window.removeEventListener('mobi-luks:categories-updated', handleCategoriesUpdated);
    };
  }, [loadCategories]);

  const categoryOptions = useMemo(() => {
    const merged = ['all', ...allCategories];
    return uniqueStrings(
      merged.map((category) => (category === 'all' ? 'all' : getCanonicalCategoryDisplayLabel(category))),
    );
  }, [allCategories]);

  const effectiveCategoryOptions = useMemo(() => {
    if (activeCategoryOptionValue === 'all' || categoryOptions.includes(activeCategoryOptionValue)) {
      return categoryOptions;
    }

    return uniqueStrings([...categoryOptions, activeCategoryOptionValue]);
  }, [activeCategoryOptionValue, categoryOptions]);
  const homeCategoryItems = useMemo(
    () => effectiveCategoryOptions.filter((category) => category !== 'all').slice(0, 12),
    [effectiveCategoryOptions],
  );

  const categoryDescription = getCategoryDescription(activeCategory);

  const categoryLabel = formatCategoryLabel(activeCategory);
  useSeo({
    title: searchText
      ? `Пошук: ${searchText}`
      : activeCategory === 'all'
        ? 'Каталог товарів — смартфони та телефони'
        : `${categoryLabel} — купити в інтернет-магазині`,
    description: searchText
      ? `Результати пошуку «${searchText}» у магазині Мобі-Люкс.`
      : `${categoryDescription} Актуальні ціни та наявність у магазинах Мобі-Люкс.`,
  });

  // смартфони (і весь каталог) - бренд/пам'ять/RAM/5G/NFC; кнопкові телефони та решта - лише бренд
  const filterConfig = useMemo(() => {
    const type = getCategorySemanticType(activeCategory);
    return activeCategory === 'all' || type === 'smartphones' ? SMARTPHONE_FILTER_CONFIG : BRAND_ONLY_FILTER_CONFIG;
  }, [activeCategory]);

  const [facets, setFacets] = useState(null);
  useEffect(() => {
    let ignore = false;
    fetchProductFacets(activeCategory)
      .then((data) => {
        if (!ignore) setFacets(data);
      })
      .catch(() => {
        if (!ignore) setFacets(null);
      });
    return () => {
      ignore = true;
    };
  }, [activeCategory, catalogRefreshKey]);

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
    setSelectedFilters(initialFilters);
    setInStockOnly(false);
    setSortBy(initialSort);
    setPage(1);
    setAppendPage(false);
    setBaseProducts([]);
    setProducts([]);
    setTotalProducts(0);
    setTotalPages(1);

    const nextRange = [0, 0];
    setUiPriceRange(nextRange);
    setPriceRange(nextRange);
    setPriceInput({
      from: '0',
      to: '0',
    });
  }, [activeCategory, searchText, catalogRefreshKey]);

  useEffect(() => {
    setAppendPage(false);
    setPage(1);
  }, [activeCategory, searchText, inStockOnly, selectedFilters, priceRange, sortBy, catalogRefreshKey]);

  useEffect(() => {
    let ignore = false;

    async function loadFilteredProducts() {
      setError('');
      setIsLoading(page === 1);
      setIsLoadingMore(page > 1);

      try {
        const priceFilterIsActive = priceBounds.max > priceBounds.min && !isSameRange(uiPriceRange, [priceBounds.min, priceBounds.max]);
        const filters = {
          category: activeCategory,
          search: searchText,
          inStock: inStockOnly ? 'true' : undefined,
          priceFrom: priceFilterIsActive ? priceRange[0] : undefined,
          priceTo: priceFilterIsActive ? priceRange[1] : undefined,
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
        const shouldAppendProducts = page > 1 && appendPage;

        if (!ignore) {
          setProducts((prev) => {
            if (!shouldAppendProducts) return payload.products;

            const seen = new Set(prev.map((product) => String(product.id)));
            const nextProducts = payload.products.filter((product) => !seen.has(String(product.id)));
            return [...prev, ...nextProducts];
          });
          if (page === 1) {
            setBaseProducts(payload.products);

            if (!priceFilterIsActive && payload.products.length) {
              const prices = payload.products.map((item) => Number(item.price) || 0);
              const nextRange = [Math.floor(Math.min(...prices)), Math.ceil(Math.max(...prices))];
              setUiPriceRange(nextRange);
              setPriceInput({
                from: String(nextRange[0]),
                to: String(nextRange[1]),
              });
            }
          }
          setTotalPages(payload.totalPages);
          setTotalProducts(payload.total);

          if (page > payload.totalPages) {
            setPage(payload.totalPages);
          }

          if (shouldAppendProducts) {
            setAppendPage(false);
          }
        }
      } catch (nextError) {
        if (!ignore) {
          setError(nextError?.message || 'Не вдалося завантажити товари');
          setProducts([]);
          setTotalPages(1);
          setTotalProducts(0);
        }
      } finally {
        if (!ignore) {
          setIsLoading(false);
          setIsLoadingMore(false);
        }
      }
    }

    loadFilteredProducts();
    return () => {
      ignore = true;
    };
  }, [activeCategory, searchText, inStockOnly, selectedFilters, priceRange, sortBy, page, catalogRefreshKey]);

  const filterOptions = useMemo(() => {
    const options = {};
    if (!facets) return options;

    ['brand', 'storage', 'ram'].forEach((key) => {
      options[key] = facets[key].map((item) => ({ value: item.value, label: item.value, count: item.count }));
    });
    // фільтр "Так/Ні" показуємо лише коли властивість відома для більшості товарів, інакше він вводить в оману
    ['fiveG', 'nfc'].forEach((key) => {
      const known = facets[key].true + facets[key].false;
      options[key] = known >= facets.total * 0.6
        ? [
            { value: 'true', label: 'Так', count: facets[key].true },
            { value: 'false', label: 'Ні', count: facets[key].false },
          ].filter((item) => item.count > 0)
        : [];
    });

    return options;
  }, [facets]);

  const hasAnyActiveFilter = useMemo(() => {
    if (inStockOnly) return true;
    if (uiPriceRange[0] !== priceBounds.min || uiPriceRange[1] !== priceBounds.max) return true;
    return Object.values(selectedFilters).some((value) => Array.isArray(value) && value.length > 0);
  }, [inStockOnly, uiPriceRange, priceBounds.min, priceBounds.max, selectedFilters]);

  const activeFilterChips = useMemo(() => {
    const chips = [];

    Object.entries(selectedFilters).forEach(([key, values]) => {
      const config = filterConfig.find((item) => item.key === key);
      (values || []).forEach((value) => chips.push({
        key,
        value,
        label: getFilterOptionLabel(config, value),
      }));
    });

    if (inStockOnly) chips.push({ key: 'stock', value: 'Тільки в наявності' });

    if (uiPriceRange[0] !== priceBounds.min || uiPriceRange[1] !== priceBounds.max) {
      chips.push({
        key: 'price',
        value: `${formatUAH(uiPriceRange[0])} - ${formatUAH(uiPriceRange[1])}`,
      });
    }

    return chips;
  }, [selectedFilters, filterConfig, inStockOnly, uiPriceRange, priceBounds.min, priceBounds.max]);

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

  const applyManualPriceRange = () => {
    const nextFrom = Number(priceInput.from);
    const nextTo = Number(priceInput.to);

    const safeFrom = Number.isFinite(nextFrom) ? nextFrom : priceBounds.min;
    const safeTo = Number.isFinite(nextTo) ? nextTo : priceBounds.max;
    commitRange(safeFrom, safeTo);
  };

  const handlePriceKeyDown = (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      applyManualPriceRange();
    }
  };

  const toggleFilterValue = (key, value, type = 'checkbox') => {
    setSelectedFilters((prev) => {
      const next = { ...prev };
      const current = Array.isArray(next[key]) ? next[key] : [];

      if (type === 'radio') {
        next[key] = current.includes(value) ? [] : [value];
        if (!next[key].length) delete next[key];
        return next;
      }

      if (current.includes(value)) {
        next[key] = current.filter((item) => item !== value);
      } else {
        next[key] = [...current, value];
      }

      if (!next[key].length) delete next[key];
      return next;
    });
  };

  const removeFilterChip = (chip) => {
    if (chip.key === 'stock') {
      setInStockOnly(false);
      return;
    }

    if (chip.key === 'price') {
      commitRange(priceBounds.min, priceBounds.max);
      return;
    }

    toggleFilterValue(chip.key, chip.value);
  };

  const clearFilters = () => {
    setSelectedFilters({});
    setInStockOnly(false);
    commitRange(priceBounds.min, priceBounds.max);
  };

  const changeCategory = (value) => {
    if (value === 'all') {
      navigate(searchText ? `/shop?q=${encodeURIComponent(searchText)}` : '/shop');
      return;
    }

    const path = buildCanonicalCategoryShopPath(value);
    navigate(searchText ? `${path}?q=${encodeURIComponent(searchText)}` : path);
  };

  const renderRozetkaFilterPanel = () => {
    const activeConfig = filterConfig.find((config) => config.key === activeFilterGroup);

    if (activeFilterGroup === 'category') {
      return (
        <div className="flex h-full min-h-[520px] flex-col text-[13px]">
          <div className="border-b border-zinc-200 p-3">
            <button type="button" className="mb-2 flex items-center gap-2 font-semibold text-zinc-900" onClick={() => setActiveFilterGroup('')}>
              <ChevronLeft className="h-4 w-4" />
              Категорія
            </button>
            <p className="text-xs text-zinc-500">Знайдено {totalProducts} товарів</p>
          </div>

          <div className="flex-1 overflow-y-auto p-3">
            <select
              value={activeCategoryOptionValue}
              onChange={(event) => changeCategory(event.target.value)}
              className="h-9 w-full rounded-md border border-zinc-200 bg-white px-2 text-[13px]"
            >
              {effectiveCategoryOptions.map((category) => (
                <option key={category} value={category}>
                  {formatCategoryLabel(category)}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2 border-t border-zinc-200 p-3">
            <Button type="button" variant="outline" size="sm" onClick={() => setActiveFilterGroup('')}>Назад</Button>
            <Button type="button" size="sm" onClick={() => setActiveFilterGroup('')}>Показати</Button>
          </div>
        </div>
      );
    }

    if (activeFilterGroup === 'price') {
      return (
        <div className="flex h-full min-h-[520px] flex-col text-[13px]">
          <div className="border-b border-zinc-200 p-3">
            <button type="button" className="mb-2 flex items-center gap-2 font-semibold text-zinc-900" onClick={() => setActiveFilterGroup('')}>
              <ChevronLeft className="h-4 w-4" />
              Ціна, грн
            </button>
            <p className="text-xs text-zinc-500">Знайдено {totalProducts} товарів</p>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-3">
            <Slider
              min={priceBounds.min}
              max={priceBounds.max}
              step={priceStep}
              value={uiPriceRange}
              onValueChange={(values) => updateRange(values[0], values[1])}
              onValueCommit={(values) => commitRange(values[0], values[1])}
            />

            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                min={priceBounds.min}
                max={priceBounds.max}
                step={priceStep}
                value={priceInput.from}
                onChange={(event) => setPriceInput((prev) => ({ ...prev, from: event.target.value }))}
                onBlur={applyManualPriceRange}
                onKeyDown={handlePriceKeyDown}
                placeholder="Від"
                className="h-9 w-full rounded-md border border-zinc-200 px-2 text-[13px] outline-none focus:border-orange-400"
              />
              <input
                type="number"
                min={priceBounds.min}
                max={priceBounds.max}
                step={priceStep}
                value={priceInput.to}
                onChange={(event) => setPriceInput((prev) => ({ ...prev, to: event.target.value }))}
                onBlur={applyManualPriceRange}
                onKeyDown={handlePriceKeyDown}
                placeholder="До"
                className="h-9 w-full rounded-md border border-zinc-200 px-2 text-[13px] outline-none focus:border-orange-400"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 border-t border-zinc-200 p-3">
            <Button type="button" variant="outline" size="sm" onClick={() => setActiveFilterGroup('')}>Назад</Button>
            <Button type="button" size="sm" onClick={() => { applyManualPriceRange(); setActiveFilterGroup(''); }}>Показати</Button>
          </div>
        </div>
      );
    }

    if (activeConfig) {
      const searchValue = filterSearch[activeConfig.key] || '';
      const visibleOptions = (filterOptions[activeConfig.key] || []).filter((option) => {
        const query = normalizeFilterValue(searchValue);
        if (!query) return true;
        return normalizeFilterValue(option.label).includes(query);
      });

      return (
        <div className="flex h-full min-h-[520px] flex-col text-[13px]">
          <div className="border-b border-zinc-200 p-3">
            <button type="button" className="mb-2 flex items-center gap-2 font-semibold text-zinc-900" onClick={() => setActiveFilterGroup('')}>
              <ChevronLeft className="h-4 w-4" />
              {activeConfig.label}
            </button>
            <p className="text-xs text-zinc-500">Знайдено {totalProducts} товарів</p>
          </div>

          <div className="flex-1 overflow-y-auto p-3">
            {activeConfig.searchable ? (
              <div className="relative mb-3">
                <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
                <Input
                  value={searchValue}
                  onChange={(event) => setFilterSearch((prev) => ({ ...prev, [activeConfig.key]: event.target.value }))}
                  placeholder={`Пошук: ${activeConfig.label.toLowerCase()}`}
                  className="h-9 pl-8 text-[13px]"
                />
              </div>
            ) : null}

            <div className="space-y-1">
              {visibleOptions.map((option) => {
                const value = option.value;
                const checked = (selectedFilters[activeConfig.key] || []).includes(value);
                const label = activeConfig.isBoolean ? (BOOLEAN_LABELS[value] || option.label) : option.label;

                return (
                  <label key={`${activeConfig.key}-${value}`} className="flex cursor-pointer items-center justify-between gap-2 py-1.5 text-[13px]">
                    <span className="flex min-w-0 items-center gap-2">
                      {activeConfig.type === 'radio' ? (
                        <input
                          type="radio"
                          name={`filter-${activeConfig.key}`}
                          checked={checked}
                          onChange={() => toggleFilterValue(activeConfig.key, value, 'radio')}
                          className="h-3.5 w-3.5 accent-orange-600"
                        />
                      ) : (
                        <Checkbox checked={checked} onCheckedChange={() => toggleFilterValue(activeConfig.key, value, activeConfig.type)} />
                      )}
                      <span className={option.count ? 'truncate text-zinc-900' : 'truncate text-zinc-400'}>{label}</span>
                    </span>
                    <span className="text-[11px] text-zinc-400">{option.count}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 border-t border-zinc-200 p-3">
            <Button type="button" variant="outline" size="sm" onClick={() => setActiveFilterGroup('')}>Назад</Button>
            <Button type="button" size="sm" onClick={() => setActiveFilterGroup('')}>Показати</Button>
          </div>
        </div>
      );
    }

    return (
      <div className="flex h-full min-h-[520px] flex-col text-[13px]">
        <div className="border-b border-zinc-200 p-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 font-semibold text-zinc-900">
              <Filter className="h-4 w-4" />
              Фільтри
            </h2>
            {hasAnyActiveFilter ? (
              <button type="button" className="text-xs font-medium text-orange-600 hover:underline" onClick={clearFilters}>
                Очистити
              </button>
            ) : null}
          </div>
          <p className="mt-1 text-xs text-zinc-500">Знайдено {totalProducts} товарів</p>
        </div>

        <div className="flex-1 overflow-y-auto">
          {[
            { key: 'category', label: 'Категорія', count: activeCategoryOptionValue === 'all' ? 0 : 1 },
            { key: 'price', label: 'Ціна, грн', count: uiPriceRange[0] !== priceBounds.min || uiPriceRange[1] !== priceBounds.max ? 1 : 0 },
            ...filterConfig
              .filter((config) => (filterOptions[config.key] || []).length > 0)
              .map((config) => ({ key: config.key, label: config.label, count: (selectedFilters[config.key] || []).length })),
          ].map((item) => (
            <button
              key={item.key}
              type="button"
              className="flex w-full items-center justify-between gap-3 border-b border-zinc-100 px-3 py-3 text-left transition hover:bg-zinc-50"
              onClick={() => setActiveFilterGroup(item.key)}
            >
              <span className="min-w-0 truncate text-[13px] text-zinc-900">
                {item.label}
                {item.count ? <span className="ml-1 text-xs text-orange-600">({item.count})</span> : null}
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-zinc-400" />
            </button>
          ))}
        </div>

        <div className="border-t border-zinc-200 p-3">
          <Button type="button" variant="outline" className="w-full" size="sm" onClick={() => setActiveFilterGroup('')}>
            Закрити
          </Button>
        </div>
      </div>
    );
  };

  const renderFilterPanel = renderRozetkaFilterPanel;

  const renderLegacyFilterPanel = () => (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-lg flex items-center gap-2">
          <Filter className="w-4 h-4" />
          Фільтри
        </h2>
        {hasAnyActiveFilter ? (
          <button type="button" className="text-sm font-medium text-orange-600 hover:underline" onClick={clearFilters}>
            Очистити фільтри
          </button>
        ) : null}
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium text-zinc-900">Категорія</p>
        <select
          value={activeCategoryOptionValue}
          onChange={(event) => changeCategory(event.target.value)}
          className="w-full h-10 rounded-md border border-zinc-200 bg-white px-3 text-sm"
        >
          {effectiveCategoryOptions.map((category) => (
            <option key={category} value={category}>
              {formatCategoryLabel(category)}
            </option>
          ))}
        </select>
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
          <input
            type="number"
            min={priceBounds.min}
            max={priceBounds.max}
            step={priceStep}
            value={priceInput.from}
            onChange={(event) => setPriceInput((prev) => ({ ...prev, from: event.target.value }))}
            onBlur={applyManualPriceRange}
            onKeyDown={handlePriceKeyDown}
            placeholder="Від"
            className="h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm"
          />

          <input
            type="number"
            min={priceBounds.min}
            max={priceBounds.max}
            step={priceStep}
            value={priceInput.to}
            onChange={(event) => setPriceInput((prev) => ({ ...prev, to: event.target.value }))}
            onBlur={applyManualPriceRange}
            onKeyDown={handlePriceKeyDown}
            placeholder="До"
            className="h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm"
          />

          <Button type="button" variant="outline" onClick={applyManualPriceRange} className="col-span-2 w-full">
            Застосувати
          </Button>
        </div>
      </div>

      {filterConfig.filter((config) => (filterOptions[config.key] || []).length > 0).map((config) => (
        <div key={config.key} className="rounded-xl border border-zinc-100 bg-white">
          <button
            type="button"
            className="flex w-full items-center justify-between gap-3 px-3 py-3 text-left"
            onClick={() => setCollapsedFilters((prev) => ({ ...prev, [config.key]: !prev[config.key] }))}
          >
            <span className="text-sm font-semibold text-zinc-900">{config.label}</span>
            <ChevronDown className={`h-4 w-4 text-zinc-500 transition-transform ${collapsedFilters[config.key] ? '-rotate-90' : ''}`} />
          </button>

          {!collapsedFilters[config.key] ? (
            <div className="space-y-3 border-t border-zinc-100 px-3 py-3">
              {config.searchable ? (
                <div className="relative">
                  <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                  <Input
                    value={filterSearch[config.key] || ''}
                    onChange={(event) => setFilterSearch((prev) => ({ ...prev, [config.key]: event.target.value }))}
                    placeholder={`Пошук: ${config.label.toLowerCase()}`}
                    className="h-9 pl-8"
                  />
                </div>
              ) : null}

              <div className="space-y-2 max-h-56 overflow-auto pr-1">
                {(filterOptions[config.key] || [])
                  .filter((option) => {
                    const query = normalizeFilterValue(filterSearch[config.key]);
                    if (!query) return true;
                    return normalizeFilterValue(option.label).includes(query);
                  })
                  .map((option) => {
                    const value = option.value;
                    const checked = (selectedFilters[config.key] || []).includes(value);
                    const label = config.isBoolean ? (BOOLEAN_LABELS[value] || option.label) : option.label;

                    return (
                      <label
                        key={`${config.key}-${value}`}
                        className={`flex items-center justify-between gap-2 rounded-lg px-1 py-1.5 text-sm transition-colors ${
                          option.count ? 'cursor-pointer hover:bg-orange-50' : 'cursor-pointer text-zinc-400'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          {config.type === 'radio' ? (
                            <input
                              type="radio"
                              name={`filter-${config.key}`}
                              checked={checked}
                              onChange={() => toggleFilterValue(config.key, value, 'radio')}
                              className="h-4 w-4 accent-orange-600"
                            />
                          ) : (
                            <Checkbox checked={checked} onCheckedChange={() => toggleFilterValue(config.key, value, config.type)} />
                          )}
                          <span className="truncate">{label}</span>
                        </span>
                        <span className="text-zinc-400 text-xs">{option.count}</span>
                      </label>
                    );
                  })}
              </div>
            </div>
          ) : null}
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
            <span className="text-zinc-900">{formatCategoryLabel(activeCategory)}</span>
          </div>

          <h1 className="text-3xl md:text-4xl font-bold text-zinc-900">{formatCategoryLabel(activeCategory)}</h1>
          <p className="mt-2 hidden text-zinc-500 sm:block">{categoryDescription}</p>

          {isHomeCatalog ? (
            <div className="mt-6 grid gap-3 md:grid-cols-3">
              <Link to="/shop" className="rounded-2xl bg-gradient-to-br from-orange-500 to-red-500 p-5 text-white shadow-lg shadow-orange-500/20">
                <p className="text-sm font-semibold uppercase tracking-wide opacity-90">Каталог Мобі-Люкс</p>
                <h2 className="mt-2 text-2xl font-black">Усі товари в одному місці</h2>
                <p className="mt-2 text-sm opacity-90">Смартфони, аксесуари та техніка з актуальними цінами.</p>
              </Link>
              <Link to="/stores-products" className="rounded-2xl border border-zinc-200 bg-zinc-950 p-5 text-white shadow-sm">
                <p className="text-sm font-semibold uppercase tracking-wide text-orange-300">Магазини</p>
                <h2 className="mt-2 text-2xl font-black">Перевірити наявність</h2>
                <p className="mt-2 text-sm text-zinc-300">Дивіться залишки окремо по кожній фізичній точці.</p>
              </Link>
              <Link to="/shop?inStock=true" className="rounded-2xl border border-orange-100 bg-orange-50 p-5 text-zinc-950 shadow-sm">
                <p className="text-sm font-semibold uppercase tracking-wide text-orange-700">Швидкий вибір</p>
                <h2 className="mt-2 text-2xl font-black">Тільки в наявності</h2>
                <p className="mt-2 text-sm text-zinc-600">Товари, які можна замовити без очікування.</p>
              </Link>
            </div>
          ) : null}
        </div>
      </div>

      <div className="container mx-auto px-4 py-6">
        <div className="flex flex-col lg:flex-row gap-6">
          <aside className="hidden lg:block w-64 shrink-0">
            {isHomeCatalog ? (
              <div className="mb-4 rounded-2xl border border-zinc-200 bg-white p-3 shadow-sm">
                <h2 className="mb-2 px-2 text-sm font-black text-zinc-900">Категорії</h2>
                <div className="space-y-1">
                  <Link
                    to="/shop"
                    className="flex items-center justify-between rounded-xl px-3 py-2 text-sm font-semibold text-zinc-700 hover:bg-orange-50 hover:text-orange-600"
                  >
                    Усі товари
                    <ChevronRight className="h-4 w-4 text-zinc-400" />
                  </Link>
                  {homeCategoryItems.map((category) => (
                    <Link
                      key={category}
                      to={buildCanonicalCategoryShopPath(category)}
                      className="flex items-center justify-between rounded-xl px-3 py-2 text-sm font-medium text-zinc-700 hover:bg-orange-50 hover:text-orange-600"
                    >
                      {formatCategoryLabel(category)}
                      <ChevronRight className="h-4 w-4 text-zinc-400" />
                    </Link>
                  ))}
                </div>
              </div>
            ) : null}
            <div className="sticky top-24 max-h-[calc(100vh-7rem)] overflow-y-auto rounded-2xl border border-zinc-200 bg-white p-3 text-[12px] leading-tight overscroll-contain [&_h2]:text-base [&_p]:text-[12px] [&_label]:text-[12px] [&_button]:text-[12px] [&_input]:h-7 [&_input]:text-[12px] [&_select]:h-8 [&_select]:text-[12px]">
              {renderLegacyFilterPanel()}
            </div>
          </aside>

          <section className="flex-1">
            <div className="bg-white rounded-2xl border border-zinc-200 p-4 mb-4 flex flex-col gap-3">
              <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
                <div className="text-sm text-zinc-500">Знайдено: {totalProducts}</div>

                <div className="flex gap-2 w-full sm:w-auto">
                  <Sheet>
                    <SheetTrigger render={<Button variant="outline" className="lg:hidden flex-1 gap-2" />}>
                      <SlidersHorizontal className="w-4 h-4" /> Фільтри
                    </SheetTrigger>

                    <SheetContent side="left" className="w-[360px] max-w-[92vw] overflow-y-auto p-0">
                      {renderFilterPanel()}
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

              <div className="grid grid-cols-1 md:grid-cols-[1fr_260px] gap-3">
                <div className="text-sm text-zinc-500 flex items-center">
                  Вибрана категорія: <span className="ml-1 font-medium text-zinc-900">{formatCategoryLabel(activeCategory)}</span>
                </div>
                <select
                  value={activeCategoryOptionValue}
                  onChange={(event) => changeCategory(event.target.value)}
                  className="w-full h-10 rounded-md border border-zinc-200 bg-white px-3 text-sm"
                >
                  {effectiveCategoryOptions.map((category) => (
                    <option key={category} value={category}>
                      {formatCategoryLabel(category)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {activeFilterChips.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2 mb-4">
                <span className="text-sm text-zinc-500">Активні фільтри:</span>
                {activeFilterChips.map((chip) => (
                  <button
                    key={`${chip.key}-${chip.value}`}
                    type="button"
                    onClick={() => removeFilterChip(chip)}
                    className="inline-flex items-center gap-1 rounded-full border border-orange-200 bg-orange-50 px-3 py-1 text-sm text-orange-700 hover:bg-orange-100"
                  >
                    {chip.label || chip.value}
                    <X className="h-3.5 w-3.5" />
                  </button>
                ))}
                <button type="button" onClick={clearFilters} className="text-sm font-medium text-zinc-500 hover:text-zinc-900">
                  Очистити все
                </button>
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
                      <Link to={`/product/${product.slug || product.id}`} className="relative block bg-zinc-50 p-3 aspect-[4/3]">
                        {product.oldPrice && product.oldPrice > product.price ? (
                          <span className="absolute left-2 top-2 z-10 rounded-full bg-brand-gold px-2 py-0.5 font-heading text-xs font-bold text-black">−{Math.round((1 - product.price / product.oldPrice) * 100)}%</span>
                        ) : null}
                        <img
                          src={product.image}
                          alt={product.name}
                          loading="lazy"
                          className="product-image-contain-compact mix-blend-multiply group-hover:scale-105 transition-transform duration-300"
                        />
                      </Link>

                      <div className="p-3">
                        <div className="flex items-center justify-between mb-1">
                          {product.reviews > 0 ? (
                            <div className="flex items-center gap-1 text-xs text-zinc-500">
                              <Star className="w-3 h-3 fill-yellow-400 text-yellow-400" />
                              <span>{product.rating.toFixed(1)}</span>
                              <span>({product.reviews})</span>
                            </div>
                          ) : (
                            <span className="whitespace-nowrap text-xs text-zinc-400">{product.inStock ? 'В наявності' : 'Немає в наявності'}</span>
                          )}

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                const result = toggleCompare(product);
                                if (result.reason === 'added') toast.success('Товар додано до порівняння');
                                else if (result.reason === 'removed') toast.success('Товар прибрано з порівняння');
                                else if (result.reason === 'limit') toast.error('У порівнянні може бути до 4 товарів');
                              }}
                              className={`hidden sm:flex w-8 h-8 rounded-full border items-center justify-center ${
                                isInCompare(product.id)
                                  ? 'text-orange-600 border-orange-200 bg-orange-50'
                                  : 'text-zinc-500 border-zinc-200 hover:text-orange-600'
                              }`}
                              title={isInCompare(product.id) ? 'Прибрати з порівняння' : 'Додати до порівняння'}
                            >
                              <Scale className="w-4 h-4" />
                            </button>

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
                              className={`w-10 h-10 sm:w-8 sm:h-8 rounded-full border flex items-center justify-center ${
                                isFavorite(product.id)
                                  ? 'text-red-500 border-red-200 bg-red-50'
                                  : 'text-zinc-500 border-zinc-200 hover:text-red-500'
                              }`}
                            >
                              <Heart className={`w-4 h-4 ${isFavorite(product.id) ? 'fill-red-500' : ''}`} />
                            </button>
                          </div>
                        </div>

                        <Link
                          to={`/product/${product.slug || product.id}`}
                          title={product.name}
                          className="block min-h-[2.75rem] font-medium leading-snug text-zinc-900 line-clamp-2 hover:text-orange-600"
                        >
                          {product.modelName || product.name}
                        </Link>
                        {product.colorCount > 1 ? (
                          <p className="mt-1 text-xs text-zinc-500">{product.colorCount} {product.colorCount < 5 ? 'кольори' : 'кольорів'}</p>
                        ) : null}

                        <div className="mt-4 flex items-end justify-between gap-2">
                          <div>
                            {product.oldPrice ? (
                              <p className="text-xs line-through text-zinc-400">{formatUAH(product.oldPrice)}</p>
                            ) : null}
                            <p className="text-base font-bold text-zinc-900">
                              {product.priceFrom != null && (product.priceFrom < product.price || product.memoryCount > 1) ? <span className="mr-1 text-xs font-medium text-zinc-500">від</span> : null}
                              {formatUAH(product.priceFrom != null ? Math.min(product.priceFrom, product.price) : product.price)}
                            </p>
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

                        <div className="max-h-0 overflow-hidden opacity-0 transition-all duration-300 group-hover:mt-3 group-hover:max-h-24 group-hover:opacity-100">
                          <div className="flex flex-wrap gap-1">
                            <Badge variant="secondary">{formatCategoryLabel(product.category)}</Badge>
                            {product.specs?.ram ? <Badge variant="secondary">{String(product.specs.ram)}</Badge> : null}
                            {product.specs?.storage ? <Badge variant="secondary">{String(product.specs.storage)}</Badge> : null}
                          </div>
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
                      className="h-14 gap-3 rounded-xl px-6 text-base font-semibold text-orange-700 hover:bg-orange-50 hover:text-orange-800"
                      onClick={() => {
                        setAppendPage(true);
                        setPage((currentPage) => Math.min(totalPages, currentPage + 1));
                      }}
                      disabled={isLoadingMore}
                    >
                      <span className={`flex h-10 w-10 items-center justify-center rounded-full border-4 border-orange-500 ${isLoadingMore ? 'animate-spin' : ''}`}>
                        <ChevronRight className="h-5 w-5 rotate-90" />
                      </span>
                      {isLoadingMore ? 'Завантажуємо...' : 'Показати ще'}
                    </Button>

                  ) : null}

                  <PaginationControls
                    page={page}
                    totalPages={totalPages}
                    onPageChange={(nextPage) => {
                      setAppendPage(false);
                      setPage(nextPage);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="mt-0"
                  />
                </div>
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
