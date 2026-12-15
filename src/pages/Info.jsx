import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { CheckCircle2, Clock3, CreditCard, HeadphonesIcon, Mail, MessageSquare, Phone, RefreshCcw, SendHorizontal, ShieldCheck, Truck, Zap } from 'lucide-react';
import { FREE_NOVA_POSHTA_THRESHOLD } from '@/lib/commerce';
import { createContactMessage } from '@/lib/storeApi';
import { PHYSICAL_STORES } from '@/server/config/stores.js';
import { buildBreadcrumbJsonLd, buildLocalBusinessJsonLd, useSeo } from '@/lib/seo';

// Єдине джерело адрес магазинів — server/config/stores.js (так само бачить покупець у чекауті)
const storeLocations = PHYSICAL_STORES.map((store) => ({
  name: store.name,
  address: `${store.address}, Городенка`,
  mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`Городенка ${store.address.replace(/^вул\.\s*/i, '')}`)}`,
}));

function AboutPage() {
  useSeo({
    title: 'Про магазин Мобі-Люкс',
    description: 'Мобі-Люкс — магазини смартфонів і техніки в Городенці: офіційна гарантія, чесна консультація, самовивіз і доставка.',
    jsonLd: buildBreadcrumbJsonLd([{ name: 'Головна', path: '/' }, { name: 'Про нас', path: '/about' }]),
  });
  return (
    <div className="bg-zinc-50 min-h-screen">
      <section className="relative h-[260px] md:h-[320px] overflow-hidden">
        <img
          src="https://images.unsplash.com/photo-1486401899868-0e435ed85128?auto=format&fit=crop&q=80&w=1800"
            alt="Мобі-Люкс команда і техніка"
          className="absolute inset-0 h-full w-full object-cover"
        />
        <div className="absolute inset-0 bg-zinc-950/60" />
        <div className="relative container mx-auto px-4 h-full flex flex-col items-center justify-center text-white text-center">
              <h1 className="text-4xl md:text-5xl font-bold mb-3">Мобі-Люкс</h1>
          <p className="text-zinc-200 max-w-2xl">Ваш надійний партнер у світі смартфонів, аксесуарів та сучасної техніки.</p>
        </div>
      </section>

      <section className="container mx-auto px-4 py-14">
        <div className="text-center mb-10">
          <h2 className="text-3xl font-bold text-zinc-900 mb-3">Наша місія</h2>
          <p className="text-zinc-600 max-w-3xl mx-auto">
            Робити сучасні технології доступними кожному: із чесною консультацією, швидким сервісом та офіційною гарантією на кожну покупку.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <article className="bg-white border border-zinc-200 rounded-2xl p-6 text-center shadow-sm">
            <div className="w-10 h-10 rounded-full bg-orange-50 text-orange-600 mx-auto mb-4 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <h3 className="font-semibold text-zinc-900 mb-2">Тільки оригінал</h3>
            <p className="text-sm text-zinc-600">Працюємо лише з офіційними постачальниками й надаємо реальну гарантію.</p>
          </article>

          <article className="bg-white border border-zinc-200 rounded-2xl p-6 text-center shadow-sm">
            <div className="w-10 h-10 rounded-full bg-orange-50 text-orange-600 mx-auto mb-4 flex items-center justify-center">
              <Zap className="w-5 h-5" />
            </div>
            <h3 className="font-semibold text-zinc-900 mb-2">Швидкість</h3>
            <p className="text-sm text-zinc-600">Оперативно обробляємо замовлення та відправляємо щодня.</p>
          </article>

          <article className="bg-white border border-zinc-200 rounded-2xl p-6 text-center shadow-sm">
            <div className="w-10 h-10 rounded-full bg-orange-50 text-orange-600 mx-auto mb-4 flex items-center justify-center">
              <HeadphonesIcon className="w-5 h-5" />
            </div>
            <h3 className="font-semibold text-zinc-900 mb-2">Підтримка</h3>
            <p className="text-sm text-zinc-600">Допомагаємо на кожному етапі: від вибору до налаштування.</p>
          </article>
        </div>
      </section>

      <section className="bg-orange-500 py-10">
        <div className="container mx-auto px-4 grid grid-cols-2 md:grid-cols-4 gap-6 text-white text-center">
          <div>
            <p className="text-4xl font-bold">{PHYSICAL_STORES.length}</p>
            <p className="text-orange-100 text-sm mt-1">магазини в Городенці</p>
          </div>
          <div>
            <p className="text-4xl font-bold">0 ₴</p>
            <p className="text-orange-100 text-sm mt-1">самовивіз із магазину</p>
          </div>
          <div>
            <p className="text-4xl font-bold">14</p>
            <p className="text-orange-100 text-sm mt-1">днів на повернення</p>
          </div>
          <div>
            <p className="text-4xl font-bold">12+</p>
            <p className="text-orange-100 text-sm mt-1">місяців гарантії</p>
          </div>
        </div>
      </section>

      <section className="container mx-auto px-4 py-14">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-center">
          <img
            src="https://images.unsplash.com/photo-1556740738-b6a63e27c4df?auto=format&fit=crop&q=80&w=1200"
            alt="Консультація в магазині"
            className="w-full aspect-[4/3] object-cover rounded-2xl border border-zinc-200 shadow-sm"
          />

          <div>
            <h2 className="text-3xl font-bold text-zinc-900 mb-4">Чому обирають Мобі-Люкс?</h2>
            <p className="text-zinc-600 mb-6">Ми не просто продаємо техніку. Ми робимо сервіс, у якому зручно купувати.</p>
            <ul className="space-y-3 text-zinc-700">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-5 h-5 text-green-600 shrink-0 mt-0.5" />
                <span>Власна сервісна підтримка та допомога з налаштуванням.</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-5 h-5 text-green-600 shrink-0 mt-0.5" />
                <span>Зручні точки самовивозу у місті Городенка.</span>
              </li>
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
}

function DeliveryPage() {
  useSeo({
    title: 'Доставка та оплата',
    description: 'Доставка Новою поштою по Україні, безкоштовний самовивіз із магазинів у Городенці, оплата карткою або при отриманні.',
    jsonLd: buildBreadcrumbJsonLd([{ name: 'Головна', path: '/' }, { name: 'Доставка та оплата', path: '/delivery' }]),
  });
  return (
    <div className="bg-zinc-50 min-h-screen py-10">
      <div className="container mx-auto px-4 max-w-5xl">
        <div className="text-center mb-8">
          <h1 className="text-4xl font-bold text-zinc-900 mb-3">Доставка та оплата</h1>
          <p className="text-zinc-600">Все, що потрібно знати про отримання та оплату замовлень.</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
          <section className="bg-white border border-zinc-200 rounded-2xl p-6">
            <h2 className="text-2xl font-semibold text-zinc-900 mb-5 flex items-center gap-2">
              <Truck className="w-5 h-5 text-orange-600" /> Способи доставки
            </h2>
            <div className="space-y-5">
              <article>
                <h3 className="font-semibold text-zinc-900 mb-1">1. Нова Пошта</h3>
                <ul className="text-sm text-zinc-600 list-disc pl-5 space-y-1">
                  <li>Доставка у відділення або поштомат по всій Україні.</li>
                  <li>Термін: 1-3 дні.</li>
                  <li>Вартість: від 80 грн.</li>
                  <li>Безкоштовно при замовленні від {FREE_NOVA_POSHTA_THRESHOLD} грн.</li>
                </ul>
              </article>
              <article>
                <h3 className="font-semibold text-zinc-900 mb-1">2. Самовивіз</h3>
                <ul className="text-sm text-zinc-600 list-disc pl-5 space-y-1">
                  <li>Заберіть замовлення у зручному магазині.</li>
                  <li>Ми повідомимо, коли замовлення буде готове до видачі.</li>
                  <li>Вартість: безкоштовно.</li>
                </ul>
              </article>
            </div>
          </section>

          <section className="bg-white border border-zinc-200 rounded-2xl p-6">
            <h2 className="text-2xl font-semibold text-zinc-900 mb-5 flex items-center gap-2">
              <CreditCard className="w-5 h-5 text-emerald-600" /> Способи оплати
            </h2>
            <div className="space-y-5">
              <article>
                <h3 className="font-semibold text-zinc-900 mb-1">1. Оплата карткою онлайн</h3>
                <p className="text-sm text-zinc-600">Безпечна онлайн-оплата через LiqPay (Visa/Mastercard, Apple Pay, Google Pay).</p>
              </article>
              <article>
                <h3 className="font-semibold text-zinc-900 mb-1">2. Оплата при отриманні</h3>
                <p className="text-sm text-zinc-600">Готівкою або карткою у відділенні Нової Пошти, курʼєру або при самовивозі.</p>
              </article>
              <article>
                <h3 className="font-semibold text-zinc-900 mb-1">3. Безготівковий розрахунок</h3>
                <p className="text-sm text-zinc-600">Для ФОП та юридичних осіб (рахунок і документи).</p>
              </article>
            </div>
          </section>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-white border border-zinc-200 rounded-xl p-5 text-center">
            <ShieldCheck className="w-5 h-5 text-orange-600 mx-auto mb-2" />
            <p className="font-semibold text-zinc-900 mb-1">Гарантія</p>
            <p className="text-sm text-zinc-600">Офіційна гарантія виробника від 12 до 24 місяців.</p>
          </div>
          <div className="bg-white border border-zinc-200 rounded-xl p-5 text-center">
            <RefreshCcw className="w-5 h-5 text-orange-600 mx-auto mb-2" />
            <p className="font-semibold text-zinc-900 mb-1">Повернення</p>
            <p className="text-sm text-zinc-600">Обмін або повернення протягом 14 днів згідно законодавства України. <Link to="/returns" className="font-semibold text-orange-700 hover:underline">Докладніше</Link></p>
          </div>
          <div className="bg-white border border-zinc-200 rounded-xl p-5 text-center">
            <Clock3 className="w-5 h-5 text-orange-600 mx-auto mb-2" />
            <p className="font-semibold text-zinc-900 mb-1">Підтримка</p>
            <p className="text-sm text-zinc-600">Служба підтримки працює щодня з 08:00 до 18:00.</p>
          </div>
        </div>
      </div>
    </div>
  );
}

function ContactsPage() {
  useSeo({
    title: 'Контакти та адреси магазинів у Городенці',
    description: 'Адреси, телефони та графік роботи магазинів Мобі-Люкс у Городенці. Щодня з 08:00 до 18:00.',
    jsonLd: [
      ...buildLocalBusinessJsonLd(PHYSICAL_STORES),
      buildBreadcrumbJsonLd([{ name: 'Головна', path: '/' }, { name: 'Контакти', path: '/contacts' }]),
    ],
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    subject: '',
    message: '',
  });

  const handleInputChange = (event) => {
    const { name, value } = event.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setIsSubmitting(true);
    try {
      await createContactMessage(formData);
      toast.success('Повідомлення надіслано. Дякуємо!');
      setFormData({ name: '', email: '', subject: '', message: '' });
    } catch (error) {
      toast.error(error?.message || 'Не вдалося надіслати повідомлення');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="bg-zinc-50 min-h-screen py-10">
      <div className="container mx-auto px-4 max-w-5xl">
        <div className="text-center mb-8">
          <h1 className="text-4xl font-bold text-zinc-900 mb-3">Контакти</h1>
          <p className="text-zinc-600">Ми завжди раді допомогти. Зв'яжіться з нами будь-яким зручним способом.</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 mb-4">
          <div className="md:col-span-4 space-y-4">
            <article className="bg-white border border-zinc-200 rounded-xl p-4">
              <h2 className="font-semibold text-zinc-900 mb-1 flex items-center gap-2">
                <Phone className="w-4 h-4 text-emerald-600" /> Телефони
              </h2>
              <p className="text-sm text-zinc-600">+38 (098) 020-33-33</p>
              <p className="text-sm text-zinc-600">+38 (068) 020-33-33</p>
            </article>

            <article className="bg-white border border-zinc-200 rounded-xl p-4">
              <h2 className="font-semibold text-zinc-900 mb-1 flex items-center gap-2">
                <Mail className="w-4 h-4 text-orange-600" /> Email
              </h2>
              <p className="text-sm text-zinc-600">vitaljschik@gmail.com</p>
              
            </article>

            <article className="bg-white border border-zinc-200 rounded-xl p-4">
              <h2 className="font-semibold text-zinc-900 mb-1 flex items-center gap-2">
                <Clock3 className="w-4 h-4 text-orange-600" /> Графік роботи
              </h2>
              <p className="text-sm text-zinc-600">Щодня: 08:00 - 18:00</p>
            </article>
          </div>

          <section className="md:col-span-8 bg-white border border-zinc-200 rounded-2xl p-6">
            <h2 className="text-2xl font-semibold text-zinc-900 mb-4 flex items-center gap-2">
              <MessageSquare className="w-5 h-5 text-orange-600" /> Напишіть нам
            </h2>
            <form className="space-y-4" onSubmit={handleSubmit}>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-sm font-medium text-zinc-700 block mb-1">Ваше ім'я</label>
                  <input
                    name="name"
                    value={formData.name}
                    onChange={handleInputChange}
                    required
                    className="w-full h-10 rounded-lg border border-zinc-200 px-3 text-sm outline-none focus:border-orange-500"
                    placeholder="Іван Франко"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium text-zinc-700 block mb-1">Email</label>
                  <input
                    name="email"
                    value={formData.email}
                    onChange={handleInputChange}
                    type="email"
                    required
                    className="w-full h-10 rounded-lg border border-zinc-200 px-3 text-sm outline-none focus:border-orange-500"
                    placeholder="ivan@example.com"
                  />
                </div>
              </div>

              <div>
                <label className="text-sm font-medium text-zinc-700 block mb-1">Тема повідомлення</label>
                <input
                  name="subject"
                  value={formData.subject}
                  onChange={handleInputChange}
                  required
                  className="w-full h-10 rounded-lg border border-zinc-200 px-3 text-sm outline-none focus:border-orange-500"
                  placeholder="Питання щодо замовлення"
                />
              </div>

              <div>
                <label className="text-sm font-medium text-zinc-700 block mb-1">Повідомлення</label>
                <textarea
                  name="message"
                  value={formData.message}
                  onChange={handleInputChange}
                  required
                  rows={5}
                  className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm outline-none focus:border-orange-500 resize-none"
                  placeholder="Ваше повідомлення..."
                />
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="inline-flex items-center gap-2 h-10 px-4 rounded-lg bg-orange-500 text-white hover:bg-orange-600 transition-colors text-sm font-medium disabled:opacity-60"
              >
                <SendHorizontal className="w-4 h-4" />
                {isSubmitting ? 'Надсилаємо...' : 'Надіслати повідомлення'}
              </button>
            </form>
          </section>
        </div>

        <section className="bg-white border border-zinc-200 rounded-2xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xl font-semibold text-zinc-900">Наші магазини в Городенці</h2>
            <span className="text-sm text-zinc-500">{storeLocations.length} локації</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {storeLocations.map((store) => (
              <article key={`${store.name}-${store.address}`} className="rounded-xl border border-zinc-200 p-4 bg-zinc-50">
                <p className="font-semibold text-zinc-900">{store.name}</p>
                <p className="text-sm text-zinc-600 mt-1">{store.address}</p>
                <a href={store.mapUrl} target="_blank" rel="noreferrer" className="inline-flex mt-3 text-sm font-medium text-orange-600 hover:text-orange-700">
                  Відкрити в Google Maps
                </a>
              </article>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

function ReturnsPage() {
  useSeo({
    title: 'Повернення й обмін',
    description: 'Як повернути або обміняти товар у Мобі-Люкс: терміни, гарантійні випадки та до кого звернутися в Городенці.',
    jsonLd: buildBreadcrumbJsonLd([{ name: 'Головна', path: '/' }, { name: 'Повернення й обмін', path: '/returns' }]),
  });
  return (
    <div className="bg-zinc-50 min-h-screen py-10">
      <div className="container mx-auto px-4 max-w-3xl">
        <div className="text-center mb-8">
          <h1 className="text-4xl font-bold text-zinc-900 mb-3">Повернення й обмін</h1>
          <p className="text-zinc-600">Обмін, повернення та гарантійні звернення — відповідно до законодавства України.</p>
        </div>

        <div className="space-y-4">
          <section className="bg-white border border-zinc-200 rounded-2xl p-6">
            <h2 className="text-xl font-semibold text-zinc-900 mb-3 flex items-center gap-2">
              <RefreshCcw className="w-5 h-5 text-orange-600" /> Обмін або повернення протягом 14 днів
            </h2>
            <ul className="text-sm text-zinc-600 list-disc pl-5 space-y-1.5">
              <li>Обмін або повернення товару належної якості — протягом 14 днів згідно із Законом України «Про захист прав споживачів».</li>
              <li>Товар має зберегти товарний вигляд і комплектацію, а в покупця мають бути документи про покупку.</li>
              <li>Для окремих категорій товарів закон встановлює винятки. Уточніть умови для вашого товару в магазині до покупки.</li>
            </ul>
          </section>

          <section className="bg-white border border-zinc-200 rounded-2xl p-6">
            <h2 className="text-xl font-semibold text-zinc-900 mb-3 flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-orange-600" /> Гарантійні випадки
            </h2>
            <ul className="text-sm text-zinc-600 list-disc pl-5 space-y-1.5">
              <li>Офіційна гарантія виробника — від 12 до 24 місяців, залежно від товару.</li>
              <li>Якщо виявили дефект, зверніться в магазин або зателефонуйте нам. Ми підкажемо, що робити далі.</li>
            </ul>
          </section>

          <section className="bg-white border border-zinc-200 rounded-2xl p-6">
            <h2 className="text-xl font-semibold text-zinc-900 mb-3 flex items-center gap-2">
              <Phone className="w-5 h-5 text-orange-600" /> Як оформити звернення
            </h2>
            <ol className="text-sm text-zinc-600 list-decimal pl-5 space-y-1.5">
              <li>Зателефонуйте щодня з 08:00 до 18:00: <a href="tel:+380980203333" className="font-semibold text-zinc-900 hover:text-orange-700">+38 (098) 020-33-33</a> або <a href="tel:+380680203333" className="font-semibold text-zinc-900 hover:text-orange-700">+38 (068) 020-33-33</a>.</li>
              <li>Назвіть номер замовлення, якщо купували на сайті.</li>
              <li>Принесіть товар у будь-який із наших магазинів у Городенці. <Link to="/contacts" className="font-semibold text-orange-700 hover:underline">Адреси магазинів</Link>.</li>
            </ol>
            <p className="text-sm text-zinc-600 mt-4">
              Якщо замовлення ще не виконано, його можна скасувати в особистому кабінеті.
              Повні умови — у розділі <Link to="/terms" className="font-semibold text-orange-700 hover:underline">«Умови використання»</Link>.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}

export default function Info({ page }) {
  if (page === 'delivery') return <DeliveryPage />;
  if (page === 'returns') return <ReturnsPage />;
  if (page === 'contacts') return <ContactsPage />;
  return <AboutPage />;
}
