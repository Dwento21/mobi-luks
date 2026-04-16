import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Smartphone, ShieldCheck, Truck, CreditCard, MapPin, CheckCircle2, Lock, Store } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Checkbox } from '@/components/ui/checkbox';
import { Separator } from '@/components/ui/separator';
import { useAuth } from '@/lib/AuthContext';
import { clearCart, getCartItems } from '@/lib/cart';
import { formatUAH } from '@/lib/currency';
import { createOrder } from '@/lib/storeApi';

const deliveryLabelMap = {
  novaposhta: 'Нова Пошта',
  courier: "Кур'єр",
  pickup: 'Самовивіз',
};

const paymentLabelMap = {
  card: 'Оплата карткою онлайн',
  apple_pay: 'Оплата Apple Pay',
  google_pay: 'Оплата Google Pay',
  cash: 'Оплата при отриманні',
  bank: 'Безготівковий розрахунок',
};

const onlinePaymentMethods = new Set(['card', 'apple_pay', 'google_pay']);

const pickupStores = [
  { value: 'mobi-luks-rynkova-6', name: 'Мобі Люкс', address: 'вул. Ринкова, 6, Городенка, 78100' },
  { value: 'oven-shevchenka-81-1b', name: 'Овен', address: 'вул. Т. Шевченка, 81 (1Б), Городенка, 78100' },
  { value: 'mobi-luks-shevchenka-42', name: 'Мобі Люкс', address: 'вул. Т. Шевченка, 42, Городенка, 78100' },
  { value: 'mobi-luks-bohuna-1a', name: 'Мобі Люкс', address: 'вул. Івана Богуна, 1А, Городенка, 78100' },
];

function normalizeUaPhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (!digits) return '+38';
  if (digits.startsWith('380')) return `+${digits.slice(0, 12)}`;
  if (digits.startsWith('0')) return `+38${digits.slice(0, 10)}`;
  return `+38${digits.slice(0, 10)}`;
}

