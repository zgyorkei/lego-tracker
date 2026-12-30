import { useCallback, useEffect, useRef, useState } from 'react';
import type { LegoSet } from '../types';
import { lookupFetch } from '../lib/platform';
import { readStoredJson, removeStored, writeStored } from '../lib/storage';
import {
  BACKFILL_BATCH_PAUSE_MS,
  IDLE_BACKFILL,
  THEME_TRIED_KEY,
  THEME_TRIED_OLD_KEYS,
  countThemeBackfill,
  pruneTried,
  readTheme,
  runBackfillBatch,
  sanitizeTried,
  withoutErrors,
  type BackfillProblem,
  type BackfillStatus,
  type TriedMap,
} from '../lib/themeBackfill';

/** After the page opens: the first reads wait, so they do not compete with its own start-up. */
export const BACKFILL_START_DELAY_MS = 5_000;

/** A function, so each check reads the page's state afresh. */
const pageHidden = (): boolean => document.visibilityState === 'hidden';

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** A failed write stays stopped for the visit: the next set would meet the same refusal. */
const isStickyProblem = (problem: BackfillProblem | null): boolean =>
  problem === 'refused' || problem === 'save-failed';

/** The device's record of what was tried, read once (the old key of an earlier build dropped). */
function loadTried(ref: { current: TriedMap | null }): TriedMap {
  if (!ref.current) {
    for (const key of THEME_TRIED_OLD_KEYS) removeStored(key);
    ref.current = sanitizeTried(readStoredJson(THEME_TRIED_KEY, {}));
  }
  return ref.current;
}

export interface ThemeBackfill {
  /** Where the fill is (the line under the toolbar reads it, `backfillLine` has the words). */
  status: BackfillStatus;
  /** "Read themes now": starts a pass at once, asking again the sets whose read failed lately. */
  start: () => void;
}

/**
 * LT.THEME-AUTO: files the sets that have no theme yet under the theme LEGO.com or Brickset
 * names (src/lib/themeBackfill.ts has the rules), a few at a time while the page is visible.
 * It starts when the page opens with its sets loaded and when it becomes visible again, runs a
 * batch of 8 and goes on with the next one a minute later until nothing is due; a failed read or
 * an unconfirmed write stops it for this visit (the record of what was tried, on the device,
 * keeps the same set from being asked again for an hour, or a week when no source names a theme).
 * There is no polling: nothing runs when nothing is due, and a set's lookup happens once.
 *
 * LT.THEME.PHONE-MISSING: it says where it is (`status`: reading 3 of 41, or why it stopped,
 * which used to be only a console warning, invisible on a phone) and can be started by hand
 * (`start`). A refused write (the rules in the Firebase project older than the app) is not tried
 * again until the user asks, so it does not retry set after set.
 *
 * `enabled` is off in Demo Mode, while the sets load and after a load error. `updateSet` is
 * useSets' own, so the write is the card's own (one `{ theme }` update, kept by Firestore's offline
 * copy when the server does not answer).
 */
export function useThemeBackfill(
  sets: LegoSet[],
  updateSet: (id: string, updates: Partial<LegoSet>) => Promise<void>,
  enabled: boolean
): ThemeBackfill {
  const setsRef = useRef(sets);
  setsRef.current = sets;
  const updateRef = useRef(updateSet);
  updateRef.current = updateSet;
  const triedRef = useRef<TriedMap | null>(null);
  const stickyRef = useRef<BackfillProblem | null>(null);
  const startRef = useRef<() => void>(() => {});
  const [status, setStatus] = useState<BackfillStatus>(IDLE_BACKFILL);

  // The number of sets that wait for a theme follows the sets (a theme arriving through the
  // snapshot, a set added or deleted), whatever the run is doing.
  useEffect(() => {
    if (!enabled) return;
    const due = countThemeBackfill(sets, pruneTried(loadTried(triedRef), sets), Date.now());
    setStatus((s) => (s.due === due ? s : { ...s, due, total: Math.max(s.total, due) }));
  }, [sets, enabled]);

  useEffect(() => {
    if (!enabled) return;
    loadTried(triedRef);
    let cancelled = false;
    let running = false;
    let halted = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const dueNow = () =>
      countThemeBackfill(
        setsRef.current,
        pruneTried(triedRef.current ?? {}, setsRef.current),
        Date.now()
      );

    const report = (phase: BackfillStatus['phase'], problem: BackfillProblem | null = null) => {
      const due = dueNow();
      setStatus((s) => {
        const fresh = s.phase === 'idle' || s.phase === 'stopped';
        return {
          phase,
          due,
          total: phase === 'idle' ? 0 : fresh ? due : Math.max(s.total, due),
          problem,
        };
      });
    };

    const schedule = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => void pass(), ms);
      report(dueNow() > 0 ? 'waiting' : 'idle');
    };

    const pass = async () => {
      if (cancelled || running || halted || pageHidden()) return;
      const now = Date.now();
      const current = setsRef.current;
      const tried = pruneTried(triedRef.current ?? {}, current);
      if (countThemeBackfill(current, tried, now) === 0) {
        report('idle');
        return;
      }
      running = true;
      report('reading');
      let problem: BackfillProblem | null = null;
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
            report('reading');
          },
        });
        triedRef.current = result.tried;
        writeStored(THEME_TRIED_KEY, result.tried);
        if (result.stopped === 'halted') {
          halted = true;
          problem = result.problem ?? 'server';
        }
      } catch (e) {
        halted = true;
        problem = 'server';
        console.warn('The theme backfill stopped', e);
      } finally {
        running = false;
      }
      if (problem && isStickyProblem(problem)) stickyRef.current = problem;
      if (cancelled) return;
      if (halted) {
        report('stopped', problem);
        return;
      }
      // Hidden: the next visit starts it again. Otherwise on to the next batch.
      if (!pageHidden() && dueNow() > 0) schedule(BACKFILL_BATCH_PAUSE_MS);
      else report(dueNow() > 0 ? 'waiting' : 'idle');
    };

    // A visit that comes back to the page tries again after a stop, which the record of what was
    // tried keeps to one read per set an hour. A refused write waits for "Read themes now".
    const onVisible = () => {
      if (pageHidden() || stickyRef.current) return;
      halted = false;
      schedule(BACKFILL_START_DELAY_MS);
    };

    startRef.current = () => {
      if (running) return;
      // The user asked: ask again the sets whose read failed lately, and try writing again.
      stickyRef.current = null;
      halted = false;
      triedRef.current = withoutErrors(triedRef.current ?? {});
      writeStored(THEME_TRIED_KEY, triedRef.current);
      schedule(0);
    };

    document.addEventListener('visibilitychange', onVisible);
    if (stickyRef.current) {
      // The effect restarted (a failed write turns `enabled` off until the next snapshot): the
      // refusal stands.
      halted = true;
      report('stopped', stickyRef.current);
    } else {
      schedule(BACKFILL_START_DELAY_MS);
    }
    return () => {
      cancelled = true;
      clearTimeout(timer);
      startRef.current = () => {};
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled]);

  const start = useCallback(() => startRef.current(), []);
  return { status, start };
}
