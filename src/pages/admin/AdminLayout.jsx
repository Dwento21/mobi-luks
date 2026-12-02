import { useEffect, useMemo, useState } from 'react';
import { Outlet, NavLink } from 'react-router-dom';
import { LayoutDashboard, ShoppingCart, Users, Package, BarChart3, Settings, LogOut, Bell, Loader2, Store, MessageSquare } from 'lucide-react';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useAuth } from '@/lib/AuthContext';
import { fetchAdminDashboardData } from '@/lib/storeApi';
import { formatUAH } from '@/lib/currency';
import { isCompletedOrderStatus } from '@/lib/orderStatus';
import { formatUkDateTime } from '@/lib/utils';

export default function AdminLayout() {
  const { user, profile } = useAuth();
  const [dashboard, setDashboard] = useState(null);
  const [isLoadingNotifications, setIsLoadingNotifications] = useState(true);

  const navItems = [
    { to: '/admin', icon: LayoutDashboard, label: 'Дашборд', end: true },
    { to: '/admin/orders', icon: ShoppingCart, label: 'Замовлення' },
    { to: '/admin/customers', icon: Users, label: 'Клієнти' },
    { to: '/admin/products', icon: Package, label: 'Каталог товару' },
    { to: '/admin/reviews', icon: MessageSquare, label: 'Відгуки' },
    { to: '/admin/analytics', icon: BarChart3, label: 'Аналітика' },
    { to: '/admin/settings', icon: Settings, label: 'Налаштування' },
  ];

  useEffect(() => {
    let ignore = false;

    async function loadNotifications() {
      setIsLoadingNotifications(true);
      try {
        const payload = await fetchAdminDashboardData();
        if (!ignore) setDashboard(payload);
      } catch {
        if (!ignore) setDashboard(null);
      } finally {
        if (!ignore) setIsLoadingNotifications(false);
      }
    }

    loadNotifications();
    return () => {
      ignore = true;
    };
  }, []);

  const displayName = useMemo(() => {
    const fullName = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ').trim();
    return fullName || 'Адміністратор';
  }, [profile?.first_name, profile?.last_name]);

  const email = user?.email || 'Email не визначено';
  const initials = (displayName || email)
    .split(' ')
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  const notifications = useMemo(() => {
    if (!dashboard) return [];

    const items = [];
    const pickupOrders = (dashboard.recentOrders || []).filter(
      (order) => order.deliveryMethodKey === 'pickup' && !isCompletedOrderStatus(order.status),
    );

    pickupOrders.slice(0, 3).forEach((order) => {
      items.push({
        id: `pickup-${order.id}`,
        icon: Store,
        title: `Самовивіз: ${order.pickupStore || 'Магазин не вказано'}`,
        description: `${order.orderNumber} • ${order.customer} • ${order.status}`,
        meta: order.pickupAddress ? `${order.pickupAddress} • ${formatUkDateTime(order.createdAt)}` : formatUkDateTime(order.createdAt),
      });
    });

    if (dashboard.lowStockProducts > 0) {
      items.push({
        id: 'low-stock',
        icon: Package,
        title: `Низький залишок у ${dashboard.lowStockProducts} товарів`,
        description: 'Перевірте склад у розділі "Каталог товару".',
      });
    }

    if (dashboard.recentOrders?.length) {
      const latestOrder = dashboard.recentOrders[0];
      items.push({
        id: `order-${latestOrder.id}`,
        icon: ShoppingCart,
        title: `Нове замовлення ${latestOrder.orderNumber}`,
        description: `${latestOrder.customer} • ${formatUAH(latestOrder.total)}`,
        meta: formatUkDateTime(latestOrder.createdAt),
      });
    }

    if (dashboard.totalOrders > 0) {
      items.push({
        id: 'summary',
        icon: BarChart3,
        title: `Усього замовлень: ${dashboard.totalOrders}`,
        description: `Поточний виторг: ${formatUAH(dashboard.totalRevenue)}`,
      });
    }

    return items.slice(0, 6);
  }, [dashboard]);

  return (
    <div className="min-h-screen bg-zinc-50 flex flex-col md:flex-row">
      <aside className="w-full md:w-64 md:sticky md:top-0 md:h-screen bg-zinc-950 text-zinc-300 flex flex-col shrink-0">
        <div className="h-16 flex items-center px-6 border-b border-zinc-800">
          <span className="text-xl font-bold text-white tracking-tight">Мобі-Люкс Admin</span>
        </div>
        <nav className="flex-1 overflow-y-auto py-6 px-3 flex flex-col gap-1">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  isActive ? 'bg-orange-500 text-white' : 'hover:bg-zinc-900 hover:text-white'
                }`
              }
            >
              <item.icon className="w-5 h-5" />
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="sticky bottom-0 bg-zinc-950 p-4 border-t border-zinc-800">
          <NavLink
            to="/"
            className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-zinc-400 hover:bg-zinc-900 hover:text-white transition-colors"
          >
            <LogOut className="w-5 h-5" />
            Вийти в магазин
          </NavLink>
        </div>
      </aside>

      <main className="flex-1 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-zinc-200 flex items-center justify-between px-6 shrink-0">
          <div className="font-medium text-zinc-900 hidden sm:block">Панель керування</div>
          <div className="flex items-center gap-4 ml-auto">
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon" className="relative rounded-full" />}>
                {isLoadingNotifications ? <Loader2 className="w-5 h-5 animate-spin" /> : <Bell className="w-5 h-5" />}
                {!isLoadingNotifications && notifications.length > 0 ? (
                  <span className="absolute top-1 right-1 w-2 h-2 bg-red-500 rounded-full"></span>
                ) : null}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-80">
                <DropdownMenuLabel>Системні сповіщення</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {notifications.length > 0 ? (
                  notifications.map((item) => (
                    <DropdownMenuItem key={item.id} className="flex items-start gap-3 py-3 cursor-default">
                      <div className="mt-0.5 rounded-full bg-orange-50 text-orange-600 p-2">
                        <item.icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-zinc-900 whitespace-normal">{item.title}</div>
                        <div className="text-xs text-zinc-500 whitespace-normal">{item.description}</div>
                        {item.meta ? <div className="text-xs text-zinc-400 mt-1 whitespace-normal">{item.meta}</div> : null}
                      </div>
                    </DropdownMenuItem>
                  ))
                ) : (
                  <DropdownMenuItem className="py-3 text-zinc-500 cursor-default">
                    Нових сповіщень зараз немає.
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>

            <div className="flex items-center gap-3 pl-4 border-l border-zinc-200">
              <div className="text-right hidden sm:block">
                <div className="text-sm font-medium text-zinc-900">{displayName}</div>
                <div className="text-xs text-zinc-500">{email}</div>
              </div>
              <Avatar>
                <AvatarFallback>{initials || 'AD'}</AvatarFallback>
              </Avatar>
            </div>
          </div>
        </header>

        <div className="p-6 flex-1 overflow-auto">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