export default function Checkout() {
  const navigate = useNavigate();
  const { user, profile, signUp } = useAuth();
  const isAuthenticated = Boolean(user);
  const paymentApiBase = import.meta.env.VITE_PAYMENT_API_URL || 'http://localhost:8787';

  const [deliveryMethod, setDeliveryMethod] = useState('novaposhta');
  const [paymentMethod, setPaymentMethod] = useState('card');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [cartItems, setCartItems] = useState(() => getCartItems());

  const [cityQuery, setCityQuery] = useState('');
  const [cityOptions, setCityOptions] = useState([]);
  const [selectedCityRef, setSelectedCityRef] = useState('');
  const [warehouseOptions, setWarehouseOptions] = useState([]);
  const [selectedWarehouseRef, setSelectedWarehouseRef] = useState('');
  const [isCityLoading, setIsCityLoading] = useState(false);
  const [isWarehouseLoading, setIsWarehouseLoading] = useState(false);
  const [showCitySuggestions, setShowCitySuggestions] = useState(false);

  const [formData, setFormData] = useState({
    firstName: '',
    lastName: '',
    phone: '+38',
    email: '',
    city: '',
    branch: '',
    pickupStore: pickupStores[0].value,
    street: '',
    house: '',
    apt: '',
    createAccount: false,
    password: '',
    confirmPassword: '',
  });

  useEffect(() => setCartItems(getCartItems()), []);

  useEffect(() => {
    if (!isAuthenticated) return;
    setFormData((prev) => ({
      ...prev,
      firstName: profile?.first_name || user?.user_metadata?.first_name || prev.firstName,
      lastName: profile?.last_name || user?.user_metadata?.last_name || prev.lastName,
      phone: normalizeUaPhone(profile?.phone || user?.user_metadata?.phone || prev.phone),
      email: user?.email || prev.email,
      createAccount: false,
      password: '',
      confirmPassword: '',
    }));
  }, [isAuthenticated, profile, user]);

  useEffect(() => {
    if (deliveryMethod === 'novaposhta') return;
    setCityQuery('');
    setCityOptions([]);
    setWarehouseOptions([]);
    setSelectedCityRef('');
    setSelectedWarehouseRef('');
    setShowCitySuggestions(false);
    setFormData((prev) => ({ ...prev, city: '', branch: '' }));
  }, [deliveryMethod]);

  useEffect(() => {
    if (deliveryMethod !== 'novaposhta') return;
    if (!selectedCityRef) return;
    if (!formData.city) return;
    if (cityQuery.trim() === formData.city.trim()) return;

    setSelectedCityRef('');
    setSelectedWarehouseRef('');
    setWarehouseOptions([]);
    setFormData((prev) => ({ ...prev, city: '', branch: '' }));
  }, [cityQuery, deliveryMethod, formData.city, selectedCityRef]);

  const subtotal = useMemo(
    () => cartItems.reduce((sum, item) => sum + Number(item.price || 0) * Number(item.quantity || 0), 0),
    [cartItems],
  );
  const deliveryCost = deliveryMethod === 'pickup' ? 0 : deliveryMethod === 'courier' ? 150 : 80;
  const total = subtotal + deliveryCost;
  const cashDescription = deliveryMethod === 'novaposhta' ? 'Комісія Нової Пошти 2% + 20 грн' : 'Без додаткової комісії';
  const selectedPickupStore = pickupStores.find((store) => store.value === formData.pickupStore) || pickupStores[0];

  const handleInputChange = (event) => {
    const { id, value } = event.target;
    setFormData((prev) => ({ ...prev, [id]: id === 'phone' ? normalizeUaPhone(value) : value }));
  };

  const searchCities = async (queryInput, { silent = false } = {}) => {
    const query = String(queryInput ?? cityQuery).trim();
    if (query.length < 2) {
      toast.error('Введіть мінімум 2 символи для пошуку міста');
      return;
    }
    try {
      const response = await fetch(`${paymentApiBase}/api/novaposhta/cities?query=${encodeURIComponent(query)}`);
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error || 'Не вдалося завантажити міста');
      const cities = Array.isArray(payload?.cities) ? payload.cities : [];
      setCityOptions(cities);
      if (cities.length === 0) toast.error('Нічого не знайдено');
      if (cities.length > 0) {
        handleSelectCity(cities[0]);
      }
    } catch (error) {
      toast.error(error?.message || 'Не вдалося завантажити міста');
    } finally {
      setIsCityLoading(false);
    }
  };

  const loadWarehouses = async (cityRef) => {
    if (!cityRef) return;
    setIsWarehouseLoading(true);
    try {
      const response = await fetch(`${paymentApiBase}/api/novaposhta/warehouses?cityRef=${encodeURIComponent(cityRef)}`);
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error || 'Не вдалося завантажити відділення');

      const warehouses = Array.isArray(payload?.warehouses) ? payload.warehouses : [];
      setWarehouseOptions(warehouses);
      setSelectedWarehouseRef('');
      setFormData((prev) => ({ ...prev, branch: '' }));

      if (warehouses.length === 0) {
        toast.error('Для цього міста поки не знайдено відділення. Спробуйте інше місто.');
      }
    } catch (error) {
      toast.error(error?.message || 'Не вдалося завантажити відділення');
    }
    setIsWarehouseLoading(false);
  };

  const searchCitiesOneLine = async (queryInput) => {
    const query = String(queryInput ?? cityQuery).trim();
    if (query.length < 2) {
      toast.error('Введіть мінімум 2 символи для пошуку міста');
      return;
    }

    setIsCityLoading(true);
    try {
      const response = await fetch(`${paymentApiBase}/api/novaposhta/cities?query=${encodeURIComponent(query)}`);
      const payload = await response.json();
      if (!response.ok) throw new Error(payload?.error || 'Не вдалося завантажити міста');

      const cities = Array.isArray(payload?.cities) ? payload.cities : [];
      setCityOptions(cities);
      setShowCitySuggestions(true);

      if (cities.length === 0) {
        setSelectedCityRef('');
        setSelectedWarehouseRef('');
        setWarehouseOptions([]);
        setFormData((prev) => ({ ...prev, city: '', branch: '' }));
        toast.error('Міста не знайдено');
        return;
      }
    } catch (error) {
      toast.error(error?.message || 'Не вдалося завантажити міста');
    } finally {
      setIsCityLoading(false);
    }
  };

  const handleSelectCity = (city) => {
    if (!city?.ref) return;
    setCityQuery(city.name || '');
    setSelectedCityRef(city.ref);
    setShowCitySuggestions(false);
    setSelectedWarehouseRef('');
    setWarehouseOptions([]);
    setFormData((prev) => ({ ...prev, city: city.name || '', branch: '' }));
    loadWarehouses(city.ref);
  };

  const createAccountIfNeeded = async () => {
    if (isAuthenticated || !formData.createAccount) return null;
    if (!formData.password || formData.password.length < 6) throw new Error('Пароль мінімум 6 символів');
    if (formData.password !== formData.confirmPassword) throw new Error('Паролі не співпадають');
    const payload = await signUp({
      firstName: formData.firstName,
      lastName: formData.lastName,
      email: formData.email,
      phone: formData.phone,
      password: formData.password,
    });
    toast.success('Акаунт створено');
    return payload?.user?.id || null;
  };

  const validateForm = () => {
    if (!formData.firstName.trim()) return "Вкажіть ім'я";
    if (!formData.lastName.trim()) return 'Вкажіть прізвище';
    if (!formData.phone.trim()) return 'Вкажіть телефон';
    if (!/\S+@\S+\.\S+/.test(formData.email)) return 'Вкажіть коректний email';

    if (deliveryMethod === 'novaposhta') {
      if (!selectedCityRef || !selectedWarehouseRef) {
        return 'Оберіть місто та відділення Нової Пошти';
      }
    }

    if (deliveryMethod === 'courier') {
      if (!formData.city.trim() || !formData.street.trim() || !formData.house.trim()) {
        return 'Заповніть адресу для курʼєра';
      }
    }
    return null;
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (cartItems.length === 0) return toast.error('Кошик порожній');
    const validationError = validateForm();
    if (validationError) return toast.error(validationError);

    setIsSubmitting(true);
    try {
      const createdUserId = await createAccountIfNeeded();
      const order = await createOrder({
        userId: createdUserId || user?.id || null,
        customerName: `${formData.firstName} ${formData.lastName}`.trim(),
        customerEmail: formData.email,
        customerPhone: formData.phone,
        paymentMethod: paymentLabelMap[paymentMethod],
        deliveryMethod: deliveryLabelMap[deliveryMethod],
        shipping: {
          city: deliveryMethod === 'pickup' ? '' : formData.city,
          branch: deliveryMethod === 'pickup' ? selectedPickupStore.address : formData.branch,
          cityRef: deliveryMethod === 'novaposhta' ? selectedCityRef : null,
          warehouseRef: deliveryMethod === 'novaposhta' ? selectedWarehouseRef : null,
          street: deliveryMethod === 'courier' ? formData.street : '',
          house: deliveryMethod === 'courier' ? formData.house : '',
          apt: deliveryMethod === 'courier' ? formData.apt : '',
        },
        items: cartItems,
        totalAmount: total,
      });

      if (onlinePaymentMethods.has(paymentMethod)) {
        const response = await fetch(`${paymentApiBase}/api/payments/liqpay/create-session`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId: order.orderNumber, amount: total, paymentMethod }),
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload?.error || 'Не вдалося створити платіж');

        clearCart();
        const form = document.createElement('form');
        form.method = 'POST';
        form.action = payload.checkoutUrl;
        form.style.display = 'none';

        const d = document.createElement('input');
        d.name = 'data';
        d.value = payload.data;
        const s = document.createElement('input');
        s.name = 'signature';
        s.value = payload.signature;
        form.append(d, s);
        document.body.appendChild(form);
        form.submit();
        return;
      }

      clearCart();
      navigate('/order-success', {
        state: {
          orderId: order.orderNumber,
          paymentMethod: paymentLabelMap[paymentMethod],
          deliveryMethod: deliveryLabelMap[deliveryMethod],
          date: order.createdAt,
        },
      });
    } catch (error) {
      toast.error(error?.message || 'Не вдалося оформити замовлення');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-zinc-50 font-sans text-zinc-900 pb-24 lg:pb-0">
      <header className="bg-white border-b border-zinc-200 sticky top-0 z-50">
        <div className="container mx-auto px-4 h-16 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2">
            <div className="bg-orange-500 text-white p-1.5 rounded-lg">
              <Smartphone className="w-5 h-5" />
            </div>
            <span className="text-xl font-bold tracking-tight hidden sm:block">Mobi-Luks</span>
          </Link>
          <div className="flex items-center gap-2 text-sm font-medium text-zinc-600">
            <Lock className="w-4 h-4 text-green-600" />
            Безпечне оформлення
          </div>
        </div>
      </header>

      <div className="container mx-auto px-4 py-8">
        <form onSubmit={handleSubmit} className="flex flex-col lg:flex-row gap-8 max-w-6xl mx-auto">
          <div className="flex-1 space-y-8">
            <section className="bg-white p-6 sm:p-8 rounded-2xl border border-zinc-200 shadow-sm">
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-xl font-bold flex items-center gap-2">
                  <span className="w-8 h-8 rounded-full bg-zinc-100 flex items-center justify-center text-sm font-bold text-zinc-500">1</span>
                  Контактні дані
                </h2>
                {!isAuthenticated ? <Link to="/login" className="text-orange-500 text-sm">Увійти</Link> : <span className="text-sm text-green-600">Ви вже увійшли</span>}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2"><Label htmlFor="firstName">Ім'я *</Label><Input id="firstName" className="h-12" value={formData.firstName} onChange={handleInputChange} /></div>
                <div className="space-y-2"><Label htmlFor="lastName">Прізвище *</Label><Input id="lastName" className="h-12" value={formData.lastName} onChange={handleInputChange} /></div>
                <div className="space-y-2"><Label htmlFor="phone">Телефон *</Label><Input id="phone" className="h-12" value={formData.phone} onChange={handleInputChange} /></div>
                <div className="space-y-2"><Label htmlFor="email">Email *</Label><Input id="email" className="h-12" value={formData.email} onChange={handleInputChange} /></div>
              </div>

              {!isAuthenticated && (
                <div className="mt-4 space-y-4">
                  <div className="flex items-center gap-2">
                    <Checkbox id="createAccount" checked={formData.createAccount} onCheckedChange={(checked) => setFormData((p) => ({ ...p, createAccount: Boolean(checked) }))} />
                    <Label htmlFor="createAccount">Створити акаунт для наступних покупок</Label>
                  </div>
                  {formData.createAccount && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-2"><Label htmlFor="password">Пароль *</Label><Input id="password" type="password" className="h-12" value={formData.password} onChange={handleInputChange} /></div>
                      <div className="space-y-2"><Label htmlFor="confirmPassword">Підтвердіть пароль *</Label><Input id="confirmPassword" type="password" className="h-12" value={formData.confirmPassword} onChange={handleInputChange} /></div>
                    </div>
                  )}
                </div>
              )}
            </section>

            <section className="bg-white p-6 sm:p-8 rounded-2xl border border-zinc-200 shadow-sm space-y-6">
              <h2 className="text-xl font-bold flex items-center gap-2">
                <span className="w-8 h-8 rounded-full bg-zinc-100 flex items-center justify-center text-sm font-bold text-zinc-500">2</span>
                Доставка
              </h2>
              <RadioGroup value={deliveryMethod} onValueChange={setDeliveryMethod} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Label htmlFor="novaposhta" className={`flex flex-col items-center p-4 rounded-xl border-2 cursor-pointer ${deliveryMethod === 'novaposhta' ? 'border-orange-500 bg-orange-50' : 'border-zinc-200'}`}><RadioGroupItem value="novaposhta" id="novaposhta" className="sr-only" /><Truck className="w-5 h-5 mb-2 text-orange-500" /><span>Нова Пошта</span><span className="text-xs text-zinc-500">1-3 дні • {formatUAH(80)}</span></Label>
                <Label htmlFor="courier" className={`flex flex-col items-center p-4 rounded-xl border-2 cursor-pointer ${deliveryMethod === 'courier' ? 'border-orange-500 bg-orange-50' : 'border-zinc-200'}`}><RadioGroupItem value="courier" id="courier" className="sr-only" /><MapPin className="w-5 h-5 mb-2 text-orange-500" /><span>Кур'єр</span><span className="text-xs text-zinc-500">Сьогодні • {formatUAH(150)}</span></Label>
                <Label htmlFor="pickup" className={`flex flex-col items-center p-4 rounded-xl border-2 cursor-pointer ${deliveryMethod === 'pickup' ? 'border-orange-500 bg-orange-50' : 'border-zinc-200'}`}><RadioGroupItem value="pickup" id="pickup" className="sr-only" /><Store className="w-5 h-5 mb-2 text-orange-500" /><span>Самовивіз</span><span className="text-xs text-zinc-500">Безкоштовно</span></Label>
              </RadioGroup>

              {deliveryMethod === 'novaposhta' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2 flex gap-2">
                    <Input value={cityQuery} onChange={(e) => setCityQuery(e.target.value)} placeholder="Пошук міста Нової Пошти" className="h-12" />
                    <Button type="button" variant="outline" onClick={() => searchCitiesOneLine(cityQuery)} className="h-12">Знайти</Button>
                  </div>
                  <div className="sm:col-span-2">
                    {isCityLoading ? <p className="text-xs text-zinc-500">Шукаємо міста...</p> : null}
                    {!isCityLoading && showCitySuggestions && cityOptions.length > 0 ? (
                      <div className="border border-zinc-200 rounded-md overflow-hidden">
                        <div className="max-h-56 overflow-auto">
                          {cityOptions.map((city) => (
                            <button
                              key={city.ref}
                              type="button"
                              onClick={() => handleSelectCity(city)}
                              className="w-full text-left px-3 py-2 text-sm hover:bg-zinc-50 border-b border-zinc-100 last:border-b-0"
                            >
                              {city.name}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                  <div className="hidden">
                    <Label htmlFor="npCity">Вибір міста *</Label>
                    <select id="npCity" className="w-full h-12 rounded-md border border-zinc-200 px-3" value={selectedCityRef} onChange={(e) => {
                      const cityRef = e.target.value;
                      const city = cityOptions.find((c) => c.ref === cityRef);
                      setSelectedCityRef(cityRef);
                      setFormData((p) => ({ ...p, city: city?.name || '' }));
                      loadWarehouses(cityRef);
                    }}>
                      <option value="">Оберіть місто</option>
                      {cityOptions.map((city) => <option key={city.ref} value={city.ref}>{city.name}</option>)}
                    </select>
                  </div>
                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="branch">Вибір відділення *</Label>
                    <select id="branch" disabled={!selectedCityRef || isWarehouseLoading} className="w-full h-12 rounded-md border border-zinc-200 px-3 disabled:bg-zinc-100 disabled:text-zinc-400" value={selectedWarehouseRef} onChange={(e) => {
                      const ref = e.target.value;
                      const w = warehouseOptions.find((x) => x.ref === ref);
                      setSelectedWarehouseRef(ref);
                      setFormData((p) => ({ ...p, branch: w?.name || '' }));
                    }}>
                      <option value="">Оберіть відділення</option>
                      {warehouseOptions.map((w) => <option key={w.ref} value={w.ref}>{w.name}</option>)}
                    </select>
                  </div>
                </div>
              )}

              {deliveryMethod === 'courier' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2 sm:col-span-2"><Label htmlFor="city">Місто *</Label><Input id="city" className="h-12" value={formData.city} onChange={handleInputChange} /></div>
                  <div className="space-y-2 sm:col-span-2"><Label htmlFor="street">Вулиця *</Label><Input id="street" className="h-12" value={formData.street} onChange={handleInputChange} /></div>
                  <div className="space-y-2"><Label htmlFor="house">Будинок *</Label><Input id="house" className="h-12" value={formData.house} onChange={handleInputChange} /></div>
                  <div className="space-y-2"><Label htmlFor="apt">Квартира</Label><Input id="apt" className="h-12" value={formData.apt} onChange={handleInputChange} /></div>
                </div>
              )}

              {deliveryMethod === 'pickup' && (
                <div className="p-4 bg-zinc-50 rounded-xl border border-zinc-200">
                  <div className="flex gap-3 items-start">
                    <CheckCircle2 className="w-5 h-5 text-orange-500 mt-0.5" />
                    <div className="w-full">
                      <p className="font-medium">{selectedPickupStore.name}</p>
                      <p className="text-sm text-zinc-500">{selectedPickupStore.address}</p>
                      <div className="mt-3">
                        <Label htmlFor="pickupStore">Магазин для самовивозу *</Label>
                        <select id="pickupStore" className="w-full h-12 rounded-md border border-zinc-200 px-3 mt-2" value={formData.pickupStore} onChange={handleInputChange}>
                          {pickupStores.map((store) => <option key={store.value} value={store.value}>{store.name} — {store.address}</option>)}
                        </select>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </section>

            <section className="bg-white p-6 sm:p-8 rounded-2xl border border-zinc-200 shadow-sm">
              <h2 className="text-xl font-bold flex items-center gap-2 mb-6">
                <span className="w-8 h-8 rounded-full bg-zinc-100 flex items-center justify-center text-sm font-bold text-zinc-500">3</span>
                Оплата
              </h2>

              <RadioGroup value={paymentMethod} onValueChange={setPaymentMethod} className="space-y-3">
                {[
                  ['card', 'Оплата карткою онлайн', 'Visa, Mastercard', CreditCard],
                  ['apple_pay', 'Оплата Apple Pay', 'Через Apple Wallet', CreditCard],
                  ['google_pay', 'Оплата Google Pay', 'Через Google Wallet', CreditCard],
                  ['cash', 'Оплата при отриманні', cashDescription, Truck],
                  ['bank', 'Безготівковий розрахунок', 'Для ФОП та юросіб', ShieldCheck],
                ].map(([key, title, subtitle, Icon]) => (
                  <Label key={key} htmlFor={key} className={`flex items-center gap-3 p-4 rounded-xl border-2 cursor-pointer ${paymentMethod === key ? 'border-orange-500 bg-orange-50/30' : 'border-zinc-200'}`}>
                    <RadioGroupItem value={key} id={key} />
                    <Icon className={`w-5 h-5 ${paymentMethod === key ? 'text-orange-500' : 'text-zinc-400'}`} />
                    <div className="flex-1">
                      <span className="font-medium block">{title}</span>
                      <span className="text-xs text-zinc-500">{subtitle}</span>
                    </div>
                  </Label>
                ))}
              </RadioGroup>
            </section>

            <Button type="submit" disabled={isSubmitting} className="w-full h-14 text-lg rounded-xl bg-orange-500 hover:bg-orange-600 text-white">
              {isSubmitting ? 'Обробка...' : 'Підтвердити замовлення'}
            </Button>
          </div>

          <div className="w-full lg:w-[400px] shrink-0">
            <div className="bg-white p-6 rounded-2xl border border-zinc-200 shadow-sm sticky top-24">
              <h3 className="text-lg font-bold text-zinc-900 mb-4">Ваше замовлення</h3>
              {cartItems.length === 0 ? (
                <p className="text-sm text-zinc-500 mb-6">Кошик порожній</p>
              ) : (
                <div className="space-y-4 mb-6">
                  {cartItems.map((item) => (
                    <div key={item.id} className="flex gap-3">
                      <img src={item.image} alt={item.name} className="w-14 h-14 rounded-lg border border-zinc-200 object-contain bg-zinc-50 p-1" />
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-sm line-clamp-2">{item.name}</p>
                        <p className="text-xs text-zinc-500">x{item.quantity}</p>
                      </div>
                      <p className="text-sm font-medium">{formatUAH(Number(item.price))}</p>
                    </div>
                  ))}
                </div>
              )}
              <Separator className="my-4" />
              <div className="space-y-2 text-sm">
                <div className="flex justify-between"><span className="text-zinc-600">Сума товарів</span><b>{formatUAH(subtotal)}</b></div>
                <div className="flex justify-between"><span className="text-zinc-600">Доставка</span><b>{deliveryCost === 0 ? 'Безкоштовно' : formatUAH(deliveryCost)}</b></div>
              </div>
              <Separator className="my-4" />
              <div className="flex justify-between items-end mb-4">
                <span className="font-medium">До сплати</span>
                <span className="text-3xl font-bold">{formatUAH(total)}</span>
              </div>
              <div className="space-y-2 text-sm text-zinc-600">
                <div className="flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-green-600" />Офіційна гарантія</div>
                <div className="flex items-center gap-2"><Truck className="w-4 h-4 text-orange-500" />Відправка в день замовлення</div>
              </div>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
