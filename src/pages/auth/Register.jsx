import { useSeo } from '@/lib/seo';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/lib/AuthContext';
import { normalizeUaPhone } from '@/lib/utils';

export default function Register() {
  useSeo({ title: 'Реєстрація', description: 'Реєстрація в магазині Мобі-Люкс.', noindex: true });
  const navigate = useNavigate();
  const { signUp } = useAuth();
  const [isLoading, setIsLoading] = useState(false);
  const [formData, setFormData] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '+38',
    password: '',
    confirmPassword: '',
    terms: false,
  });

  const handleChange = (e) => {
    const { id, value } = e.target;
    setFormData((prev) => ({ ...prev, [id]: id === 'phone' ? normalizeUaPhone(value) : value }));
  };

  const handleCheckboxChange = (checked) => {
    setFormData((prev) => ({ ...prev, terms: Boolean(checked) }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (formData.password.length < 8 || formData.password.length > 128) {
      toast.error('Пароль має містити від 8 до 128 символів');
      return;
    }

    if (formData.password !== formData.confirmPassword) {
      toast.error('Паролі не співпадають');
      return;
    }

    if (!formData.terms) {
      toast.error('Потрібно погодитися з умовами використання');
      return;
    }

    setIsLoading(true);
    try {
      await signUp({
        firstName: formData.firstName,
        lastName: formData.lastName,
        email: formData.email,
        phone: formData.phone,
        password: formData.password,
      });
      toast.success('Реєстрація успішна!');
      navigate('/account');
    } catch (error) {
      toast.error(error?.message || 'Помилка реєстрації');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8 bg-zinc-50">
      <div className="max-w-xl w-full space-y-8 bg-white p-8 rounded-3xl shadow-sm border border-zinc-200">
        <div className="text-center">
          <img src="/images/logo.svg" alt="Мобі-Люкс" className="mx-auto h-12 w-auto mb-4" />
          <h2 className="text-3xl font-bold text-zinc-900">Створити акаунт</h2>
        <p className="mt-2 text-sm text-zinc-500">Приєднуйтесь до Мобі-Люкс для швидких покупок та пропозицій</p>
        </div>

        <form className="mt-8 space-y-6" onSubmit={handleSubmit}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="firstName" className="block text-sm font-medium text-zinc-700 mb-1">
                Ім'я
              </label>
              <Input id="firstName" required className="h-12" placeholder="Іван" value={formData.firstName} onChange={handleChange} />
            </div>
            <div>
              <label htmlFor="lastName" className="block text-sm font-medium text-zinc-700 mb-1">
                Прізвище
              </label>
              <Input id="lastName" required className="h-12" placeholder="Франко" value={formData.lastName} onChange={handleChange} />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="phone" className="block text-sm font-medium text-zinc-700 mb-1">
                Телефон
              </label>
              <Input id="phone" type="tel" required className="h-12" placeholder="+38 (000) 000-00-00" value={formData.phone} onChange={handleChange} />
            </div>
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-zinc-700 mb-1">
                Email
              </label>
              <Input id="email" type="email" required className="h-12" placeholder="ivan@example.com" value={formData.email} onChange={handleChange} />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="password" className="block text-sm font-medium text-zinc-700 mb-1">
                Пароль
              </label>
              <Input id="password" type="password" required className="h-12" placeholder="••••••••" value={formData.password} onChange={handleChange} />
            </div>
            <div>
              <label htmlFor="confirmPassword" className="block text-sm font-medium text-zinc-700 mb-1">
                Підтвердіть пароль
              </label>
              <Input id="confirmPassword" type="password" required className="h-12" placeholder="••••••••" value={formData.confirmPassword} onChange={handleChange} />
            </div>
          </div>

          <div className="flex items-start space-x-2">
            <Checkbox id="terms" className="mt-1" checked={formData.terms} onCheckedChange={handleCheckboxChange} />
            <label htmlFor="terms" className="text-sm text-zinc-700 cursor-pointer leading-tight">
              Я погоджуюсь з{' '}
              <Link to="/terms" className="text-orange-500 hover:underline">
                Умовами використання
              </Link>{' '}
              та{' '}
              <Link to="/privacy" className="text-orange-500 hover:underline">
                Політикою конфіденційності
              </Link>
            </label>
          </div>

          <Button type="submit" disabled={isLoading} className="w-full h-12 text-lg rounded-xl bg-orange-500 hover:bg-orange-600 text-white">
            {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Зареєструватися'}
          </Button>
        </form>

        <div className="mt-6 text-center text-sm text-zinc-500">
          Вже маєте акаунт?{' '}
          <Link to="/login" className="font-medium text-orange-500 hover:text-orange-600">
            Увійти
          </Link>
        </div>
      </div>
    </div>
  );
}
