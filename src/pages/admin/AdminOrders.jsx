import { Fragment, useEffect, useMemo, useState } from 'react';
import { Search, ChevronDown, ChevronUp, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatUAH } from '@/lib/currency';
import { ORDER_STATUS, getOrderStatusBadgeClass } from '@/lib/orderStatus';
import { fetchAdminOrders, markOrderAsDelivered } from '@/lib/storeApi';

function getStatusBadge(status) {
  return <Badge className={getOrderStatusBadgeClass(status)}>{status}</Badge>;
}

function formatDate(dateString) {
  const date = new Date(dateString);
  return date.toLocaleString('uk-UA', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatShipping(order) {
  if (order.deliveryMethod === 'Самовивіз') return 'Самовивіз (магазин)';
  if (order.deliveryMethod === 'Нова Пошта') {
    return [order.shipping.city, order.shipping.branch].filter(Boolean).join(', ') || 'Нова Пошта';
  }
  if (order.deliveryMethod.includes('Кур')) {
    return [order.shipping.city, order.shipping.street, order.shipping.house, order.shipping.apt ? `кв. ${order.shipping.apt}` : '']
      .filter(Boolean)
      .join(', ');
  }
  return [order.shipping.city, order.shipping.branch, order.shipping.street, order.shipping.house].filter(Boolean).join(', ') || '—';
}

export default function AdminOrders() {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [orders, setOrders] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [expandedOrderId, setExpandedOrderId] = useState(null);
  const [updatingOrderId, setUpdatingOrderId] = useState(null);

  useEffect(() => {
    let ignore = false;

    async function load() {
      setIsLoading(true);
      setError('');
      try {
        const normalizedStatus = statusFilter === 'all' ? 'all' : statusFilter;
        const data = await fetchAdminOrders(searchTerm, normalizedStatus);
        if (!ignore) setOrders(data);
      } catch (e) {
        if (!ignore) setError(e?.message || 'Не вдалося завантажити замовлення');
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    const timer = setTimeout(load, 250);
    return () => {
      ignore = true;
      clearTimeout(timer);
    };
  }, [searchTerm, statusFilter]);

  const rows = useMemo(() => orders, [orders]);

  const markDelivered = async (orderId) => {
    setUpdatingOrderId(orderId);
    try {
      const payload = await markOrderAsDelivered(orderId);
      if (payload.ok) {
        setOrders((prev) => prev.map((order) => (order.id === orderId ? { ...order, status: ORDER_STATUS.DELIVERED } : order)));
        toast.success(payload.alreadyDelivered ? 'Замовлення вже було доставлене' : 'Статус змінено на "Доставлено"');
      } else {
        toast.error('Не вдалося оновити статус');
      }
    } catch (errorMessage) {
      toast.error(errorMessage?.message || 'Не вдалося оновити статус');
    } finally {
      setUpdatingOrderId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900">Замовлення</h1>
          <p className="text-zinc-500">Повний список замовлень з деталями для відправки.</p>
        </div>
        <Button className="bg-orange-500 hover:bg-orange-600 text-white">Експорт CSV</Button>
      </div>

      <div className="bg-white rounded-xl border border-zinc-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-zinc-200 flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400" />
            <Input
              placeholder="Пошук за номером, клієнтом або email..."
              className="pl-9 bg-zinc-50"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="w-full sm:w-64 h-10 rounded-md border border-zinc-200 bg-white px-3 text-sm"
          >
            <option value="all">Всі статуси</option>
            <option value={ORDER_STATUS.PROCESSING}>{ORDER_STATUS.PROCESSING}</option>
            <option value={ORDER_STATUS.DELIVERED}>{ORDER_STATUS.DELIVERED}</option>
          </select>
        </div>

        {isLoading ? (
          <div className="py-16 flex items-center justify-center">
            <Loader2 className="w-7 h-7 animate-spin text-orange-500" />
          </div>
        ) : error ? (
          <div className="py-12 text-center">
            <p className="text-red-600 font-medium">{error}</p>
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>№ замовлення</TableHead>
                <TableHead>Клієнт</TableHead>
                <TableHead>Дата</TableHead>
                <TableHead>Статус</TableHead>
                <TableHead className="text-right">Сума</TableHead>
                <TableHead className="text-right">Дії</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((order) => {
                const isDelivered = order.status === ORDER_STATUS.DELIVERED;
                const isUpdatingThisOrder = updatingOrderId === order.id;

                return (
                  <Fragment key={order.id}>
                    <TableRow>
                      <TableCell className="font-medium text-zinc-900">{order.orderNumber}</TableCell>
                      <TableCell>
                        <div className="font-medium text-zinc-900">{order.customer}</div>
                        <div className="text-xs text-zinc-500">{order.email}</div>
                      </TableCell>
                      <TableCell className="text-zinc-500">{formatDate(order.date)}</TableCell>
                      <TableCell>{getStatusBadge(order.status)}</TableCell>
                      <TableCell className="text-right font-medium text-zinc-900">{formatUAH(order.total)}</TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center gap-2">
                          {!isDelivered ? (
                            <Button
                              size="sm"
                              className="bg-green-600 hover:bg-green-700 text-white"
                              onClick={() => markDelivered(order.id)}
                              disabled={isUpdatingThisOrder}
                            >
                              {isUpdatingThisOrder ? 'Оновлення...' : 'Позначити як доставлено'}
                            </Button>
                          ) : (
                            <Button size="sm" variant="outline" disabled>
                              Доставлено
                            </Button>
                          )}

                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setExpandedOrderId((current) => (current === order.id ? null : order.id))}
                          >
                            {expandedOrderId === order.id ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>

                    {expandedOrderId === order.id ? (
                      <TableRow>
                        <TableCell colSpan={6} className="bg-zinc-50/70">
                          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 py-3">
                            <div className="bg-white border border-zinc-200 rounded-lg p-4">
                              <p className="text-sm font-semibold text-zinc-900 mb-2">Контакти</p>
                              <p className="text-sm text-zinc-700">Ім'я: {order.customer}</p>
                              <p className="text-sm text-zinc-700">Email: {order.email}</p>
                              <p className="text-sm text-zinc-700">Телефон: {order.phone}</p>
                            </div>

                            <div className="bg-white border border-zinc-200 rounded-lg p-4">
                              <p className="text-sm font-semibold text-zinc-900 mb-2">Доставка / Оплата</p>
                              <p className="text-sm text-zinc-700">Доставка: {order.deliveryMethod}</p>
                              <p className="text-sm text-zinc-700">Куди: {formatShipping(order) || '—'}</p>
                              <p className="text-sm text-zinc-700">Оплата: {order.paymentMethod}</p>
                            </div>

                            <div className="bg-white border border-zinc-200 rounded-lg p-4 lg:col-span-1">
                              <p className="text-sm font-semibold text-zinc-900 mb-2">Товари</p>
                              <div className="space-y-2 max-h-52 overflow-auto pr-1">
                                {order.itemsDetailed.length === 0 ? (
                                  <p className="text-sm text-zinc-500">Немає позицій</p>
                                ) : (
                                  order.itemsDetailed.map((item) => (
                                    <div key={item.id} className="flex gap-2">
                                      <img src={item.image} alt={item.name} className="w-10 h-10 rounded border border-zinc-200 object-cover" />
                                      <div className="min-w-0">
                                        <p className="text-sm font-medium text-zinc-900 line-clamp-1">{item.name}</p>
                                        <p className="text-xs text-zinc-600">
                                          {item.color ? `Колір: ${item.color}` : ''}
                                          {item.color && item.storage ? ' • ' : ''}
                                          {item.storage ? `Пам'ять: ${item.storage}` : ''}
                                        </p>
                                        <p className="text-xs text-zinc-600">
                                          {item.quantity} шт. × {formatUAH(item.price)}
                                        </p>
                                      </div>
                                    </div>
                                  ))
                                )}
                              </div>
                            </div>
                          </div>
                        </TableCell>
                      </TableRow>
                    ) : null}
                  </Fragment>
                );
              })}
              {rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-center py-10 text-zinc-500">
                    Замовлення не знайдені
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        )}
      </div>
    </div>
  );
}
