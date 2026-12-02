import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'motion/react';
import {
  Trash2,
  Plus,
  Minus,
  ShieldCheck,
  Truck,
  CreditCard,
  Tag,
  ArrowRight,
  ShoppingCart,
  CheckCircle2,
  XCircle,
  Loader2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { toast } from 'sonner';
import { getCartItems, removeFromCart, subscribeToCartUpdates, updateCartItemQuantity } from '@/lib/cart';
import { FREE_NOVA_POSHTA_THRESHOLD, calculateCartSubtotal, calculateDiscountAmount } from '@/lib/commerce';
import { formatUAH } from '@/lib/currency';
import { clearAppliedPromo, getAppliedPromo, setAppliedPromo, subscribeToPromoUpdates } from '@/lib/promo';
import { isAccessoriesCategory, resolveCategoryAlias } from '@/lib/category';
import { fetchProductCategories, fetchProductsPage, validatePromoCode } from '@/lib/storeApi';

function getProductPath(product) {
  return `/product/${encodeURIComponent(product?.slug || product?.productId || product?.id)}`;
}

function resolveItemLimit(item) {
  const stockQuantity = Number(item?.stockQuantity ?? item?.stock);
  return Number.isFinite(stockQuantity) && stockQuantity > 0 ? Math.max(1, Math.floor(stockQuantity)) : 10;
}

export default function Cart() {
  const location = useLocation();
  const navigate = useNavigate();
  const initialPromo = getAppliedPromo();
  const [cartItems, setCartItems] = useState(() => getCartItems());
  const [promoCode, setPromoCode] = useState(initialPromo?.code || '');
  const [promoStatus, setPromoStatus] = useState(initialPromo?.code ? 'success' : 'idle');
  const [appliedPromo, setAppliedPromoState] = useState(null);
  const [isApplyingPromo, setIsApplyingPromo] = useState(false);
  const [recommendedProducts, setRecommendedProducts] = useState([]);

  useEffect(() => {
    setCartItems(getCartItems());
    return subscribeToCartUpdates((items) => {
      setCartItems(items);
    });
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('payment') !== 'cancelled') return;

    toast.error('Оплату не завершено. Замовлення не створено. Ваш кошик збережено, можете спробувати ще раз.');
    navigate('/cart', { replace: true });
  }, [location.search, navigate]);

  useEffect(() => {
    let ignore = false;

    const syncPromo = async (nextCode, nextStatus = 'success') => {
      const normalizedCode = String(nextCode || '').trim();

      if (!normalizedCode) {
        if (!ignore) {
          setAppliedPromoState(null);
          setPromoStatus('idle');
        }
        return;
      }

      try {
        const promo = await validatePromoCode(normalizedCode);
        if (!ignore) {
          setAppliedPromoState(promo);
          setPromoCode(promo.code);
          setPromoStatus(nextStatus);
        }
      } catch {
        clearAppliedPromo();
        if (!ignore) {
          setAppliedPromoState(null);
          setPromoStatus('error');
        }
      }
    };

    syncPromo(initialPromo?.code || '', initialPromo?.code ? 'success' : 'idle');

    const unsubscribe = subscribeToPromoUpdates((promo) => {
      const nextCode = promo?.code || '';
      setPromoCode(nextCode);
      syncPromo(nextCode, nextCode ? 'success' : 'idle');
    });

    return () => {
      ignore = true;
      unsubscribe();
    };
  }, [initialPromo?.code]);

  useEffect(() => {
    let ignore = false;

    async function loadRecommendations() {
      try {
        const categories = await fetchProductCategories().catch(() => []);
        const accessoriesCategory = resolveCategoryAlias(categories, 'accessories');
        const currentIds = new Set(cartItems.map((item) => Number(item.productId)));
        const [accessories, fallback] = await Promise.all([
          fetchProductsPage(
            accessoriesCategory ? { category: accessoriesCategory } : {},
            { page: 1, pageSize: accessoriesCategory ? 6 : 24, sort: 'popular' },
          ),
          fetchProductsPage({}, { page: 1, pageSize: 8, sort: 'popular' }),
        ]);

        const accessoryProducts = accessoriesCategory
          ? accessories.products
          : accessories.products.filter((product) => isAccessoriesCategory(product.category));

        const merged = [...accessoryProducts, ...fallback.products]
          .filter((product, index, all) => all.findIndex((candidate) => candidate.id === product.id) === index)
          .filter((product) => !currentIds.has(Number(product.id)))
          .slice(0, 3);

        if (!ignore) {
          setRecommendedProducts(merged);
        }
      } catch {
        if (!ignore) {
          setRecommendedProducts([]);
        }
      }
    }

    loadRecommendations();
    return () => {
      ignore = true;
    };
  }, [cartItems]);

  const subtotal = useMemo(() => calculateCartSubtotal(cartItems), [cartItems]);
  const discountPercent = appliedPromo?.discountPercent || 0;
  const discountAmount = useMemo(() => calculateDiscountAmount(subtotal, discountPercent), [subtotal, discountPercent]);
  const total = subtotal - discountAmount;
  const hasFreeNovaPoshtaDelivery = subtotal >= FREE_NOVA_POSHTA_THRESHOLD;
  const itemsCount = cartItems.reduce((acc, item) => acc + item.quantity, 0);

  const updateQuantity = (item, newQuantity) => {
    const maxQuantity = resolveItemLimit(item);
    if (newQuantity < 1 || newQuantity > maxQuantity) return;
    updateCartItemQuantity(item.id, newQuantity);
  };

  const handleApplyPromo = async () => {
    const normalizedCode = promoCode.trim();

    if (!normalizedCode) {
      clearAppliedPromo();
      setAppliedPromoState(null);
      setPromoStatus('idle');
      return;
    }

    setIsApplyingPromo(true);
    try {
      const promo = await validatePromoCode(normalizedCode);
      setAppliedPromo(promo);
      setAppliedPromoState(promo);
      setPromoCode(promo.code);
      setPromoStatus('success');
    } catch {
      clearAppliedPromo();
      setAppliedPromoState(null);
      setPromoStatus('error');
    } finally {
      setIsApplyingPromo(false);
    }
  };

  if (cartItems.length === 0) {
    return (
      <div className="min-h-screen bg-zinc-50 py-12">
        <div className="container mx-auto px-4">
          <div className="max-w-2xl mx-auto text-center bg-white rounded-3xl p-12 border border-zinc-200 shadow-sm mb-16">
            <div className="w-24 h-24 bg-zinc-100 rounded-full flex items-center justify-center mx-auto mb-6 text-zinc-400">
              <ShoppingCart className="w-12 h-12" />
            </div>
            <h1 className="text-3xl font-bold text-zinc-900 mb-4">Ваш кошик порожній</h1>
            <p className="text-zinc-500 mb-8 text-lg">
              Додайте товари з каталогу, а ми підкажемо ще кілька популярних позицій з реальної бази магазину.
            </p>
            <Link to="/shop">
              <Button size="lg" className="bg-blue-600 hover:bg-blue-700 text-white h-14 px-8 text-lg rounded-full">
                Перейти до покупок
              </Button>
            </Link>
          </div>

          {recommendedProducts.length ? (
            <div className="max-w-5xl mx-auto">
              <h2 className="text-2xl font-bold text-zinc-900 mb-6 text-center">Рекомендуємо для вас</h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
                {recommendedProducts.map((product) => (
                  <Link
                    to={getProductPath(product)}
                    key={product.id}
                    className="group bg-white rounded-2xl border border-zinc-200 overflow-hidden hover:shadow-lg transition-all"
                  >
                    <div className="aspect-square bg-zinc-50 p-6 flex items-center justify-center">
                      <img src={product.image} alt={product.name} className="product-image-contain mix-blend-multiply group-hover:scale-105 transition-transform duration-500" />
                    </div>
                    <div className="p-5">
                      <h3 className="font-semibold text-zinc-900 mb-2 line-clamp-1 group-hover:text-blue-600">{product.name}</h3>
                      <div className="font-bold text-lg">{formatUAH(product.price)}</div>
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-zinc-50 py-8 lg:py-12 pb-32 lg:pb-12">
      <div className="container mx-auto px-4">
        <h1 className="text-3xl lg:text-4xl font-bold text-zinc-900 mb-8">
          Кошик <span className="text-zinc-400 text-2xl font-medium">({cartItems.length})</span>
        </h1>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12">
          <div className="lg:col-span-8 space-y-4">
            <div className="bg-white rounded-2xl border border-zinc-200 shadow-sm overflow-hidden">
              <div className="hidden sm:grid grid-cols-12 gap-4 p-6 border-b border-zinc-100 text-sm font-medium text-zinc-500">
                <div className="col-span-6">Товар</div>
                <div className="col-span-2 text-center">Кількість</div>
                <div className="col-span-3 text-right">Сума</div>
                <div className="col-span-1" />
              </div>

              <ul className="divide-y divide-zinc-100">
                <AnimatePresence initial={false}>
                  {cartItems.map((item) => {
                    const maxQuantity = resolveItemLimit(item);

                    return (
                      <motion.li
                        key={item.id}
                        layout
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.3 }}
                        className="p-4 sm:p-6"
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
                          <div className="sm:col-span-6 flex gap-4">
                            <Link to={getProductPath(item)} className="w-20 h-20 sm:w-24 sm:h-24 shrink-0 bg-zinc-50 rounded-xl border border-zinc-100 flex items-center justify-center p-2">
                              <img src={item.image} alt={item.name} className="product-image-contain-sm mix-blend-multiply" />
                            </Link>
                            <div className="flex flex-col justify-center">
                              <Link to={getProductPath(item)} className="font-semibold text-zinc-900 hover:text-blue-600 transition-colors line-clamp-2 mb-1">
                                {item.name}
                              </Link>
                              <div className="text-sm text-zinc-500 flex flex-wrap gap-x-3 gap-y-1">
                                {item.color ? <span>Колір: {item.color}</span> : null}
                                {item.storage ? <span>Пам'ять: {item.storage}</span> : null}
                              </div>
                              <div className="sm:hidden font-bold text-zinc-900 mt-2">{formatUAH(item.price)}</div>
                              <div className="text-xs text-zinc-400 mt-1">Доступно до {maxQuantity} шт.</div>
                            </div>
                          </div>

                          <div className="sm:col-span-2 flex items-center justify-start sm:justify-center">
                            <div className="flex items-center border border-zinc-200 rounded-lg bg-white">
                              <button
                                onClick={() => updateQuantity(item, item.quantity - 1)}
                                className="w-8 h-8 flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-50 rounded-l-lg transition-colors disabled:opacity-50"
                                disabled={item.quantity <= 1}
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <input
                                type="number"
                                value={item.quantity}
                                onChange={(e) => updateQuantity(item, parseInt(e.target.value, 10) || 1)}
                                className="w-10 h-8 text-center text-sm font-medium text-zinc-900 border-x border-zinc-200 focus:outline-none focus:ring-1 focus:ring-blue-600 appearance-none m-0 p-0"
                                min="1"
                                max={maxQuantity}
                              />
                              <button
                                onClick={() => updateQuantity(item, item.quantity + 1)}
                                className="w-8 h-8 flex items-center justify-center text-zinc-500 hover:text-zinc-900 hover:bg-zinc-50 rounded-r-lg transition-colors disabled:opacity-50"
                                disabled={item.quantity >= maxQuantity}
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            </div>
                          </div>

                          <div className="hidden sm:block sm:col-span-3 text-right font-bold text-lg text-zinc-900">
                            {formatUAH(item.price * item.quantity)}
                          </div>

                          <div className="absolute top-4 right-4 sm:relative sm:top-auto sm:right-auto sm:col-span-1 flex justify-end">
                            <button
                              onClick={() => removeFromCart(item.id)}
                              className="text-zinc-400 hover:text-red-500 transition-colors p-2 rounded-lg hover:bg-red-50"
                              title="Видалити товар"
                            >
                              <Trash2 className="w-5 h-5" />
                            </button>
                          </div>
                        </div>
                      </motion.li>
                    );
                  })}
                </AnimatePresence>
              </ul>
            </div>

            {recommendedProducts.length ? (
              <div className="hidden lg:block mt-12">
                <h2 className="text-xl font-bold text-zinc-900 mb-6">З цим товаром купують</h2>
                <div className="grid grid-cols-3 gap-4">
                  {recommendedProducts.map((product) => (
                    <Link to={getProductPath(product)} key={product.id} className="group bg-white rounded-xl border border-zinc-200 overflow-hidden hover:shadow-md transition-all flex flex-col">
                      <div className="aspect-square bg-zinc-50 p-4 flex items-center justify-center">
                        <img src={product.image} alt={product.name} className="product-image-contain mix-blend-multiply group-hover:scale-105 transition-transform duration-500" />
                      </div>
                      <div className="p-4 flex flex-col flex-1">
                        <h3 className="font-medium text-sm text-zinc-900 mb-2 line-clamp-2 group-hover:text-blue-600">{product.name}</h3>
                        <div className="mt-auto flex items-center justify-between">
                          <span className="font-bold text-zinc-900">{formatUAH(product.price)}</span>
                          <div className="w-8 h-8 rounded-full bg-zinc-100 flex items-center justify-center group-hover:bg-blue-600 group-hover:text-white transition-colors">
                            <Plus className="w-4 h-4" />
                          </div>
                        </div>
                      </div>
                    </Link>
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          <div className="lg:col-span-4">
            <div className="sticky top-24 space-y-6">
              <div className="bg-white rounded-2xl border border-zinc-200 shadow-sm p-6">
                <h2 className="text-xl font-bold text-zinc-900 mb-6">Ваше замовлення</h2>

                <div className="space-y-4 text-sm">
                  <div className="flex justify-between text-zinc-600">
                    <span>Товари ({itemsCount})</span>
                    <span className="font-medium text-zinc-900">{formatUAH(subtotal)}</span>
                  </div>

                  {discountAmount > 0 ? (
                    <div className="flex justify-between text-green-600">
                      <span>Знижка {discountPercent ? `(-${discountPercent}%)` : ''}</span>
                      <span className="font-medium">-{formatUAH(discountAmount)}</span>
                    </div>
                  ) : null}

                  <div className="flex justify-between text-zinc-600">
                    <span>Доставка</span>
                    <span className="font-medium text-zinc-900 text-right">
                      {hasFreeNovaPoshtaDelivery
                        ? 'Нова Пошта — безкоштовно'
                        : `Нова Пошта — безкоштовно від ${formatUAH(FREE_NOVA_POSHTA_THRESHOLD)}`}
                    </span>
                  </div>
                </div>

                <Separator className="my-6" />

                <div className="flex justify-between items-end mb-8">
                  <span className="text-lg font-semibold text-zinc-900">До сплати</span>
                  <span className="text-3xl font-bold text-zinc-900">{formatUAH(total)}</span>
                </div>

                <Link to="/checkout" className="hidden lg:block">
                  <Button size="lg" className="w-full bg-blue-600 hover:bg-blue-700 text-white h-14 text-lg rounded-xl shadow-lg shadow-blue-600/20">
                    Оформити замовлення
                  </Button>
                </Link>
              </div>

              <div className="bg-white rounded-2xl border border-zinc-200 shadow-sm p-6">
                <div className="flex items-center gap-2 mb-4 text-zinc-900 font-medium">
                  <Tag className="w-4 h-4" /> Промокод
                </div>
                <div className="flex gap-2">
                  <Input
                    placeholder="Введіть промокод"
                    value={promoCode}
                    onChange={(e) => {
                      setPromoCode(e.target.value);
                      setPromoStatus('idle');
                    }}
                    className="h-12 bg-zinc-50 border-zinc-200 focus-visible:ring-blue-600"
                  />
                  <Button
                    onClick={handleApplyPromo}
                    variant="secondary"
                    className="h-12 px-6 bg-zinc-900 text-white hover:bg-zinc-800"
                    disabled={isApplyingPromo}
                  >
                    {isApplyingPromo ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Застосувати'}
                  </Button>
                </div>
                {promoStatus === 'success' && appliedPromo ? (
                  <p className="text-green-600 text-sm mt-2 flex items-center gap-1">
                    <CheckCircle2 className="w-4 h-4" />
                    Промокод {appliedPromo.code} перевірено на сервері, знижка {appliedPromo.discountPercent}%.
                  </p>
                ) : null}
                {promoStatus === 'error' ? (
                  <p className="text-red-500 text-sm mt-2 flex items-center gap-1">
                    <XCircle className="w-4 h-4" />
                    Недійсний або неактивний промокод.
                  </p>
                ) : null}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="flex items-center gap-3 p-4 bg-white rounded-xl border border-zinc-200">
                  <ShieldCheck className="w-6 h-6 text-blue-600 shrink-0" />
                  <span className="text-xs font-medium text-zinc-700 leading-tight">Офіційна гарантія</span>
                </div>
                <div className="flex items-center gap-3 p-4 bg-white rounded-xl border border-zinc-200">
                  <Truck className="w-6 h-6 text-blue-600 shrink-0" />
                  <span className="text-xs font-medium text-zinc-700 leading-tight">Швидка доставка</span>
                </div>
                <div className="col-span-2 flex items-center gap-3 p-4 bg-white rounded-xl border border-zinc-200">
                  <CreditCard className="w-6 h-6 text-blue-600 shrink-0" />
                  <span className="text-xs font-medium text-zinc-700 leading-tight">Безпечна оплата карткою або при отриманні</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {recommendedProducts.length ? (
          <div className="lg:hidden mt-12">
            <h2 className="text-xl font-bold text-zinc-900 mb-6">З цим товаром купують</h2>
            <div className="grid grid-cols-2 gap-4">
              {recommendedProducts.slice(0, 2).map((product) => (
                <Link to={getProductPath(product)} key={product.id} className="group bg-white rounded-xl border border-zinc-200 overflow-hidden hover:shadow-md transition-all flex flex-col">
                  <div className="aspect-square bg-zinc-50 p-4 flex items-center justify-center">
                    <img src={product.image} alt={product.name} className="product-image-contain mix-blend-multiply group-hover:scale-105 transition-transform duration-500" />
                  </div>
                  <div className="p-4 flex flex-col flex-1">
                    <h3 className="font-medium text-sm text-zinc-900 mb-2 line-clamp-2">{product.name}</h3>
                    <div className="mt-auto flex items-center justify-between">
                      <span className="font-bold text-zinc-900">{formatUAH(product.price)}</span>
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      <div className="lg:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-zinc-200 p-4 z-50 shadow-[0_-10px_40px_rgba(0,0,0,0.1)]">
        <div className="flex items-center justify-between mb-3">
          <span className="text-zinc-500 font-medium">До сплати:</span>
          <span className="text-2xl font-bold text-zinc-900">{formatUAH(total)}</span>
        </div>
        <Link to="/checkout" className="block w-full">
          <Button size="lg" className="w-full bg-blue-600 hover:bg-blue-700 text-white h-14 text-lg rounded-xl shadow-lg shadow-blue-600/20">
            Оформити замовлення <ArrowRight className="w-5 h-5 ml-2" />
          </Button>
        </Link>
      </div>
    </div>
  );
}
