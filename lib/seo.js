import { useEffect } from 'react';
import { hasProductPhoto } from '@/lib/images';

const SITE_NAME = 'Мобі-Люкс';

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
export function useSeo({ title, description, image, type = 'website', jsonLd } = {}) {
  const jsonLdText = jsonLd ? JSON.stringify(jsonLd) : '';

  useEffect(() => {
    if (!title) return undefined;

    const fullTitle = title.includes(SITE_NAME) ? title : `${title} | ${SITE_NAME}`;
    const previousTitle = document.title;
    document.title = fullTitle;

    const cleanups = [];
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

    let script = null;
    if (jsonLdText) {
      script = document.createElement('script');
      script.type = 'application/ld+json';
      script.text = jsonLdText;
      document.head.appendChild(script);
    }

    return () => {
      document.title = previousTitle;
      cleanups.forEach((cleanup) => cleanup());
      if (!hadCanonical) canonical.remove();
      else if (previousCanonical != null) canonical.setAttribute('href', previousCanonical);
      if (script) script.remove();
    };
  }, [title, description, image, type, jsonLdText]);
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
