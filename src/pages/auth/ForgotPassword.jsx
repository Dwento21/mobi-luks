import { useSeo } from '@/lib/seo';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { forgotPassword } from '@/lib/storeApi';

function normalizeIdentifier(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (raw.includes('@')) return raw.toLowerCase();
  return raw;
}

export default function ForgotPassword() {
  useSeo({ title: 'Відновлення пароля', description: 'Відновлення пароля в магазині Мобі-Люкс.', noindex: true });
  const [identifier, setIdentifier] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [devToken, setDevToken] = useState('');
  const [devLink, setDevLink] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    const normalizedIdentifier = normalizeIdentifier(identifier);
    if (!normalizedIdentifier) {
      toast.error('Вкажіть email або номер телефону');
      return;
    }

    setIsLoading(true);
    setDevToken('');
    setDevLink('');
    try {
      const response = await forgotPassword(normalizedIdentifier);
      toast.success(response?.message || 'Інструкцію для скидання пароля надіслано');

      const token = response?.debug?.token || '';
      const resetUrl = response?.debug?.resetUrl || '';
      if (token) setDevToken(token);
      if (resetUrl) setDevLink(resetUrl);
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
          <img src="/images/logo.svg" alt="Мобі-Люкс" className="mx-auto h-12 w-auto mb-4" />
          <h2 className="text-3xl font-bold text-zinc-900">Забули пароль?</h2>
          <p className="mt-2 text-sm text-zinc-500">Введіть email або телефон від акаунта — ми надішлемо на його email посилання для скидання пароля.</p>
        </div>

        <form className="space-y-5" onSubmit={handleSubmit}>
          <div>
            <label htmlFor="identifier" className="block text-sm font-medium text-zinc-700 mb-1">
              Email або телефон
            </label>
            <Input
              id="identifier"
              required
              className="h-12"
              placeholder="you@example.com або +380..."
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
            />
          </div>

          <Button type="submit" disabled={isLoading} className="w-full h-12 text-lg rounded-xl bg-orange-500 hover:bg-orange-600 text-white">
            {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Надіслати посилання'}
          </Button>
        </form>

        {(devToken || devLink) && (
          <div className="rounded-xl border border-orange-200 bg-orange-50 p-4 text-sm">
            <p className="font-semibold text-zinc-900 mb-2">Тестовий режим (dev)</p>
            {devToken ? <p className="break-all">Код/токен: <span className="font-mono">{devToken}</span></p> : null}
            {devLink ? (
              <p className="mt-1 break-all">
                Посилання: <a className="text-orange-600 hover:underline" href={devLink}>{devLink}</a>
              </p>
            ) : null}
          </div>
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
