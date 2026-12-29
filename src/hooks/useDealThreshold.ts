import { useCallback, useEffect, useRef, useState } from 'react';
import type { DataBackend } from '../data/types';
import { readStoredJson, removeStored, writeStored } from '../lib/storage';
import { DEFAULT_DEAL_THRESHOLD, clampThreshold, isValidThreshold } from '../lib/deals';
import { dealSaveError } from '../lib/dealSaveError';
import {
  browserPage,
  createThresholdSaver,
  type PageEvents,
  type ThresholdSaver,
  type UnsavedStore,
} from '../lib/thresholdSaver';

/** This device's copy of the global percentage: the first render's value, and the only copy without a backend that keeps it. */
export const DEAL_THRESHOLD_CACHE_KEY = 'bt.deals.threshold.v1';
/** A value this device changed that the account has not confirmed, per account (LT.DEAL-SAVE-PHONE). */
export const DEAL_THRESHOLD_UNSAVED_KEY = 'bt.deals.threshold.unsaved.v1';

const readCached = (): number => {
  const stored = readStoredJson<unknown>(DEAL_THRESHOLD_CACHE_KEY, DEFAULT_DEAL_THRESHOLD);
  return isValidThreshold(stored) ? stored : DEFAULT_DEAL_THRESHOLD;
};

/** The unconfirmed value of one account, in this device's storage. */
export const unsavedStoreFor = (account: string): UnsavedStore => {
  const key = `${DEAL_THRESHOLD_UNSAVED_KEY}.${account}`;
  return {
    read() {
      const stored = readStoredJson<unknown>(key, null);
      return isValidThreshold(stored) ? stored : null;
    },
    write(value) {
      if (value === null) removeStored(key);
      else writeStored(key, value);
    },
  };
};

/**
 * The account's global deal percentage (LT.DEALS): stored in userSettings/{uid}
 * through the backend (Firestore), cached on the device. A backend without the
 * setting (the Drive copy) keeps it on the device only; Demo Mode changes it in
 * memory and saves nothing.
 *
 * LT.DEAL-SAVE-PHONE: a change is written after a short pause, or at once when the page
 * is hidden or this hook unmounts (a phone that locks inside the pause never runs a bare
 * timer); one the account has not confirmed is sent again at the next start and is not
 * replaced by an older stored value; a refused save is shown in `error`.
 */
export function useDealThreshold(
  backend: DataBackend | null,
  isDemoMode: boolean,
  account: string | null = null,
  page?: PageEvents
) {
  const [threshold, setThresholdState] = useState<number>(() =>
    isDemoMode ? DEFAULT_DEAL_THRESHOLD : readCached()
  );
  const [error, setError] = useState<string | null>(null);
  const saverRef = useRef<ThresholdSaver | null>(null);

  // Into or out of Demo Mode: the demo starts at the default, the account at this device's copy.
  useEffect(() => {
    setThresholdState(isDemoMode ? DEFAULT_DEAL_THRESHOLD : readCached());
  }, [isDemoMode]);

  // The saver of this account's backend. Its cleanup sends a waiting change at once (unmount,
  // another account), and resume() sends what an earlier visit left unconfirmed.
  useEffect(() => {
    saverRef.current = null;
    if (!backend?.saveDealThreshold || isDemoMode || !account) return;
    const saver = createThresholdSaver({
      save: (value) => backend.saveDealThreshold!(value),
      store: unsavedStoreFor(account),
      onError: (err) => {
        if (err === null) {
          setError(null);
          return;
        }
        console.error('Saving the deal percentage failed', err);
        setError(dealSaveError(err, 'your deal percentage', true));
      },
      page: page ?? browserPage(),
    });
    saverRef.current = saver;
    saver.resume();
    return () => {
      saver.dispose();
      if (saverRef.current === saver) saverRef.current = null;
    };
  }, [backend, isDemoMode, account, page]);

  useEffect(() => {
    if (!backend || isDemoMode || !backend.subscribeDealThreshold) return;
    return backend.subscribeDealThreshold(
      (stored) => {
        // A change of this device that the account has not confirmed is newer than what it stores.
        if (saverRef.current?.dirty() || stored === null) return;
        setThresholdState(stored);
        writeStored(DEAL_THRESHOLD_CACHE_KEY, stored);
      },
      (err) => {
        console.error('Deal percentage subscription failed', err);
        setError('Could not load your deal percentage. Using the copy on this device.');
      }
    );
  }, [backend, isDemoMode]);

  const setThreshold = useCallback(
    (value: unknown) => {
      const next = clampThreshold(value);
      setThresholdState(next);
      if (isDemoMode) return;
      writeStored(DEAL_THRESHOLD_CACHE_KEY, next);
      saverRef.current?.queue(next);
    },
    [isDemoMode]
  );

  return { threshold, setThreshold, error };
}
