import { useSeo } from '@/lib/seo';
import { Outlet, NavLink, useNavigate } from 'react-router-dom';
import { User, Package, MapPin, Heart, Settings, LogOut } from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';

export default function AccountLayout() {
  useSeo({ title: 'Особистий кабінет', description: 'Особистий кабінет покупця Мобі-Люкс.', noindex: true });
  const navigate = useNavigate();
  const { profile, user, signOut } = useAuth();

  const navItems = [
    { to: '/account', icon: User, label: 'Панель управління', end: true },
    { to: '/account/orders', icon: Package, label: 'Мої замовлення' },
    { to: '/account/addresses', icon: MapPin, label: 'Адреси доставки' },
    { to: '/account/wishlist', icon: Heart, label: 'Список бажань' },
    { to: '/account/settings', icon: Settings, label: 'Налаштування' },
  ];

  const firstName = profile?.first_name?.trim() || '';
  const lastName = profile?.last_name?.trim() || '';
  const profileName = `${firstName} ${lastName}`.trim();
  const metadataName =
    user?.user_metadata?.display_name ||
    user?.user_metadata?.full_name ||
    [user?.user_metadata?.first_name, user?.user_metadata?.last_name].filter(Boolean).join(' ');

  const fullName = profileName || metadataName || user?.email || 'Користувач';
  const email = user?.email || '—';
  const initials =
    `${firstName?.[0] || ''}${lastName?.[0] || ''}`.toUpperCase() ||
    `${metadataName?.[0] || ''}`.toUpperCase() ||
    `${email?.[0] || 'U'}`.toUpperCase();

  const handleSignOut = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  return (
    <div className="bg-zinc-50 min-h-screen py-12">
      <div className="container mx-auto px-4">
        <div className="flex flex-col md:flex-row gap-8">
          <aside className="w-full md:w-64 shrink-0">
            <div className="bg-white rounded-2xl border border-zinc-200 shadow-sm overflow-hidden">
              <div className="p-6 border-b border-zinc-100 bg-zinc-900 text-white">
                <div className="w-12 h-12 bg-zinc-800 rounded-full flex items-center justify-center text-xl font-bold mb-3">{initials}</div>
                <h2 className="font-bold text-lg">{fullName}</h2>
                <p className="text-zinc-400 text-sm">{email}</p>
              </div>

              <nav className="p-2 flex flex-col gap-1">
                {navItems.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) =>
                      `flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-colors ${
                        isActive ? 'bg-orange-50 text-orange-600' : 'text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900'
                      }`
                    }
                  >
                    <item.icon className="w-5 h-5" />
                    {item.label}
                  </NavLink>
                ))}

                <div className="my-2 border-t border-zinc-100" />

                <button
                  type="button"
                  onClick={handleSignOut}
                  className="flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium text-red-600 hover:bg-red-50 transition-colors text-left"
                >
                  <LogOut className="w-5 h-5" />
                  Вийти
                </button>
              </nav>
            </div>
          </aside>

          <main className="flex-1">
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}
