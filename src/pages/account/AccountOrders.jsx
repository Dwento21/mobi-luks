import { useEffect, useState } from 'react';
import { Loader2, Package, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import CancelOrderDialog from '@/components/CancelOrderDialog';
import { useAuth } from '@/lib/AuthContext';
import { formatUAH } from '@/lib/currency';
import { cancelMyOrder, fetchMyOrders } from '@/lib/storeApi';
import {
  getOrderStatusBadgeClass,
  isCancelledOrderStatus,
  isCompletedOrderStatus,
  isTerminalOrderStatus,
} from '@/lib/orderStatus';
import { formatUkDate } from '@/lib/utils';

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

export default function AccountOrders() {
  const { user } = useAuth();
  const [isLoading, setIsLoading] = useState(true);
  const [orders, setOrders] = useState([]);
  const [error, setError] = useState('');
  const [cancellingOrderId, setCancellingOrderId] = useState(null);
  const [cancelDialogOrder, setCancelDialogOrder] = useState(null);
  const [cancelReason, setCancelReason] = useState('');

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
      } catch (nextError) {
        if (!ignore) setError(nextError?.message || 'Не вдалося завантажити замовлення');
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    load();
    return () => {
      ignore = true;
    };
  }, [user?.id]);

  const handleCancelOrder = async (order) => {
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
      const result = await cancelMyOrder(order.id, cancelReason);
      setOrders((current) => current.map((item) => (
        item.id === order.id
          ? {
              ...item,
              status: result.status || item.status,
              paymentStatus: result.paymentStatus || item.paymentStatus,
              refundStatus: result.refundStatus || item.refundStatus,
              refundAmount: result.refundAmount ?? item.refundAmount,
              refundedAt: result.refundedAt || item.refundedAt,
              refundReason: result.refundReason || item.refundReason,
            }
          : item
      )));
      toast.success(result.customerMessage || (result.alreadyCancelled ? 'Замовлення вже було скасоване' : 'Замовлення успішно скасовано'));
      setCancelDialogOrder(null);
      setCancelReason('');
    } catch (nextError) {
      toast.error(nextError?.message || 'Не вдалося скасувати замовлення');
    } finally {
      setCancellingOrderId(null);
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

      <div>
        <h1 className="text-2xl font-bold text-zinc-900 mb-2">Мої замовлення</h1>
        <p className="text-zinc-500">Історія покупок, статус оплати та повернення коштів.</p>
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
            const isCompleted = isCompletedOrderStatus(order.status);
            const isCancelled = isCancelledOrderStatus(order.status);
            const isTerminal = isTerminalOrderStatus(order.status);
            const isCancelling = cancellingOrderId === order.id;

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
                      <div className="font-medium text-zinc-900">{formatUkDate(order.date)}</div>
                    </div>
                    <div>
                      <div className="text-zinc-500 mb-1">Загальна сума</div>
                      <div className="font-medium text-zinc-900">{formatUAH(order.total)}</div>
                    </div>
                  </div>
                  <Badge className={`${getOrderStatusBadgeClass(order.status)} px-3 py-1`}>{order.status}</Badge>
                </div>

                <div className="p-4 sm:p-6 space-y-4">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="flex items-center gap-4">
                      <div className="w-16 h-16 bg-zinc-50 rounded-lg border border-zinc-200 flex items-center justify-center p-2 shrink-0">
                          <img src={order.previewImage} alt="Order product" className="product-image-contain-sm mix-blend-multiply" />
                      </div>
                      <div>
                        <h4 className="font-medium text-zinc-900 line-clamp-1">Товарів у замовленні: {order.itemsCount}</h4>
                        <p className="text-sm text-zinc-500 flex items-center gap-1 mt-1">
                          <Package className="w-4 h-4" /> {order.deliveryLabel}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      {!isTerminal ? (
                        <Button
                          variant="outline"
                          disabled={isCancelling}
                          onClick={() => handleCancelOrder(order)}
                          className="border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700"
                        >
                          {isCancelling ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Скасувати замовлення'}
                        </Button>
                      ) : null}
                      <Button className={isCompleted ? 'bg-zinc-900 hover:bg-zinc-800 text-white' : isCancelled ? 'bg-zinc-200 hover:bg-zinc-200 text-zinc-700' : 'bg-orange-500 hover:bg-orange-600 text-white'}>
                        {isCompleted ? (
                          <>
                            <RotateCcw className="w-4 h-4 mr-2" />
                            Купити знову
                          </>
                        ) : (
                          order.status
                        )}
                      </Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                    <div className="rounded-xl border border-zinc-200 p-4">
                      <p className="font-semibold text-zinc-900 mb-2">Оплата</p>
                      <p className="text-zinc-700">Спосіб: {order.paymentMethod || '—'}</p>
                      <p className="text-zinc-700">Статус оплати: {getPaymentStatusLabel(order.paymentStatus)}</p>
                      <p className="text-zinc-700">Статус повернення: {getRefundStatusLabel(order.refundStatus)}</p>
                      {order.refundAmount > 0 ? <p className="text-zinc-700">Сума повернення: {formatUAH(order.refundAmount)}</p> : null}
                      {order.refundedAt ? <p className="text-zinc-700">Повернено: {formatUkDate(order.refundedAt)}</p> : null}
                    </div>

                    <div className="rounded-xl border border-zinc-200 p-4">
                      <p className="font-semibold text-zinc-900 mb-2">Доставка</p>
                      <p className="text-zinc-700">{order.deliveryLabel}</p>
                      {order.refundReason ? <p className="text-zinc-700 mt-2">Причина: {order.refundReason}</p> : null}
                      {String(order.refundStatus || '').toLowerCase() === 'pending' ? (
                        <p className="text-orange-600 mt-2">Повернення коштів буде на ту саму карту протягом 1–5 банківських днів.</p>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
