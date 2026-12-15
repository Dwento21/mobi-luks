import { useEffect, useState } from 'react';
import { Loader2, ShieldCheck, PlugZap, SlidersHorizontal, Save, Plus, Pencil, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  createAdminPromotion,
  deleteAdminPromotion,
  fetchAdminPromotions,
  fetchAdminSettings,
  fetchProductCategories,
  fetchProductsPage,
  syncAdminBasOData,
  updateAdminHomePageSettings,
  updateAdminPromotion,
} from '@/lib/storeApi';

const UI_SETTINGS_KEY = 'mobi_luks_admin_ui_settings';

function getStoredUiSettings() {
  if (typeof window === 'undefined') {
    return { csvBatchSize: '100', compactTables: false };
  }

  try {
    const parsed = JSON.parse(window.localStorage.getItem(UI_SETTINGS_KEY) || '{}');
    return {
      csvBatchSize: String(parsed?.csvBatchSize || '100'),
      compactTables: Boolean(parsed?.compactTables),
    };
  } catch {
    return { csvBatchSize: '100', compactTables: false };
  }
}

function uniqueCategoryList(categories) {
  const seen = new Set();
  const result = [];

  categories
    .map((category) => String(category || '').trim())
    .filter(Boolean)
    .forEach((category) => {
      const key = category.toLocaleLowerCase('uk');
      if (seen.has(key)) return;
      seen.add(key);
      result.push(category);
    });

  return result.sort((a, b) => a.localeCompare(b, 'uk'));
}

async function fetchCategoriesWithFallback() {
  const directCategories = await fetchProductCategories().catch(() => []);
  if (directCategories.length) {
    return uniqueCategoryList(directCategories);
  }

  const firstPage = await fetchProductsPage({}, { page: 1, pageSize: 48, sort: 'new' }).catch(() => null);
  if (!firstPage) {
    return [];
  }

  const products = [...(firstPage.products || [])];
  const totalPages = Number(firstPage.totalPages || 1);

  for (let page = 2; page <= totalPages; page += 1) {
    const nextPage = await fetchProductsPage({}, { page, pageSize: 48, sort: 'new' }).catch(() => null);
    products.push(...(nextPage?.products || []));
  }

  return uniqueCategoryList(products.map((product) => product.category));
}

