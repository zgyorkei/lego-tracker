import { useCallback, useEffect, useRef, useState } from 'react';
import { DEMO_MAGAZINES } from '../demoData';
import {
  fetchMagazineCatalog,
  markMagazinesSeen,
  type MagazineCatalog,
  type MagazineIssue,
} from '../lib/magazines';

/** How often this PC's service is asked again while the page shows (it reads the shop once a day). */
const POLL_MS = 10 * 60_000;

/**
 * Where the list comes from: this PC's bt-magazines (`service`), Demo Mode's made-up issues (`demo`), nowhere on
 * this device (`none`: a phone, a PC without the service), or still asking.
 */
export type MagazineSource = 'checking' | 'service' | 'demo' | 'none';

export interface MagazinesState {
  source: MagazineSource;
  issues: MagazineIssue[];
  /** This PC's new issues not looked at yet (empty without the service). */
  unseen: string[];
  /** When the list was read from the shop. */
  readAt: string | null;
  /** The new issues looked at (all without ids), on this PC's service. */
  markSeen(ids?: string[]): void;
  reload(): void;
}

/**
 * LT.MAGAZINES.MAKE: the Magazines view's data, read-only: the catalog from bt-magazines on this PC while it
 * answers, with BrickBudget's wanted and bought on each issue. Nothing is written but the new-issue mark (POST /seen).
 */
export function useMagazines(isDemoMode: boolean, active: boolean): MagazinesState {
  const [catalog, setCatalog] = useState<MagazineCatalog | null>(null);
  const [asked, setAsked] = useState(false);
  const [demoUnseen, setDemoUnseen] = useState<string[]>(DEMO_MAGAZINES.unseen);
  const loadingRef = useRef(false);

  const load = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    try {
      setCatalog(await fetchMagazineCatalog());
    } finally {
      loadingRef.current = false;
      setAsked(true);
    }
  }, []);

  // This PC's service: on start, when the page shows again, and every few minutes while it shows.
  useEffect(() => {
    if (!active || isDemoMode) return;
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, POLL_MS);
    const onShow = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onShow);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [active, isDemoMode, load]);

  const markSeen = useCallback(
    (ids?: string[]) => {
      const gone = (list: string[]) => (ids ? list.filter((id) => !ids.includes(id)) : []);
      if (isDemoMode) {
        setDemoUnseen(gone);
        return;
      }
      setCatalog((c) => (c ? { ...c, unseen: gone(c.unseen) } : c));
      void markMagazinesSeen(ids);
    },
    [isDemoMode]
  );

  const reload = useCallback(() => void load(), [load]);

  if (isDemoMode) {
    return {
      source: 'demo',
      issues: DEMO_MAGAZINES.issues,
      unseen: demoUnseen,
      readAt: DEMO_MAGAZINES.lastSuccessAt,
      markSeen,
      reload,
    };
  }
  return {
    source: catalog ? 'service' : asked ? 'none' : 'checking',
    issues: catalog?.issues ?? [],
    unseen: catalog?.unseen ?? [],
    readAt: catalog?.lastSuccessAt ?? null,
    markSeen,
    reload,
  };
}
