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
import { FREE_NOVA_POSHTA_THRESHOLD, calculateCartSubtotal, calculateDiscountAmount, getDeliveryCost } from '@/lib/commerce';
import { formatUAH } from '@/lib/currency';
import { clearAppliedPromo, getAppliedPromo, subscribeToPromoUpdates } from '@/lib/promo';
import { createOrder, createPaymentSession, fetchPickupAvailability, validatePromoCode } from '@/lib/storeApi';
import { getPreferredPickupStore, setPreferredPickupStore } from '@/lib/pickup';
import { normalizeUaPhone } from '@/lib/utils';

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
const PENDING_PAYMENT_STORAGE_KEY = 'mobi_luks_pending_payment';
const CHECKOUT_IDEMPOTENCY_STORAGE_KEY = 'mobi_luks_checkout_idempotency';

function createCheckoutIdempotencyKey() {
  const randomPart = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `checkout:${randomPart}`;
}

function getOrCreateCheckoutIdempotencyKey() {
  if (typeof window === 'undefined') return createCheckoutIdempotencyKey();

  const existing = window.sessionStorage.getItem(CHECKOUT_IDEMPOTENCY_STORAGE_KEY);
  if (existing) return existing;

  const nextKey = createCheckoutIdempotencyKey();
  window.sessionStorage.setItem(CHECKOUT_IDEMPOTENCY_STORAGE_KEY, nextKey);
  return nextKey;
}

function clearCheckoutIdempotencyKey() {
  if (typeof window === 'undefined') return;
  window.sessionStorage.removeItem(CHECKOUT_IDEMPOTENCY_STORAGE_KEY);
}

const courierAddressDirectory = {
  'Городенка': ['вул. Богуна', 'вул. Шевченка', 'вул. Ринкова', 'вул. Винниченка', 'вул. Січових Стрільців'],
  'Івано-Франківськ': ['вул. Незалежності', 'вул. Галицька', 'вул. Мазепи', 'вул. Дністровська', 'вул. Коновальця'],
  'Коломия': ['просп. Михайла Грушевського', 'вул. Валова', 'вул. Театральна', 'вул. Січових Стрільців', 'вул. Бандери'],
  'Чернівці': ['вул. Головна', 'вул. Руська', 'вул. Героїв Майдану', 'вул. Кобилянської', 'просп. Незалежності'],
  'Тлумач': ['вул. Макуха', 'вул. Винниченка', 'вул. Грушевського', 'вул. Шевченка', 'вул. Петлюри'],
};

