import { Fragment, useEffect, useMemo, useState } from 'react';
import { Search, ChevronDown, ChevronUp, Loader2, Store, Ban, RotateCcw, CheckCircle2 } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import CancelOrderDialog from '@/components/CancelOrderDialog';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import PaginationControls from '@/components/PaginationControls';
import { formatUAH } from '@/lib/currency';
import {
  ORDER_STATUS,
  ORDER_STATUS_OPTIONS,
  getOrderStatusBadgeClass,
  isCancelledOrderStatus,
  isCompletedOrderStatus,
  isTerminalOrderStatus,
} from '@/lib/orderStatus';
import { cancelAdminOrder, fetchAdminOrdersPage, markAdminOrderAsPaid, markOrderAsDelivered, refundAdminOrder } from '@/lib/storeApi';
import { formatUkDateTime } from '@/lib/utils';

const pickupStoreFilterOptions = [
  { value: 'all', label: 'Усі замовлення' },
  { value: 'pickup-only', label: 'Лише самовивіз' },
  { value: 'Мобі Люкс 1', label: 'Мобі Люкс 1 — Богунa 1' },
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
      ].filter(Boolean).join(', ') || "Кур'єр",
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
    ].filter(Boolean).join(', ') || '—',
    pickupStoreName: '',
  };
}

function getStatusChangeMessage(status) {
  if (status === ORDER_STATUS.PROCESSING) return 'Статус змінено на "В обробці"';
  if (status === ORDER_STATUS.PICKUP_PREPARING) return 'Замовлення передано в підготовку магазину';
  if (status === ORDER_STATUS.PICKUP_READY) return 'Замовлення готове до видачі';
  if (status === ORDER_STATUS.DELIVERED) return 'Статус змінено на "Доставлено"';
  if (status === ORDER_STATUS.PICKUP_COMPLETED) return 'Самовивіз позначено як "Видано"';
  if (status === ORDER_STATUS.CANCELLED) return 'Замовлення скасовано';
  if (status === ORDER_STATUS.REFUND_PENDING) return 'Повернення коштів розпочато';
  if (status === ORDER_STATUS.REFUNDED) return 'Кошти клієнту повернено';
  if (status === ORDER_STATUS.ERROR) return 'Сталася помилка під час оплати або повернення';
  return 'Статус замовлення оновлено';
}

function getPaymentStatusLabel(status) {
  const normalized = String(status || '').trim().toLowerCase();

  if (normalized === 'authorized') return 'Авторизовано';
  if (normalized === 'paid') return 'Оплачено';
  if (normalized === 'failed') return 'Помилка оплати';
  if (normalized === 'cancelled') return 'Оплату скасовано';
  if (normalized === 'voided') return 'Авторизацію скасовано';
  if (normalized === 'refund_pending') return 'Очікує повернення';
  if (normalized === 'refunded') return 'Кошти повернено';
  if (normalized === 'refund_failed') return 'Помилка повернення';
  return 'Очікує оплату';
}

function getRefundStatusLabel(status) {
  const normalized = String(status || '').trim().toLowerCase();

  if (normalized === 'not_required') return 'Не потрібне';
  if (normalized === 'pending') return 'В процесі';
  if (normalized === 'succeeded') return 'Успішно';
  if (normalized === 'failed') return 'Помилка';
  return 'Немає';
}

function getPickupPaymentBadgeMeta(status) {
  const normalized = String(status || '').trim().toLowerCase();

  if (normalized === 'paid' || normalized === 'authorized') {
    return {
      label: 'Оплачено',
      className: 'bg-green-100 text-green-800 hover:bg-green-100 border-none',
    };
  }

  return {
    label: 'Очікує на оплату',
    className: 'bg-yellow-100 text-yellow-800 hover:bg-yellow-100 border-none',
  };
}

function canRefundOrder(order) {
  const paymentProvider = String(order.paymentProvider || '').trim().toLowerCase();
  const paymentStatus = String(order.paymentStatus || '').trim().toLowerCase();
  const refundStatus = String(order.refundStatus || '').trim().toLowerCase();

  if (!paymentProvider || paymentProvider === 'offline') return false;
  if (refundStatus === 'succeeded') return false;
  return ['authorized', 'paid', 'refund_failed'].includes(paymentStatus);
}

