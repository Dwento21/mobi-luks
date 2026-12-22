import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  ShoppingCart,
  Menu,
  Search,
  Phone,
  ShieldCheck,
  Truck,
  User,
  LayoutDashboard,
  LogOut,
  LogIn,
  Heart,
  ChevronDown,
  Scale,
  Grid2x2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAuth } from '@/lib/AuthContext';
import { getCartCount, subscribeToCartUpdates } from '@/lib/cart';
import { buildCategoryShopPath, getCanonicalCategoryLabel, normalizeCategoryCollection } from '@/lib/category';
import { fetchProductCategories, fetchProductsPage } from '@/lib/storeApi';
import { formatUAH } from '@/lib/currency';
import useCompare from '@/hooks/useCompare';

const FALLBACK_CATALOG_CATEGORIES = ['Смартфони', 'Навушники', 'Аксесуари'];

function formatCategoryLabel(category) {
  const normalized = getCanonicalCategoryLabel(category);
  if (!normalized) return 'Категорія';

  return normalized
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export default function Layout() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, profile, isAdmin, signOut } = useAuth();
  const { compareCount } = useCompare();
  const [cartCount, setCartCount] = useState(() => getCartCount());
  const [searchValue, setSearchValue] = useState('');
  const [searchSuggestions, setSearchSuggestions] = useState([]);
  const [isSearchSuggestionsOpen, setIsSearchSuggestionsOpen] = useState(false);
  const [isLoadingSearchSuggestions, setIsLoadingSearchSuggestions] = useState(false);
  const [catalogCategories, setCatalogCategories] = useState([]);
  const [isLoadingCatalogCategories, setIsLoadingCatalogCategories] = useState(true);
  const [isCatalogOpen, setIsCatalogOpen] = useState(false);
  const [isMobileCatalogOpen, setIsMobileCatalogOpen] = useState(false);
  const [isMobileSearchHidden, setIsMobileSearchHidden] = useState(false);

  // Мобільна шапка: пошук ховається при прокручуванні вниз і повертається при русі вгору (або біля верху сторінки)
  useEffect(() => {
    let lastY = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      const delta = y - lastY;
      if (y < 80) setIsMobileSearchHidden(false);
      else if (delta > 6) setIsMobileSearchHidden(true);
      else if (delta < -6) setIsMobileSearchHidden(false);
      if (Math.abs(delta) > 6) lastY = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const catalogMenuRef = useRef(null);
  const searchBoxRef = useRef(null);
  const catalogRequestIdRef = useRef(0);

  useEffect(() => {
    setCartCount(getCartCount());
    return subscribeToCartUpdates((items) => {
      const count = items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
      setCartCount(count);
    });
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    setSearchValue(params.get('q') || '');
    setSearchSuggestions([]);
    setIsSearchSuggestionsOpen(false);
    setIsCatalogOpen(false);
    setIsMobileCatalogOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    const query = searchValue.trim();
    let ignore = false;

    if (query.length < 2) {
      setSearchSuggestions([]);
      setIsSearchSuggestionsOpen(false);
      setIsLoadingSearchSuggestions(false);
      return () => {
        ignore = true;
      };
    }

    setIsLoadingSearchSuggestions(true);
    const timeoutId = window.setTimeout(async () => {
      try {
        const payload = await fetchProductsPage({ search: query, category: 'all' }, { page: 1, pageSize: 4, sort: 'popular' });
        if (ignore) return;
        setSearchSuggestions(payload.products || []);
        setIsSearchSuggestionsOpen(true);
      } catch {
        if (!ignore) {
          setSearchSuggestions([]);
          setIsSearchSuggestionsOpen(false);
        }
      } finally {
        if (!ignore) setIsLoadingSearchSuggestions(false);
      }
    }, 250);

    return () => {
      ignore = true;
      window.clearTimeout(timeoutId);
    };
  }, [searchValue]);

  const loadCatalogCategories = useCallback(async () => {
    const requestId = catalogRequestIdRef.current + 1;
    catalogRequestIdRef.current = requestId;
    setIsLoadingCatalogCategories(true);

    const isLatestRequest = () => catalogRequestIdRef.current === requestId;

    const loadFallbackCategories = async () => {
      const firstPage = await fetchProductsPage({}, { page: 1, pageSize: 12 });
      return normalizeCategoryCollection([
        ...FALLBACK_CATALOG_CATEGORIES,
        ...(firstPage.products || [])
          .map((product) => String(product.category || '').trim())
          .filter(Boolean),
      ]);
    };

    try {
      const categories = await fetchProductCategories();
      if (categories.length > 0) {
        if (isLatestRequest()) setCatalogCategories(categories);
        return;
      }

      const fallbackCategories = await loadFallbackCategories();
      if (isLatestRequest()) setCatalogCategories(fallbackCategories);
    } catch {
      try {
        const fallbackCategories = await loadFallbackCategories();
        if (isLatestRequest()) setCatalogCategories(fallbackCategories);
      } catch {
        if (isLatestRequest()) setCatalogCategories(FALLBACK_CATALOG_CATEGORIES);
      }
    } finally {
      if (isLatestRequest()) setIsLoadingCatalogCategories(false);
    }
  }, []);

  useEffect(() => {
    loadCatalogCategories();
    window.addEventListener('mobi-luks:categories-updated', loadCatalogCategories);
    return () => {
      catalogRequestIdRef.current += 1;
      window.removeEventListener('mobi-luks:categories-updated', loadCatalogCategories);
    };
  }, [loadCatalogCategories]);

  useEffect(() => {
    function handleOutsideClick(event) {
      if (!catalogMenuRef.current?.contains(event.target)) {
        setIsCatalogOpen(false);
      }
      if (!searchBoxRef.current?.contains(event.target)) {
        setIsSearchSuggestionsOpen(false);
      }
    }

    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const catalogItems = useMemo(
    () => normalizeCategoryCollection(catalogCategories).map((category) => ({ value: category, label: formatCategoryLabel(category) })),
    [catalogCategories],
  );

  const submitSearch = (event) => {
    event.preventDefault();
    const query = searchValue.trim();
    if (query) {
      setIsSearchSuggestionsOpen(false);
      navigate(`/shop?q=${encodeURIComponent(query)}`);
      return;
    }
    setIsSearchSuggestionsOpen(false);
    navigate('/shop');
  };

  const toggleCatalogMenu = () => {
    setIsCatalogOpen((current) => {
      if (!current) loadCatalogCategories();
      return !current;
    });
  };

  const closeCatalogMenu = () => {
    setIsCatalogOpen(false);
  };

  return (
    <div className="min-h-screen flex flex-col bg-zinc-50 font-sans text-zinc-900">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded-lg focus:bg-zinc-950 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
      >
        Перейти до вмісту
      </a>
      <div className="bg-zinc-900 text-zinc-300 text-xs py-2 px-4 hidden md:flex justify-between items-center">
        <div className="flex gap-4">
          <span className="flex items-center gap-1">
            <ShieldCheck className="w-3 h-3" /> Офіційна гарантія
          </span>
          <span className="flex items-center gap-1">
            <Truck className="w-3 h-3" /> Швидка доставка
          </span>
        </div>
        <div className="flex gap-4">
          <Link to="/about" className="hover:text-white transition-colors">
            Про нас
          </Link>
          <Link to="/delivery" className="hover:text-white transition-colors">
            Доставка та оплата
          </Link>
          <Link to="/contacts" className="hover:text-white transition-colors">
            Контакти
          </Link>
        </div>
      </div>

      {/* Mobile: шапка фіксована; проміжок (spacer) тримає місце, а рядок пошуку ховається при прокручуванні вниз
          і повертається при русі вгору, тож контент не стрибає. Від sm: звичайний sticky. */}
      <div className="max-sm:h-[113px] sm:contents">
      <header className="max-sm:fixed max-sm:inset-x-0 max-sm:top-0 sm:sticky sm:top-0 z-50 bg-white sm:bg-white/80 backdrop-blur-md border-b border-zinc-200">
        <div className="container mx-auto px-4 sm:px-6 md:px-7 xl:px-9 min-h-14 sm:min-h-16 py-2 sm:py-0 flex flex-wrap sm:flex-nowrap items-center gap-x-2 gap-y-2 sm:gap-4">
          <div className="flex items-center gap-4 md:hidden shrink-0">
            <Sheet>
              <SheetTrigger render={<Button variant="ghost" size="icon" className="-ml-2 size-11" aria-label="Відкрити меню" />}>
                <Menu className="w-5 h-5" />
              </SheetTrigger>
              <SheetContent side="left" className="w-[300px] sm:w-[400px]">
                <nav className="flex flex-col gap-4 mt-8 text-lg font-medium">
                  <Link to="/" className="hover:text-orange-600">
                    Головна
                  </Link>

                  <button
                    type="button"
                    onClick={() => setIsMobileCatalogOpen((current) => !current)}
                    className="flex items-center justify-between rounded-2xl border border-orange-200 px-4 py-3 text-left text-zinc-900 hover:border-orange-400 hover:text-orange-600"
                  >
                    <span className="flex items-center gap-3">
                      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 text-orange-500">
                        <Grid2x2 className="w-4 h-4" />
                      </span>
                      <span>Каталог товарів</span>
                    </span>
                    <ChevronDown className={`w-4 h-4 transition-transform ${isMobileCatalogOpen ? 'rotate-180' : ''}`} />
                  </button>

                  {isMobileCatalogOpen ? (
                    <div className="ml-2 rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-base space-y-2">
                      {isLoadingCatalogCategories ? (
                        <p className="text-sm text-zinc-500">Категорії завантажуються...</p>
                      ) : catalogItems.length === 0 ? (
                        <p className="text-sm text-zinc-500">Категорії поки недоступні</p>
                      ) : (
                        catalogItems.map((item) => (
                          <Link
                            key={item.value}
                            to={buildCategoryShopPath(item.value)}
                            onClick={() => setIsMobileCatalogOpen(false)}
                            className="block hover:text-orange-600"
                          >
                            {item.label}
                          </Link>
                        ))
                      )}
                    </div>
                  ) : null}

                  <Link to="/shop" className="hover:text-orange-600">
                    Всі товари
                  </Link>
                  <Link to="/favorites" className="hover:text-orange-600">
                    Обране
                  </Link>
                  <Link to="/compare" className="hover:text-orange-600">
                    Порівняння
                  </Link>
                  <Link to="/stores-products" className="hover:text-orange-600">
                    Товари в магазинах
                  </Link>
                  <div className="h-px bg-zinc-200 my-2" />
                  <Link to="/account" className="text-base text-zinc-600">
                    Мій акаунт
                  </Link>
                  <Link to="/about" className="text-base text-zinc-600">
                    Про нас
                  </Link>
                  <Link to="/delivery" className="text-base text-zinc-600">
                    Доставка та оплата
                  </Link>
                  <Link to="/contacts" className="text-base text-zinc-600">
                    Контакти
                  </Link>
                  {isAdmin ? (
                    <Link to="/admin" className="text-base text-orange-600">
                      Admin Panel
                    </Link>
                  ) : null}
                </nav>
              </SheetContent>
            </Sheet>
          </div>

        <Link to="/" className="flex items-center gap-2 sm:gap-3 shrink-0" aria-label="Мобі-Люкс — на головну">
          <img src="/images/logo.svg" alt="" className="h-8 sm:h-10 w-auto" />
          <span className="font-heading text-[1.1rem] sm:text-[1.75rem] font-extrabold uppercase tracking-tight text-black">
              Мобі-Люкс
          </span>
        </Link>

          <nav className="hidden md:flex items-center gap-6 font-medium text-sm shrink-0">
            <div
              ref={catalogMenuRef}
              className="relative"
            >
              <button
                type="button"
                aria-expanded={isCatalogOpen}
                onClick={toggleCatalogMenu}
                className={`inline-flex items-center gap-3 rounded-2xl border px-4 py-2.5 text-zinc-900 transition-all ${
                  isCatalogOpen
                    ? 'border-orange-400 text-orange-600 shadow-sm shadow-orange-500/10'
                    : 'border-orange-200 hover:border-orange-400 hover:text-orange-600'
                }`}
              >
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-orange-50 text-orange-500">
                  <Grid2x2 className="w-4 h-4" />
                </span>
                <span>Каталог товарів</span>
                <ChevronDown className={`w-4 h-4 transition-transform ${isCatalogOpen ? 'rotate-180' : ''}`} />
              </button>

              <div
                className={`absolute left-0 top-full w-72 pt-2 transition-all duration-200 ${
                  isCatalogOpen
                    ? 'pointer-events-auto translate-y-0 opacity-100'
                    : 'pointer-events-none -translate-y-1 opacity-0'
                }`}
              >
                <div className="rounded-2xl border border-zinc-200 bg-white shadow-xl p-3">
                  <div className="mb-2 px-2 text-xs font-semibold uppercase tracking-wide text-zinc-400">
                    Реальні категорії
                  </div>
                  <div className="space-y-1">
                    {isLoadingCatalogCategories ? (
                      <div className="px-2 py-3 text-sm text-zinc-500">Категорії завантажуються...</div>
                    ) : catalogItems.length === 0 ? (
                      <div className="px-2 py-3 text-sm text-zinc-500">Категорії поки недоступні</div>
                    ) : (
                      catalogItems.map((item) => (
                        <Link
                          key={item.value}
                          to={buildCategoryShopPath(item.value)}
                          onClick={closeCatalogMenu}
                          className="flex items-center justify-between rounded-xl px-3 py-2 text-sm hover:bg-zinc-50 hover:text-orange-600"
                        >
                          <span>{item.label}</span>
                          <ChevronDown className="w-3 h-3 -rotate-90 text-zinc-400" />
                        </Link>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>

            <Link to="/shop" className="hover:text-orange-600 transition-colors">
              Всі товари
            </Link>
            <Link to="/favorites" className="hover:text-orange-600 transition-colors">
              Обране
            </Link>
          </nav>

          <Link to="/stores-products" className="hidden lg:inline-flex hover:text-orange-600 transition-colors text-sm font-medium">
            Товари в магазинах
          </Link>

          <form onSubmit={submitSearch} ref={searchBoxRef} className={`flex order-last basis-full sm:order-none sm:basis-auto sm:flex-[0_1_560px] items-center gap-2 min-w-0 sm:ml-auto ${isMobileSearchHidden ? 'max-sm:hidden' : ''}`}>
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-orange-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={searchValue}
                onChange={(event) => setSearchValue(event.target.value)}
                onFocus={() => {
                  if (searchValue.trim().length >= 2) setIsSearchSuggestionsOpen(true);
                }}
                placeholder="Пошук товарів..."
                className="h-11 sm:h-10 w-full rounded-2xl border-orange-100 bg-white/95 pl-9 text-base sm:text-sm shadow-sm"
              />
              {isSearchSuggestionsOpen && searchValue.trim().length >= 2 ? (
                <div className="absolute left-0 right-0 top-full z-50 mt-2 overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xl">
                  {isLoadingSearchSuggestions ? (
                    <div className="px-4 py-3 text-sm text-zinc-500">Шукаємо товари...</div>
                  ) : searchSuggestions.length > 0 ? (
                    <div className="divide-y divide-zinc-100">
                      {searchSuggestions.map((product) => (
                        <Link
                          key={product.id}
                          to={`/product/${product.slug || product.id}`}
                          onClick={() => setIsSearchSuggestionsOpen(false)}
                          className="flex items-center gap-3 px-4 py-3 text-sm transition-colors hover:bg-orange-50"
                        >
                          <img
                            src={product.image}
                            alt=""
                            loading="lazy"
                            className="h-11 w-11 shrink-0 rounded-xl border border-zinc-100 object-contain"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-semibold text-zinc-900">{product.name}</span>
                            <span className="block truncate text-xs text-zinc-500">{formatCategoryLabel(product.category)}</span>
                          </span>
                          <span className="shrink-0 font-bold text-zinc-900">{formatUAH(product.price)}</span>
                        </Link>
                      ))}
                      <button
                        type="submit"
                        className="w-full px-4 py-3 text-left text-sm font-semibold text-orange-600 hover:bg-orange-50"
                      >
                        Показати всі результати
                      </button>
                    </div>
                  ) : (
                    <div className="px-4 py-3 text-sm text-zinc-500">Нічого не знайдено</div>
                  )}
                </div>
              ) : null}
            </div>
          <Button type="submit" className="hidden sm:inline-flex h-10 rounded-2xl bg-orange-500 hover:bg-orange-600 text-zinc-950 font-bold shrink-0 shadow-sm shadow-orange-500/20">
            Знайти
          </Button>
          </form>

          <div className="flex items-center gap-1 md:gap-2 shrink-0 ml-auto">
            <Link to="/cart" aria-label={`Кошик, товарів: ${cartCount}`} className="relative min-h-11 min-w-11 p-2 hover:bg-zinc-100 rounded-lg transition-colors inline-flex items-center justify-center">
              <ShoppingCart className="w-5 h-5" />
              <Badge className="absolute top-0 right-0 h-5 min-w-5 px-1 flex items-center justify-center p-0 bg-orange-500 hover:bg-orange-600 text-zinc-950 font-bold">
                {cartCount}
              </Badge>
            </Link>

            <Link to="/compare" aria-label="Порівняння товарів" className="relative min-h-11 min-w-11 p-2 hover:bg-zinc-100 rounded-lg transition-colors hidden md:inline-flex items-center justify-center">
              <Scale className="w-5 h-5" />
              {compareCount > 0 ? (
                <Badge className="absolute top-0 right-0 h-5 min-w-5 px-1 flex items-center justify-center p-0 bg-zinc-900 hover:bg-zinc-900">
                  {compareCount}
                </Badge>
              ) : null}
            </Link>

            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon" className="relative size-11" aria-label="Акаунт" />}>
                <User className="w-5 h-5" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                {user ? (
                  <>
                    <DropdownMenuLabel>{profile?.first_name ? `Привіт, ${profile.first_name}` : 'Мій акаунт'}</DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem render={<Link to="/account" className="cursor-pointer flex w-full items-center" />}>
                      <LayoutDashboard className="mr-2 h-4 w-4" /> Панель управління
                    </DropdownMenuItem>
                    <DropdownMenuItem render={<Link to="/account/orders" className="cursor-pointer flex w-full items-center" />}>
                      <ShoppingCart className="mr-2 h-4 w-4" /> Мої замовлення
                    </DropdownMenuItem>
                    <DropdownMenuItem render={<Link to="/favorites" className="cursor-pointer flex w-full items-center" />}>
                      <Heart className="mr-2 h-4 w-4" /> Обране
                    </DropdownMenuItem>
                    <DropdownMenuItem render={<Link to="/compare" className="cursor-pointer flex w-full items-center" />}>
                      <Scale className="mr-2 h-4 w-4" /> Порівняння
                    </DropdownMenuItem>
                    {isAdmin ? (
                      <DropdownMenuItem
                        render={<Link to="/admin" className="cursor-pointer flex w-full items-center text-orange-600 focus:text-orange-600" />}
                      >
                        <LayoutDashboard className="mr-2 h-4 w-4" /> Admin Panel
                      </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => signOut()} className="cursor-pointer flex w-full items-center text-red-600 focus:text-red-600">
                      <LogOut className="mr-2 h-4 w-4" /> Вийти
                    </DropdownMenuItem>
                  </>
                ) : (
                  <>
                    <DropdownMenuLabel>Мій акаунт</DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem render={<Link to="/login" className="cursor-pointer flex w-full items-center text-orange-600 focus:text-orange-600" />}>
                      <LogIn className="mr-2 h-4 w-4" /> Увійти
                    </DropdownMenuItem>
                    <DropdownMenuItem render={<Link to="/register" className="cursor-pointer flex w-full items-center" />}>
                      <User className="mr-2 h-4 w-4" /> Зареєструватися
                    </DropdownMenuItem>
                    <DropdownMenuItem render={<Link to="/favorites" className="cursor-pointer flex w-full items-center" />}>
                      <Heart className="mr-2 h-4 w-4" /> Обране
                    </DropdownMenuItem>
                    <DropdownMenuItem render={<Link to="/compare" className="cursor-pointer flex w-full items-center" />}>
                      <Scale className="mr-2 h-4 w-4" /> Порівняння
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </header>
      </div>

      <main id="main-content" tabIndex={-1} className="flex-1 flex flex-col outline-none">
        <Outlet />
      </main>

      <footer className="bg-zinc-950 text-zinc-400 py-12 border-t border-zinc-900">
        <div className="container mx-auto px-5 md:px-6 xl:px-8 grid grid-cols-1 md:grid-cols-4 gap-8">
          <div>
            <Link to="/" className="flex items-center gap-2 text-white mb-4">
              <img src="/images/logo.svg" alt="" className="h-8 w-auto" />
              <span className="font-heading text-lg font-extrabold uppercase tracking-tight">Мобі-Люкс</span>
            </Link>
            <p className="text-sm mb-4">Світ мобільного спілкування.</p>
            <div className="flex items-center gap-2 text-sm">
              <Phone className="w-4 h-4" />
              <span>+38 (098) 020-33-33</span>
            </div>
          </div>
          <div>
            <h3 className="text-white font-semibold mb-4">Каталог товарів</h3>
            <ul className="space-y-2 text-sm">
              <li>
                <Link to="/shop" className="hover:text-white transition-colors">
                  Всі товари
                </Link>
              </li>
              {catalogItems.slice(0, 4).map((item) => (
                <li key={item.value}>
                  <Link to={buildCategoryShopPath(item.value)} className="hover:text-white transition-colors">
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="text-white font-semibold mb-4">Інформація</h3>
            <ul className="space-y-2 text-sm">
              <li>
                <Link to="/about" className="hover:text-white transition-colors">
                  Про нас
                </Link>
              </li>
              <li>
                <Link to="/delivery" className="hover:text-white transition-colors">
                  Доставка та оплата
                </Link>
              </li>
              <li>
                <Link to="/returns" className="hover:text-white transition-colors">
                  Повернення й обмін
                </Link>
              </li>
              <li>
                <Link to="/contacts" className="hover:text-white transition-colors">
                  Контакти
                </Link>
              </li>
              <li>
                <Link to="/terms" className="hover:text-white transition-colors">
                  Умови використання
                </Link>
              </li>
              <li>
                <Link to="/privacy" className="hover:text-white transition-colors">
                  Політика конфіденційності
                </Link>
              </li>
              <li>
                <Link to="/cookies" className="hover:text-white transition-colors">
                  Cookies
                </Link>
              </li>
            </ul>
          </div>
          <div>
            <h3 className="text-white font-semibold mb-4">Оплата</h3>
            <div className="flex gap-2">
              <div className="w-10 h-6 bg-zinc-800 rounded flex items-center justify-center text-[10px] font-bold text-white">VISA</div>
              <div className="w-10 h-6 bg-zinc-800 rounded flex items-center justify-center text-[10px] font-bold text-white">MC</div>
              <div className="w-10 h-6 bg-zinc-800 rounded flex items-center justify-center text-[10px] font-bold text-white">APAY</div>
            </div>
          </div>
        </div>
        <div className="container mx-auto px-5 md:px-6 xl:px-8 mt-12 pt-8 border-t border-zinc-800 text-sm text-center">
                &copy; {new Date().getFullYear()} Мобі-Люкс. Всі права захищені.
        </div>
      </footer>
    </div>
  );
}
