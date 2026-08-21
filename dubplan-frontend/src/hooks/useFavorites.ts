import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';

// Custom event name used to notify every mounted `useFavorites` instance
// (including ones in other tabs, via the native `storage` event, and ones
// in the same tab, via this custom event since `storage` only fires
// cross-tab) that localStorage changed, so they can re-read and re-render.
const FAVORITES_UPDATED_EVENT = 'favorites-updated';

export type FavoriteType = 'series' | 'project';

export interface FavoriteItem {
  id: string;
  type: FavoriteType;
  name: string;
}

function readFavorites(storageKey: string): FavoriteItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as FavoriteItem[]) : [];
  } catch {
    return [];
  }
}

function writeFavorites(storageKey: string, items: FavoriteItem[]) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(storageKey, JSON.stringify(items));
  // Dispatched (rather than relying solely on the browser's native
  // `storage` event) because `storage` only fires in *other* tabs/windows,
  // never in the tab that made the write — components in the current tab
  // need their own signal to re-read and re-render.
  window.dispatchEvent(new Event(FAVORITES_UPDATED_EVENT));
}

// SSR-safe by construction (mirrors `useProjectId.ts`'s pattern): state
// starts empty so server-rendered and first-client-render HTML match, then
// localStorage is read post-mount inside `useEffect`.
export function useFavorites() {
  const { user } = useAuth();
  const userSuffix = user ? `_${user.entity?.code?.toLowerCase() || user.email}` : "";
  const storageKey = `pinned_dubplan${userSuffix}`;

  const [favorites, setFavorites] = useState<FavoriteItem[]>([]);

  useEffect(() => {
    setFavorites(readFavorites(storageKey));

    const handleExternalUpdate = () => setFavorites(readFavorites(storageKey));
    window.addEventListener(FAVORITES_UPDATED_EVENT, handleExternalUpdate);
    window.addEventListener('storage', handleExternalUpdate);
    return () => {
      window.removeEventListener(FAVORITES_UPDATED_EVENT, handleExternalUpdate);
      window.removeEventListener('storage', handleExternalUpdate);
    };
  }, [storageKey]);

  const isFavorite = useCallback(
    (id: string) => favorites.some((item) => item.id === id),
    [favorites]
  );

  // Re-reads from localStorage right before writing (rather than trusting
  // the `favorites` state closure) so two toggles in quick succession — or a
  // toggle from another already-mounted instance — can't clobber each
  // other's write.
  const toggleFavorite = useCallback((item: FavoriteItem) => {
    const current = readFavorites(storageKey);
    const alreadyPinned = current.some((existing) => existing.id === item.id);
    const next = alreadyPinned
      ? current.filter((existing) => existing.id !== item.id)
      : [item, ...current];
    writeFavorites(storageKey, next);
    setFavorites(next);
  }, [storageKey]);

  return { favorites, isFavorite, toggleFavorite };
}
