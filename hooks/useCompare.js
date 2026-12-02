import { useCallback, useEffect, useMemo, useState } from 'react';
import { addToCompare, clearCompare, getCompareItems, removeFromCompare, subscribeToCompareUpdates } from '@/lib/compare';

export function useCompare() {
  const [compareItems, setCompareItems] = useState([]);

  useEffect(() => {
    setCompareItems(getCompareItems());
    return subscribeToCompareUpdates((items) => setCompareItems(items));
  }, []);

  const compareKeys = useMemo(
    () => compareItems.map((item) => String(item.compareId || item.id)).filter(Boolean),
    [compareItems],
  );

  const compareSet = useMemo(() => new Set(compareKeys), [compareKeys]);

  const buildCompareKey = useCallback((productId, variantSku = '') => {
    const normalizedId = Number(productId);
    if (!Number.isFinite(normalizedId) || normalizedId <= 0) return '';
    return variantSku ? `${Math.floor(normalizedId)}__${variantSku}` : String(Math.floor(normalizedId));
  }, []);

  const isInCompare = useCallback(
    (productId, variantSku = '') => compareSet.has(buildCompareKey(productId, variantSku)),
    [buildCompareKey, compareSet],
  );

  const toggleCompare = useCallback((product) => {
    const normalizedId = Number(product?.id);
    if (!Number.isFinite(normalizedId) || normalizedId <= 0) return { ok: false, reason: 'invalid' };

    const compareKey = buildCompareKey(normalizedId, product?.variantSku || '');
    if (compareSet.has(compareKey)) {
      removeFromCompare(compareKey);
      return { ok: true, reason: 'removed' };
    }

    return addToCompare(product);
  }, [buildCompareKey, compareSet]);

  return {
    compareItems,
    compareCount: compareItems.length,
    isInCompare,
    toggleCompare,
    clearCompare,
    removeFromCompare,
  };
}

export default useCompare;
