import { Outlet, NavLink } from 'react-router-dom';
import { LayoutDashboard, ShoppingCart, Users, Package, BarChart3, Settings, LogOut, Bell } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';

export default function AdminLayout() {
  const navItems = [
    { to: '/admin', icon: LayoutDashboard, label: 'Дашборд', end: true },
    { to: '/admin/orders', icon: ShoppingCart, label: 'Замовлення' },
    { to: '/admin/customers', icon: Users, label: 'Клієнти' },
    { to: '/admin/products', icon: Package, label: 'Товари' },
    { to: '/admin/analytics', icon: BarChart3, label: 'Аналітика' },
    { to: '/admin/settings', icon: Settings, label: 'Налаштування' },
  ];

  return (
    <div className="min-h-screen bg-zinc-50 flex flex-col md:flex-row">
      <aside className="w-full md:w-64 bg-zinc-950 text-zinc-300 flex flex-col shrink-0">
        <div className="h-16 flex items-center px-6 border-b border-zinc-800">
          <span className="text-xl font-bold text-white tracking-tight">Mobi-Luks Admin</span>
        </div>
        <nav className="flex-1 py-6 px-3 flex flex-col gap-1">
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
        <div className="p-4 border-t border-zinc-800">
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
            <button className="relative p-2 text-zinc-500 hover:bg-zinc-100 rounded-full transition-colors">
              <Bell className="w-5 h-5" />
              <span className="absolute top-1 right-1 w-2 h-2 bg-red-500 rounded-full"></span>
            </button>
            <div className="flex items-center gap-3 pl-4 border-l border-zinc-200">
              <div className="text-right hidden sm:block">
                <div className="text-sm font-medium text-zinc-900">Адміністратор</div>
                <div className="text-xs text-zinc-500">admin@mobi-luks.com</div>
              </div>
              <Avatar>
                <AvatarImage src="https://github.com/shadcn.png" />
                <AvatarFallback>AD</AvatarFallback>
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
