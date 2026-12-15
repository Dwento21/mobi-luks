import { useSeo } from '@/lib/seo';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/lib/AuthContext';

export default function Login() {
  useSeo({ title: 'Вхід', description: 'Вхід в магазині Мобі-Люкс.', noindex: true });
  const navigate = useNavigate();
  const { signIn } = useAuth();
  const [isLoading, setIsLoading] = useState(false);
  const [phone, setPhone] = useState('+38');
  const [password, setPassword] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsLoading(true);

    try {
      const payload = await signIn(phone, password);
      toast.success('Вхід виконано успішно!');
      navigate(payload?.user?.isAdmin ? '/admin' : '/account');
    } catch (error) {
      toast.error(error?.message || 'Помилка входу');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8 bg-zinc-50">
      <div className="max-w-md w-full space-y-8 bg-white p-8 rounded-3xl shadow-sm border border-zinc-200">
        <div className="text-center">
          <img src="/images/logo.svg" alt="Мобі-Люкс" className="mx-auto h-12 w-auto mb-4" />
          <h2 className="text-3xl font-bold text-zinc-900">З поверненням</h2>
        <p className="mt-2 text-sm text-zinc-500">Увійдіть до свого облікового запису Мобі-Люкс</p>
        </div>

        <form className="mt-8 space-y-6" onSubmit={handleSubmit}>
          <div className="space-y-4">
            <div>
              <label htmlFor="phone" className="block text-sm font-medium text-zinc-700 mb-1">
                Телефон
              </label>
              <Input
                id="phone"
                type="tel"
                autoComplete="tel"
                required
                className="h-12"
                placeholder="+380XXXXXXXXX"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="password" className="block text-sm font-medium text-zinc-700 mb-1">
                Пароль
              </label>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                className="h-12"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
          </div>

          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2">
              <Checkbox id="remember-me" />
              <label htmlFor="remember-me" className="text-sm text-zinc-700 cursor-pointer">
                Запам'ятати мене
              </label>
            </div>
            <div className="text-sm">
              <Link to="/forgot-password" className="font-medium text-orange-500 hover:text-orange-600">
                Забули пароль?
              </Link>
            </div>
          </div>

          <Button type="submit" disabled={isLoading} className="w-full h-12 text-lg rounded-xl bg-orange-500 hover:bg-orange-600 text-white">
            {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Увійти'}
          </Button>
        </form>

        <div className="mt-6 text-center text-sm text-zinc-500">
          Немає облікового запису?{' '}
          <Link to="/register" className="font-medium text-orange-500 hover:text-orange-600">
            Зареєструватися
          </Link>
        </div>
      </div>
    </div>
  );
}
