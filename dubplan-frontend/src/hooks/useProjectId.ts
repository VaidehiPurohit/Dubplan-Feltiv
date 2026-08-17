import { useEffect, useState } from 'react';
import { useRouter } from 'next/router';

// `src/pages/project/[id]/*.tsx` have no data-fetching methods (by design —
// plan doc: "write every data-fetching page using client-side `useQuery`
// from day one... so static-export compatibility is preserved"), which
// makes Next mark them "automatically statically optimized". For such
// pages, `router.query.id` is only populated once Next's client bootstrap
// replays the URL against the route pattern post-mount; that replay was
// observed (Phase 0 dev-server testing) to not always resolve on a hard
// navigation. Falling back to parsing the id out of the URL path keeps the
// 8 project tabs/breadcrumb correct regardless of that router timing quirk.
//
// The fallback intentionally lives in a `useEffect` + `useState`, not
// inline during render: reading `window.location` synchronously during
// render would make the client's first render disagree with the
// server-rendered HTML (which always has an empty query for these
// auto-exported dynamic pages) and trigger a React hydration-mismatch
// error. Resolving it post-mount keeps the first paint identical on server
// and client, then corrects itself a tick later.
export function useProjectId(): string {
  const router = useRouter();
  const queryId = typeof router.query.id === 'string' ? router.query.id : '';
  const [fallbackId, setFallbackId] = useState('');

  useEffect(() => {
    if (queryId) return;
    const match = window.location.pathname.match(/^\/project\/([^/]+)/);
    if (match) setFallbackId(match[1]);
  }, [queryId]);

  return queryId || fallbackId;
}
