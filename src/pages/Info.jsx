import { useState } from 'react';
import { toast } from 'sonner';
import { CheckCircle2, Clock3, CreditCard, HeadphonesIcon, Mail, MapPin, MessageSquare, Phone, RefreshCcw, SendHorizontal, ShieldCheck, Truck, Zap } from 'lucide-react';
import { FREE_NOVA_POSHTA_THRESHOLD } from '@/lib/commerce';
import { createContactMessage } from '@/lib/storeApi';

const storeLocations = [
  {
    name: 'Мобі Люкс',
    address: 'вулиця Ринкова, 6, Городенка, Івано-Франківська область, 78100',
    mapUrl: 'https://www.google.com/maps/search/?api=1&query=Городенка+вулиця+Ринкова+6',
  },
  {
    name: 'Овен',
    address: '1Б, вулиця Тараса Шевченка, 81, Городенка, Івано-Франківська область, 78100',
    mapUrl: 'https://www.google.com/maps/search/?api=1&query=Городенка+Тараса+Шевченка+81+1Б',
  },
  {
    name: 'Мобі Люкс',
    address: 'вулиця Тараса Шевченка, 42, Городенка, Івано-Франківська область, 78100',
    mapUrl: 'https://www.google.com/maps/search/?api=1&query=Городенка+Тараса+Шевченка+42',
  },
  {
    name: 'Мобі Люкс',
    address: 'вулиця Івана Богуна, 1А, Городенка, Івано-Франківська область, 78100',
    mapUrl: 'https://www.google.com/maps/search/?api=1&query=Городенка+Івана+Богуна+1А',
  },
];

function AboutPage() {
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
            <p className="text-4xl font-bold">9+</p>
            <p className="text-orange-100 text-sm mt-1">років на ринку</p>
          </div>
          <div>
            <p className="text-4xl font-bold">50k+</p>
            <p className="text-orange-100 text-sm mt-1">задоволених клієнтів</p>
          </div>
          <div>
            <p className="text-4xl font-bold">1000+</p>
            <p className="text-orange-100 text-sm mt-1">товарів у каталозі</p>
          </div>
          <div>
            <p className="text-4xl font-bold">100%</p>
            <p className="text-orange-100 text-sm mt-1">офіційна гарантія</p>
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
                <span>Програма лояльності для постійних клієнтів.</span>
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
                <h3 className="font-semibold text-zinc-900 mb-1">2. Кур'єрська доставка</h3>
                <ul className="text-sm text-zinc-600 list-disc pl-5 space-y-1">
                  <li>Адресна доставка по місту.</li>
                  <li>Термін: у день замовлення (при оформленні до 14:00).</li>
                  <li>Вартість: 150 грн.</li>
                </ul>
              </article>
              <article>
                <h3 className="font-semibold text-zinc-900 mb-1">3. Самовивіз</h3>
                <ul className="text-sm text-zinc-600 list-disc pl-5 space-y-1">
                  <li>Заберіть замовлення у зручному магазині.</li>
                  <li>Готово до видачі орієнтовно через 30 хв.</li>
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
            <p className="text-sm text-zinc-600">Обмін або повернення протягом 14 днів згідно законодавства України.</p>
          </div>
          <div className="bg-white border border-zinc-200 rounded-xl p-5 text-center">
            <Clock3 className="w-5 h-5 text-orange-600 mx-auto mb-2" />
            <p className="font-semibold text-zinc-900 mb-1">Підтримка</p>
            <p className="text-sm text-zinc-600">Служба підтримки працює щодня з 09:00 до 21:00.</p>
          </div>
        </div>
      </div>
    </div>
  );
}

function ContactsPage() {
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
                <MapPin className="w-4 h-4 text-orange-600" /> Адреса
              </h2>
              <p className="text-sm text-zinc-600">м. Городенка, вул. Тараса Шевченка, 81 (магазин “Овен”)</p>
              <p className="text-sm text-zinc-600">Івано-Франківська область, 78100</p>
            </article>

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
              <p className="text-sm text-zinc-600">Пн-Пт: 08:00 - 18:00</p>
              <p className="text-sm text-zinc-600">Сб-Нд: 08:00 - 17:00</p>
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

export default function Info({ page }) {
  if (page === 'delivery') return <DeliveryPage />;
  if (page === 'contacts') return <ContactsPage />;
  return <AboutPage />;
}
