import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/lib/AuthContext';
import { addFavorite, fetchFavorites, removeFavorite } from '@/lib/storeApi';
import {
  addLocalFavoriteProductId,
  clearLocalFavorites,
  getLocalFavoriteProductIds,
  removeLocalFavoriteProductId,
  subscribeToFavoriteUpdates,
} from '@/lib/favorites';

export function useFavorites() {
  const { user } = useAuth();
  const isAuthorized = Boolean(user?.id);
  const [favoriteIds, setFavoriteIds] = useState([]);
  const [isLoading, setIsLoading] = useState(true);

  const refreshFavorites = useCallback(async () => {
    if (!isAuthorized) {
      setFavoriteIds(getLocalFavoriteProductIds());
      setIsLoading(false);
      return [];
    }

    setIsLoading(true);
    const favorites = await fetchFavorites();
    const ids = favorites
      .map((item) => Number(item.id))
      .filter((id) => Number.isFinite(id) && id > 0)
      .map((id) => Math.floor(id));
    setFavoriteIds(ids);
    setIsLoading(false);
    return favorites;
  }, [isAuthorized]);

  useEffect(() => {
    let ignore = false;

    (async () => {
      try {
        if (!isAuthorized) {
          if (!ignore) {
            setFavoriteIds(getLocalFavoriteProductIds());
            setIsLoading(false);
          }
          return;
        }

        const localFavoriteIds = getLocalFavoriteProductIds();
        if (localFavoriteIds.length > 0) {
          await Promise.allSettled(localFavoriteIds.map((id) => addFavorite(id)));
          clearLocalFavorites();
        }

        const favorites = await fetchFavorites();
        if (ignore) return;
        setFavoriteIds(
          favorites
            .map((item) => Number(item.id))
            .filter((id) => Number.isFinite(id) && id > 0)
            .map((id) => Math.floor(id)),
        );
      } catch {
        if (!ignore) {
          setFavoriteIds(isAuthorized ? [] : getLocalFavoriteProductIds());
        }
      } finally {
        if (!ignore) setIsLoading(false);
      }
    })();

    return () => {
      ignore = true;
    };
  }, [isAuthorized]);

  useEffect(() => {
    if (isAuthorized) return () => {};
    return subscribeToFavoriteUpdates((ids) => setFavoriteIds(ids));
  }, [isAuthorized]);

  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  const isFavorite = useCallback((productId) => favoriteSet.has(Number(productId)), [favoriteSet]);

  const toggleFavorite = useCallback(
    async (productId) => {
      const normalizedId = Number(productId);
      if (!Number.isFinite(normalizedId) || normalizedId <= 0) return false;
      const finalId = Math.floor(normalizedId);
      const currentlyFavorite = favoriteSet.has(finalId);

      if (!isAuthorized) {
        if (currentlyFavorite) removeLocalFavoriteProductId(finalId);
        else addLocalFavoriteProductId(finalId);
        return !currentlyFavorite;
      }

      if (currentlyFavorite) {
        await removeFavorite(finalId);
        setFavoriteIds((prev) => prev.filter((id) => id !== finalId));
        return false;
      }

      await addFavorite(finalId);
      setFavoriteIds((prev) => (prev.includes(finalId) ? prev : [...prev, finalId]));
      return true;
    },
    [favoriteSet, isAuthorized],
  );

  return {
    favoriteIds,
    isFavorite,
    toggleFavorite,
    refreshFavorites,
    isLoading,
    isAuthorized,
  };
}

export default useFavorites;
