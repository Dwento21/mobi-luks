import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Smartphone } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { forgotPassword } from '@/lib/storeApi';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const normalizedEmail = String(email || '').trim().toLowerCase();
    if (!/\S+@\S+\.\S+/.test(normalizedEmail)) {
      toast.error('Вкажіть коректний email');
      return;
    }

    setIsLoading(true);
    try {
      await forgotPassword(normalizedEmail);
      toast.success('Якщо email існує, інструкцію для скидання вже надіслано');
    } catch (error) {
      toast.error(error?.message || 'Не вдалося надіслати запит на скидання пароля');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8 bg-zinc-50">
      <div className="max-w-md w-full space-y-8 bg-white p-8 rounded-3xl shadow-sm border border-zinc-200">
        <div className="text-center">
          <div className="mx-auto w-12 h-12 bg-orange-500 text-white rounded-xl flex items-center justify-center mb-4">
            <Smartphone className="w-6 h-6" />
          </div>
          <h2 className="text-3xl font-bold text-zinc-900">Забули пароль?</h2>
          <p className="mt-2 text-sm text-zinc-500">Введіть email, і ми надішлемо посилання для відновлення.</p>
        </div>

        <form className="space-y-5" onSubmit={handleSubmit}>
          <div>
            <label htmlFor="email" className="block text-sm font-medium text-zinc-700 mb-1">
              Email
            </label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              required
              className="h-12"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          <Button type="submit" disabled={isLoading} className="w-full h-12 text-lg rounded-xl bg-orange-500 hover:bg-orange-600 text-white">
            {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Надіслати посилання'}
          </Button>
        </form>

        <div className="text-center text-sm text-zinc-500">
          <Link to="/login" className="font-medium text-orange-500 hover:text-orange-600">
            Повернутися до входу
          </Link>
        </div>
      </div>
    </div>
  );
}