function canMarkOrderAsPaid(order, deliveryMeta) {
  const paymentStatus = String(order.paymentStatus || '').trim().toLowerCase();
  const paymentProvider = String(order.paymentProvider || '').trim().toLowerCase();
  const paymentMethod = String(order.paymentMethod || '').trim().toLowerCase();

  if (['paid', 'authorized', 'refunded', 'refund_pending'].includes(paymentStatus)) return false;
  if (isCancelledOrderStatus(order.status)) return false;
  if (deliveryMeta.type !== 'pickup') return false;

  return !paymentProvider || paymentProvider === 'offline' || paymentMethod.includes('отрим') || paymentMethod.includes('cash') || paymentMethod.includes('cod');
}

function getNextStatusButtonMeta(order, deliveryMeta) {
  if (isTerminalOrderStatus(order.status)) {
    return { hidden: true, label: order.status };
  }

  if (deliveryMeta.type === 'pickup') {
    if (order.status === ORDER_STATUS.PICKUP_READY) {
      return {
        hidden: false,
        label: 'Позначити як видано',
        className: 'bg-green-600 hover:bg-green-700 text-white',
      };
    }

    if (order.status === ORDER_STATUS.PICKUP_PREPARING) {
      return {
        hidden: false,
        label: 'Позначити як готове до видачі',
        className: 'bg-emerald-600 hover:bg-emerald-700 text-white',
      };
    }

    return {
      hidden: false,
      label: 'Передати в підготовку',
      className: 'bg-orange-500 hover:bg-orange-600 text-white',
    };
  }

  if (isCompletedOrderStatus(order.status)) {
    return { hidden: true, label: 'Доставлено' };
  }

  if (order.status === ORDER_STATUS.PROCESSING) {
    return {
      hidden: false,
      label: 'Позначити як доставлено',
      className: 'bg-green-600 hover:bg-green-700 text-white',
    };
  }

  return {
    hidden: false,
    label: 'Позначити як в обробці',
    className: 'bg-orange-500 hover:bg-orange-600 text-white',
  };
}

