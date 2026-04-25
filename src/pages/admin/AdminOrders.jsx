import { Fragment, useEffect, useState } from 'react';
import { Search, ChevronDown, ChevronUp, Loader2, Download } from 'lucide-react';
import { toast } from 'sonner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import PaginationControls from '@/components/PaginationControls';
import { formatUAH } from '@/lib/currency';
import { ORDER_STATUS, getOrderStatusBadgeClass } from '@/lib/orderStatus';
import { fetchAdminOrdersPage, markOrderAsDelivered } from '@/lib/storeApi';
import { formatUkDateTime } from '@/lib/utils';

const pickupStoreFilterOptions = [
  { value: 'all', label: 'Усі точки самовивозу' },
  { value: 'Мобі Люкс 1', label: 'Мобі Люкс 1 — Богуна 1' },
  { value: 'Мобі Люкс 2', label: 'Мобі Люкс 2 — Шевченка 42' },
  { value: 'Oven Lux', label: 'Oven Lux — Шевченка 81' },
  { value: 'B1', label: 'B1 — Ринкова 6а' },
];

const PAGE_SIZE = 20;

function getStatusBadge(status) {
  return <Badge className={getOrderStatusBadgeClass(status)}>{status}</Badge>;
}

function getDeliveryMetadata(order) {
  const delivery = String(order.deliveryMethod || '').toLowerCase();

  if (delivery.includes('самов') || delivery.includes('pickup')) {
    return {
      type: 'pickup',
      destination: [order.pickupStore || order.shipping.city, order.pickupAddress || order.shipping.branch].filter(Boolean).join(', ') || 'Самовивіз',
      pickupStoreName: order.pickupStore || order.shipping.city || '',
    };
  }

  if (delivery.includes('нова') || delivery.includes('nova') || delivery.includes('poshta')) {
    return {
      type: 'novaposhta',
      destination: [order.shipping.city, order.shipping.branch].filter(Boolean).join(', ') || 'Нова Пошта',
      pickupStoreName: '',
    };
  }

  if (delivery.includes('кур')) {
    return {
      type: 'courier',
      destination: [
        order.shipping.city,
        order.shipping.street,
        order.shipping.house,
        order.shipping.apt ? `кв. ${order.shipping.apt}` : '',
      ]
        .filter(Boolean)
        .join(', ') || "Кур'єр",
      pickupStoreName: '',
    };
  }

  return {
    type: 'other',
    destination: [
      order.shipping.city,
      order.shipping.branch,
      order.shipping.street,
      order.shipping.house,
      order.shipping.apt ? `кв. ${order.shipping.apt}` : '',
    ]
      .filter(Boolean)
      .join(', ') || '—',
    pickupStoreName: '',
  };
}

function escapeCsvValue(value) {
  const normalized = String(value ?? '');
  if (normalized.includes('"') || normalized.includes(',') || normalized.includes('\n')) {
    return `"${normalized.replace(/"/g, '""')}"`;
  }
  return normalized;
}

