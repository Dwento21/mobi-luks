import { useSeo } from '@/lib/seo';
export default function Terms() {
  useSeo({ title: 'Умови використання', description: 'Умови використання сайту, оформлення замовлення, оплати, доставки, обміну та повернення в магазині Мобі-Люкс.' });
  return (
    <div className="bg-zinc-50 min-h-screen py-10">
      <div className="container mx-auto px-4 max-w-4xl">
        <div className="bg-white border border-zinc-200 rounded-2xl p-6 sm:p-8 shadow-sm">
          <h1 className="text-3xl font-bold text-zinc-900 mb-4">Умови використання</h1>
          <p className="text-zinc-600 mb-6">
        Ці умови регулюють використання сайту Мобі-Люкс та оформлення замовлень. Продовжуючи користування сайтом,
            ви підтверджуєте, що ознайомились з правилами та погоджуєтесь з ними.
          </p>

          <div className="space-y-6 text-zinc-700 leading-7">
            <section>
              <h2 className="text-xl font-semibold text-zinc-900 mb-2">1. Загальні положення</h2>
              <p>
                Інформація про товари, ціни, наявність і строки доставки публікується для ознайомлення та може
                оновлюватися. Підтвердження замовлення відбувається після перевірки даних менеджером або автоматично
                через систему.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold text-zinc-900 mb-2">2. Замовлення та оплата</h2>
              <p>
                Користувач зобов’язується надавати актуальні контактні дані. Оплата здійснюється доступними на сайті
                способами у гривні (UAH). У разі технічної помилки магазин має право уточнити деталі замовлення перед
                відправкою.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold text-zinc-900 mb-2">3. Доставка та отримання</h2>
              <p>
                Доставка виконується згідно обраного способу: Нова Пошта, кур’єр або самовивіз. Покупець повинен
                перевірити товар при отриманні та повідомити про видимі пошкодження одразу.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold text-zinc-900 mb-2">4. Повернення та гарантія</h2>
              <p>
                Повернення і обмін здійснюються відповідно до чинного законодавства України. На товари діє офіційна
                гарантія виробника за умов дотримання правил експлуатації.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold text-zinc-900 mb-2">5. Контакти</h2>
              <p>
                З питань щодо замовлень або цих умов звертайтесь через сторінку “Контакти” або за телефонами, вказаними
                на сайті.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold text-zinc-900 mb-2">6. Реквізити продавця</h2>
              <p className="mb-3">
                Інтернет-магазин Мобі-Люкс належить та керується:
              </p>
              <ul className="space-y-1 marker:text-zinc-400">
                <li><span className="text-zinc-500">Повне найменування:</span> Фізична особа-підприємець Семенюк Данило Віталійович</li>
                <li><span className="text-zinc-500">Юридична адреса:</span> Україна, 78103, Івано-Франківська обл., Коломийський р-н, м. Городенка, вул. Станіславська, буд. 23, кв. 24</li>
                <li><span className="text-zinc-500">Поштова (фактична) адреса:</span> та сама, що й юридична</li>
                <li><span className="text-zinc-500">РНОКПП:</span> 3882707415</li>
                <li><span className="text-zinc-500">Банківські реквізити:</span> IBAN UA603052990000026002005523691, АТ КБ «ПриватБанк», МФО 305299</li>
                <li><span className="text-zinc-500">Телефон:</span> +38 (097) 530-55-11, +38 (099) 210-00-04</li>
                <li><span className="text-zinc-500">E-mail:</span> semeniuk2104@gmail.com</li>
              </ul>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
