import { useEffect, useRef } from 'react';
import type { LegoSet } from '../types';
import { lookupFetch } from '../lib/platform';
import { readStoredJson, writeStored } from '../lib/storage';
import {
  BACKFILL_BATCH_PAUSE_MS,
  THEME_TRIED_KEY,
  countThemeBackfill,
  pruneTried,
  readTheme,
  runBackfillBatch,
  sanitizeTried,
  type TriedMap,
} from '../lib/themeBackfill';

/** After the page opens: the first reads wait, so they do not compete with its own start-up. */
export const BACKFILL_START_DELAY_MS = 5_000;

/** A function, so each check reads the page's state afresh. */
const pageHidden = (): boolean => document.visibilityState === 'hidden';

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * LT.THEME-AUTO: files the sets that have no theme yet under the theme LEGO.com or Brickset
 * names (src/lib/themeBackfill.ts has the rules), a few at a time while the page is visible.
 * It starts when the page opens with its sets loaded and when it becomes visible again, runs a
 * batch of 8 and goes on with the next one a minute later until nothing is due; a failed read or
 * an unconfirmed write stops it for this visit (the record of what was tried, on the device,
 * keeps the same set from being asked again for an hour, or a week when no source names a theme).
 * There is no polling: nothing runs when nothing is due, and a set's lookup happens once.
 *
 * `enabled` is off in Demo Mode, while the sets load and after a load error. `updateSet` is
 * useSets' own, so the write is the card's own (one `{ theme }` update, kept by Firestore's offline
 * copy when the server does not answer).
 */
export function useThemeBackfill(
  sets: LegoSet[],
  updateSet: (id: string, updates: Partial<LegoSet>) => Promise<void>,
  enabled: boolean
): void {
  const setsRef = useRef(sets);
  setsRef.current = sets;
  const updateRef = useRef(updateSet);
  updateRef.current = updateSet;
  const triedRef = useRef<TriedMap | null>(null);

  useEffect(() => {
    if (!enabled) return;
    if (!triedRef.current) triedRef.current = sanitizeTried(readStoredJson(THEME_TRIED_KEY, {}));
    let cancelled = false;
    let running = false;
    let halted = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const schedule = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => void pass(), ms);
    };

    const pass = async () => {
      if (cancelled || running || halted || pageHidden()) return;
      const now = Date.now();
      const current = setsRef.current;
      const tried = pruneTried(triedRef.current ?? {}, current);
      if (countThemeBackfill(current, tried, now) === 0) return;
      running = true;
      try {
        const result = await runBackfillBatch({
          sets: current,
          getSet: (id) => setsRef.current.find((s) => s.id === id),
          tried,
          now: Date.now,
          read: (setNumber) => readTheme(setNumber, (path) => lookupFetch(path)),
          save: (id, update) => updateRef.current(id, update),
          wait: delay,
          waitForSave: delay,
          cancelled: () => cancelled || pageHidden(),
          onTried: (next) => {
            triedRef.current = next;
            writeStored(THEME_TRIED_KEY, next);
          },
        });
        triedRef.current = result.tried;
        writeStored(THEME_TRIED_KEY, result.tried);
        if (result.stopped === 'halted') halted = true;
      } catch (e) {
        halted = true;
        console.warn('The theme backfill stopped', e);
      } finally {
        running = false;
      }
      // Hidden or unmounted: the next visit starts it again. Otherwise on to the next batch.
      if (!cancelled && !halted && !pageHidden()) {
        if (countThemeBackfill(setsRef.current, triedRef.current ?? {}, Date.now()) > 0) {
          schedule(BACKFILL_BATCH_PAUSE_MS);
        }
      }
    };

    // A visit that comes back to the page tries again after a stop, which the record of what was
    // tried keeps to one read per set an hour.
    const onVisible = () => {
      if (pageHidden()) return;
      halted = false;
      schedule(BACKFILL_START_DELAY_MS);
    };
    document.addEventListener('visibilitychange', onVisible);
    schedule(BACKFILL_START_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled]);
}
