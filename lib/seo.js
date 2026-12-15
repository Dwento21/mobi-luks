import { useEffect } from 'react';
import { hasProductPhoto } from '@/lib/images';

const SITE_NAME = 'Мобі-Люкс';
const SHOP_PHONES = ['+380980203333', '+380680203333'];

function upsertMeta(attribute, name, content) {
  let element = document.head.querySelector(`meta[${attribute}="${name}"]`);
  const existed = Boolean(element);
  const previous = element ? element.getAttribute('content') : null;
  if (!element) {
    element = document.createElement('meta');
    element.setAttribute(attribute, name);
    document.head.appendChild(element);
  }
  element.setAttribute('content', content);

  // повертає сторінку до попереднього стану при виході
  return () => {
    if (!existed) element.remove();
    else if (previous != null) element.setAttribute('content', previous);
  };
}

function toAbsoluteUrl(value) {
  try {
    return new URL(value, window.location.origin).toString();
  } catch {
    return null;
  }
}

/** Прибирає зайві пробіли й обрізає опис до розумної довжини для сніпета. */
export function toSnippet(text, max = 160) {
  const clean = String(text || '').replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  return `${cut.slice(0, cut.lastIndexOf(' ') > 80 ? cut.lastIndexOf(' ') : cut.length).replace(/[,.;:—-]+$/, '')}…`;
}

/**
 * Заголовок, опис, canonical, Open Graph і (за потреби) JSON-LD для поточної сторінки.
 * Без title нічого не робить; при виході з сторінки повертає попередні значення.
 */
export function useSeo({ title, description, image, type = 'website', jsonLd, noindex = false } = {}) {
  const jsonLdText = jsonLd ? JSON.stringify(jsonLd) : '';

  useEffect(() => {
    if (!title) return undefined;

    const fullTitle = title.includes(SITE_NAME) ? title : `${title} | ${SITE_NAME}`;
    const previousTitle = document.title;
    document.title = fullTitle;

    const cleanups = [];
    // Службові сторінки (кошик, чекаут, кабінет, 404) не мають потрапляти в індекс
    if (noindex) cleanups.push(upsertMeta('name', 'robots', 'noindex, nofollow'));
    cleanups.push(upsertMeta('name', 'twitter:card', 'summary_large_image'));
    const canonicalUrl = `${window.location.origin}${window.location.pathname}`;
    const description160 = toSnippet(description);

    if (description160) {
      cleanups.push(upsertMeta('name', 'description', description160));
      cleanups.push(upsertMeta('property', 'og:description', description160));
    }
    cleanups.push(upsertMeta('property', 'og:title', fullTitle));
    cleanups.push(upsertMeta('property', 'og:type', type));
    cleanups.push(upsertMeta('property', 'og:url', canonicalUrl));
    const absoluteImage = image ? toAbsoluteUrl(image) : null;
    if (absoluteImage) cleanups.push(upsertMeta('property', 'og:image', absoluteImage));

    let canonical = document.head.querySelector('link[rel="canonical"]');
    const hadCanonical = Boolean(canonical);
    const previousCanonical = canonical ? canonical.getAttribute('href') : null;
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.setAttribute('rel', 'canonical');
      document.head.appendChild(canonical);
    }
    canonical.setAttribute('href', canonicalUrl);

    // jsonLd може бути одним об'єктом або масивом (кілька блоків розмітки на сторінці)
    const scripts = [];
    if (jsonLdText) {
      const blocks = Array.isArray(jsonLd) ? jsonLd : [jsonLd];
      blocks.filter(Boolean).forEach((block) => {
        const element = document.createElement('script');
        element.type = 'application/ld+json';
        element.text = JSON.stringify(block);
        document.head.appendChild(element);
        scripts.push(element);
      });
    }

    return () => {
      document.title = previousTitle;
      cleanups.forEach((cleanup) => cleanup());
      if (!hadCanonical) canonical.remove();
      else if (previousCanonical != null) canonical.setAttribute('href', previousCanonical);
      scripts.forEach((element) => element.remove());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- jsonLd порівнюємо за серіалізованим текстом
  }, [title, description, image, type, jsonLdText, noindex]);
}

/** Organization + WebSite для головної сторінки. */
export function buildOrganizationJsonLd() {
  const origin = window.location.origin;
  return [
    {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: SITE_NAME,
      url: origin,
      logo: `${origin}/images/logo.svg`,
      telephone: SHOP_PHONES[0],
      areaServed: 'UA',
    },
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: SITE_NAME,
      url: origin,
      inLanguage: 'uk-UA',
      potentialAction: {
        '@type': 'SearchAction',
        target: `${origin}/shop?q={search_term_string}`,
        'query-input': 'required name=search_term_string',
      },
    },
  ];
}

/** LocalBusiness для кожного фізичного магазину (адреси з server/config/stores.js). */
export function buildLocalBusinessJsonLd(stores) {
  const origin = window.location.origin;
  return stores.map((store) => ({
    '@context': 'https://schema.org',
    '@type': 'ElectronicsStore',
    name: store.name,
    url: origin,
    telephone: SHOP_PHONES[0],
    address: {
      '@type': 'PostalAddress',
      streetAddress: store.address,
      addressLocality: 'Городенка',
      addressRegion: 'Івано-Франківська область',
      postalCode: '78100',
      addressCountry: 'UA',
    },
    openingHoursSpecification: {
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
      opens: '08:00',
      closes: '18:00',
    },
  }));
}

/** BreadcrumbList: items = [{ name, path }], path — відносний шлях. */
export function buildBreadcrumbJsonLd(items) {
  const origin = window.location.origin;
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: `${origin}${item.path}`,
    })),
  };
}

/** Розмітка schema.org/Product для сторінки товару. */
export function buildProductJsonLd(product, { rating = 0, ratingCount = 0, inStock = true, price } = {}) {
  const url = `${window.location.origin}${window.location.pathname}`;
  const images = (product.images?.length ? product.images : [product.image])
    .filter(hasProductPhoto)
    .map(toAbsoluteUrl)
    .filter(Boolean);

  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    ...(images.length ? { image: images } : {}),
    ...(product.description ? { description: toSnippet(product.description, 500) } : {}),
    ...(product.sku ? { sku: product.sku } : {}),
    ...(product.brand && product.brand !== 'Unknown' ? { brand: { '@type': 'Brand', name: product.brand } } : {}),
    offers: {
      '@type': 'Offer',
      url,
      priceCurrency: 'UAH',
      price: Number(price ?? product.price ?? 0),
      availability: inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      itemCondition: 'https://schema.org/NewCondition',
      seller: { '@type': 'Organization', name: SITE_NAME },
    },
    ...(ratingCount > 0 ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: Number(rating).toFixed(1), reviewCount: ratingCount } } : {}),
  };
}
