import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Heart, Scale, ShoppingCart, Smartphone, Star, X } from 'lucide-react';
import { addToCart } from '@/lib/cart';
import { formatUAH } from '@/lib/currency';
import { hasProductPhoto } from '@/lib/images';

/**
 * Єдина картка товару для головної (полиця, variant="shelf") і каталогу (сітка, variant="grid").
 * Обране й порівняння передаються пропсами від сторінки: хук обраного робить мережеві запити, тому
 * створювати його в кожній картці не можна.
 *
 *   favorite: { active: boolean, onToggle: () => void }
 *   compare:  { active: boolean, onToggle: () => void }
 */
export default function ProductCard({ product, variant = 'grid', favorite = null, compare = null }) {
  const href = `/product/${product.slug || product.id}`;
  const showFrom = product.priceFrom != null && (product.priceFrom < product.price || product.memoryCount > 1);
  const price = product.priceFrom != null ? Math.min(product.priceFrom, product.price) : product.price;
  const hasDiscount = product.oldPrice && product.oldPrice > product.price;
  const brand = product.brand && product.brand !== 'Unknown' ? product.brand : '';
  const shelf = variant === 'shelf';

  return (
    <article
      className={`group relative flex flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white transition-shadow hover:shadow-lg ${
        shelf ? 'w-[200px] shrink-0 snap-start sm:w-[220px]' : ''
      }`}
    >
      <Link to={href} className="relative flex aspect-square items-center justify-center overflow-hidden bg-zinc-50 p-2" aria-label={product.name}>
        {hasProductPhoto(product.image) ? (
          <img
            src={product.image}
            alt={product.name}
            loading="lazy"
            className="h-full w-full object-contain mix-blend-multiply transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <Smartphone className="h-14 w-14 text-zinc-300" strokeWidth={1.25} aria-hidden="true" />
        )}
        {hasDiscount ? (
          <span className="absolute left-2 top-2 rounded-full bg-brand-gold px-2 py-0.5 font-heading text-xs font-bold text-black">
            −{Math.round((1 - product.price / product.oldPrice) * 100)}%
          </span>
        ) : product.badge ? (
          <span className="absolute left-2 top-2 rounded-full bg-zinc-900 px-2 py-0.5 text-xs text-white">{product.badge}</span>
        ) : null}
      </Link>

      <div className="flex flex-1 flex-col p-3">
        <div className="mb-1 flex min-h-8 items-center justify-between gap-2">
          {product.reviews > 0 ? (
            <div className="flex items-center gap-1 text-xs text-zinc-500">
              <Star className="h-3 w-3 fill-yellow-400 text-yellow-400" aria-hidden="true" />
              <span>{Number(product.rating).toFixed(1)}</span>
              <span>({product.reviews})</span>
            </div>
          ) : (
            <span className={`whitespace-nowrap text-xs ${product.inStock ? 'text-green-700' : 'text-zinc-500'}`}>
              {product.inStock ? 'В наявності' : 'Немає в наявності'}
            </span>
          )}

          {favorite || compare ? (
            <div className="flex items-center gap-2">
              {compare ? (
                <button
                  type="button"
                  onClick={compare.onToggle}
                  aria-pressed={compare.active}
                  className={`hidden h-8 w-8 items-center justify-center rounded-full border sm:flex ${
                    compare.active ? 'border-orange-200 bg-orange-50 text-orange-700' : 'border-zinc-200 text-zinc-500 hover:text-orange-700'
                  }`}
                  title={compare.active ? 'Прибрати з порівняння' : 'Додати до порівняння'}
                >
                  <Scale className="h-4 w-4" aria-hidden="true" />
                  <span className="sr-only">{compare.active ? 'Прибрати з порівняння' : 'Додати до порівняння'}</span>
                </button>
              ) : null}
              {favorite ? (
                <button
                  type="button"
                  onClick={favorite.onToggle}
                  aria-pressed={favorite.active}
                  className={`flex h-11 w-11 items-center justify-center rounded-full border sm:h-8 sm:w-8 ${
                    favorite.active ? 'border-red-200 bg-red-50 text-red-500' : 'border-zinc-200 text-zinc-500 hover:text-red-500'
                  }`}
                >
                  <Heart className={`h-4 w-4 ${favorite.active ? 'fill-red-500' : ''}`} aria-hidden="true" />
                  <span className="sr-only">{favorite.active ? 'Прибрати з обраного' : 'Додати в обране'}</span>
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        {brand ? <p className="text-xs text-zinc-500">{brand}</p> : null}
        <Link
          to={href}
          title={product.name}
          className="block min-h-[2.75rem] text-sm font-medium leading-snug text-zinc-900 line-clamp-2 hover:text-orange-700 sm:text-base"
        >
          {product.modelName || product.name}
        </Link>
        {product.colorCount > 1 ? (
          <p className="mt-1 text-xs text-zinc-500">{product.colorCount} {product.colorCount < 5 ? 'кольори' : 'кольорів'}</p>
        ) : null}

        <div className="mt-auto flex items-end justify-between gap-2 pt-3">
          <div>
            {product.oldPrice ? <p className="text-xs text-zinc-400 line-through">{formatUAH(product.oldPrice)}</p> : null}
            <p className="text-base font-bold text-zinc-900">
              {showFrom ? <span className="mr-1 text-xs font-medium text-zinc-500">від</span> : null}
              {formatUAH(price)}
            </p>
          </div>
          <button
            type="button"
            disabled={!product.inStock}
            onClick={() => {
              addToCart(product);
              toast.success(`${product.modelName || product.name} додано в кошик`);
            }}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-orange-500 text-zinc-950 transition-colors hover:bg-orange-600 disabled:cursor-not-allowed disabled:bg-zinc-200 disabled:text-zinc-500 sm:h-10 sm:w-10"
            title={product.inStock ? 'Додати в кошик' : 'Немає в наявності'}
          >
            {product.inStock ? <ShoppingCart className="h-4 w-4" aria-hidden="true" /> : <X className="h-4 w-4" aria-hidden="true" />}
            <span className="sr-only">{product.inStock ? 'Додати в кошик' : 'Немає в наявності'}</span>
          </button>
        </div>
      </div>
    </article>
  );
}
