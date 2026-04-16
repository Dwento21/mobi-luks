import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  ShoppingCart,
  Menu,
  Search,
  Phone,
  ShieldCheck,
  Truck,
  Smartphone,
  User,
  LayoutDashboard,
  LogOut,
  LogIn,
  Heart,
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

export default function Layout() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, profile, isAdmin, signOut } = useAuth();
  const [cartCount, setCartCount] = useState(() => getCartCount());
  const [searchValue, setSearchValue] = useState('');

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
  }, [location.search]);

  const submitSearch = (event) => {
    event.preventDefault();
    const query = searchValue.trim();
    if (query) {
      navigate(`/shop?q=${encodeURIComponent(query)}`);
      return;
    }
    navigate('/shop');
  };

  return (
    <div className="min-h-screen flex flex-col bg-zinc-50 font-sans text-zinc-900">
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

      <header className="sticky top-0 z-50 bg-white/80 backdrop-blur-md border-b border-zinc-200">
        <div className="container mx-auto px-4 h-16 flex items-center justify-between">
          <div className="flex items-center gap-4 md:hidden">
            <Sheet>
              <SheetTrigger render={<Button variant="ghost" size="icon" className="-ml-2" />}>
                <Menu className="w-5 h-5" />
              </SheetTrigger>
              <SheetContent side="left" className="w-[300px] sm:w-[400px]">
                <nav className="flex flex-col gap-4 mt-8 text-lg font-medium">
                  <Link to="/" className="hover:text-orange-600">
                    Головна
                  </Link>
                  <Link to="/shop/smartphones" className="hover:text-orange-600">
                    Смартфони
                  </Link>
                  <Link to="/shop/accessories" className="hover:text-orange-600">
                    Аксесуари
                  </Link>
                  <Link to="/favorites" className="hover:text-orange-600">
                    Обране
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

          <Link to="/" className="flex items-center gap-2">
            <div className="bg-orange-500 text-white p-1.5 rounded-lg">
              <Smartphone className="w-5 h-5" />
            </div>
            <span className="text-xl font-bold tracking-tight">Mobi-Luks</span>
          </Link>

          <nav className="hidden md:flex items-center gap-8 font-medium text-sm">
            <Link to="/shop/smartphones" className="hover:text-orange-600 transition-colors">
              Смартфони
            </Link>
            <Link to="/shop/accessories" className="hover:text-orange-600 transition-colors">
              Аксесуари
            </Link>
            <Link to="/shop" className="hover:text-orange-600 transition-colors">
              Всі товари
            </Link>
            <Link to="/favorites" className="hover:text-orange-600 transition-colors">
              Обране
            </Link>
          </nav>

          <div className="flex items-center gap-2 md:gap-4">
            <form onSubmit={submitSearch} className="hidden sm:flex items-center gap-2">
              <div className="relative">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  value={searchValue}
                  onChange={(e) => setSearchValue(e.target.value)}
                  placeholder="Пошук товарів..."
                  className="h-9 w-48 lg:w-64 pl-9"
                />
              </div>
              <Button type="submit" variant="outline" size="sm">
                Знайти
              </Button>
            </form>

            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon" className="relative" />}>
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
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>

            <Link to="/cart" className="relative p-2 hover:bg-zinc-100 rounded-lg transition-colors inline-flex items-center justify-center">
              <ShoppingCart className="w-5 h-5" />
              <Badge className="absolute top-0 right-0 h-5 min-w-5 px-1 flex items-center justify-center p-0 bg-orange-500 hover:bg-orange-600">
                {cartCount}
              </Badge>
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 flex flex-col">
        <Outlet />
      </main>

      <footer className="bg-zinc-950 text-zinc-400 py-12 border-t border-zinc-900">
        <div className="container mx-auto px-4 grid grid-cols-1 md:grid-cols-4 gap-8">
          <div>
            <Link to="/" className="flex items-center gap-2 text-white mb-4">
              <div className="bg-orange-500 text-white p-1.5 rounded-lg">
                <Smartphone className="w-5 h-5" />
              </div>
              <span className="text-xl font-bold tracking-tight">Mobi-Luks</span>
            </Link>
            <p className="text-sm mb-4">Світ мобільного спілкування.</p>
            <div className="flex items-center gap-2 text-sm">
              <Phone className="w-4 h-4" />
              <span>+38 (050) 123-45-67</span>
            </div>
          </div>
          <div>
            <h3 className="text-white font-semibold mb-4">Каталог</h3>
            <ul className="space-y-2 text-sm">
              <li>
                <Link to="/shop/smartphones" className="hover:text-white transition-colors">
                  Смартфони
                </Link>
              </li>
              <li>
                <Link to="/shop/accessories" className="hover:text-white transition-colors">
                  Аксесуари
                </Link>
              </li>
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
        <div className="container mx-auto px-4 mt-12 pt-8 border-t border-zinc-800 text-sm text-center">
          &copy; {new Date().getFullYear()} Mobi-Luks. Всі права захищені.
        </div>
      </footer>
    </div>
  );
}
