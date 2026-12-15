import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowRight, ChevronLeft, ChevronRight, CreditCard, MapPin, Smartphone, Store, Truck } from 'lucide-react';
import { fetchHomeSummary, fetchProductsPage } from '@/lib/storeApi';
import { addToCart } from '@/lib/cart';
import { buildOrganizationJsonLd, useSeo } from '@/lib/seo';
import { hasProductPhoto } from '@/lib/images';
import { formatUAH } from '@/lib/currency';

const SHELF_SIZE = 12;

function hasRealImage(product) {
  return hasProductPhoto(product?.image);
}

function ProductCard({ product }) {
  return (
    <Link
      to={`/product/${product.slug || product.id}`}
      className="group flex w-[200px] shrink-0 snap-start flex-col rounded-2xl border border-zinc-200 bg-white p-3 transition-shadow hover:shadow-lg sm:w-[220px]"
    >
      <div className="relative mb-3 flex aspect-square items-center justify-center overflow-hidden rounded-xl bg-zinc-50">
        {hasRealImage(product) ? (
          <img src={product.image} alt={product.name} className="product-image-contain mix-blend-multiply transition-transform duration-300 group-hover:scale-105" />
        ) : (
          <Smartphone className="h-14 w-14 text-zinc-300" strokeWidth={1.25} />
        )}
        {product.oldPrice && product.oldPrice > product.price ? (
          <span className="absolute left-2 top-2 rounded-full bg-brand-gold px-2 py-0.5 font-heading text-xs font-bold text-black">−{Math.round((1 - product.price / product.oldPrice) * 100)}%</span>
        ) : product.badge ? <span className="absolute left-2 top-2 rounded-full bg-zinc-900 px-2 py-0.5 text-xs text-white">{product.badge}</span> : null}
      </div>
      <div className="mb-1 text-xs text-zinc-500">{product.brand !== 'Unknown' ? product.brand : ''}</div>
      <h3 className="mb-3 line-clamp-2 min-h-[2.5rem] text-sm font-medium leading-5 text-zinc-900 group-hover:text-orange-600">{product.modelName || product.name}</h3>
      <div className="mt-auto">
        <div className="mb-1 flex items-baseline gap-2">
          <span className="text-lg font-bold text-zinc-900">
            {product.priceFrom != null && (product.priceFrom < product.price || product.memoryCount > 1) ? <span className="mr-1 text-xs font-medium text-zinc-500">від</span> : null}
            {formatUAH(product.priceFrom != null ? Math.min(product.priceFrom, product.price) : product.price)}
          </span>
          {product.oldPrice ? <span className="text-xs text-zinc-400 line-through">{formatUAH(product.oldPrice)}</span> : null}
        </div>
        <div className="mb-3 flex items-center gap-1 text-xs text-green-600">
          <span className="h-1.5 w-1.5 rounded-full bg-green-500" /> В наявності
        </div>
        <button
          type="button"
          onClick={(event) => {
            event.preventDefault();
            addToCart(product);
            toast.success(`${product.name} додано до кошика`);
          }}
          className="h-11 sm:h-9 w-full rounded-lg bg-orange-500 font-heading text-sm font-bold text-zinc-950 transition-colors hover:bg-orange-600"
        >
          В кошик
        </button>
      </div>
    </Link>
  );
}

function Shelf({ title, subtitle, products, href }) {
  const trackRef = useRef(null);
  if (!products.length) return null;

  const scrollBy = (direction) => {
    const track = trackRef.current;
    if (track) track.scrollBy({ left: direction * track.clientWidth * 0.8, behavior: 'smooth' });
  };

  return (
    <section className="container mx-auto px-4 py-6">
      <div className="mb-4 flex items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-zinc-900">{title}</h2>
          {subtitle ? <p className="mt-1 text-sm text-zinc-500">{subtitle}</p> : null}
        </div>
        <div className="flex items-center gap-3">
          {href ? (
            <Link to={href} className="hidden items-center gap-1 text-sm font-medium text-orange-600 hover:text-orange-700 sm:inline-flex">
              Дивитись усі <ArrowRight className="h-4 w-4" />
            </Link>
          ) : null}
          <div className="hidden gap-2 md:flex">
            <button type="button" aria-label="Назад" onClick={() => scrollBy(-1)} className="flex h-9 w-9 items-center justify-center rounded-full border border-zinc-200 bg-white hover:bg-zinc-50">
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button type="button" aria-label="Вперед" onClick={() => scrollBy(1)} className="flex h-9 w-9 items-center justify-center rounded-full border border-zinc-200 bg-white hover:bg-zinc-50">
              <ChevronRight className="h-5 w-5" />
            </button>
          </div>
        </div>
      </div>
      <div ref={trackRef} className="-mx-1 flex snap-x gap-4 overflow-x-auto px-1 pb-3 [scrollbar-width:thin]">
        {products.map((product) => <ProductCard key={product.id} product={product} />)}
      </div>
    </section>
  );
}

