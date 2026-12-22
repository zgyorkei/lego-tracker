import { useCallback, useEffect, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import type { AuthUser } from '../data/types';
import { getDb } from '../lib/firebase';
import { desktopConfig, isDesktopApp } from '../lib/platform';
import type { DesktopDriveBridge, DriveRefresh } from '../../lib/drive/bridge';
import {
  DESKTOP_STATUS_COLLECTION,
  HEARTBEAT_MS,
  REFRESH_REQUESTS_COLLECTION,
  isDesktopOnline,
  refreshJobs,
  requestSetIds,
  shouldClaim,
  type DailyRunAction,
  type DelegateOutcome,
  type RefreshKind,
  type RefreshRequest,
} from '../lib/desktopWorker';
import {
  browserPageVisibility,
  startDesktopSeenReader,
  type DesktopSeenReader,
  type PageVisibility,
} from '../lib/desktopSeen';

/** Runs one claimed request on the desktop. Resolves when the refresh has finished. */
export type RunRefresh = (kind: RefreshKind, setIds: string[]) => Promise<void>;

/** The Firestore functions desktop-kit's jobs use, from this app's own SDK (never a second copy). */
const JOBS_API = {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
};

/**
 * One plain read of the desktop's heartbeat, `desktopStatus/<uid>.lastSeenAt` (no listener: a live one cost every
 * open client a read per heartbeat). A missing document, a missing rule or being offline reads as no desktop (null).
 */
async function readDesktopSeen(uid: string): Promise<string | null> {
  try {
    const snap = await getDoc(doc(getDb(), DESKTOP_STATUS_COLLECTION, uid));
    const seen = snap.data()?.lastSeenAt;
    return typeof seen === 'string' ? seen : null;
  } catch {
    return null;
  }
}

/**
 * The website's view of the desktop's heartbeat, read on demand (src/lib/desktopSeen.ts): when the page is shown,
 * every 5 minutes while it stays shown, and through the returned `readNow` right before a hand-off. `page` is the
 * browser's unless a test passes its own.
 */
export function watchDesktopSeen(
  uid: string,
  onSeen: (lastSeenAt: string | null) => void,
  page: PageVisibility | null = browserPageVisibility()
): DesktopSeenReader {
  return startDesktopSeenReader({ read: () => readDesktopSeen(uid), onSeen, page });
}

/**
 * The hand-off's check: reads the desktop's heartbeat now, and only a desktop seen recently gets the request
 * ("unavailable" otherwise: the caller goes its own way and no request is written). `hand` gets the heartbeat read.
 */
export async function delegateWhenOnline(
  readSeen: () => Promise<string | null>,
  hand: (lastSeenAt: string | null) => Promise<DelegateOutcome>
): Promise<DelegateOutcome> {
  const seen = await readSeen();
  return isDesktopOnline(seen) ? hand(seen) : 'unavailable';
}

/**
 * Desktop scheduler: makes sure today's 4AM refresh exists as a request (see
 * dailyRunAction). The worker in whichever desktop claims it first runs it, so
 * with several machines signed in it runs once. "done" means some desktop
 * finished today's run and the caller can stop checking for the day.
 */
export async function scheduleDailyRun(
  uid: string,
  day: string,
  setIds: string[]
): Promise<DailyRunAction> {
  return refreshJobs(JOBS_API, getDb()).scheduleDaily(uid, day, 'prices', {
    setIds: requestSetIds(setIds),
  });
}

/** One refresh for the desktop to run, from whichever channel asked. */
export interface RefreshJob {
  kind: RefreshKind;
  setIds: string[];
  /** Takes the job (a Firestore claim); false: another desktop has it, or it lapsed. */
  claim(): Promise<boolean>;
  finish(outcome: 'done' | 'failed', error?: string): Promise<void>;
}

/** Where refresh jobs come from: the website's Firestore requests, or Drive ops. */
export interface WorkerChannel {
  /** Starts delivering jobs; returns the stop. */
  start(submit: (job: RefreshJob) => void): () => void;
}

/**
 * Runs the jobs the channels deliver, one at a time whichever channel asked
 * (they drive a single browser tab): claim, run, then finish as done or
 * failed. `getRun` is read per job, so the latest refresh function runs.
 * Returns the stop.
 */
export function serveRefreshes(
  channels: WorkerChannel[],
  getRun: () => RunRefresh | undefined
): () => void {
  let queue: Promise<void> = Promise.resolve();
  const submit = (job: RefreshJob) => {
    queue = queue.then(async () => {
      if (!(await job.claim())) return;
      try {
        const run = getRun();
        if (!run) throw new Error('The desktop app is not ready to refresh');
        await run(job.kind, job.setIds);
        await job.finish('done');
      } catch (err) {
        console.error('Refresh request failed', err);
        await job.finish('failed', String((err as Error)?.message || err)).catch(() => {});
      }
    });
  };
  const stops = channels.map((c) => c.start(submit));
  return () => stops.forEach((stop) => stop());
}

/**
 * Today's protocol: heartbeat in desktopStatus, claims on refreshRequests. Not desktop-kit's jobs.serve: that claims
 * in a queue of its own, and here a request is claimed only when the one run queue it shares with the Drive mailbox
 * reaches it, so a desktop busy with a Drive refresh lets the website fall back after CLAIM_TIMEOUT_MS as before.
 */
export function firestoreChannel(uid: string): WorkerChannel {
  return {
    start(submit) {
      const db = getDb();
      const beat = () =>
        setDoc(doc(db, DESKTOP_STATUS_COLLECTION, uid), {
          lastSeenAt: new Date().toISOString(),
        }).catch((err) =>
          console.warn(
            'Desktop heartbeat failed (is the desktopStatus rule in the Firebase store?)',
            err
          )
        );
      void beat();
      const timer = setInterval(() => void beat(), HEARTBEAT_MS);
      const inFlight = new Set<string>();

      const job = (id: string, req: RefreshRequest): RefreshJob => {
        const ref = doc(db, REFRESH_REQUESTS_COLLECTION, id);
        return {
          kind: req.kind,
          setIds: req.setIds,
          async claim() {
            try {
              return await runTransaction(db, async (tx) => {
                const snap = await tx.get(ref);
                if (!shouldClaim(snap.data() as RefreshRequest | undefined)) return false;
                tx.update(ref, { status: 'running', claimedAt: new Date().toISOString() });
                return true;
              });
            } catch (err) {
              console.warn('Could not claim refresh request', id, err);
              return false;
            } finally {
              inFlight.delete(id);
            }
          },
          async finish(outcome, error) {
            await updateDoc(ref, {
              status: outcome,
              finishedAt: new Date().toISOString(),
              ...(error ? { error: error.slice(0, 300) } : {}),
            });
          },
        };
      };

      const pending = query(
        collection(db, REFRESH_REQUESTS_COLLECTION),
        where('userId', '==', uid),
        where('status', '==', 'pending')
      );
      const unsubscribe = onSnapshot(
        pending,
        (snap) => {
          snap.docs.forEach((d) => {
            const req = d.data() as RefreshRequest;
            if (inFlight.has(d.id) || !shouldClaim(req)) return;
            inFlight.add(d.id);
            submit(job(d.id, req));
          });
        },
        (err) =>
          console.warn(
            'Refresh request subscription failed (is the refreshRequests rule in the Firebase store?)',
            err
          )
      );
      return () => {
        clearInterval(timer);
        unsubscribe();
      };
    },
  };
}

/**
 * Refreshes a website asked for through the Google Drive mailbox (the main
 * process reads them, desktop/src/drive/inbox.ts); each one's progress goes
 * back as a reply file. This desktop is the only one reading them.
 */
function driveChannel(drive: DesktopDriveBridge): WorkerChannel {
  return {
    start(submit) {
      let stopped = false;
      const take = (r: DriveRefresh) => {
        if (stopped) return;
        submit({
          kind: r.kind,
          setIds: r.setIds,
          async claim() {
            await drive.reply(r.requestId, 'running').catch(() => {});
            return true;
          },
          finish: (outcome, error) => drive.reply(r.requestId, outcome, error),
        });
      };
      void drive.takeRefreshes().then(
        (list) => list.forEach(take),
        () => {}
      );
      const off = drive.onRefresh(take);
      return () => {
        stopped = true;
        off();
      };
    },
  };
}

/**
 * The desktop app as the website's scraper (see src/lib/desktopWorker.ts).
 *
 * In the desktop app it works through the refreshes the website asks for
 * with `run`, one at a time whichever channel they come by: Firestore
 * requests (with Firebase; it also keeps the heartbeat going) and the Google
 * Drive mailbox (`driveUser`, when Drive is on). On the website it tracks
 * whether the desktop is online and offers `delegate`, which hands a refresh
 * to it and resolves "done" when the desktop did the work, or "failed" /
 * "unavailable" when the caller should fall back to its own (Gemini) path.
 * The desktop's heartbeat is read on demand (see watchDesktopSeen), never watched.
 *
 * Inert in Demo Mode and when signed out.
 */
export function useDesktopWorker(
  user: AuthUser | null,
  isDemoMode: boolean,
  run?: RunRefresh,
  { driveUser = null }: { driveUser?: AuthUser | null } = {}
) {
  const active = Boolean(user) && !isDemoMode;
  const uid = user?.uid ?? null;

  // ---- Desktop role -------------------------------------------------------

  const runRef = useRef(run);
  useEffect(() => {
    runRef.current = run;
  });

  const drive = isDesktopApp ? window.legoTrackerDesktop?.drive : undefined;
  const driveActive = Boolean(drive && driveUser && desktopConfig?.storage?.drive) && !isDemoMode;

  useEffect(() => {
    if (!isDesktopApp) return;
    const channels: WorkerChannel[] = [];
    if (active && uid) channels.push(firestoreChannel(uid));
    if (driveActive && drive) channels.push(driveChannel(drive));
    if (!channels.length) return;
    return serveRefreshes(channels, () => runRef.current);
  }, [active, uid, driveActive, drive]);
  // ---- Website role -------------------------------------------------------

  const [lastSeenAt, setLastSeenAt] = useState<string | null>(null);
  const lastSeenRef = useRef<string | null>(null);
  const readerRef = useRef<DesktopSeenReader | null>(null);

  // No listener (LT.FIRESTORE-QUOTA.FIX-3): the heartbeat is read when the page is shown, at most every 5 minutes
  // while it stays shown, and right before a hand-off; `lastSeenAt` is the last value read.
  useEffect(() => {
    if (!active || isDesktopApp || !uid) {
      setLastSeenAt(null);
      lastSeenRef.current = null;
      return;
    }
    const reader = watchDesktopSeen(uid, (seen) => {
      lastSeenRef.current = seen;
      setLastSeenAt(seen);
    });
    readerRef.current = reader;
    return () => {
      reader.stop();
      if (readerRef.current === reader) readerRef.current = null;
    };
  }, [active, uid]);

  // The desktop's heartbeat, read now (so the state is fresh too), or the last one when no reader runs (Demo Mode).
  const seenNow = useCallback(
    (): Promise<string | null> =>
      readerRef.current ? readerRef.current.readNow() : Promise.resolve(lastSeenRef.current),
    []
  );

  // Stable identity: SetCard is memoised and receives this as a prop. The heartbeat is read right before the hand-off,
  // so a PC that came online (or went away) since the last read is judged on its current heartbeat. desktop-kit's
  // delegate writes the request, waits CLAIM_TIMEOUT_MS for a claim (then cancels it in a transaction) and
  // RUN_TIMEOUT_MS for the run, and deletes the request once it has served its purpose (the results are in the sets).
  const delegate = useCallback(
    async (kind: RefreshKind, setIds: string[]): Promise<DelegateOutcome> => {
      if (!uid || isDesktopApp || setIds.length === 0) return 'unavailable';
      return delegateWhenOnline(seenNow, (seen) =>
        refreshJobs(JOBS_API, getDb()).delegate(uid, kind, { setIds: requestSetIds(setIds) }, seen)
      );
    },
    [uid, seenNow]
  );

  // Website only: whether the desktop is online on its heartbeat read just now, for a click that decides where
  // a refresh goes (the shown `desktopOnline` can be 5 minutes old). Reads once at most 10 s apart.
  const checkDesktop = useCallback(async (): Promise<boolean> => {
    if (!uid || isDesktopApp) return false;
    return isDesktopOnline(await seenNow());
  }, [uid, seenNow]);

  return {
    /** Website only: whether a refresh would go to the desktop app, on the heartbeat last read. */
    desktopOnline: !isDesktopApp && isDesktopOnline(lastSeenAt),
    checkDesktop,
    delegate,
  };
}
