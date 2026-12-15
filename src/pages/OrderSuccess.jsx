import { useSeo } from '@/lib/seo';
import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Home, Loader2, Package } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { clearCart } from '@/lib/cart';
import { clearAppliedPromo } from '@/lib/promo';
import { fetchPublicOrderStatus } from '@/lib/storeApi';

const PENDING_PAYMENT_STORAGE_KEY = 'mobi_luks_pending_payment';
const CHECKOUT_IDEMPOTENCY_STORAGE_KEY = 'mobi_luks_checkout_idempotency';
const FAILED_PAYMENT_VALUES = new Set(['cancel', 'cancelled', 'canceled', 'failure', 'error', 'reversed', 'unsubscribed']);
const FAILED_PAYMENT_STATES = new Set(['failed', 'cancelled']);

function readPendingPayment() {
  if (typeof window === 'undefined') return null;

  try {
    const raw = window.sessionStorage.getItem(PENDING_PAYMENT_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function clearPendingPayment() {
  if (typeof window === 'undefined') return;
  window.sessionStorage.removeItem(PENDING_PAYMENT_STORAGE_KEY);
}

function clearCheckoutIdempotencyKey() {
  if (typeof window === 'undefined') return;
  window.sessionStorage.removeItem(CHECKOUT_IDEMPOTENCY_STORAGE_KEY);
}

function buildFallbackOrderInfo(locationState, pendingPayment) {
  return {
    orderId: locationState?.orderId || pendingPayment?.orderId || 'ML-UNKNOWN',
    paymentMethod: locationState?.paymentMethod || pendingPayment?.paymentMethod || 'Онлайн-оплата',
    deliveryMethod: locationState?.deliveryMethod || pendingPayment?.deliveryMethod || 'Доставка',
    deliveryPlace: locationState?.deliveryPlace || '',
    date: locationState?.date || pendingPayment?.date || new Date().toISOString(),
  };
}

export default function OrderSuccess() {
  useSeo({ title: 'Замовлення оформлено', description: 'Дякуємо за замовлення в Мобі-Люкс.', noindex: true });
  const location = useLocation();
  const navigate = useNavigate();
  const pendingPayment = useMemo(() => readPendingPayment(), []);
  const [isCheckingPayment, setIsCheckingPayment] = useState(false);
  const [successMessage, setSuccessMessage] = useState('Ваше замовлення успішно оформлено. Ми надіслали деталі на вашу електронну пошту.');
  const [orderInfo, setOrderInfo] = useState(() => buildFallbackOrderInfo(location.state, pendingPayment));

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const source = String(params.get('source') || '').trim().toLowerCase();
    const statusParam = String(params.get('status') || '').trim().toLowerCase();
    const codeParam = String(params.get('code') || '').trim().toLowerCase();
    const orderId = String(params.get('orderId') || pendingPayment?.orderId || '').trim();

    const redirectToCart = (reason = 'cancelled') => {
      navigate(`/cart?payment=${encodeURIComponent(reason)}${orderId ? `&orderId=${encodeURIComponent(orderId)}` : ''}`, { replace: true });
    };

    if (source !== 'liqpay') {
      if (location.state?.orderId) {
        clearCart();
        clearAppliedPromo();
        clearPendingPayment();
        clearCheckoutIdempotencyKey();
      }
      return undefined;
    }

    if (FAILED_PAYMENT_VALUES.has(statusParam) || FAILED_PAYMENT_VALUES.has(codeParam)) {
      clearPendingPayment();
      redirectToCart('cancelled');
      return undefined;
    }

    if (!orderId) {
      clearPendingPayment();
      redirectToCart('cancelled');
      return undefined;
    }

    let ignore = false;
    setIsCheckingPayment(true);

    const verifyPayment = async () => {
      for (let attempt = 0; attempt < 8; attempt += 1) {
        try {
          const paymentStatus = await fetchPublicOrderStatus(orderId);

          if (paymentStatus.kind === 'order' && paymentStatus.orderCreated) {
            clearCart();
            clearAppliedPromo();
            clearPendingPayment();
            clearCheckoutIdempotencyKey();

            if (!ignore) {
              setOrderInfo({
                orderId: paymentStatus.orderNumber || orderId,
                paymentMethod: paymentStatus.paymentMethod || pendingPayment?.paymentMethod || 'Онлайн-оплата',
                deliveryMethod: paymentStatus.deliveryMethod || pendingPayment?.deliveryMethod || 'Доставка',
                date: paymentStatus.createdAt || pendingPayment?.date || new Date().toISOString(),
              });
              setSuccessMessage('Оплату успішно виконано. Замовлення створено.');
              setIsCheckingPayment(false);
            }
            return;
          }

          if (paymentStatus.kind === 'pending_payment') {
            if (FAILED_PAYMENT_STATES.has(paymentStatus.paymentState)) {
              clearPendingPayment();
              if (!ignore) {
                setIsCheckingPayment(false);
              }
              redirectToCart('cancelled');
              return;
            }
          }
        } catch {
          // retry a few times while webhook/callback catches up
        }

        await new Promise((resolve) => {
          window.setTimeout(resolve, 1500);
        });
      }

      clearPendingPayment();
      if (!ignore) {
        setIsCheckingPayment(false);
      }
      redirectToCart('cancelled');
    };

    verifyPayment();

    return () => {
      ignore = true;
    };
  }, [location.search, location.state, navigate, pendingPayment]);

  const dateRaw = orderInfo?.date ? new Date(orderInfo.date) : new Date();
  const orderDate = Number.isNaN(dateRaw.getTime())
    ? 'Сьогодні'
    : dateRaw.toLocaleDateString('uk-UA', { day: '2-digit', month: 'long', year: 'numeric' });

  if (isCheckingPayment) {
    return (
      <div className="min-h-screen bg-zinc-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-3xl shadow-sm border border-zinc-200 p-8 text-center">
          <Loader2 className="w-10 h-10 text-orange-500 animate-spin mx-auto mb-6" />
          <h1 className="text-2xl font-bold text-zinc-900 mb-2">Перевіряємо оплату</h1>
          <p className="text-zinc-500">
            Зачекайте кілька секунд, ми підтверджуємо платіж у платіжного провайдера.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-zinc-50 flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-white rounded-3xl shadow-sm border border-zinc-200 p-8 text-center">
        <div className="w-20 h-20 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-6">
          <CheckCircle2 className="w-10 h-10 text-green-600" />
        </div>

        <h1 className="text-3xl font-bold text-zinc-900 mb-2">Дякуємо за замовлення!</h1>
        <p className="text-zinc-500 mb-8">
          {successMessage}
        </p>

        <div className="bg-zinc-50 rounded-2xl p-6 border border-zinc-100 mb-8 text-left">
          <div className="flex items-center gap-3 mb-4 text-zinc-900 font-medium">
            <Package className="w-5 h-5 text-orange-600" />
            Деталі замовлення
          </div>
          <div className="space-y-3 text-sm">
            <div className="flex justify-between">
              <span className="text-zinc-500">Номер замовлення:</span>
              <span className="font-bold text-zinc-900">{orderInfo.orderId}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-500">Дата:</span>
              <span className="font-medium text-zinc-900">{orderDate}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-500">Спосіб оплати:</span>
              <span className="font-medium text-zinc-900">{orderInfo.paymentMethod}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-500">Доставка:</span>
              <span className="font-medium text-zinc-900">{orderInfo.deliveryMethod}</span>
            </div>
            {orderInfo.deliveryPlace ? (
              <div className="flex justify-between gap-4">
                <span className="text-zinc-500">Куди:</span>
                <span className="font-medium text-zinc-900 text-right">{orderInfo.deliveryPlace}</span>
              </div>
            ) : null}
          </div>
        </div>

        <div className="space-y-3">
          <Link to="/account/orders">
            <Button className="w-full h-12 rounded-xl bg-orange-500 hover:bg-orange-600 text-white gap-2">
              Відстежити замовлення <ArrowRight className="w-4 h-4" />
            </Button>
          </Link>
          <Link to="/">
            <Button variant="outline" className="w-full h-12 rounded-xl gap-2">
              <Home className="w-4 h-4" /> Повернутися на головну
            </Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
