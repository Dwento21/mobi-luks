import { Link } from 'react-router-dom';
import { useSeo } from '@/lib/seo';

export default function Cookies() {
  useSeo({ title: 'Політика використання cookies', description: 'Які cookies використовує сайт Мобі-Люкс і навіщо вони потрібні.' });
  return (
    <div className="bg-zinc-50 min-h-screen py-10">
      <div className="container mx-auto px-4 max-w-4xl">
        <div className="bg-white border border-zinc-200 rounded-2xl p-6 sm:p-8 shadow-sm">
          <h1 className="text-3xl font-bold text-zinc-900 mb-4">Політика використання cookies</h1>
          <p className="text-zinc-600 mb-6">
            Cookies — невеликі текстові файли, які сайт зберігає у вашому браузері. Ми використовуємо лише ті з них,
            що потрібні для роботи сайту: без них неможливо увійти в акаунт чи безпечно оформити замовлення.
          </p>

          <div className="space-y-6 text-zinc-700 leading-7">
            <section>
              <h2 className="text-xl font-semibold text-zinc-900 mb-2">1. Які cookies ми використовуємо</h2>
              <ul className="space-y-2">
                <li>
                  <span className="font-medium text-zinc-900">mobi_luks_session</span> — зберігає ваш вхід в акаунт.
                  Недоступний для сторонніх скриптів (HttpOnly), діє до 30 днів або до виходу з акаунта.
                </li>
                <li>
                  <span className="font-medium text-zinc-900">mobi_luks_csrf</span> — захищає від підробки запитів
                  з інших сайтів під час дій у вашому акаунті (оформлення замовлення, зміна даних).
                </li>
              </ul>
            </section>

            <section>
              <h2 className="text-xl font-semibold text-zinc-900 mb-2">2. Чого ми не використовуємо</h2>
              <p>
                На сайті немає рекламних, аналітичних чи трекінгових cookies третіх сторін (Google Analytics,
                рекламні мережі, піксели соцмереж). Якщо це зміниться, ми оновимо цю сторінку.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold text-zinc-900 mb-2">3. Як керувати cookies</h2>
              <p>
                Обидва cookies є необхідними технічними (не рекламними), тому банер згоди не показується. Ви можете
                видалити або заблокувати cookies в налаштуваннях браузера, але тоді вхід в акаунт і оформлення
                замовлення можуть не працювати.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold text-zinc-900 mb-2">4. Докладніше про дані</h2>
              <p>
                Як ми обробляємо персональні дані — у нашій{' '}
                <Link to="/privacy" className="text-orange-500 hover:underline">Політиці конфіденційності</Link>.
              </p>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
