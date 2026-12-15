import { useSeo } from '@/lib/seo';
import { getColorLabel } from '@/lib/colors';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Scale, ShoppingCart, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { addToCart } from '@/lib/cart';
import { formatUAH } from '@/lib/currency';
import useCompare from '@/hooks/useCompare';

function formatSpecKey(key) {
  const map = {
    model: 'Модель',
    ram: "Оперативна пам'ять",
    processor: 'Процесор',
    screen: 'Діагональ',
    display_type: 'Тип матриці',
    resolution: 'Роздільна здатність',
    refresh_rate: 'Частота оновлення',
    camera: 'Камера',
    battery: 'Батарея',
    fast_charging: 'Швидка зарядка',
    nfc: 'NFC',
    fiveg: '5G',
    os: 'Операційна система',
    year: 'Рік випуску',
    compatibility: 'Сумісність',
    type: 'Тип',
    power: 'Потужність',
    connection: 'Підключення',
    storage: "Вбудована пам'ять",
    sim: 'SIM',
    usb: 'Роз’єм USB',
    wifi: 'Wi-Fi',
    bluetooth: 'Bluetooth',
    network: 'Мережі',
    weight: 'Вага',
    dimensions: 'Розміри, мм',
    protection: 'Захист',
    biometrics: 'Біометрія',
  };

  return map[key] || key;
}

function formatCategoryLabel(category) {
  const value = String(category || '').trim();
  if (!value) return 'Інші товари';

  const normalized = value.toLowerCase();
  if (normalized === 'smartphones') return 'Смартфони';
  if (normalized === 'accessories') return 'Аксесуари';
  if (normalized === 'headphones') return 'Навушники';

  return value;
}

// Найважливіші для вибору смартфона характеристики показуємо першими
const SPEC_PRIORITY = [
  'screen', 'resolution', 'display_type', 'refresh_rate', 'processor', 'ram', 'storage', 'camera', 'battery',
  'fast_charging', 'nfc', 'fiveg', 'os', 'sim', 'wifi', 'bluetooth', 'usb', 'weight', 'protection', 'year',
];

function getSpecKeys(items) {
  const keys = new Set();
  items.forEach((item) => {
    Object.keys(item.specs || {})
      .filter((key) => key !== 'variants' && key !== 'model')
      .forEach((key) => keys.add(key));
  });

  const rank = (key) => {
    const index = SPEC_PRIORITY.indexOf(key);
    return index === -1 ? SPEC_PRIORITY.length : index;
  };

  return Array.from(keys).sort((a, b) => rank(a) - rank(b)).slice(0, 16);
}

function CompareProductCard({ item, onRemove }) {
  return (
    <article className="group flex h-full flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white transition-shadow hover:shadow-md">
      <Link to={`/product/${item.slug || item.id}`} className="relative flex h-32 items-center justify-center bg-zinc-50 p-3">
        <button
          type="button"
          className="absolute right-2 top-2 z-10 rounded-full bg-white p-1 text-zinc-400 shadow-sm hover:text-red-500"
          onClick={(event) => {
            event.preventDefault();
            onRemove(item.compareId || item.id);
          }}
          title="Прибрати з порівняння"
        >
          <X className="h-3.5 w-3.5" />
        </button>
        <img
          src={item.image}
          alt={item.name}
          loading="lazy"
          className="h-24 w-24 object-contain mix-blend-multiply transition-transform duration-300 group-hover:scale-105"
        />
      </Link>

      <div className="flex flex-1 flex-col p-3">
        <Link to={`/product/${item.slug || item.id}`} className="block min-h-10 text-sm font-semibold leading-5 text-zinc-900 line-clamp-2 hover:text-orange-600">
          {item.name}
        </Link>
        <div className="mt-2 text-base font-bold text-zinc-900">{formatUAH(item.price)}</div>

        <div className="mt-auto flex gap-2 pt-3">
          <Button
            size="sm"
            className="h-8 flex-1 rounded-lg bg-zinc-900 px-2 text-xs text-white hover:bg-zinc-700"
            onClick={() => {
              addToCart(item, {
                color: item.selectedColor || null,
                storage: item.selectedStorage || null,
                variantSku: item.variantSku || null,
                variantName: item.variantName || item.name,
              });
              toast.success(`${item.name} додано в кошик`);
            }}
          >
            <ShoppingCart className="mr-1.5 h-3.5 w-3.5" />
            В кошик
          </Button>
          <Button type="button" size="icon" variant="outline" className="h-8 w-8 rounded-lg" onClick={() => onRemove(item.compareId || item.id)} title="Прибрати">
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </article>
  );
}

