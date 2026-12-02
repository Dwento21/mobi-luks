import { useEffect, useState } from 'react';
import { normalizeProductImageSource } from '@/lib/imageNormalization';

const normalizedImageCache = new Map();

const DEFAULT_DISPLAY_OPTIONS = {
  size: 900,
  paddingRatio: 0.06,
  background: '#ffffff',
  outputType: 'image/jpeg',
  quality: 0.92,
};

export default function NormalizedProductImage({
  src,
  alt,
  className = '',
  normalizationOptions = DEFAULT_DISPLAY_OPTIONS,
  ...props
}) {
  const rawSrc = String(src || '').trim();
  const serializedOptions = JSON.stringify(normalizationOptions || DEFAULT_DISPLAY_OPTIONS);
  const cacheKey = `${rawSrc}::${serializedOptions}`;
  const [displaySrc, setDisplaySrc] = useState(rawSrc);

  useEffect(() => {
    let ignore = false;
    setDisplaySrc(rawSrc);

    if (!rawSrc || typeof window === 'undefined') {
      return () => {
        ignore = true;
      };
    }

    const cached = normalizedImageCache.get(cacheKey);
    if (cached) {
      setDisplaySrc(cached);
      return () => {
        ignore = true;
      };
    }

    normalizeProductImageSource(rawSrc, normalizationOptions)
      .then((nextSrc) => {
        if (ignore) return;
        const resolvedSrc = String(nextSrc || rawSrc);
        normalizedImageCache.set(cacheKey, resolvedSrc);
        setDisplaySrc(resolvedSrc);
      })
      .catch(() => {
        if (ignore) return;
        normalizedImageCache.set(cacheKey, rawSrc);
        setDisplaySrc(rawSrc);
      });

    return () => {
      ignore = true;
    };
  }, [cacheKey, normalizationOptions, rawSrc]);

  return <img src={displaySrc || rawSrc} alt={alt} className={className} {...props} />;
}

