import { useEffect, useState } from 'react';
import { BarChart3, Loader2, TrendingUp, Wallet, ShoppingCart } from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  PieChart,
  Pie,
  Cell,
  LineChart,
  Line,
} from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatUAH } from '@/lib/currency';
import { fetchAdminAnalyticsData } from '@/lib/storeApi';

const COLORS = ['#ff5722', '#2563eb', '#16a34a', '#7c3aed', '#dc2626'];

export default function AdminAnalytics() {
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [analytics, setAnalytics] = useState(null);

  useEffect(() => {
    let ignore = false;

    async function load() {
      setIsLoading(true);
      setError('');
      try {
        const payload = await fetchAdminAnalyticsData();
        if (!ignore) setAnalytics(payload);
      } catch (nextError) {
        if (!ignore) setError(nextError?.message || 'Не вдалося завантажити аналітику');
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    load();
    return () => {
      ignore = true;
    };
  }, []);

  if (isLoading) {
    return (
      <div className="min-h-[40vh] flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-orange-500" />
      </div>
    );
  }

  if (error || !analytics) {
    return (
      <div className="bg-white border border-red-200 rounded-2xl p-8">
        <h1 className="text-2xl font-bold text-zinc-900 mb-2">Аналітика</h1>
        <p className="text-red-600">{error || 'Не вдалося завантажити аналітику'}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-zinc-900">Аналітика</h1>
        <p className="text-zinc-500">Огляд продажів, статусів, способів доставки та структури каталогу.</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Дохід</CardTitle>
            <Wallet className="w-4 h-4 text-zinc-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{formatUAH(analytics.totalRevenue)}</div>
            <p className="text-xs text-zinc-500 mt-1">Сумарно по всіх замовленнях</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Середній чек</CardTitle>
            <TrendingUp className="w-4 h-4 text-zinc-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{formatUAH(analytics.averageOrderValue)}</div>
            <p className="text-xs text-zinc-500 mt-1">Середня сума одного замовлення</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Замовлення</CardTitle>
            <ShoppingCart className="w-4 h-4 text-zinc-500" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{analytics.totalOrders}</div>
            <p className="text-xs text-zinc-500 mt-1">Використано повний набір даних з API</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Динаміка за 14 днів</CardTitle>
          </CardHeader>
          <CardContent className="h-[320px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={analytics.dailyTrend}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e4e4e7" />
                <XAxis dataKey="date" tick={{ fontSize: 12 }} tickLine={false} axisLine={false} />
                <YAxis tickFormatter={(value) => formatUAH(value)} tick={{ fontSize: 12 }} tickLine={false} axisLine={false} />
                <Tooltip formatter={(value) => formatUAH(value)} />
                <Line type="monotone" dataKey="revenue" stroke="#f97316" strokeWidth={3} dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Статуси замовлень</CardTitle>
          </CardHeader>
          <CardContent className="h-[320px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={analytics.statusSummary}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e4e4e7" />
                <XAxis dataKey="name" tick={{ fontSize: 12 }} tickLine={false} axisLine={false} />
                <YAxis tick={{ fontSize: 12 }} tickLine={false} axisLine={false} />
                <Tooltip />
                <Bar dataKey="orders" fill="#2563eb" radius={[8, 8, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <Card className="xl:col-span-1">
          <CardHeader>
            <CardTitle>Доставка</CardTitle>
          </CardHeader>
          <CardContent className="h-[300px]">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={analytics.deliverySummary} dataKey="orders" nameKey="name" outerRadius={95} label>
                  {analytics.deliverySummary.map((entry, index) => (
                    <Cell key={entry.name} fill={COLORS[index % COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card className="xl:col-span-1">
          <CardHeader>
            <CardTitle>Оплата</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {analytics.paymentSummary.map((item) => (
              <div key={item.name} className="flex items-center justify-between rounded-xl border border-zinc-200 px-4 py-3">
                <span className="text-sm font-medium text-zinc-700">{item.name}</span>
                <span className="text-sm font-semibold text-zinc-900">{item.orders}</span>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card className="xl:col-span-1">
          <CardHeader>
            <CardTitle>Категорії товарів</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {analytics.categorySummary.map((item) => (
              <div key={item.name} className="rounded-xl border border-zinc-200 px-4 py-3">
                <div className="flex items-center justify-between mb-1">
                  <span className="font-medium text-zinc-900 capitalize">{item.name}</span>
                  <span className="text-sm text-zinc-500">{item.products} товарів</span>
                </div>
                <div className="text-sm text-zinc-500">
                  Активні: {item.active} • Низький залишок: {item.lowStock}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
