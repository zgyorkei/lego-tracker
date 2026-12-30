import { useEffect, useState } from 'react';
import { BUILD, fetchServerBuild, type ServerBuild } from '../lib/build';
import { isStaleBuild, staleCheckDue } from '../lib/staleBuild';

/**
 * The server's commit when this page's bundle is an older build than the server's, else null.
 * Asked once when the page opens and again each time it becomes visible (at most once in 5
 * minutes), never on a timer; once a newer build is known the question is not asked again (only
 * a reload clears it). A dev build never says stale (compareBuilds).
 */
export function useStaleBuild(
  pageCommit: string = BUILD.commit,
  fetchBuild: () => Promise<ServerBuild | null> = fetchServerBuild
): string | null {
  const [newer, setNewer] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    let lastAt: number | null = null;
    let found = false;
    const check = () => {
      if (!live || found || document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (!staleCheckDue(lastAt, now)) return;
      lastAt = now;
      void fetchBuild().then((b) => {
        if (!live || !b?.commit || !isStaleBuild(pageCommit, b.commit)) return;
        found = true;
        setNewer(b.commit);
      });
    };
    check();
    document.addEventListener('visibilitychange', check);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', check);
    };
  }, [pageCommit, fetchBuild]);

  return newer;
}
