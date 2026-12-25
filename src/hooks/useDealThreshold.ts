import { useCallback, useEffect, useRef, useState } from 'react';
import type { DataBackend } from '../data/types';
import { readStoredJson, writeStored } from '../lib/storage';
import { DEFAULT_DEAL_THRESHOLD, clampThreshold, isValidThreshold } from '../lib/deals';

/** This device's copy of the global percentage: the first render's value, and the only copy without a backend that keeps it. */
export const DEAL_THRESHOLD_CACHE_KEY = 'bt.deals.threshold.v1';

// The stepper saves on every click, so the write waits for a pause: one write per change, not per click.
const SAVE_DEBOUNCE_MS = 700;

const readCached = (): number => {
  const stored = readStoredJson<unknown>(DEAL_THRESHOLD_CACHE_KEY, DEFAULT_DEAL_THRESHOLD);
  return isValidThreshold(stored) ? stored : DEFAULT_DEAL_THRESHOLD;
};

/**
 * The account's global deal percentage (LT.DEALS): stored in userSettings/{uid}
 * through the backend (Firestore), cached on the device. A backend without the
 * setting (the Drive copy) keeps it on the device only; Demo Mode changes it in
 * memory and saves nothing.
 */
export function useDealThreshold(backend: DataBackend | null, isDemoMode: boolean) {
  const [threshold, setThresholdState] = useState<number>(() =>
    isDemoMode ? DEFAULT_DEAL_THRESHOLD : readCached()
  );
  const [error, setError] = useState<string | null>(null);
  // A local change waiting to be written: a snapshot in that window carries the older value.
  const dirty = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveSeq = useRef(0);

  // Into or out of Demo Mode: the demo starts at the default, the account at this device's copy.
  useEffect(() => {
    setThresholdState(isDemoMode ? DEFAULT_DEAL_THRESHOLD : readCached());
  }, [isDemoMode]);

  useEffect(() => {
    if (!backend || isDemoMode || !backend.subscribeDealThreshold) return;
    return backend.subscribeDealThreshold(
      (stored) => {
        if (dirty.current || stored === null) return;
        setThresholdState(stored);
        writeStored(DEAL_THRESHOLD_CACHE_KEY, stored);
      },
      (err) => {
        console.error('Deal percentage subscription failed', err);
        setError('Could not load your deal percentage. Using the copy on this device.');
      }
    );
  }, [backend, isDemoMode]);

  useEffect(
    () => () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    },
    []
  );

  const setThreshold = useCallback(
    (value: unknown) => {
      const next = clampThreshold(value);
      setThresholdState(next);
      if (isDemoMode) return;
      writeStored(DEAL_THRESHOLD_CACHE_KEY, next);
      if (!backend?.saveDealThreshold) return;
      dirty.current = true;
      const seq = ++saveSeq.current;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(async () => {
        try {
          await backend.saveDealThreshold!(next);
          setError(null);
        } catch (err) {
          console.error('Saving the deal percentage failed', err);
          setError('Could not save your deal percentage. It is kept on this device only.');
        } finally {
          if (saveSeq.current === seq) dirty.current = false;
        }
      }, SAVE_DEBOUNCE_MS);
    },
    [backend, isDemoMode]
  );

  return { threshold, setThreshold, error };
}
