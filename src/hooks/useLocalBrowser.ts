import { useEffect, useState, useSyncExternalStore } from 'react';
import { checkLookupService, checkServiceGemini } from '../lib/localService';
import {
  isDesktopApp,
  localBrowser,
  setLookupServiceUp,
  subscribeLocalBrowser,
  type LocalBrowser,
} from '../lib/platform';

/** How often the website looks for the lookup service again while the page is visible. */
const POLL_MS = 60_000;

/**
 * Who reads the shops with a real browser (src/lib/platform.ts): the desktop
 * app, the local service on this PC, or nobody. On the website, while
 * `watch` is on, the service's health route is asked at once, every minute
 * while the page is visible and when it becomes visible again.
 */
export function useLocalBrowser(watch: boolean): LocalBrowser {
  useEffect(() => {
    if (!watch || isDesktopApp) return;
    let stopped = false;
    const check = async () => {
      if (document.visibilityState !== 'visible') return;
      const up = await checkLookupService();
      if (!stopped) setLookupServiceUp(up);
    };
    void check();
    const timer = setInterval(() => void check(), POLL_MS);
    const onVisible = () => void check();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      setLookupServiceUp(false);
    };
  }, [watch]);
  return useSyncExternalStore(subscribeLocalBrowser, localBrowser);
}

/**
 * Whether the local service has a Gemini key to teach with, asked each time
 * `ask` turns on (the Price Sources dialog opens with the service up): null
 * until it first answers, or when it does not.
 */
export function useServiceGemini(ask: boolean): boolean | null {
  const [gemini, setGemini] = useState<boolean | null>(null);
  useEffect(() => {
    if (!ask) return;
    let stopped = false;
    void checkServiceGemini().then((answer) => {
      if (!stopped) setGemini(answer);
    });
    return () => {
      stopped = true;
    };
  }, [ask]);
  return gemini;
}
