import { useSeo } from '@/lib/seo';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { resetPassword, validateResetToken } from '@/lib/storeApi';

export default function ResetPassword() {
  useSeo({ title: 'Новий пароль', description: 'Новий пароль в магазині Мобі-Люкс.', noindex: true });
  const [params] = useSearchParams();
  const tokenFromUrl = useMemo(() => String(params.get('token') || '').trim(), [params]);

  const [tokenValue, setTokenValue] = useState(tokenFromUrl);
  const [isTokenLoading, setIsTokenLoading] = useState(Boolean(tokenFromUrl));
  const [isTokenValid, setIsTokenValid] = useState(tokenFromUrl ? false : null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const verifyToken = async (tokenInput) => {
    const token = String(tokenInput || '').trim();
    if (!token) {
      setIsTokenValid(false);
      toast.error('Введіть токен/код');
      return false;
    }

    setIsTokenLoading(true);
    try {
      const result = await validateResetToken(token);
      const valid = Boolean(result?.valid);
      setIsTokenValid(valid);
      if (valid) {
        toast.success('Токен валідний');
      } else {
        toast.error('Токен недійсний або прострочений');
      }
      return valid;
    } catch (error) {
      setIsTokenValid(false);
      toast.error(error?.message || 'Токен недійсний або прострочений');
      return false;
    } finally {
      setIsTokenLoading(false);
    }
  };

  useEffect(() => {
    let ignore = false;
    async function runValidation() {
      if (!tokenFromUrl) {
        setIsTokenLoading(false);
        setIsTokenValid(null);
        return;
      }
      setIsTokenLoading(true);
      try {
        const result = await validateResetToken(tokenFromUrl);
        if (!ignore) setIsTokenValid(Boolean(result?.valid));
      } catch {
        if (!ignore) setIsTokenValid(false);
      } finally {
        if (!ignore) setIsTokenLoading(false);
      }
    }

    runValidation();
    return () => {
      ignore = true;
    };
  }, [tokenFromUrl]);

  const onSubmit = async (event) => {
    event.preventDefault();
    const token = String(tokenValue || '').trim();

    if (!token) {
      toast.error('Введіть токен/код');
      return;
    }

    if (!password || password.length < 8) {
      toast.error('Новий пароль має містити мінімум 8 символів');
      return;
    }

    if (password !== confirmPassword) {
      toast.error('Паролі не співпадають');
      return;
    }

    setIsSubmitting(true);
    try {
      await resetPassword(token, password);
      toast.success('Пароль успішно змінено. Тепер можна увійти.');
      setPassword('');
      setConfirmPassword('');
      setIsTokenValid(false);
    } catch (error) {
      toast.error(error?.message || 'Не вдалося змінити пароль');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8 bg-zinc-50">
      <div className="max-w-md w-full space-y-8 bg-white p-8 rounded-3xl shadow-sm border border-zinc-200">
        <div className="text-center">
          <img src="/images/logo.svg" alt="Мобі-Люкс" className="mx-auto h-12 w-auto mb-4" />
          <h2 className="text-3xl font-bold text-zinc-900">Скидання пароля</h2>
        </div>

        {isTokenLoading ? (
          <div className="py-8 flex items-center justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-orange-500" />
          </div>
        ) : (
          <form className="space-y-5" onSubmit={onSubmit}>
            <div className="space-y-2">
              <label htmlFor="token" className="block text-sm font-medium text-zinc-700">Токен / код</label>
              <div className="flex gap-2">
                <Input
                  id="token"
                  required
                  className="h-12"
                  value={tokenValue}
                  onChange={(event) => {
                    setTokenValue(event.target.value);
                    if (isTokenValid !== null) setIsTokenValid(null);
                  }}
                />
                <Button type="button" variant="outline" className="h-12" onClick={() => verifyToken(tokenValue)}>
                  Перевірити
                </Button>
              </div>
              {isTokenValid === true ? <p className="text-sm text-green-600">Токен валідний.</p> : null}
              {isTokenValid === false ? <p className="text-sm text-red-600">Токен недійсний або прострочений.</p> : null}
            </div>

            <div>
              <label htmlFor="password" className="block text-sm font-medium text-zinc-700 mb-1">Новий пароль</label>
              <Input id="password" type="password" required className="h-12" value={password} onChange={(event) => setPassword(event.target.value)} />
            </div>
            <div>
              <label htmlFor="confirmPassword" className="block text-sm font-medium text-zinc-700 mb-1">Підтвердіть пароль</label>
              <Input id="confirmPassword" type="password" required className="h-12" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
            </div>
            <Button type="submit" disabled={isSubmitting} className="w-full h-12 text-lg rounded-xl bg-orange-500 hover:bg-orange-600 text-white">
              {isSubmitting ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Оновити пароль'}
            </Button>
          </form>
        )}

        <div className="text-center text-sm text-zinc-500">
          <Link to="/login" className="font-medium text-orange-500 hover:text-orange-600">
            Повернутися до входу
          </Link>
        </div>
      </div>
    </div>
  );
}