export default function AdminOrders() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [searchTerm, setSearchTerm] = useState(() => searchParams.get('search') || '');
  const [statusFilter, setStatusFilter] = useState(() => {
    const values = searchParams.getAll('status').filter(Boolean);
    return values.length > 0 ? values : ['all'];
  });
  const [pickupStoreFilter, setPickupStoreFilter] = useState(() => searchParams.get('pickupStore') || 'all');
  const [orders, setOrders] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [expandedOrderId, setExpandedOrderId] = useState(null);
  const [updatingOrderId, setUpdatingOrderId] = useState(null);
  const [payingOrderId, setPayingOrderId] = useState(null);
  const [cancellingOrderId, setCancellingOrderId] = useState(null);
  const [refundingOrderId, setRefundingOrderId] = useState(null);
  const [cancelDialogOrder, setCancelDialogOrder] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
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
      } catch (nextError) {
        if (!ignore) {
          setError(nextError?.message || 'Не вдалося завантажити замовлення');
          setOrders([]);
          setTotalPages(1);
          setTotalOrders(0);
        }
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    const timer = window.setTimeout(load, 250);
    return () => {
      ignore = true;
      window.clearTimeout(timer);
    };
  }, [searchTerm, statusFilter, pickupStoreFilter, page]);

  const pickupOrdersOnPage = useMemo(
    () => orders.filter((order) => getDeliveryMetadata(order).type === 'pickup').length,
    [orders],
  );

  useEffect(() => {
    const nextParams = new URLSearchParams();

    if (searchTerm.trim()) nextParams.set('search', searchTerm.trim());
    if (!(statusFilter.length === 1 && statusFilter[0] === 'all')) {
      statusFilter.forEach((status) => nextParams.append('status', status));
    }
    if (pickupStoreFilter !== 'all') nextParams.set('pickupStore', pickupStoreFilter);

    if (searchParams.toString() !== nextParams.toString()) {
      setSearchParams(nextParams, { replace: true });
    }
  }, [pickupStoreFilter, searchParams, searchTerm, setSearchParams, statusFilter]);

  const toggleStatusFilter = (status) => {
    setStatusFilter((prev) => {
      const current = prev.includes('all') ? [] : prev;
      const next = current.includes(status)
        ? current.filter((item) => item !== status)
        : [...current, status];

      return next.length > 0 ? next : ['all'];
    });
    setPage(1);
  };

  const selectAllStatuses = () => {
    setStatusFilter(['all']);
    setPage(1);
  };

  const statusFilterSummary = statusFilter.includes('all')
    ? 'Всі статуси'
    : `${statusFilter.length} ${statusFilter.length === 1 ? 'статус' : statusFilter.length < 5 ? 'статуси' : 'статусів'}`;

  const moveOrderStatusForward = async (order) => {
    setUpdatingOrderId(order.id);
    try {
      const payload = await markOrderAsDelivered(order.id);
      if (!payload.ok) {
        toast.error('Не вдалося оновити статус');
        return;
      }

      toast.success(payload.alreadyDelivered ? 'Замовлення вже має фінальний статус' : getStatusChangeMessage(payload.status));
      setOrders((prev) => prev.map((current) => (
        current.id === order.id
          ? {
              ...current,
              status: payload.status,
              paymentStatus: payload.paymentStatus || current.paymentStatus,
              paidAt: payload.paidAt || current.paidAt,
            }
          : current
      )));
    } catch (nextError) {
      toast.error(nextError?.message || 'Не вдалося оновити статус');
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const markOrderPaid = async (order) => {
    setPayingOrderId(order.id);
    try {
      const payload = await markAdminOrderAsPaid(order.id);
      if (!payload.ok) {
        toast.error('Не вдалося позначити оплату');
        return;
      }

      toast.success('Замовлення позначено як оплачене');
      setOrders((prev) => prev.map((current) => (
        current.id === order.id
          ? {
              ...current,
              paymentStatus: payload.paymentStatus || 'paid',
              paidAt: payload.paidAt || current.paidAt,
            }
          : current
      )));
    } catch (nextError) {
      toast.error(nextError?.message || 'Не вдалося позначити оплату');
    } finally {
      setPayingOrderId(null);
    }
  };

  const cancelOrder = async (order) => {
    if (isTerminalOrderStatus(order.status)) {
      toast.error('Це замовлення вже не можна скасувати');
      return;
    }

    setCancelDialogOrder(order);
    setCancelReason(order.refundReason || '');
  };

  const closeCancelDialog = () => {
    if (cancellingOrderId) return;
    setCancelDialogOrder(null);
    setCancelReason('');
  };

  const confirmCancelOrder = async () => {
    const order = cancelDialogOrder;
    if (!order) return;

    setCancellingOrderId(order.id);
    try {
      const payload = await cancelAdminOrder(order.id, cancelReason);
      toast.success(payload.customerMessage || getStatusChangeMessage(payload.status));

      setOrders((prev) => prev.map((current) => (
        current.id === order.id
          ? {
              ...current,
              status: payload.status,
              paymentStatus: payload.paymentStatus,
              refundStatus: payload.refundStatus,
              refundAmount: payload.refundAmount ?? current.refundAmount,
              refundedAt: payload.refundedAt,
              refundReason: payload.refundReason,
            }
          : current
      )));
      setCancelDialogOrder(null);
      setCancelReason('');
    } catch (nextError) {
      toast.error(nextError?.message || 'Не вдалося скасувати замовлення');
    } finally {
      setCancellingOrderId(null);
    }
  };

  const refundOrder = async (order) => {
    const reason = window.prompt(`Причина повернення для ${order.orderNumber} (необов'язково):`, order.refundReason || '');
    if (reason === null) return;

    setRefundingOrderId(order.id);
    try {
      const payload = await refundAdminOrder(order.id, reason);
      toast.success(payload.customerMessage || 'Повернення коштів оброблено');

      setOrders((prev) => prev.map((current) => (
        current.id === order.id
          ? {
              ...current,
              status: payload.status,
              paymentStatus: payload.paymentStatus,
              refundStatus: payload.refundStatus,
              refundAmount: payload.refundAmount ?? current.refundAmount,
              refundedAt: payload.refundedAt,
              refundReason: payload.refundReason,
            }
          : current
      )));
    } catch (nextError) {
      toast.error(nextError?.message || 'Не вдалося повернути кошти');
    } finally {
      setRefundingOrderId(null);
    }
  };

  return (
    <div className="space-y-6">
      <CancelOrderDialog
        isOpen={Boolean(cancelDialogOrder)}
        orderNumber={cancelDialogOrder?.orderNumber}
        reason={cancelReason}
        isSubmitting={Boolean(cancellingOrderId)}
        onReasonChange={setCancelReason}
        onCancel={closeCancelDialog}
        onConfirm={confirmCancelOrder}
      />

      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold text-zinc-900">Замовлення</h1>
          <p className="text-zinc-500">Керування статусами, скасуванням і поверненнями коштів.</p>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-zinc-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-zinc-200 grid grid-cols-1 lg:grid-cols-[1fr_320px_280px] gap-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400" />
            <Input
              placeholder="Пошук за номером, клієнтом або email..."
              className="pl-9 bg-zinc-50"
              value={searchTerm}
              onChange={(event) => {
                setSearchTerm(event.target.value);
                setPage(1);
              }}
            />
          </div>

          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" className="h-10 w-full justify-between px-3 text-sm font-normal" />}>
              <span className="truncate">{statusFilterSummary}</span>
              <ChevronDown className="h-4 w-4 text-zinc-500" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-[320px]">
              <DropdownMenuLabel className="flex items-center justify-between gap-3">
                <span>Статуси</span>
                <button
                  type="button"
                  onClick={selectAllStatuses}
                  className="text-xs font-medium text-orange-600 hover:text-orange-700"
                >
                  Всі
                </button>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              {ORDER_STATUS_OPTIONS.map((status) => (
                <DropdownMenuCheckboxItem
                  key={status}
                  checked={statusFilter.includes('all') || statusFilter.includes(status)}
                  onCheckedChange={() => toggleStatusFilter(status)}
                >
                  {status}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          <select
            value={pickupStoreFilter}
            onChange={(event) => {
              setPickupStoreFilter(event.target.value);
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

        <div className="px-4 py-3 text-sm text-zinc-500 border-b border-zinc-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
          <span>Усього замовлень: {totalOrders}</span>
          <span>Самовивозів на цій сторінці: {pickupOrdersOnPage}</span>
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
                  const isPayingThisOrder = payingOrderId === order.id;
                  const isCancellingThisOrder = cancellingOrderId === order.id;
                  const isRefundingThisOrder = refundingOrderId === order.id;
                  const deliveryMeta = getDeliveryMetadata(order);
                  const buttonMeta = getNextStatusButtonMeta(order, deliveryMeta);
                  const canMarkPaid = canMarkOrderAsPaid(order, deliveryMeta);
                  const canCancel = !isTerminalOrderStatus(order.status);
                  const canRefund = canRefundOrder(order);
                  const pickupPaymentBadge = deliveryMeta.type === 'pickup' ? getPickupPaymentBadgeMeta(order.paymentStatus) : null;

                  return (
                    <Fragment key={order.id}>
                      <TableRow>
                        <TableCell className="font-medium text-zinc-900">{order.orderNumber}</TableCell>
                        <TableCell>
                          <div className="font-medium text-zinc-900">{order.customer}</div>
                          <div className="text-xs text-zinc-500">{order.email}</div>
                          <div className="mt-1 text-xs text-zinc-500">
                            Оплата: {getPaymentStatusLabel(order.paymentStatus)}
                          </div>
                          {deliveryMeta.type === 'pickup' ? (
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                              <Badge className="bg-orange-100 text-orange-800 hover:bg-orange-100 border-none">
                                <Store className="w-3 h-3 mr-1" />
                                Самовивіз
                              </Badge>
                              <Badge className={pickupPaymentBadge.className}>{pickupPaymentBadge.label}</Badge>
                              <span className="text-xs text-zinc-500">{deliveryMeta.pickupStoreName || 'Магазин не вказано'}</span>
                            </div>
                          ) : null}
                        </TableCell>
                        <TableCell className="text-zinc-500">{formatUkDateTime(order.date)}</TableCell>
                        <TableCell>{getStatusBadge(order.status)}</TableCell>
                        <TableCell className="text-right font-medium text-zinc-900">{formatUAH(order.total)}</TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex items-center gap-2 flex-wrap justify-end">
                            {!buttonMeta.hidden ? (
                              <Button
                                size="sm"
                                className={buttonMeta.className}
                                onClick={() => moveOrderStatusForward(order)}
                                disabled={isUpdatingThisOrder || isPayingThisOrder || isCancellingThisOrder || isRefundingThisOrder}
                              >
                                {isUpdatingThisOrder ? 'Оновлення...' : buttonMeta.label}
                              </Button>
                            ) : (
                              <Button size="sm" variant="outline" disabled>
                                {buttonMeta.label}
                              </Button>
                            )}

                            <Button
                              size="sm"
                              variant="outline"
                              className="border-green-200 text-green-700 hover:bg-green-50 hover:text-green-800"
                              onClick={() => markOrderPaid(order)}
                              disabled={!canMarkPaid || isUpdatingThisOrder || isPayingThisOrder || isCancellingThisOrder || isRefundingThisOrder}
                            >
                              {isPayingThisOrder ? (
                                'Оновлення...'
                              ) : (
                                <>
                                  <CheckCircle2 className="w-4 h-4 mr-1" />
                                  Оплачено
                                </>
                              )}
                            </Button>

                            <Button
                              size="sm"
                              variant="outline"
                              className="border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700"
                              onClick={() => cancelOrder(order)}
                              disabled={!canCancel || isUpdatingThisOrder || isPayingThisOrder || isCancellingThisOrder || isRefundingThisOrder}
                            >
                              {isCancellingThisOrder ? (
                                'Скасування...'
                              ) : (
                                <>
                                  <Ban className="w-4 h-4 mr-1" />
                                  Скасувати
                                </>
                              )}
                            </Button>

                            <Button
                              size="sm"
                              variant="outline"
                              className="border-emerald-200 text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800"
                              onClick={() => refundOrder(order)}
                              disabled={!canRefund || isUpdatingThisOrder || isPayingThisOrder || isCancellingThisOrder || isRefundingThisOrder}
                            >
                              {isRefundingThisOrder ? (
                                'Повернення...'
                              ) : (
                                <>
                                  <RotateCcw className="w-4 h-4 mr-1" />
                                  Повернути кошти
                                </>
                              )}
                            </Button>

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
                                  <>
                                    <p className="text-sm text-zinc-700 break-words whitespace-normal [overflow-wrap:anywhere]">
                                      Точка самовивозу: {deliveryMeta.pickupStoreName || '—'}
                                    </p>
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="text-sm text-zinc-700">Статус оплати для продавця:</span>
                                      <Badge className={pickupPaymentBadge.className}>{pickupPaymentBadge.label}</Badge>
                                    </div>
                                    <p className="text-sm text-zinc-700 break-words whitespace-normal [overflow-wrap:anywhere]">
                                      Для продавця: підготуйте товар, коли статус стане "Готується в магазині".
                                    </p>
                                  </>
                                ) : null}
                                <p className="text-sm text-zinc-700 break-words whitespace-normal [overflow-wrap:anywhere]">Куди: {deliveryMeta.destination || '—'}</p>
                                <p className="text-sm text-zinc-700 break-words whitespace-normal [overflow-wrap:anywhere]">Оплата: {order.paymentMethod}</p>
                                <p className="text-sm text-zinc-700 break-words whitespace-normal [overflow-wrap:anywhere]">Статус оплати: {getPaymentStatusLabel(order.paymentStatus)}</p>
                                <p className="text-sm text-zinc-700 break-words whitespace-normal [overflow-wrap:anywhere]">Статус повернення: {getRefundStatusLabel(order.refundStatus)}</p>
                                <p className="text-sm text-zinc-700 break-words whitespace-normal [overflow-wrap:anywhere]">Провайдер: {order.paymentProvider || 'offline'}</p>
                                {order.transactionId ? <p className="text-sm text-zinc-700 break-words whitespace-normal [overflow-wrap:anywhere]">Транзакція: {order.transactionId}</p> : null}
                                {order.paidAt ? <p className="text-sm text-zinc-700 break-words whitespace-normal [overflow-wrap:anywhere]">Оплачено: {formatUkDateTime(order.paidAt)}</p> : null}
                                {order.refundAmount > 0 ? <p className="text-sm text-zinc-700 break-words whitespace-normal [overflow-wrap:anywhere]">Сума повернення: {formatUAH(order.refundAmount)}</p> : null}
                                {order.refundedAt ? <p className="text-sm text-zinc-700 break-words whitespace-normal [overflow-wrap:anywhere]">Повернено: {formatUkDateTime(order.refundedAt)}</p> : null}
                                {order.refundReason ? <p className="text-sm text-zinc-700 break-words whitespace-normal [overflow-wrap:anywhere]">Причина: {order.refundReason}</p> : null}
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