const brandPath = (brand) => `/shop?brand=${encodeURIComponent(brand)}`;

export default function Home() {
  useSeo({
    title: 'Мобі-Люкс — смартфони в Городенці: купити з гарантією та самовивозом',
    description: 'Інтернет-магазин смартфонів Мобі-Люкс у Городенці: офіційна гарантія, самовивіз із 4 магазинів, доставка Новою поштою.',
    jsonLd: buildOrganizationJsonLd(),
  });
  const [summary, setSummary] = useState(null);
  const [shelves, setShelves] = useState({ latest: [], cheapest: [], brands: [] });
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let ignore = false;

    async function load() {
      try {
        const homeSummary = await fetchHomeSummary();
        const topBrands = homeSummary.brands.filter((brand) => brand.count >= 4).slice(0, 2);

        const [latest, cheapest, ...brandShelves] = await Promise.all([
          fetchProductsPage({ inStock: true }, { page: 1, pageSize: SHELF_SIZE, sort: 'new' }),
          fetchProductsPage({ inStock: true }, { page: 1, pageSize: SHELF_SIZE, sort: 'price-asc' }),
          ...topBrands.map((brand) => fetchProductsPage({ brand: [brand.name], inStock: true }, { page: 1, pageSize: SHELF_SIZE, sort: 'new' })),
        ]);

        if (ignore) return;
        setSummary(homeSummary);
        setShelves({
          latest: latest.products,
          cheapest: cheapest.products,
          brands: topBrands.map((brand, index) => ({ ...brand, products: brandShelves[index].products })),
        });
      } catch (error) {
        if (!ignore) toast.error(error?.message || 'Не вдалося завантажити головну сторінку');
      } finally {
        if (!ignore) setIsLoading(false);
      }
    }

    load();
    return () => {
      ignore = true;
    };
  }, []);

  const cheapestPhoto = shelves.cheapest.find(hasRealImage);
  const newestPhoto = shelves.latest.find(hasRealImage);
  const brands = summary?.brands || [];
  const stores = summary?.stores || [];

  return (
    <div className="bg-zinc-50 pb-10">
      {/* Верх: меню брендів + головний банер + два міні-банери */}
      <section className="container mx-auto px-4 pt-5">
        <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)_280px]">
          <nav className="hidden rounded-2xl border border-zinc-200 bg-white p-2 lg:block" aria-label="Бренди">
            <div className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-zinc-400">Бренди</div>
            {brands.slice(0, 9).map((brand) => (
              <Link key={brand.name} to={brandPath(brand.name)} className="flex items-center justify-between rounded-lg px-3 py-2 text-sm text-zinc-800 hover:bg-orange-50 hover:text-orange-600">
                <span>{brand.name}</span>
                <span className="text-xs text-zinc-400">{brand.count}</span>
              </Link>
            ))}
            <Link to="/shop" className="flex items-center gap-1 rounded-lg px-3 py-2 text-sm font-medium text-orange-600 hover:bg-orange-50">
              Усі товари <ArrowRight className="h-4 w-4" />
            </Link>
          </nav>

          <Link to="/stores-products" className="relative flex min-h-0 flex-col justify-between overflow-hidden rounded-2xl bg-gradient-to-br sm:min-h-[300px] from-orange-500 to-orange-600 p-5 text-white sm:p-7">
            <div className="absolute -right-10 -top-10 h-56 w-56 rounded-full bg-white/10" />
            <div className="absolute -bottom-16 right-16 h-48 w-48 rounded-full bg-white/10" />
            <img
              src="/images/hero-phones.webp"
              alt=""
              aria-hidden="true"
              width="1220"
              height="1045"
              className="pointer-events-none absolute -bottom-6 -right-6 hidden w-[52%] max-w-[420px] select-none drop-shadow-2xl sm:block"
            />
            <div className="relative">
              <div className="mb-3 inline-flex items-center gap-2 rounded-full bg-white/20 px-3 py-1 text-sm">
                <Store className="h-4 w-4" /> Самовивіз з {stores.length || 4} магазинів
              </div>
              <h1 className="max-w-[17rem] text-2xl font-extrabold leading-tight sm:max-w-[55%] sm:text-3xl md:text-4xl">Телефони в наявності: забирайте сьогодні</h1>
              <p className="mt-3 max-w-xs text-white/90 sm:max-w-[48%]">Подивіться, що є саме у вашому магазині, і заберіть без очікування.</p>
            </div>
            <img src="/images/hero-phones.webp" alt="" aria-hidden="true" className="relative mx-auto mt-4 h-36 w-auto select-none sm:hidden" />
            <span className="relative mt-4 inline-flex w-fit items-center gap-2 rounded-xl bg-white px-5 py-3 font-heading font-bold text-orange-600">
              Перевірити наявність <ArrowRight className="h-4 w-4" />
            </span>
          </Link>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
            <Link to="/shop?sort=price-asc" className="relative flex min-h-[140px] flex-col justify-between overflow-hidden rounded-2xl bg-zinc-900 p-5 text-white">
              {cheapestPhoto ? (
                <div className="pointer-events-none absolute bottom-3 right-3 h-24 w-24 overflow-hidden rounded-xl bg-white p-1.5">
                  <img src={cheapestPhoto.image} alt="" aria-hidden="true" loading="lazy" className="h-full w-full object-contain mix-blend-multiply" />
                </div>
              ) : null}
              <div className="relative text-xs uppercase tracking-wide text-zinc-400">Доступні ціни</div>
              <div className="relative">
                <div className="mt-2 max-w-[8.5rem] text-lg font-bold leading-tight lg:text-xl">Телефони {summary?.minPrice ? `від ${formatUAH(summary.minPrice)}` : ''}</div>
                <span className="mt-2 inline-flex items-center gap-1 text-sm text-orange-400">Дивитись <ArrowRight className="h-4 w-4" /></span>
              </div>
            </Link>
            <Link to="/shop?sort=new" className="relative flex min-h-[140px] flex-col justify-between overflow-hidden rounded-2xl border border-zinc-200 bg-white p-5">
              {newestPhoto ? (
                <img src={newestPhoto.image} alt="" aria-hidden="true" loading="lazy" className="pointer-events-none absolute bottom-2 right-2 h-24 w-24 object-contain mix-blend-multiply" />
              ) : null}
              <div className="relative text-xs uppercase tracking-wide text-zinc-400">Новинки</div>
              <div className="relative">
                <div className="mt-2 max-w-[8.5rem] text-lg font-bold leading-tight lg:text-xl text-zinc-900">Нові надходження</div>
                <span className="mt-2 inline-flex items-center gap-1 text-sm text-orange-600">Дивитись <ArrowRight className="h-4 w-4" /></span>
              </div>
            </Link>
          </div>
        </div>

        {/* Бренди для телефону/планшета */}
        <div className="mt-4 flex gap-2 overflow-x-auto pb-1 lg:hidden">
          {brands.slice(0, 10).map((brand) => (
            <Link key={brand.name} to={brandPath(brand.name)} className="shrink-0 rounded-full border border-zinc-200 bg-white px-4 py-2 text-sm text-zinc-800">
              {brand.name}
            </Link>
          ))}
        </div>
      </section>

      {isLoading ? <div className="container mx-auto px-4 py-16 text-center text-zinc-500">Завантаження…</div> : null}

      <Shelf title="Нові надходження" subtitle="Свіжі телефони, які є в наявності" products={shelves.latest} href="/shop?sort=new" />
      <Shelf title="Доступні за ціною" subtitle="Від найдешевших" products={shelves.cheapest} href="/shop?sort=price-asc" />
      {shelves.brands.map((brand) => (
        <Shelf key={brand.name} title={brand.name} subtitle={`${brand.count} моделей`} products={brand.products} href={brandPath(brand.name)} />
      ))}

      {/* Магазини */}
      {stores.length ? (
        <section className="container mx-auto px-4 py-6">
          <h2 className="mb-4 text-2xl font-bold tracking-tight text-zinc-900">Забрати в магазині</h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {stores.map((store) => (
              <Link key={store.id} to="/stores-products" className="rounded-2xl border border-zinc-200 bg-white p-5 transition-shadow hover:shadow-lg">
                <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-orange-50 text-orange-600"><MapPin className="h-5 w-5" /></div>
                <div className="font-semibold text-zinc-900">{store.name}</div>
                <div className="mt-1 text-sm capitalize text-zinc-500">{store.address}</div>
                <div className="mt-3 text-sm font-medium text-green-600">{store.productCount} моделей в наявності</div>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {/* Переваги: лише те, що вже працює в магазині */}
      <section className="container mx-auto px-4 py-6">
        <div className="grid gap-4 md:grid-cols-3">
          {[
            { icon: Store, title: 'Самовивіз', text: 'Забирайте замовлення у зручному магазині.' },
            { icon: Truck, title: 'Доставка Новою поштою', text: 'Відправимо у ваше відділення.' },
            { icon: CreditCard, title: 'Зручна оплата', text: 'Карткою онлайн або при отриманні.' },
          ].map(({ icon: Icon, title, text }) => (
            <div key={title} className="flex items-start gap-4 rounded-2xl border border-zinc-200 bg-white p-5">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-orange-50 text-orange-600"><Icon className="h-5 w-5" /></div>
              <div>
                <div className="font-semibold text-zinc-900">{title}</div>
                <div className="mt-1 text-sm text-zinc-500">{text}</div>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
