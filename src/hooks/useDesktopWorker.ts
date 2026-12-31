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
import {
  DESKTOP_STATUS_COLLECTION,
  delegateReported,
  errorText,
  isDesktopOnline,
  type DelegateOutcome,
  type RefreshKind,
  type RelayReport,
} from '../lib/desktopWorker';
import {
  browserPageVisibility,
  startDesktopSeenReader,
  type DesktopSeenReader,
  type PageVisibility,
} from '../lib/desktopSeen';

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
async function readDesktopSeen(
  uid: string,
  onProblem?: (problem: string | null) => void
): Promise<string | null> {
  try {
    const snap = await getDoc(doc(getDb(), DESKTOP_STATUS_COLLECTION, uid));
    const seen = snap.data()?.lastSeenAt;
    onProblem?.(null);
    return typeof seen === 'string' ? seen : null;
  } catch (err) {
    // LT.PHONE.LOOKUP-FEEDBACK: still "no PC" to the caller, but a lookup that finds none can say the read failed
    // (a stale deployed rules copy answers permission-denied) instead of "no PC was seen".
    onProblem?.(errorText(err));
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
  page: PageVisibility | null = browserPageVisibility(),
  onProblem?: (problem: string | null) => void
): DesktopSeenReader {
  return startDesktopSeenReader({ read: () => readDesktopSeen(uid, onProblem), onSeen, page });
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
 * `delegateWhenOnline` with the reason kept (LT.PHONE.LOOKUP-FEEDBACK): a desktop not seen lately is `no-pc`, with
 * the heartbeat read and, when that read itself failed (`problem`), the failure's code.
 */
export async function reportWhenOnline(
  readSeen: () => Promise<string | null>,
  hand: (lastSeenAt: string | null) => Promise<RelayReport>,
  problem: () => string | null = () => null
): Promise<RelayReport> {
  const seen = await readSeen();
  if (isDesktopOnline(seen)) return hand(seen);
  const why = problem();
  return {
    outcome: 'unavailable',
    reason: 'no-pc',
    lastSeenAt: seen,
    ...(why ? { error: why } : {}),
  };
}

/**
 * The website's side of the local scraper (see src/lib/desktopWorker.ts): it
 * tracks whether a PC running the local service (lt-prices) is online and
 * offers `delegate`, which hands a refresh to it and resolves "done" when it
 * did the work, or "failed" / "unavailable" when the caller should fall back to
 * its own (Gemini) path. The heartbeat is read on demand (see
 * watchDesktopSeen), never watched. The Electron desktop app's own side (its
 * claim queue, heartbeat writer and Drive channel) is retired, CHROME.RETIRE,
 * LT.FIRESTORE-QUOTA.FIX-9: the service's worker (service/worker.ts) serves
 * the requests now.
 *
 * Inert in Demo Mode and when signed out.
 */
export function useDesktopWorker(user: AuthUser | null, isDemoMode: boolean) {
  const active = Boolean(user) && !isDemoMode;
  const uid = user?.uid ?? null;

  const [lastSeenAt, setLastSeenAt] = useState<string | null>(null);
  const lastSeenRef = useRef<string | null>(null);
  const readerRef = useRef<DesktopSeenReader | null>(null);
  // Why the last heartbeat read failed (its code), or null: said by a lookup that finds no PC.
  const problemRef = useRef<string | null>(null);

  // No listener (LT.FIRESTORE-QUOTA.FIX-3): the heartbeat is read when the page is shown, at most every 5 minutes
  // while it stays shown, and right before a hand-off; `lastSeenAt` is the last value read.
  useEffect(() => {
    if (!active || !uid) {
      setLastSeenAt(null);
      lastSeenRef.current = null;
      return;
    }
    const reader = watchDesktopSeen(
      uid,
      (seen) => {
        lastSeenRef.current = seen;
        setLastSeenAt(seen);
      },
      undefined,
      (problem) => {
        problemRef.current = problem;
      }
    );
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
  // so a PC that came online (or went away) since the last read is judged on its current heartbeat. The hand-off
  // (`delegateReported`, desktop-kit's protocol with the reason kept) writes the request, waits CLAIM_TIMEOUT_MS for
  // a claim (then cancels it in a transaction) and RUN_TIMEOUT_MS for the run, and deletes the request once it has
  // served its purpose (the results are in the sets). The report says which of the ways it ended.
  const delegateReport = useCallback(
    async (kind: RefreshKind, setIds: string[]): Promise<RelayReport> => {
      if (!uid || setIds.length === 0) return { outcome: 'unavailable', reason: 'no-pc' };
      return reportWhenOnline(
        seenNow,
        (seen) => delegateReported(JOBS_API, getDb(), uid, kind, setIds, seen),
        () => problemRef.current
      );
    },
    [uid, seenNow]
  );

  // The outcome alone, for the batch refresh (Update All), which only needs to know whether the PC did the work.
  const delegate = useCallback(
    async (kind: RefreshKind, setIds: string[]): Promise<DelegateOutcome> =>
      (await delegateReport(kind, setIds)).outcome,
    [delegateReport]
  );

  // Whether the desktop is online on its heartbeat read just now, for a click that decides where
  // a refresh goes (the shown `desktopOnline` can be 5 minutes old). Reads once at most 10 s apart.
  const checkDesktop = useCallback(async (): Promise<boolean> => {
    if (!uid) return false;
    return isDesktopOnline(await seenNow());
  }, [uid, seenNow]);

  return {
    /** Whether a refresh would go to the desktop, on the heartbeat last read. */
    desktopOnline: isDesktopOnline(lastSeenAt),
    checkDesktop,
    delegate,
    /** `delegate` with the reason and what the PC found (a card's lookup says it). */
    delegateReport,
  };
}
