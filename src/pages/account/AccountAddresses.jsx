import { useEffect, useMemo, useState } from 'react';
import { MapPin, Copy, Loader2, Store, Truck } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { fetchMyOrders } from '@/lib/storeApi';
import { formatUkDateTime } from '@/lib/utils';

function getAddressType(order) {
  const deliveryKey = String(order.deliveryMethodKey || '').toLowerCase();
  if (deliveryKey === 'pickup') return 'pickup';
  if (deliveryKey === 'courier') return 'courier';
  return 'novaposhta';
}

function formatAddressLabel(order) {
  const type = getAddressType(order);

  if (type === 'pickup') {
    return [order.shipping?.city, order.shipping?.branch].filter(Boolean).join(', ');
  }

  if (type === 'courier') {
    return [order.shipping?.city, order.shipping?.street, order.shipping?.house, order.shipping?.apt ? `кв. ${order.shipping.apt}` : '']
      .filter(Boolean)
      .join(', ');
  }

  return [order.shipping?.city, order.shipping?.branch].filter(Boolean).join(', ');
}

export default function AccountAddresses() {
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [orders, setOrders] = useState([]);

  useEffect(() => {
    let ignore = false;

    async function load() {
      setIsLoading(true);
      setError('');
      try {
        const payload = await fetchMyOrders();
        if (!ignore) setOrders(payload);
      } catch (nextError) {
        if (!ignore) setError(nextError?.message || 'Не вдалося завантажити адреси доставки');
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    load();
    return () => {
      ignore = true;
    };
  }, []);

  const addresses = useMemo(() => {
    const unique = new Map();

    orders.forEach((order) => {
      const address = formatAddressLabel(order);
      if (!address) return;

      const key = `${getAddressType(order)}:${address}`;
      if (!unique.has(key)) {
        unique.set(key, {
          key,
          type: getAddressType(order),
          title: order.deliveryLabel,
          address,
          lastUsedAt: order.date,
          orderNumber: order.orderNumber,
        });
      }
    });

    return Array.from(unique.values());
  }, [orders]);

  if (isLoading) {
    return (
      <div className="bg-white rounded-2xl border border-zinc-200 shadow-sm p-10 flex items-center justify-center">
        <Loader2 className="w-7 h-7 animate-spin text-orange-500" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-white rounded-2xl border border-red-200 shadow-sm p-8">
        <h1 className="text-2xl font-bold text-zinc-900 mb-2">Адреси доставки</h1>
        <p className="text-red-600">{error}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-2xl border border-zinc-200 shadow-sm p-8">
        <h1 className="text-2xl font-bold text-zinc-900 mb-2">Адреси доставки</h1>
        <p className="text-zinc-500">
          Ми зібрали ваші останні адреси з реальних замовлень, щоб було легше повторити покупку.
        </p>
      </div>

      {addresses.length === 0 ? (
        <div className="bg-white rounded-2xl border border-zinc-200 shadow-sm p-8 text-center text-zinc-500">
          Поки немає збережених адрес. Вони зʼявляться після першого оформленого замовлення.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {addresses.map((address) => (
            <div key={address.key} className="bg-white rounded-2xl border border-zinc-200 shadow-sm p-6">
              <div className="flex items-start justify-between gap-4 mb-4">
                <div>
                  <div className="inline-flex items-center gap-2 text-sm text-zinc-500 mb-2">
                    {address.type === 'pickup' ? <Store className="w-4 h-4" /> : <Truck className="w-4 h-4" />}
                    {address.title}
                  </div>
                  <h2 className="text-lg font-semibold text-zinc-900 flex items-start gap-2">
                    <MapPin className="w-5 h-5 mt-0.5 text-orange-500 shrink-0" />
                    <span>{address.address}</span>
                  </h2>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(address.address);
                      toast.success('Адресу скопійовано');
                    } catch {
                      toast.error('Не вдалося скопіювати адресу');
                    }
                  }}
                >
                  <Copy className="w-4 h-4 mr-2" />
                  Копіювати
                </Button>
              </div>

              <div className="text-sm text-zinc-500">
                <p>Останнє використання: {formatUkDateTime(address.lastUsedAt)}</p>
                <p>Замовлення: {address.orderNumber}</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
