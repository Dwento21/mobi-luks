import { Link, useLocation } from 'react-router-dom';
import { CheckCircle2, Package, ArrowRight, Home } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function OrderSuccess() {
  const location = useLocation();
  const orderId = location.state?.orderId || 'ML-84730';
  const paymentMethod = location.state?.paymentMethod || 'Оплата карткою';
  const deliveryMethod = location.state?.deliveryMethod || 'Нова Пошта';

  const dateRaw = location.state?.date ? new Date(location.state.date) : new Date();
  const orderDate = Number.isNaN(dateRaw.getTime())
    ? 'Сьогодні'
    : dateRaw.toLocaleDateString('uk-UA', { day: '2-digit', month: 'long', year: 'numeric' });

  return (
    <div className="min-h-screen bg-zinc-50 flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-white rounded-3xl shadow-sm border border-zinc-200 p-8 text-center">
        <div className="w-20 h-20 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-6">
          <CheckCircle2 className="w-10 h-10 text-green-600" />
        </div>

        <h1 className="text-3xl font-bold text-zinc-900 mb-2">Дякуємо за замовлення!</h1>
        <p className="text-zinc-500 mb-8">
          Ваше замовлення успішно оформлено. Ми надіслали деталі на вашу електронну пошту.
        </p>

        <div className="bg-zinc-50 rounded-2xl p-6 border border-zinc-100 mb-8 text-left">
          <div className="flex items-center gap-3 mb-4 text-zinc-900 font-medium">
            <Package className="w-5 h-5 text-blue-600" />
            Деталі замовлення
          </div>
          <div className="space-y-3 text-sm">
            <div className="flex justify-between">
              <span className="text-zinc-500">Номер замовлення:</span>
              <span className="font-bold text-zinc-900">{orderId}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-500">Дата:</span>
              <span className="font-medium text-zinc-900">{orderDate}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-500">Спосіб оплати:</span>
              <span className="font-medium text-zinc-900">{paymentMethod}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-500">Доставка:</span>
              <span className="font-medium text-zinc-900">{deliveryMethod}</span>
            </div>
          </div>
        </div>

        <div className="space-y-3">
          <Link to="/account/orders">
            <Button className="w-full h-12 rounded-xl bg-blue-600 hover:bg-blue-700 text-white gap-2">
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
