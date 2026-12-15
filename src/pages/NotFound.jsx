import { useSeo } from '@/lib/seo';
import { Link } from 'react-router-dom';
import { ArrowLeft, SearchX } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function NotFound() {
  useSeo({ title: 'Сторінку не знайдено', description: 'Такої сторінки не існує. Поверніться до каталогу смартфонів Мобі-Люкс.', noindex: true });
  return (
    <div className="min-h-[70vh] bg-zinc-50 flex items-center justify-center px-4 py-16">
      <div className="max-w-xl w-full bg-white border border-zinc-200 rounded-3xl shadow-sm p-10 text-center">
        <div className="w-20 h-20 rounded-full bg-orange-50 text-orange-600 mx-auto mb-6 flex items-center justify-center">
          <SearchX className="w-10 h-10" />
        </div>

        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-zinc-400 mb-3">404</p>
        <h1 className="text-3xl font-bold text-zinc-900 mb-3">Сторінку не знайдено</h1>
        <p className="text-zinc-500 mb-8">
          Схоже, посилання застаріло або адреса введена з помилкою. Повернемося до каталогу й продовжимо без зайвих кроків.
        </p>

        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <Link to="/shop">
            <Button className="w-full sm:w-auto bg-orange-500 hover:bg-orange-600 text-white">
              Перейти до каталогу
            </Button>
          </Link>
          <Link to="/">
            <Button variant="outline" className="w-full sm:w-auto gap-2">
              <ArrowLeft className="w-4 h-4" />
              На головну
            </Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