function downloadCsv(filename, content) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export default function AdminOrders() {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [pickupStoreFilter, setPickupStoreFilter] = useState('all');
  const [orders, setOrders] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const [error, setError] = useState('');
  const [expandedOrderId, setExpandedOrderId] = useState(null);
  const [updatingOrderId, setUpdatingOrderId] = useState(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalOrders, setTotalOrders] = useState(0);

  useEffect(() => {
    let ignore = false;

    async function load() {
      setIsLoading(true);
      setError('');
      try {
        const data = await fetchAdminOrdersPage({
          searchTerm,
          status: statusFilter,
          pickupStore: pickupStoreFilter,
          page,
          pageSize: PAGE_SIZE,
        });

        if (!ignore) {
          setOrders(data.orders);
          setTotalPages(data.totalPages);
          setTotalOrders(data.total);
        }
      } catch (e) {
        if (!ignore) {
          setError(e?.message || 'Не вдалося завантажити замовлення');
          setOrders([]);
          setTotalPages(1);
          setTotalOrders(0);
        }
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    const timer = setTimeout(load, 250);
    return () => {
      ignore = true;
      clearTimeout(timer);
    };
  }, [searchTerm, statusFilter, pickupStoreFilter, page]);

  const moveOrderStatusForward = async (order) => {
    setUpdatingOrderId(order.id);
    try {
      const payload = await markOrderAsDelivered(order.id);
      if (!payload.ok) {
        toast.error('Не вдалося оновити статус');
        return;
      }

      if (payload.alreadyDelivered) {
        toast.success('Замовлення вже має статус "Доставлено"');
      } else if (payload.status === ORDER_STATUS.PROCESSED) {
        toast.success('Статус змінено на "Оброблено"');
      } else if (payload.status === ORDER_STATUS.DELIVERED) {
        toast.success('Статус змінено на "Доставлено"');
      }

      setOrders((prev) => prev.map((current) => (current.id === order.id ? { ...current, status: payload.status } : current)));
    } catch (errorMessage) {
      toast.error(errorMessage?.message || 'Не вдалося оновити статус');
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const getNextStatusButtonMeta = (status) => {
    if (status === ORDER_STATUS.DELIVERED) {
      return { hidden: true, label: 'Доставлено' };
    }

    if (status === ORDER_STATUS.PROCESSED) {
      return {
        hidden: false,
        label: 'Позначити як доставлено',
        className: 'bg-green-600 hover:bg-green-700 text-white',
      };
    }

    return {
      hidden: false,
      label: 'Позначити як оброблено',
      className: 'bg-blue-600 hover:bg-blue-700 text-white',
    };
  };

  const exportCsv = async () => {
    setIsExporting(true);
    try {
      const firstPage = await fetchAdminOrdersPage({
        searchTerm,
        status: statusFilter,
        pickupStore: pickupStoreFilter,
        page: 1,
        pageSize: 100,
      });

      let allOrders = [...firstPage.orders];
      for (let nextPage = 2; nextPage <= firstPage.totalPages; nextPage += 1) {
        const nextPayload = await fetchAdminOrdersPage({
          searchTerm,
          status: statusFilter,
          pickupStore: pickupStoreFilter,
          page: nextPage,
          pageSize: 100,
        });
        allOrders = allOrders.concat(nextPayload.orders);
      }

      const rows = [
        ['Номер', 'Дата', 'Клієнт', 'Email', 'Телефон', 'Статус', 'Сума', 'Оплата', 'Доставка', 'Куди', 'Кількість товарів', 'Товари'],
        ...allOrders.map((order) => {
          const deliveryMeta = getDeliveryMetadata(order);
          return [
            order.orderNumber,
            formatUkDateTime(order.date),
            order.customer,
            order.email,
            order.phone,
            order.status,
            order.total,
            order.paymentMethod,
            order.deliveryMethod,
            deliveryMeta.destination,
            order.itemsDetailed.reduce((sum, item) => sum + Number(item.quantity || 0), 0),
            order.itemsDetailed.map((item) => `${item.name} x${item.quantity}`).join('; '),
          ];
        }),
      ];

      const csv = rows.map((row) => row.map(escapeCsvValue).join(',')).join('\n');
      downloadCsv(`orders-${new Date().toISOString().slice(0, 10)}.csv`, `\uFEFF${csv}`);
      toast.success('CSV експортовано');
    } catch (error) {
      toast.error(error?.message || 'Не вдалося експортувати CSV');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900">Замовлення</h1>
          <p className="text-zinc-500">Повний список замовлень з деталями для відправки.</p>
        </div>
        <Button className="bg-orange-500 hover:bg-orange-600 text-white gap-2" onClick={exportCsv} disabled={isExporting}>
          {isExporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
          Експорт CSV
        </Button>
      </div>

      <div className="bg-white rounded-xl border border-zinc-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-zinc-200 grid grid-cols-1 lg:grid-cols-[1fr_240px_280px] gap-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400" />
            <Input
              placeholder="Пошук за номером, клієнтом або email..."
              className="pl-9 bg-zinc-50"
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setPage(1);
              }}
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="w-full h-10 rounded-md border border-zinc-200 bg-white px-3 text-sm"
          >
            <option value="all">Всі статуси</option>
            <option value={ORDER_STATUS.PROCESSING}>{ORDER_STATUS.PROCESSING}</option>
            <option value={ORDER_STATUS.PROCESSED}>{ORDER_STATUS.PROCESSED}</option>
            <option value={ORDER_STATUS.DELIVERED}>{ORDER_STATUS.DELIVERED}</option>
          </select>

          <select
            value={pickupStoreFilter}
            onChange={(e) => {
              setPickupStoreFilter(e.target.value);
              setPage(1);
            }}
            className="w-full h-10 rounded-md border border-zinc-200 bg-white px-3 text-sm"
          >
            {pickupStoreFilterOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div className="px-4 py-3 text-sm text-zinc-500 border-b border-zinc-100">
          Усього замовлень: {totalOrders}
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
          <>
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
                {orders.map((order) => {
                  const isUpdatingThisOrder = updatingOrderId === order.id;
                  const buttonMeta = getNextStatusButtonMeta(order.status);
                  const deliveryMeta = getDeliveryMetadata(order);

                  return (
                    <Fragment key={order.id}>
                      <TableRow>
                        <TableCell className="font-medium text-zinc-900">{order.orderNumber}</TableCell>
                        <TableCell>
                          <div className="font-medium text-zinc-900">{order.customer}</div>
                          <div className="text-xs text-zinc-500">{order.email}</div>
                        </TableCell>
                        <TableCell className="text-zinc-500">{formatUkDateTime(order.date)}</TableCell>
                        <TableCell>{getStatusBadge(order.status)}</TableCell>
                        <TableCell className="text-right font-medium text-zinc-900">{formatUAH(order.total)}</TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex items-center gap-2">
                            {!buttonMeta.hidden ? (
                              <Button size="sm" className={buttonMeta.className} onClick={() => moveOrderStatusForward(order)} disabled={isUpdatingThisOrder}>
                                {isUpdatingThisOrder ? 'Оновлення...' : buttonMeta.label}
                              </Button>
                            ) : (
                              <Button size="sm" variant="outline" disabled>
                                Доставлено
                              </Button>
                            )}

                            <Button variant="ghost" size="sm" onClick={() => setExpandedOrderId((current) => (current === order.id ? null : order.id))}>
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
                                <p className="text-sm text-zinc-700 break-words whitespace-normal [overflow-wrap:anywhere]">Доставка: {order.deliveryMethod}</p>
                                {deliveryMeta.type === 'pickup' ? (
                                  <p className="text-sm text-zinc-700 break-words whitespace-normal [overflow-wrap:anywhere]">
                                    Точка самовивозу: {deliveryMeta.pickupStoreName || '—'}
                                  </p>
                                ) : null}
                                <p className="text-sm text-zinc-700 break-words whitespace-normal [overflow-wrap:anywhere]">Куди: {deliveryMeta.destination || '—'}</p>
                                <p className="text-sm text-zinc-700 break-words whitespace-normal [overflow-wrap:anywhere]">Оплата: {order.paymentMethod}</p>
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
                                          <p className="text-xs text-zinc-600 break-words whitespace-normal [overflow-wrap:anywhere]">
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
                {orders.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="text-center py-10 text-zinc-500">
                      Замовлення не знайдені
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>

            <PaginationControls page={page} totalPages={totalPages} onPageChange={setPage} className="p-4" />
          </>
        )}
      </div>
    </div>
  );
}