export default function AdminSettings() {
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [settings, setSettings] = useState(null);
  const [uiSettings, setUiSettings] = useState(() => getStoredUiSettings());
  const [productCategories, setProductCategories] = useState([]);
  const [homeAccessoryCategories, setHomeAccessoryCategories] = useState(['', '', '']);
  const [isSavingHomePage, setIsSavingHomePage] = useState(false);
  const [promotions, setPromotions] = useState([]);
  const [promotionForm, setPromotionForm] = useState({ code: '', discountPercent: '10', isActive: true });
  const [editingPromotionId, setEditingPromotionId] = useState(null);
  const [isSavingPromotion, setIsSavingPromotion] = useState(false);
  const [deletingPromotionId, setDeletingPromotionId] = useState(null);
  const [basSyncScope, setBasSyncScope] = useState('all');
  const [isSyncingBas, setIsSyncingBas] = useState(false);
  const [basSyncSummary, setBasSyncSummary] = useState(null);

  useEffect(() => {
    let ignore = false;

    async function load() {
      setIsLoading(true);
      setError('');
      try {
        const [payload, categories, promotionsPayload] = await Promise.all([
          fetchAdminSettings(),
          fetchCategoriesWithFallback(),
          fetchAdminPromotions(),
        ]);
        if (!ignore) {
          const savedCategories = Array.isArray(payload?.homePage?.homeAccessoryCategories)
            ? payload.homePage.homeAccessoryCategories
            : [];

          setSettings(payload);
          setProductCategories(categories);
          setPromotions(promotionsPayload);
          setHomeAccessoryCategories([0, 1, 2].map((index) => savedCategories[index] || ''));
        }
      } catch (nextError) {
        if (!ignore) setError(nextError?.message || 'Не вдалося завантажити налаштування');
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    load();
    return () => {
      ignore = true;
    };
  }, []);

  const updateHomeAccessoryCategory = (index, value) => {
    setHomeAccessoryCategories((prev) => prev.map((category, categoryIndex) => (categoryIndex === index ? value : category)));
  };

  const saveHomePageSettings = async () => {
    const selectedCategories = homeAccessoryCategories
      .map((category) => String(category || '').trim())
      .filter(Boolean);

    setIsSavingHomePage(true);
    try {
      const payload = await updateAdminHomePageSettings({ homeAccessoryCategories: selectedCategories });
      const savedCategories = Array.isArray(payload?.homePage?.homeAccessoryCategories)
        ? payload.homePage.homeAccessoryCategories
        : selectedCategories;

      setHomeAccessoryCategories([0, 1, 2].map((index) => savedCategories[index] || ''));
      setSettings((prev) => ({
        ...prev,
        homePage: {
          ...(prev?.homePage || {}),
          homeAccessoryCategories: savedCategories,
        },
      }));
      toast.success('Блок головної сторінки збережено');
    } catch (saveError) {
      toast.error(saveError?.message || 'Не вдалося зберегти блок головної сторінки');
    } finally {
      setIsSavingHomePage(false);
    }
  };

  const resetPromotionForm = () => {
    setPromotionForm({ code: '', discountPercent: '10', isActive: true });
    setEditingPromotionId(null);
  };

  const syncPromotionSettingsSummary = (nextPromotions) => {
    setSettings((prev) => ({
      ...prev,
      integrations: {
        ...(prev?.integrations || {}),
        promoConfigured: nextPromotions.some((promotion) => promotion.isActive),
      },
      commerce: {
        ...(prev?.commerce || {}),
        promoCodesCount: nextPromotions.length,
        promoActiveCount: nextPromotions.filter((promotion) => promotion.isActive).length,
      },
    }));
  };

  const savePromotion = async () => {
    const code = promotionForm.code.trim().toUpperCase();
    const discountPercent = Number(promotionForm.discountPercent);

    if (!code) {
      toast.error('Вкажіть код промокоду');
      return;
    }

    if (!Number.isFinite(discountPercent) || discountPercent <= 0 || discountPercent > 100) {
      toast.error('Знижка має бути від 1 до 100%');
      return;
    }

    setIsSavingPromotion(true);
    try {
      const nextPromotions = editingPromotionId
        ? await updateAdminPromotion(editingPromotionId, {
            code,
            discountPercent,
            isActive: promotionForm.isActive,
          })
        : await createAdminPromotion({
            code,
            discountPercent,
            isActive: promotionForm.isActive,
          });

      setPromotions(nextPromotions);
      syncPromotionSettingsSummary(nextPromotions);
      resetPromotionForm();
      toast.success(editingPromotionId ? 'Промокод оновлено' : 'Промокод додано');
    } catch (saveError) {
      toast.error(saveError?.message || 'Не вдалося зберегти промокод');
    } finally {
      setIsSavingPromotion(false);
    }
  };

  const editPromotion = (promotion) => {
    setEditingPromotionId(promotion.id);
    setPromotionForm({
      code: promotion.code || '',
      discountPercent: String(promotion.discountPercent || ''),
      isActive: promotion.isActive !== false,
    });
  };

  const removePromotion = async (promotion) => {
    setDeletingPromotionId(promotion.id);
    try {
      const nextPromotions = await deleteAdminPromotion(promotion.id);
      setPromotions(nextPromotions);
      syncPromotionSettingsSummary(nextPromotions);
      if (editingPromotionId === promotion.id) resetPromotionForm();
      toast.success('Промокод видалено');
    } catch (deleteError) {
      toast.error(deleteError?.message || 'Не вдалося видалити промокод');
    } finally {
      setDeletingPromotionId(null);
    }
  };

  const togglePromotion = async (promotion) => {
    try {
      const nextPromotions = await updateAdminPromotion(promotion.id, {
        code: promotion.code,
        discountPercent: promotion.discountPercent,
        isActive: promotion.isActive === false,
      });
      setPromotions(nextPromotions);
      syncPromotionSettingsSummary(nextPromotions);
      toast.success(promotion.isActive === false ? 'Промокод увімкнено' : 'Промокод вимкнено');
    } catch (toggleError) {
      toast.error(toggleError?.message || 'Не вдалося змінити статус промокоду');
    }
  };

  const runBasSync = async () => {
    setIsSyncingBas(true);
    try {
      const payload = await syncAdminBasOData(basSyncScope);
      const result = payload?.result || {};
      const stores = result?.stores?.linked ?? (basSyncScope === 'stores' ? result?.linked : 0) ?? 0;
      const prices = result?.prices?.updated ?? (basSyncScope === 'prices' ? result?.updated : 0) ?? 0;
      const stock = result?.stock?.updated ?? (basSyncScope === 'stock' ? result?.updated : 0) ?? 0;

      setBasSyncSummary({
        stores,
        prices,
        stock,
        completedAt: new Date(),
      });

      setSettings((prev) => ({
        ...prev,
        integrations: {
          ...(prev?.integrations || {}),
          basODataConfigured: true,
        },
      }));
      toast.success(`BAS синхронізацію виконано. Магазини: ${stores}, ціни: ${prices}, залишки: ${stock}`);
    } catch (syncError) {
      toast.error(syncError?.message || 'Не вдалося виконати BAS синхронізацію');
    } finally {
      setIsSyncingBas(false);
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-[40vh] flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-orange-500" />
      </div>
    );
  }

  if (error || !settings) {
    return (
      <div className="bg-white rounded-2xl border border-red-200 p-8">
        <h1 className="text-2xl font-bold text-zinc-900 mb-2">Налаштування</h1>
        <p className="text-red-600">{error || 'Не вдалося завантажити налаштування'}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-zinc-900">Налаштування</h1>
        <p className="text-zinc-500">Стан інтеграцій, безпеки та локальні параметри адмін-панелі.</p>
      </div>

      <section className="rounded-2xl border border-orange-200 bg-gradient-to-br from-orange-50 to-white p-6 shadow-sm">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <div className="mb-2 flex items-center gap-2 text-lg font-semibold text-zinc-900">
              <PlugZap className="h-5 w-5 text-orange-500" />
              Синхронізація з BAS / 1C
            </div>
            <p className="text-sm text-zinc-600">
              Оновіть прив’язки магазинів, ціни та фактичні залишки товарів вручну. Не закривайте сторінку до завершення операції.
            </p>
            <div className="mt-3 flex flex-wrap gap-2 text-xs">
              <span className={`rounded-full px-2.5 py-1 ${settings.integrations.basODataConfigured ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                OData: {settings.integrations.basODataConfigured ? 'параметри задано' : 'не налаштовано'}
              </span>
              <span className={`rounded-full px-2.5 py-1 ${settings.integrations.basODataSyncEnabled ? 'bg-green-100 text-green-700' : 'bg-zinc-100 text-zinc-600'}`}>
                Автозапуск: {settings.integrations.basODataSyncEnabled ? 'увімкнено' : 'вимкнено'}
              </span>
            </div>
          </div>

          <div className="w-full space-y-2 lg:max-w-xl">
            <Label htmlFor="basSyncScope">Що синхронізувати</Label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <select
                id="basSyncScope"
                className="h-10 min-w-0 flex-1 rounded-md border border-zinc-200 bg-white px-3 text-sm"
                value={basSyncScope}
                onChange={(event) => setBasSyncScope(event.target.value)}
                disabled={isSyncingBas}
              >
                <option value="all">Магазини, ціни та залишки</option>
                <option value="stores">Тільки магазини</option>
                <option value="prices">Тільки ціни</option>
                <option value="stock">Тільки залишки</option>
              </select>
              <Button
                type="button"
                className="bg-orange-500 text-white hover:bg-orange-600"
                onClick={runBasSync}
                disabled={isSyncingBas || !settings.integrations.basODataConfigured}
              >
                {isSyncingBas ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <PlugZap className="mr-2 h-4 w-4" />}
                {isSyncingBas ? 'Синхронізація…' : 'Запустити синхронізацію залишків та цін'}
              </Button>
            </div>
          </div>
        </div>

        {basSyncSummary ? (
          <div className="mt-5 grid gap-3 rounded-xl border border-green-200 bg-green-50 p-4 text-sm sm:grid-cols-4">
            <div><span className="text-green-700">Магазини:</span> <strong>{basSyncSummary.stores}</strong></div>
            <div><span className="text-green-700">Ціни:</span> <strong>{basSyncSummary.prices}</strong></div>
            <div><span className="text-green-700">Залишки:</span> <strong>{basSyncSummary.stock}</strong></div>
            <div className="text-green-700">Завершено: {basSyncSummary.completedAt.toLocaleTimeString('uk-UA')}</div>
          </div>
        ) : null}
      </section>

      <section className="bg-white rounded-2xl border border-zinc-200 shadow-sm p-6">
        <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-zinc-900">Блок “Необхідні аксесуари”</h2>
            <p className="text-sm text-zinc-500">
              Виберіть 3 категорії, з яких головна сторінка братиме товари для цього блоку. Якщо залишити порожньо, сайт підбере аксесуари автоматично.
            </p>
          </div>
          <Button
            className="bg-orange-500 text-white hover:bg-orange-600"
            onClick={saveHomePageSettings}
            disabled={isSavingHomePage}
          >
            {isSavingHomePage ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Save className="w-4 h-4 mr-2" />}
            Зберегти блок
          </Button>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
          {[0, 1, 2].map((index) => (
            <div className="space-y-2" key={index}>
              <Label htmlFor={`homeAccessoryCategory${index}`}>Категорія {index + 1}</Label>
              <select
                id={`homeAccessoryCategory${index}`}
                className="w-full h-10 rounded-md border border-zinc-200 bg-white px-3 text-sm"
                value={homeAccessoryCategories[index] || ''}
                onChange={(event) => updateHomeAccessoryCategory(index, event.target.value)}
              >
                <option value="">Автоматично</option>
                {productCategories.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>

        {productCategories.length ? null : (
          <p className="mt-3 text-sm text-amber-600">Категорії ще не завантажені або немає активних товарів.</p>
        )}
      </section>

      <section className="bg-white rounded-2xl border border-zinc-200 shadow-sm p-6">
        <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-zinc-900">Промокоди</h2>
            <p className="text-sm text-zinc-500">
              Створюйте будь-яку кількість промокодів. Знижка перевіряється і рахується тільки на backend під час оформлення замовлення.
            </p>
          </div>
          <div className="rounded-full bg-orange-50 px-3 py-1 text-sm font-medium text-orange-700">
            Активних: {promotions.filter((promotion) => promotion.isActive).length}
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-3 lg:grid-cols-[1fr_180px_160px_auto]">
          <div className="space-y-2">
            <Label htmlFor="promotionCode">Код</Label>
            <Input
              id="promotionCode"
              placeholder="Наприклад SALE20"
              value={promotionForm.code}
              onChange={(event) => setPromotionForm((prev) => ({ ...prev, code: event.target.value.toUpperCase() }))}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="promotionDiscount">Знижка, %</Label>
            <Input
              id="promotionDiscount"
              type="number"
              min="1"
              max="100"
              value={promotionForm.discountPercent}
              onChange={(event) => setPromotionForm((prev) => ({ ...prev, discountPercent: event.target.value }))}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="promotionActive">Статус</Label>
            <select
              id="promotionActive"
              className="w-full h-10 rounded-md border border-zinc-200 bg-white px-3 text-sm"
              value={promotionForm.isActive ? 'active' : 'inactive'}
              onChange={(event) => setPromotionForm((prev) => ({ ...prev, isActive: event.target.value === 'active' }))}
            >
              <option value="active">Активний</option>
              <option value="inactive">Вимкнений</option>
            </select>
          </div>
          <div className="flex items-end gap-2">
            <Button className="bg-orange-500 text-white hover:bg-orange-600" onClick={savePromotion} disabled={isSavingPromotion}>
              {isSavingPromotion ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Plus className="w-4 h-4 mr-2" />}
              {editingPromotionId ? 'Зберегти' : 'Додати'}
            </Button>
            {editingPromotionId ? (
              <Button type="button" variant="outline" onClick={resetPromotionForm}>
                <X className="w-4 h-4 mr-2" />
                Скасувати
              </Button>
            ) : null}
          </div>
        </div>

        <div className="mt-5 overflow-hidden rounded-xl border border-zinc-200">
          {promotions.length === 0 ? (
            <div className="p-6 text-center text-sm text-zinc-500">Промокоди ще не додані.</div>
          ) : (
            <div className="divide-y divide-zinc-100">
              {promotions.map((promotion) => (
                <div key={promotion.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-zinc-900">{promotion.code}</span>
                      <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs text-zinc-700">
                        -{promotion.discountPercent}%
                      </span>
                      <span className={`rounded-full px-2 py-0.5 text-xs ${promotion.isActive ? 'bg-green-100 text-green-700' : 'bg-zinc-100 text-zinc-500'}`}>
                        {promotion.isActive ? 'Активний' : 'Вимкнений'}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-zinc-500">
                      LocalStorage може зберігати тільки код, але відсоток і фінальна сума рахуються сервером.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => togglePromotion(promotion)}>
                      {promotion.isActive ? 'Вимкнути' : 'Увімкнути'}
                    </Button>
                    <Button type="button" variant="outline" size="sm" onClick={() => editPromotion(promotion)}>
                      <Pencil className="w-4 h-4 mr-1" />
                      Редагувати
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700"
                      disabled={deletingPromotionId === promotion.id}
                      onClick={() => removePromotion(promotion)}
                    >
                      {deletingPromotionId === promotion.id ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Trash2 className="w-4 h-4 mr-1" />}
                      Видалити
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <section className="bg-white rounded-2xl border border-zinc-200 shadow-sm p-6 xl:col-span-1">
          <div className="flex items-center gap-2 text-zinc-900 font-semibold mb-4">
            <ShieldCheck className="w-5 h-5 text-green-600" />
            Безпека
          </div>
          <div className="space-y-3 text-sm">
            <div className="flex justify-between gap-4"><span className="text-zinc-500">Cookie-auth</span><span className="font-medium text-zinc-900">{settings.security.cookieAuth ? 'Увімкнено' : 'Вимкнено'}</span></div>
            <div className="flex justify-between gap-4"><span className="text-zinc-500">CSRF-захист</span><span className="font-medium text-zinc-900">{settings.security.csrfProtection ? 'Увімкнено' : 'Вимкнено'}</span></div>
            <div className="flex justify-between gap-4"><span className="text-zinc-500">SameSite</span><span className="font-medium text-zinc-900">{settings.security.sameSite}</span></div>
            <div className="flex justify-between gap-4"><span className="text-zinc-500">Secure cookies</span><span className="font-medium text-zinc-900">{settings.security.secureCookies ? 'Так' : 'Ні'}</span></div>
          </div>
        </section>

        <section className="bg-white rounded-2xl border border-zinc-200 shadow-sm p-6 xl:col-span-1">
          <div className="flex items-center gap-2 text-zinc-900 font-semibold mb-4">
            <PlugZap className="w-5 h-5 text-orange-500" />
            Інтеграції
          </div>
          <div className="space-y-3 text-sm">
            <div className="flex justify-between gap-4"><span className="text-zinc-500">Nova Poshta</span><span className="font-medium text-zinc-900">{settings.integrations.novaPoshtaConfigured ? 'Налаштовано' : 'Не налаштовано'}</span></div>
            <div className="flex justify-between gap-4"><span className="text-zinc-500">LiqPay</span><span className="font-medium text-zinc-900">{settings.integrations.liqPayConfigured ? 'Налаштовано' : 'Не налаштовано'}</span></div>
            <div className="flex justify-between gap-4"><span className="text-zinc-500">Промокод</span><span className="font-medium text-zinc-900">{settings.integrations.promoConfigured ? 'Активний' : 'Не задано'}</span></div>
            <div className="flex justify-between gap-4"><span className="text-zinc-500">Поріг безкоштовної НП</span><span className="font-medium text-zinc-900">{settings.commerce.freeNovaPoshtaThreshold} грн</span></div>
            <div className="flex justify-between gap-4"><span className="text-zinc-500">BAS / 1C OData</span><span className="font-medium text-zinc-900">{settings.integrations.basODataConfigured ? 'Налаштовано' : 'Не налаштовано'}</span></div>
            <div className="flex justify-between gap-4"><span className="text-zinc-500">BAS cron</span><span className="font-medium text-zinc-900">{settings.integrations.basODataSyncEnabled ? 'Увімкнено' : 'Вимкнено'}</span></div>
          </div>
        </section>

        <section className="bg-white rounded-2xl border border-zinc-200 shadow-sm p-6 xl:col-span-1">
          <div className="flex items-center gap-2 text-zinc-900 font-semibold mb-4">
            <SlidersHorizontal className="w-5 h-5 text-orange-600" />
            Адмін-профіль
          </div>
          <div className="space-y-3 text-sm">
            <div className="flex justify-between gap-4"><span className="text-zinc-500">Ім'я</span><span className="font-medium text-zinc-900">{[settings.admin.firstName, settings.admin.lastName].filter(Boolean).join(' ') || 'Адміністратор'}</span></div>
            <div className="flex justify-between gap-4"><span className="text-zinc-500">Email</span><span className="font-medium text-zinc-900">{settings.admin.email}</span></div>
            <div className="flex justify-between gap-4"><span className="text-zinc-500">Роль</span><span className="font-medium text-zinc-900">{settings.admin.isAdmin ? 'Адміністратор' : 'Користувач'}</span></div>
            <div>
              <p className="text-zinc-500 mb-2">Дозволені origin для CORS</p>
              <div className="flex flex-wrap gap-2">
                {settings.security.allowedOrigins.map((origin) => (
                  <span key={origin} className="px-2.5 py-1 rounded-full bg-zinc-100 text-zinc-700 text-xs">{origin}</span>
                ))}
              </div>
            </div>
          </div>
        </section>
      </div>

      <section className="bg-white rounded-2xl border border-zinc-200 shadow-sm p-6">
        <h2 className="text-lg font-semibold text-zinc-900 mb-4">Локальні налаштування панелі</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="csvBatchSize">Розмір CSV-батчу</Label>
            <Input
              id="csvBatchSize"
              type="number"
              min="50"
              max="500"
              value={uiSettings.csvBatchSize}
              onChange={(event) => setUiSettings((prev) => ({ ...prev, csvBatchSize: event.target.value }))}
            />
            <p className="text-xs text-zinc-500">Використовується як локальна підказка для великих експортів.</p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="compactTables">Компактні таблиці</Label>
            <select
              id="compactTables"
              className="w-full h-10 rounded-md border border-zinc-200 bg-white px-3 text-sm"
              value={uiSettings.compactTables ? 'yes' : 'no'}
              onChange={(event) => setUiSettings((prev) => ({ ...prev, compactTables: event.target.value === 'yes' }))}
            >
              <option value="no">Ні</option>
              <option value="yes">Так</option>
            </select>
            <p className="text-xs text-zinc-500">Зберігається локально в браузері цього адміністратора.</p>
          </div>
        </div>

        <div className="mt-6">
          <Button
            className="bg-orange-500 hover:bg-orange-600 text-white"
            onClick={() => {
              window.localStorage.setItem(UI_SETTINGS_KEY, JSON.stringify(uiSettings));
              toast.success('Локальні налаштування збережено');
            }}
          >
            <Save className="w-4 h-4 mr-2" />
            Зберегти
          </Button>
        </div>
      </section>
    </div>
  );
}
