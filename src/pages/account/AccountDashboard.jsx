import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, MapPin, Package, Truck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/lib/AuthContext';
import { fetchMyOrders } from '@/lib/storeApi';
import { ORDER_STATUS } from '@/lib/orderStatus';

export default function AccountDashboard() {
  const { profile, user } = useAuth();
  const [orders, setOrders] = useState([]);
  const [isLoading, setIsLoading] = useState(true);

  const firstName = profile?.first_name?.trim() || '';
  const lastName = profile?.last_name?.trim() || '';
  const profileName = `${firstName} ${lastName}`.trim();
  const metadataName =
    user?.user_metadata?.display_name ||
    user?.user_metadata?.full_name ||
    [user?.user_metadata?.first_name, user?.user_metadata?.last_name].filter(Boolean).join(' ');
  const displayName = profileName || metadataName || user?.email;

  useEffect(() => {
    let ignore = false;

    async function loadOrders() {
      if (!user?.id) {
        setOrders([]);
        setIsLoading(false);
        return;
      }

      setIsLoading(true);
      try {
        const nextOrders = await fetchMyOrders();
        if (!ignore) setOrders(nextOrders);
      } catch {
        if (!ignore) setOrders([]);
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    loadOrders();
    return () => {
      ignore = true;
    };
  }, [user?.id]);

  const stats = useMemo(() => {
    const uniqueAddresses = new Set();

    orders.forEach((order) => {
      const shipping = order.shipping || {};
      const signature = [
        shipping.city,
        shipping.branch,
        shipping.street,
        shipping.house,
        shipping.apt,
      ]
        .map((value) => String(value || '').trim())
        .filter(Boolean)
        .join('|');

      if (signature) uniqueAddresses.add(signature);
    });

    return {
      totalOrders: orders.length,
      processingOrders: orders.filter((order) => order.status !== ORDER_STATUS.DELIVERED).length,
      savedAddresses: uniqueAddresses.size,
    };
  }, [orders]);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-bold text-zinc-900 mb-2">Вітаємо, {displayName}!</h1>
        <p className="text-zinc-500">Тут ви можете керувати замовленнями, адресами та налаштуваннями профілю.</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="border-zinc-200 shadow-sm">
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <CardTitle className="text-sm font-medium text-zinc-500">Всього замовлень</CardTitle>
            <Package className="w-4 h-4 text-zinc-400" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-zinc-900">{isLoading ? '...' : stats.totalOrders}</div>
          </CardContent>
        </Card>
        <Card className="border-zinc-200 shadow-sm">
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <CardTitle className="text-sm font-medium text-zinc-500">В обробці</CardTitle>
            <Truck className="w-4 h-4 text-orange-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-zinc-900">{isLoading ? '...' : stats.processingOrders}</div>
          </CardContent>
        </Card>
        <Card className="border-zinc-200 shadow-sm">
          <CardHeader className="pb-2 flex flex-row items-center justify-between">
            <CardTitle className="text-sm font-medium text-zinc-500">Збережені адреси</CardTitle>
            <MapPin className="w-4 h-4 text-zinc-400" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-zinc-900">{isLoading ? '...' : stats.savedAddresses}</div>
          </CardContent>
        </Card>
      </div>

      {isLoading ? (
        <div className="bg-white rounded-2xl border border-zinc-200 shadow-sm overflow-hidden p-8 text-center text-zinc-500 flex items-center justify-center gap-3">
          <Loader2 className="w-5 h-5 animate-spin text-orange-500" />
          Завантажуємо ваші замовлення...
        </div>
      ) : orders.length === 0 ? (
        <div className="bg-white rounded-2xl border border-zinc-200 shadow-sm overflow-hidden p-8 text-center text-zinc-500">
          У вас ще немає замовлень.
          <div className="mt-4">
            <Link to="/shop">
              <Button className="bg-orange-500 hover:bg-orange-600 text-white">Перейти до покупок</Button>
            </Link>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-zinc-200 shadow-sm overflow-hidden p-8">
          <h2 className="text-lg font-semibold text-zinc-900 mb-2">Остання активність</h2>
          <p className="text-zinc-500 mb-4">
            Ви оформили {stats.totalOrders} замовлень. У процесі виконання зараз {stats.processingOrders}.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link to="/account/orders">
              <Button className="bg-orange-500 hover:bg-orange-600 text-white">Переглянути замовлення</Button>
            </Link>
            <Link to="/account/profile">
              <Button variant="outline">Оновити профіль</Button>
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
