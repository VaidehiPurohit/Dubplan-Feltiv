import { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import { useAuth } from '../contexts/AuthContext';

const RECENTLY_VIEWED_UPDATED_EVENT = 'recently-viewed-updated';

// Top 3-5 entries per the spec; 5 chosen so the sidebar section reads as
// meaningfully more than the 3-item Favorites section above it.
const MAX_ENTRIES = 5;

export type RecentItemType = 'series' | 'project';

export interface RecentlyViewedItem {
  id: string;
  type: RecentItemType;
}

// Matches `/project/[id]` or `/series/[id]` (and nested sub-routes like
// `/project/[id]/script`) — capture group 1 is the entity type, group 2 is
// the id.
const ROUTE_PATTERN = /^\/(project|series)\/([^/?]+)/;

function readRecentlyViewed(storageKey: string): RecentlyViewedItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RecentlyViewedItem[]) : [];
  } catch {
    return [];
  }
}

function writeRecentlyViewed(storageKey: string, items: RecentlyViewedItem[]) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(storageKey, JSON.stringify(items));
  window.dispatchEvent(new Event(RECENTLY_VIEWED_UPDATED_EVENT));
}

// Only the `{id, type}` pair is stored — display names are resolved lazily
// by the sidebar from the already-fetched series/job-episode-map lists (see
// `AppShell/useSearchIndex.ts`), per the spec's suggestion, since a display
// name isn't reliably available client-side at the moment a route change
// fires.
function recordVisit(storageKey: string, path: string) {
  const match = path.match(ROUTE_PATTERN);
  if (!match) return;
  const type: RecentItemType = match[1] === 'project' ? 'project' : 'series';
  const id = match[2];

  const current = readRecentlyViewed(storageKey);
  const withoutCurrent = current.filter((entry) => entry.id !== id);
  const next = [{ id, type }, ...withoutCurrent].slice(0, MAX_ENTRIES);
  writeRecentlyViewed(storageKey, next);
}

// SSR-safe by construction (mirrors `useProjectId.ts`'s pattern): state
// starts empty and is populated post-mount inside `useEffect` so the first
// client render matches the server-rendered HTML.
export function useRecentlyViewed() {
  const router = useRouter();
  const { user } = useAuth();
  const userSuffix = user ? `_${user.entity?.code?.toLowerCase() || user.email}` : "";
  const storageKey = `recently_viewed_dubplan${userSuffix}`;

  const [recentlyViewed, setRecentlyViewed] = useState<RecentlyViewedItem[]>([]);

  useEffect(() => {
    setRecentlyViewed(readRecentlyViewed(storageKey));

    const handleExternalUpdate = () => setRecentlyViewed(readRecentlyViewed(storageKey));
    window.addEventListener(RECENTLY_VIEWED_UPDATED_EVENT, handleExternalUpdate);
    window.addEventListener('storage', handleExternalUpdate);
    return () => {
      window.removeEventListener(RECENTLY_VIEWED_UPDATED_EVENT, handleExternalUpdate);
      window.removeEventListener('storage', handleExternalUpdate);
    };
  }, [storageKey]);

  // Records the page the user landed on directly (a hard navigation or the
  // very first load), since `routeChangeComplete` only fires for
  // subsequent client-side navigations, never for the initial one.
  useEffect(() => {
    recordVisit(storageKey, router.asPath);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  useEffect(() => {
    const handleRouteChange = (url: string) => recordVisit(storageKey, url);
    router.events.on('routeChangeComplete', handleRouteChange);
    return () => {
      router.events.off('routeChangeComplete', handleRouteChange);
    };
  }, [router.events, storageKey]);

  return recentlyViewed;
}
