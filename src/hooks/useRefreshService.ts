import { useCallback, useEffect, useRef, useState } from 'react';
import {
  checkLocalService,
  fetchRefreshStatus,
  setServiceAccount,
  startServiceRefresh,
  type ServiceRefreshStatus,
  type ServiceView,
} from '../lib/localService';

/** How often the panel looks again: often while a refresh runs, else once a minute. */
const RUNNING_POLL_MS = 5_000;
const IDLE_POLL_MS = 60_000;

export interface RefreshServiceState {
  /** Null until the first health check has answered. */
  view: ServiceView | null;
  status: ServiceRefreshStatus | null;
  error: string | null;
  starting: boolean;
  refreshNow(): Promise<void>;
  refreshThisAccount(): Promise<void>;
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * The website's view of the local service's price refresh (src/lib/
 * localService.ts): polled while the page is visible. On the PC whose service
 * has no account yet, the signed-in Firebase account is named to it once, so
 * the 04:00 run knows whose sets to refresh.
 */
export function useRefreshService(uid: string | null, enabled: boolean): RefreshServiceState {
  const [view, setView] = useState<ServiceView | null>(null);
  const [status, setStatus] = useState<ServiceRefreshStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const runningRef = useRef(false);
  const namedRef = useRef<string | null>(null);

  const check = useCallback(async (): Promise<ServiceView> => {
    const next = await checkLocalService();
    setView(next);
    if (next.kind !== 'here') {
      setStatus(null);
      runningRef.current = false;
      return next;
    }
    try {
      const s = await fetchRefreshStatus();
      setStatus(s);
      runningRef.current = s.running != null;
      setError(null);
    } catch (e) {
      setError(messageOf(e));
    }
    return next;
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (document.visibilityState === 'visible') await check();
      if (!stopped) timer = setTimeout(tick, runningRef.current ? RUNNING_POLL_MS : IDLE_POLL_MS);
    };
    void tick();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, check]);

  useEffect(() => {
    if (!enabled || !uid || view?.kind !== 'here' || !status || status.account) return;
    if (namedRef.current === uid) return;
    namedRef.current = uid;
    setServiceAccount(uid)
      .then(() => check())
      .catch((e) => setError(messageOf(e)));
  }, [enabled, uid, view, status, check]);

  const refreshNow = useCallback(async () => {
    setStarting(true);
    setError(null);
    try {
      // Health-checked: only this PC's running service is asked.
      if ((await check()).kind !== 'here') return;
      await startServiceRefresh();
      const s = await fetchRefreshStatus();
      setStatus(s);
      runningRef.current = s.running != null;
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setStarting(false);
    }
  }, [check]);

  const refreshThisAccount = useCallback(async () => {
    if (!uid) return;
    setError(null);
    try {
      await setServiceAccount(uid, true);
      await check();
    } catch (e) {
      setError(messageOf(e));
    }
  }, [uid, check]);

  return { view, status, error, starting, refreshNow, refreshThisAccount };
}
