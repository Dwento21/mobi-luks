import { useSeo } from '@/lib/seo';
export default function Privacy() {
  useSeo({ title: 'Політика конфіденційності', description: 'Як магазин Мобі-Люкс збирає, зберігає та захищає персональні дані покупців.' });
  return (
    <div className="bg-zinc-50 min-h-screen py-10">
      <div className="container mx-auto px-4 max-w-4xl">
        <div className="bg-white border border-zinc-200 rounded-2xl p-6 sm:p-8 shadow-sm">
          <h1 className="text-3xl font-bold text-zinc-900 mb-4">Політика конфіденційності</h1>
          <p className="text-zinc-600 mb-6">
            Ми поважаємо вашу приватність і обробляємо персональні дані лише для роботи інтернет-магазину, оформлення
            замовлень та покращення сервісу.
          </p>

          <div className="space-y-6 text-zinc-700 leading-7">
            <section>
              <h2 className="text-xl font-semibold text-zinc-900 mb-2">1. Які дані ми збираємо</h2>
              <p>
                Під час реєстрації та замовлення ми можемо збирати ім’я, прізвище, email, телефон, адресу доставки та
                службову інформацію про замовлення.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold text-zinc-900 mb-2">2. Для чого використовуються дані</h2>
              <p>
                Дані використовуються для підтвердження замовлень, доставки, підтримки клієнтів, повідомлень про статус
                замовлення та дотримання вимог законодавства.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold text-zinc-900 mb-2">3. Передача третім сторонам</h2>
              <p>
                Дані передаються лише в межах необхідного: платіжним провайдерам, службам доставки або державним
                органам у випадках, передбачених законом.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold text-zinc-900 mb-2">4. Безпека зберігання</h2>
              <p>
                Ми застосовуємо технічні та організаційні заходи для захисту даних від несанкціонованого доступу,
                втрати або зміни.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold text-zinc-900 mb-2">5. Права користувача</h2>
              <p>
                Ви маєте право оновити свої дані, звернутись із запитом на виправлення або видалення даних у межах
                чинного законодавства України.
              </p>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
