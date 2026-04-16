import { useEffect, useState } from 'react';
import { Loader2, Package } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useAuth } from '@/lib/AuthContext';
import { formatUAH } from '@/lib/currency';
import { fetchMyOrders } from '@/lib/storeApi';
import { ORDER_STATUS, getOrderStatusBadgeClass } from '@/lib/orderStatus';

function formatDate(date) {
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleDateString('uk-UA', { day: '2-digit', month: 'long', year: 'numeric' });
}

export default function AccountOrders() {
  const { user } = useAuth();
  const [isLoading, setIsLoading] = useState(true);
  const [orders, setOrders] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    let ignore = false;

    async function load() {
      if (!user?.id) {
        setOrders([]);
        setIsLoading(false);
        return;
      }

      setIsLoading(true);
      setError('');
      try {
        const data = await fetchMyOrders();
        if (!ignore) setOrders(data);
      } catch (e) {
        if (!ignore) setError(e?.message || 'Не вдалося завантажити замовлення');
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    load();
    return () => {
      ignore = true;
    };
  }, [user?.id]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-zinc-900 mb-2">Мої замовлення</h1>
        <p className="text-zinc-500">Історія ваших покупок та відстеження поточних замовлень.</p>
      </div>

      {isLoading ? (
        <div className="bg-white rounded-2xl border border-zinc-200 shadow-sm p-12 flex items-center justify-center">
          <Loader2 className="w-7 h-7 text-orange-500 animate-spin" />
        </div>
      ) : error ? (
        <div className="bg-white rounded-2xl border border-red-200 shadow-sm p-8 text-center">
          <p className="text-red-600 mb-4">{error}</p>
          <Button variant="outline" onClick={() => window.location.reload()}>
            Оновити сторінку
          </Button>
        </div>
      ) : orders.length === 0 ? (
        <div className="bg-white rounded-2xl border border-zinc-200 shadow-sm p-12 text-center text-zinc-500">
          У вас ще немає замовлень.
        </div>
      ) : (
        <div className="space-y-4">
          {orders.map((order) => {
            const isDelivered = order.status === ORDER_STATUS.DELIVERED;

            return (
              <div key={order.id} className="bg-white rounded-2xl border border-zinc-200 shadow-sm overflow-hidden">
                <div className="p-4 sm:p-6 border-b border-zinc-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-zinc-50/50">
                  <div className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
                    <div>
                      <div className="text-zinc-500 mb-1">Номер замовлення</div>
                      <div className="font-medium text-zinc-900">{order.orderNumber}</div>
                    </div>
                    <div>
                      <div className="text-zinc-500 mb-1">Дата оформлення</div>
                      <div className="font-medium text-zinc-900">{formatDate(order.date)}</div>
                    </div>
                    <div>
                      <div className="text-zinc-500 mb-1">Загальна сума</div>
                      <div className="font-medium text-zinc-900">{formatUAH(order.total)}</div>
                    </div>
                  </div>
                  <Badge className={`${getOrderStatusBadgeClass(order.status)} px-3 py-1`}>{order.status}</Badge>
                </div>

                <div className="p-4 sm:p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <div className="w-16 h-16 bg-zinc-50 rounded-lg border border-zinc-200 flex items-center justify-center p-2 shrink-0">
                      <img src={order.previewImage} alt="Order product" className="w-full h-full object-contain mix-blend-multiply" />
                    </div>
                    <div>
                      <h4 className="font-medium text-zinc-900 line-clamp-1">Товарів у замовленні: {order.itemsCount}</h4>
                      <p className="text-sm text-zinc-500 flex items-center gap-1 mt-1">
                        <Package className="w-4 h-4" /> {order.deliveryLabel}
                      </p>
                    </div>
                  </div>
                  <Button className={isDelivered ? 'bg-zinc-900 hover:bg-zinc-800 text-white' : 'bg-orange-500 hover:bg-orange-600 text-white'}>
                    {isDelivered ? 'Купити знову' : 'Очікує в обробці'}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