export default function Compare() {
  useSeo({ title: 'Порівняння товарів', description: 'Порівняйте характеристики та ціни смартфонів у магазині Мобі-Люкс.', noindex: true });
  const { compareItems, clearCompare, removeFromCompare } = useCompare();

  const groupedItems = useMemo(() => {
    const groups = new Map();
    compareItems.forEach((item) => {
      const category = formatCategoryLabel(item.category);
      if (!groups.has(category)) groups.set(category, []);
      groups.get(category).push(item);
    });

    return Array.from(groups.entries()).map(([category, items]) => ({
      category,
      items,
      specKeys: getSpecKeys(items),
    }));
  }, [compareItems]);

  if (compareItems.length === 0) {
    return (
      <div className="container mx-auto px-4 py-10">
        <div className="rounded-2xl border border-dashed border-zinc-300 bg-white p-12 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-zinc-100 text-zinc-500">
            <Scale className="h-7 w-7" />
          </div>
          <h1 className="mb-2 text-2xl font-bold text-zinc-900">Порівняння порожнє</h1>
          <p className="mb-6 text-zinc-500">Додайте товари з каталогу, щоб порівняти їх за категоріями.</p>
          <Link to="/shop">
            <Button className="bg-orange-500 text-white hover:bg-orange-600">Перейти до всіх товарів</Button>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="container mx-auto px-4 py-10">
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold text-zinc-900">Порівняння товарів</h1>
          <p className="mt-2 text-zinc-500">Товари розділені за категоріями, щоб смартфони, зарядки й аксесуари не змішувались.</p>
        </div>
        <Button variant="outline" className="border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700" onClick={() => clearCompare()}>
          Очистити все
        </Button>
      </div>

      <div className="space-y-8">
        {groupedItems.map((group) => (
          <section key={group.category} className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
            <div className="border-b border-zinc-100 px-4 py-3">
              <h2 className="text-xl font-bold text-zinc-900">{group.category}</h2>
              <p className="text-sm text-zinc-500">{group.items.length} товарів у порівнянні</p>
            </div>

            <div className="overflow-x-auto">
              <div
                className="grid min-w-max border-b border-zinc-100 p-3"
                style={{ gridTemplateColumns: `160px repeat(${group.items.length}, minmax(190px, 220px))` }}
              >
                <div className="hidden md:block" />
                {group.items.map((item) => (
                  <div key={item.compareId || item.id} className="px-1">
                    <CompareProductCard item={item} onRemove={removeFromCompare} />
                  </div>
                ))}
              </div>

              <div
                className="grid min-w-max text-sm"
                style={{ gridTemplateColumns: `160px repeat(${group.items.length}, minmax(190px, 220px))` }}
              >
                {[
                  ['Ціна', (item) => <span className="font-semibold text-zinc-900">{formatUAH(item.price)}</span>],
                  ['Наявність', (item) => (item.inStock && item.stock > 0 ? `В наявності (${item.stock})` : 'Немає в наявності')],
                  ['Кольори', (item) => (item.colors?.length ? item.colors.map(getColorLabel).join(', ') : '-')],
                  ["Пам'ять", (item) => (item.storage?.length ? item.storage.join(', ') : '-')],
                  ...group.specKeys.map((key) => [formatSpecKey(key), (item) => (item.specs?.[key] != null ? String(item.specs[key]) : '-')]),
                ].map(([label, getValue]) => (
                  <div key={label} className="contents">
                    <div className="border-b border-zinc-100 bg-zinc-50/70 p-3 font-medium text-zinc-900">
                      {label}
                    </div>
                    {group.items.map((item) => (
                      <div key={`${label}-${item.compareId || item.id}`} className="border-b border-zinc-100 p-3 text-zinc-700">
                        {getValue(item)}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