export default function Checkout() {
  const navigate = useNavigate();
  const { user, profile, signUp } = useAuth();
  const isAuthenticated = Boolean(user);
  const paymentApiBase = import.meta.env.VITE_PAYMENT_API_URL || 'http://localhost:8787';

  const [deliveryMethod, setDeliveryMethod] = useState(() => (getPreferredPickupStore() ? 'pickup' : 'novaposhta'));
  const [paymentMethod, setPaymentMethod] = useState('card');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [cartItems, setCartItems] = useState(() => getCartItems());
  const [promo, setPromo] = useState(null);

  const [cityQuery, setCityQuery] = useState('');
  const [cityOptions, setCityOptions] = useState([]);
  const [selectedCityRef, setSelectedCityRef] = useState('');
  const [warehouseOptions, setWarehouseOptions] = useState([]);
  const [selectedWarehouseRef, setSelectedWarehouseRef] = useState('');
  const [isCityLoading, setIsCityLoading] = useState(false);
  const [isWarehouseLoading, setIsWarehouseLoading] = useState(false);
  const [showCitySuggestions, setShowCitySuggestions] = useState(false);
  const [warehouseQuery, setWarehouseQuery] = useState('');
  const [showWarehouseSuggestions, setShowWarehouseSuggestions] = useState(false);
  const [courierCityQuery, setCourierCityQuery] = useState('');
  const [showCourierCitySuggestions, setShowCourierCitySuggestions] = useState(false);
  const [courierStreetQuery, setCourierStreetQuery] = useState('');
  const [showCourierStreetSuggestions, setShowCourierStreetSuggestions] = useState(false);

  const [formData, setFormData] = useState({
    firstName: '',
    lastName: '',
    phone: '+38',
    email: '',
    city: '',
    branch: '',
    pickupStore: '',
    street: '',
    house: '',
    apt: '',
    createAccount: false,
    password: '',
    confirmPassword: '',
  });

  useEffect(() => {
    setCartItems(getCartItems());
  }, []);

  // Самовивіз: реальні магазини та наявність усього кошика в кожному (ready = забрати сьогодні)
  const [pickup, setPickup] = useState({ stores: [], canFulfill: false, loaded: false });
  useEffect(() => {
    let ignore = false;
    fetchPickupAvailability(cartItems)
      .then((result) => {
        if (ignore) return;
        setPickup({ ...result, loaded: true });
        setFormData((prev) => {
          if (result.stores.some((store) => store.id === prev.pickupStore)) return prev;
          const preferred = result.stores.find((store) => store.id === getPreferredPickupStore());
          const fallback = preferred || result.stores.find((store) => store.ready) || result.stores[0];
          return { ...prev, pickupStore: fallback?.id || '' };
        });
      })
      .catch(() => {
        if (!ignore) setPickup({ stores: [], canFulfill: false, loaded: true });
      });
    return () => {
      ignore = true;
    };
  }, [cartItems]);

  useEffect(() => {
    let ignore = false;

    const syncPromo = async (nextCode) => {
      const normalizedCode = String(nextCode || '').trim();

      if (!normalizedCode) {
        if (!ignore) setPromo(null);
        return;
      }

      try {
        const validatedPromo = await validatePromoCode(normalizedCode);
        if (!ignore) setPromo(validatedPromo);
      } catch {
        clearAppliedPromo();
        if (!ignore) setPromo(null);
      }
    };

    syncPromo(getAppliedPromo()?.code || '');

    const unsubscribe = subscribeToPromoUpdates((nextPromo) => {
      syncPromo(nextPromo?.code || '');
    });

    return () => {
      ignore = true;
      unsubscribe();
    };
  }, []);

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
    setWarehouseQuery('');
    setSelectedCityRef('');
    setSelectedWarehouseRef('');
    setShowCitySuggestions(false);
    setShowWarehouseSuggestions(false);
    setFormData((prev) => ({ ...prev, city: '', branch: '' }));
  }, [deliveryMethod]);

  useEffect(() => {
    if (deliveryMethod !== 'courier') {
      setCourierCityQuery('');
      setCourierStreetQuery('');
      setShowCourierCitySuggestions(false);
      setShowCourierStreetSuggestions(false);
      return;
    }

    setCourierCityQuery(formData.city || '');
    setCourierStreetQuery(formData.street || '');
  }, [deliveryMethod, formData.city, formData.street]);

  const subtotal = useMemo(() => calculateCartSubtotal(cartItems), [cartItems]);
  const discountPercent = promo?.discountPercent || 0;
  const discountAmount = useMemo(() => calculateDiscountAmount(subtotal, discountPercent), [subtotal, discountPercent]);
  const deliveryCost = useMemo(() => getDeliveryCost(deliveryMethod, subtotal), [deliveryMethod, subtotal]);
  const total = useMemo(() => subtotal - discountAmount + deliveryCost, [subtotal, discountAmount, deliveryCost]);
  const courierCityOptions = useMemo(() => Object.keys(courierAddressDirectory), []);
  const filteredWarehouseOptions = useMemo(() => {
    const normalizedQuery = warehouseQuery.trim().toLowerCase();
    if (!normalizedQuery) return warehouseOptions.slice(0, 12);

    return warehouseOptions
      .filter((warehouse) => String(warehouse.name || '').toLowerCase().includes(normalizedQuery))
      .slice(0, 12);
  }, [warehouseOptions, warehouseQuery]);
  const filteredCourierCities = useMemo(() => {
    const normalizedQuery = courierCityQuery.trim().toLowerCase();
    if (!normalizedQuery) return courierCityOptions;

    return courierCityOptions.filter((city) => city.toLowerCase().includes(normalizedQuery));
  }, [courierCityOptions, courierCityQuery]);
  const selectedCourierCity = useMemo(
    () => courierCityOptions.find((city) => city.toLowerCase() === courierCityQuery.trim().toLowerCase()) || '',
    [courierCityOptions, courierCityQuery],
  );
  const courierStreetOptions = useMemo(
    () => (selectedCourierCity ? (courierAddressDirectory[selectedCourierCity] || []) : []),
    [selectedCourierCity],
  );
  const filteredCourierStreets = useMemo(() => {
    const normalizedQuery = courierStreetQuery.trim().toLowerCase();
    if (!normalizedQuery) return courierStreetOptions;

    return courierStreetOptions.filter((street) => street.toLowerCase().includes(normalizedQuery));
  }, [courierStreetOptions, courierStreetQuery]);

  const savePendingPayment = (order) => {
    if (typeof window === 'undefined') return;

    window.sessionStorage.setItem(PENDING_PAYMENT_STORAGE_KEY, JSON.stringify({
      orderId: order.orderNumber,
      paymentMethod: paymentLabelMap[paymentMethod],
      deliveryMethod: deliveryLabelMap[deliveryMethod],
      date: order.createdAt || new Date().toISOString(),
    }));
  };
  const cashDescription = deliveryMethod === 'novaposhta' ? 'Комісія Нової Пошти 2% + 20 грн' : 'Без додаткової комісії';
  const selectedPickupStore = pickup.stores.find((store) => store.id === formData.pickupStore) || null;
  const novaPoshtaPriceLabel = deliveryCost === 0 && deliveryMethod === 'novaposhta'
    ? '1-3 дні • безкоштовно'
    : `1-3 дні • ${formatUAH(getDeliveryCost('novaposhta', 0))}`;

  const handleInputChange = (event) => {
    const { id, value } = event.target;
    setFormData((prev) => ({ ...prev, [id]: id === 'phone' ? normalizeUaPhone(value) : value }));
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
      setWarehouseQuery('');
      setShowWarehouseSuggestions(false);
      setSelectedWarehouseRef('');
      setFormData((prev) => ({ ...prev, branch: '' }));

      if (warehouses.length === 0) {
        toast.error('Для цього міста поки не знайдено відділення. Спробуйте інше місто.');
      }
    } catch (error) {
      
      
      toast.error(error?.message || 'Не вдалося завантажити відділення');
    } finally {
      setIsWarehouseLoading(false);
    }
  };

  const searchCitiesOneLine = async (queryInput, { silent = false } = {}) => {
    const query = String(queryInput ?? cityQuery).trim();
    if (query.length < 2) {
      if (!silent) {
        toast.error('Введіть мінімум 2 символи для пошуку міста');
      }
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
        setWarehouseQuery('');
        setFormData((prev) => ({ ...prev, city: '', branch: '' }));
        if (!silent) {
          toast.error('Міста не знайдено');
        }
      }
    } catch (error) {
      if (!silent) {
        toast.error(error?.message || 'Не вдалося завантажити міста');
      }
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
    setWarehouseQuery('');
    setFormData((prev) => ({ ...prev, city: city.name || '', branch: '' }));
    loadWarehouses(city.ref);
  };

  useEffect(() => {
    if (deliveryMethod !== 'novaposhta') return undefined;

    const query = cityQuery.trim();
    if (query.length < 2 || (selectedCityRef && query === formData.city.trim())) {
      return undefined;
    }

    const timer = window.setTimeout(() => {
      searchCitiesOneLine(query, { silent: true });
    }, 300);

    return () => window.clearTimeout(timer);
  }, [cityQuery, deliveryMethod, formData.city, selectedCityRef]);

  const handleNovaCityInputChange = (event) => {
    const nextValue = event.target.value;
    setCityQuery(nextValue);
    setShowCitySuggestions(true);

    if (selectedCityRef && nextValue.trim() !== formData.city.trim()) {
      setSelectedCityRef('');
      setSelectedWarehouseRef('');
      setWarehouseOptions([]);
      setWarehouseQuery('');
      setFormData((prev) => ({ ...prev, city: nextValue, branch: '' }));
      return;
    }

    setFormData((prev) => ({ ...prev, city: nextValue }));
  };

  const handleWarehouseQueryChange = (event) => {
    const nextValue = event.target.value;
    setWarehouseQuery(nextValue);
    setShowWarehouseSuggestions(true);
    setSelectedWarehouseRef('');
    setFormData((prev) => ({ ...prev, branch: nextValue }));
  };

  const handleSelectWarehouse = (warehouse) => {
    if (!warehouse?.ref) return;
    setSelectedWarehouseRef(warehouse.ref);
    setWarehouseQuery(warehouse.name || '');
    setShowWarehouseSuggestions(false);
    setFormData((prev) => ({ ...prev, branch: warehouse.name || '' }));
  };

  const handleCourierCityInputChange = (event) => {
    const nextValue = event.target.value;
    setCourierCityQuery(nextValue);
    setShowCourierCitySuggestions(true);
    setCourierStreetQuery('');
    setShowCourierStreetSuggestions(false);
    setFormData((prev) => ({ ...prev, city: nextValue, street: '' }));
  };

  const handleSelectCourierCity = (city) => {
    setCourierCityQuery(city);
    setShowCourierCitySuggestions(false);
    setCourierStreetQuery('');
    setShowCourierStreetSuggestions(true);
    setFormData((prev) => ({ ...prev, city, street: '' }));
  };

  const handleCourierStreetInputChange = (event) => {
    const nextValue = event.target.value;
    setCourierStreetQuery(nextValue);
    setShowCourierStreetSuggestions(true);
    setFormData((prev) => ({ ...prev, street: nextValue }));
  };

  const handleSelectCourierStreet = (street) => {
    setCourierStreetQuery(street);
    setShowCourierStreetSuggestions(false);
    setFormData((prev) => ({ ...prev, street }));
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

    if (deliveryMethod === 'novaposhta' && (!selectedCityRef || !selectedWarehouseRef)) {
      return 'Оберіть місто та відділення Нової Пошти';
    }

    if (deliveryMethod === 'pickup') {
      if (!selectedPickupStore) return 'Оберіть магазин для самовивозу';
      if (!pickup.canFulfill) return 'Не всі товари з кошика зараз є в магазинах. Змініть кількість або оберіть доставку';
    }

    if (deliveryMethod === 'courier' && (!formData.city.trim() || !formData.street.trim() || !formData.house.trim())) {
      return "Заповніть адресу для кур'єра";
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
      const idempotencyKey = getOrCreateCheckoutIdempotencyKey();
      const checkoutPayload = {
        idempotencyKey,
        userId: createdUserId || user?.id || null,
        customerName: `${formData.firstName} ${formData.lastName}`.trim(),
        customerEmail: formData.email,
        customerPhone: formData.phone,
        paymentMethod: paymentLabelMap[paymentMethod],
        paymentMethodKey: paymentMethod,
        deliveryMethod: deliveryLabelMap[deliveryMethod],
        deliveryMethodKey: deliveryMethod,
        shipping: {
          city: deliveryMethod === 'pickup' ? selectedPickupStore?.name || '' : formData.city,
          branch: deliveryMethod === 'pickup' ? selectedPickupStore?.address || '' : formData.branch,
          cityRef: deliveryMethod === 'novaposhta' ? selectedCityRef : null,
          warehouseRef: deliveryMethod === 'novaposhta' ? selectedWarehouseRef : null,
          street: deliveryMethod === 'courier' ? formData.street : '',
          house: deliveryMethod === 'courier' ? formData.house : '',
          apt: deliveryMethod === 'courier' ? formData.apt : '',
        },
        items: cartItems,
        promoCode: promo?.code || '',
      };

      if (onlinePaymentMethods.has(paymentMethod)) {
        const paymentSession = await createPaymentSession({
          ...checkoutPayload,
          successUrl: `${window.location.origin}/order-success?source=liqpay`,
        });

        if (!paymentSession?.checkoutUrl || !paymentSession?.data || !paymentSession?.signature || !paymentSession?.orderNumber) {
          throw new Error('Не вдалося створити платіжну сесію');
        }

        savePendingPayment({
          orderNumber: paymentSession.orderNumber,
          createdAt: new Date().toISOString(),
        });

        toast.success('Перехід до оплати...');

        const form = document.createElement('form');
        form.method = 'POST';
        form.action = paymentSession.checkoutUrl;
        form.style.display = 'none';

        const dataInput = document.createElement('input');
        dataInput.type = 'hidden';
        dataInput.name = 'data';
        dataInput.value = paymentSession.data;

        const signatureInput = document.createElement('input');
        signatureInput.type = 'hidden';
        signatureInput.name = 'signature';
        signatureInput.value = paymentSession.signature;

        form.append(dataInput, signatureInput);
        document.body.appendChild(form);
        form.submit();
        return;
      }

      const order = await createOrder({
        ...checkoutPayload,
        subtotal,
      });

      clearCart();
        setPreferredPickupStore('');
      clearAppliedPromo();
      clearCheckoutIdempotencyKey();

      navigate('/order-success', {
        state: {
          orderId: order.orderNumber,
          paymentMethod: paymentLabelMap[paymentMethod],
          deliveryMethod: deliveryLabelMap[deliveryMethod],
          date: order.createdAt,
        },
      });
    } catch (error) {
      if (typeof window !== 'undefined') {
        window.sessionStorage.removeItem(PENDING_PAYMENT_STORAGE_KEY);
      }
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
          <span className="text-xl font-bold tracking-tight hidden sm:block">Мобі-Люкс</span>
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

              {!isAuthenticated ? (
                <div className="mt-4 space-y-4">
                  <div className="flex items-center gap-2">
                    <Checkbox id="createAccount" checked={formData.createAccount} onCheckedChange={(checked) => setFormData((prev) => ({ ...prev, createAccount: Boolean(checked) }))} />
                    <Label htmlFor="createAccount">Створити акаунт для наступних покупок</Label>
                  </div>
                  {formData.createAccount ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-2"><Label htmlFor="password">Пароль *</Label><Input id="password" type="password" className="h-12" value={formData.password} onChange={handleInputChange} /></div>
                      <div className="space-y-2"><Label htmlFor="confirmPassword">Підтвердіть пароль *</Label><Input id="confirmPassword" type="password" className="h-12" value={formData.confirmPassword} onChange={handleInputChange} /></div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </section>

            <section className="bg-white p-6 sm:p-8 rounded-2xl border border-zinc-200 shadow-sm space-y-6">
              <h2 className="text-xl font-bold flex items-center gap-2">
                <span className="w-8 h-8 rounded-full bg-zinc-100 flex items-center justify-center text-sm font-bold text-zinc-500">2</span>
                Доставка
              </h2>

              <RadioGroup value={deliveryMethod} onValueChange={setDeliveryMethod} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Label htmlFor="novaposhta" className={`flex flex-col items-center p-4 rounded-xl border-2 cursor-pointer ${deliveryMethod === 'novaposhta' ? 'border-orange-500 bg-orange-50' : 'border-zinc-200'}`}><RadioGroupItem value="novaposhta" id="novaposhta" className="sr-only" /><Truck className="w-5 h-5 mb-2 text-orange-500" /><span>Нова Пошта</span><span className="text-xs text-zinc-500">{novaPoshtaPriceLabel}</span></Label>
                <Label htmlFor="courier" className={`flex flex-col items-center p-4 rounded-xl border-2 cursor-pointer ${deliveryMethod === 'courier' ? 'border-orange-500 bg-orange-50' : 'border-zinc-200'}`}><RadioGroupItem value="courier" id="courier" className="sr-only" /><MapPin className="w-5 h-5 mb-2 text-orange-500" /><span>Кур'єр</span><span className="text-xs text-zinc-500">Сьогодні • {formatUAH(getDeliveryCost('courier', subtotal))}</span></Label>
                <Label htmlFor="pickup" className={`flex flex-col items-center p-4 rounded-xl border-2 cursor-pointer ${deliveryMethod === 'pickup' ? 'border-orange-500 bg-orange-50' : 'border-zinc-200'}`}><RadioGroupItem value="pickup" id="pickup" className="sr-only" /><Store className="w-5 h-5 mb-2 text-orange-500" /><span>Самовивіз</span><span className="text-xs text-zinc-500">Безкоштовно</span></Label>
              </RadioGroup>

              {deliveryMethod === 'novaposhta' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2 flex gap-2">
                    <Input
                      value={cityQuery}
                      onChange={handleNovaCityInputChange}
                      onFocus={() => {
                        if (cityOptions.length > 0) setShowCitySuggestions(true);
                      }}
                      onBlur={() => {
                        window.setTimeout(() => setShowCitySuggestions(false), 150);
                      }}
                      placeholder="Пошук міста Нової Пошти"
                      className="h-12"
                    />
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
                              onMouseDown={(event) => event.preventDefault()}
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
                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="branch-search">Відділення *</Label>
                    <Input
                      id="branch-search"
                      disabled={!selectedCityRef || isWarehouseLoading}
                      value={warehouseQuery}
                      onChange={handleWarehouseQueryChange}
                      onFocus={() => {
                        if (selectedCityRef && warehouseOptions.length > 0) setShowWarehouseSuggestions(true);
                      }}
                      onBlur={() => {
                        window.setTimeout(() => setShowWarehouseSuggestions(false), 150);
                      }}
                      placeholder={!selectedCityRef ? 'Спочатку оберіть місто' : 'Пошук відділення'}
                      className="h-12 disabled:bg-zinc-100 disabled:text-zinc-400"
                    />
                    {isWarehouseLoading ? <p className="text-xs text-zinc-500">Завантажуємо відділення...</p> : null}
                    {!isWarehouseLoading && showWarehouseSuggestions && filteredWarehouseOptions.length > 0 ? (
                      <div className="border border-zinc-200 rounded-md overflow-hidden bg-white">
                        <div className="max-h-56 overflow-auto">
                          {filteredWarehouseOptions.map((warehouse) => (
                            <button
                              key={warehouse.ref}
                              type="button"
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={() => handleSelectWarehouse(warehouse)}
                              className="w-full text-left px-3 py-2 text-sm hover:bg-zinc-50 border-b border-zinc-100 last:border-b-0"
                            >
                              {warehouse.name}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                  <p className="sm:col-span-2 text-xs text-zinc-500">
                    Нова Пошта безкоштовна при замовленні від {formatUAH(FREE_NOVA_POSHTA_THRESHOLD)}.
                  </p>
                </div>
              ) : null}

              {deliveryMethod === 'courier' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="courier-city">Місто *</Label>
                    <Input
                      id="courier-city"
                      className="h-12"
                      value={courierCityQuery}
                      onChange={handleCourierCityInputChange}
                      onFocus={() => setShowCourierCitySuggestions(true)}
                      onBlur={() => {
                        window.setTimeout(() => setShowCourierCitySuggestions(false), 150);
                      }}
                      placeholder="Оберіть місто для курʼєрської доставки"
                    />
                    {showCourierCitySuggestions && filteredCourierCities.length > 0 ? (
                      <div className="border border-zinc-200 rounded-md overflow-hidden bg-white">
                        <div className="max-h-56 overflow-auto">
                          {filteredCourierCities.map((city) => (
                            <button
                              key={city}
                              type="button"
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={() => handleSelectCourierCity(city)}
                              className="w-full text-left px-3 py-2 text-sm hover:bg-zinc-50 border-b border-zinc-100 last:border-b-0"
                            >
                              {city}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="courier-street">Вулиця *</Label>
                    <Input
                      id="courier-street"
                      className="h-12"
                      value={courierStreetQuery}
                      onChange={handleCourierStreetInputChange}
                      onFocus={() => {
                        if (courierStreetOptions.length > 0) setShowCourierStreetSuggestions(true);
                      }}
                      onBlur={() => {
                        window.setTimeout(() => setShowCourierStreetSuggestions(false), 150);
                      }}
                      placeholder={selectedCourierCity ? 'Оберіть або введіть вулицю' : 'Спочатку оберіть місто'}
                    />
                    {showCourierStreetSuggestions && filteredCourierStreets.length > 0 ? (
                      <div className="border border-zinc-200 rounded-md overflow-hidden bg-white">
                        <div className="max-h-56 overflow-auto">
                          {filteredCourierStreets.map((street) => (
                            <button
                              key={street}
                              type="button"
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={() => handleSelectCourierStreet(street)}
                              className="w-full text-left px-3 py-2 text-sm hover:bg-zinc-50 border-b border-zinc-100 last:border-b-0"
                            >
                              {street}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                  <div className="space-y-2"><Label htmlFor="house">Будинок *</Label><Input id="house" className="h-12" value={formData.house} onChange={handleInputChange} /></div>
                  <div className="space-y-2"><Label htmlFor="apt">Квартира</Label><Input id="apt" className="h-12" value={formData.apt} onChange={handleInputChange} /></div>
                </div>
              ) : null}

              {deliveryMethod === 'pickup' ? (
                <div className="p-4 bg-zinc-50 rounded-xl border border-zinc-200">
                  <div className="flex gap-3 items-start">
                    <CheckCircle2 className="w-5 h-5 text-orange-500 mt-0.5" />
                    <div className="w-full">
                      <Label htmlFor="pickupStore">Магазин для самовивозу *</Label>
                      <select id="pickupStore" className="w-full h-12 rounded-md border border-zinc-200 px-3 mt-2" value={formData.pickupStore} onChange={handleInputChange} disabled={!pickup.stores.length}>
                        {pickup.stores.map((store) => (
                          <option key={store.id} value={store.id}>
                            {store.name}, {store.address} — {store.ready ? 'забрати сьогодні' : pickup.canFulfill ? 'привеземо за 1–3 дні' : 'немає всіх товарів'}
                          </option>
                        ))}
                      </select>
                      {selectedPickupStore ? (
                        <p className={`mt-3 text-sm ${selectedPickupStore.ready ? 'text-green-700' : pickup.canFulfill ? 'text-amber-700' : 'text-red-600'}`}>
                          {selectedPickupStore.ready
                            ? 'Усі товари є в цьому магазині: можна забрати сьогодні.'
                            : pickup.canFulfill
                              ? 'У цьому магазині є не все: товари привеземо з іншого магазину, це займе 1–3 дні.'
                              : 'Не всі товари з кошика зараз є в наявності в магазинах.'}
                        </p>
                      ) : pickup.loaded ? (
                        <p className="mt-3 text-sm text-zinc-500">Додайте товар у кошик, щоб побачити наявність у магазинах.</p>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : null}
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
                {discountAmount > 0 ? (
                  <div className="flex justify-between text-green-600"><span>Промокод {promo?.code ? `(${promo.code})` : ''}</span><b>-{formatUAH(discountAmount)}</b></div>
                ) : null}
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
