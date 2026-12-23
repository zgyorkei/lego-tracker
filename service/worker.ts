// Brick Tracker's local service as the website's scraper (CHROME.LT.WORKER):
// what the desktop app's worker does (src/hooks/useDesktopWorker.ts, protocol
// in src/lib/desktopWorker.ts), with no window open, on the machine that holds
// the app's lease.
//
//   - desktopStatus/{uid} { lastSeenAt } every 4 minutes (HEARTBEAT_MS), so the
//     website hands its refreshes over instead of asking Gemini;
//   - the account's pending refreshRequests, read every 60 s (REST has no
//     listener; the website waits 90 s for a claim), each handed to the job,
//     which claims it when its turn comes and runs it with the service's
//     browser (service/refresh.ts). A desktop app's fixed-id 04:00 request is
//     one of them.
//
// Firestore is the lease's service account (service/firestoreRest.ts), the
// same as the 04:00 run: no sign-in in a window, no key store.

import {
  DESKTOP_STATUS_COLLECTION,
  HEARTBEAT_MS,
  REFRESH_REQUESTS_COLLECTION,
  shouldClaim,
  type RefreshRequest,
} from '../src/lib/desktopWorker';
import { isFirestoreQuotaError, type QuotaMemory } from '../src/lib/quotaReset';
import type { FirestoreRest } from './firestoreRest';
import type { RefreshJob } from './refresh';

/**
 * How often the pending requests are read (LT.FIRESTORE-QUOTA.FIX-1: 15 s was 5,760 reads a day, 11.5% of the free
 * 50,000; a minute is 1,440). It must stay below the website's claim wait (CLAIM_TIMEOUT_MS, 90 s in
 * src/lib/desktopWorker.ts), or a request would be cancelled before the next poll could see it.
 */
export const POLL_MS = 60_000;

export interface WorkerDeps {
  store: () => FirestoreRest;
  job: Pick<RefreshJob, 'account' | 'runRequest'>;
  log: { warn(message: string): void };
  /** The service's own: aborted when it stops (the lease moved, or the service was turned off). */
  signal: AbortSignal;
  now?: () => Date;
  heartbeatMs?: number;
  pollMs?: number;
  /**
   * The free quota being used up (LT.FIRESTORE-QUOTA.FIX-8): while it is out the
   * heartbeat and the poll send nothing (every call would be refused, and the
   * poll alone is 1,440 a day), and say nothing: the service's status line and one
   * log line, written when the memory changes, already do. A request the website
   * hands over meanwhile finds no heartbeat after 10 minutes and uses Gemini.
   */
  quota?: QuotaMemory;
}

const firstLine = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 300);

export function startRequestWorker(deps: WorkerDeps) {
  const now = deps.now ?? (() => new Date());
  let uid: string | null = null;
  // Handed to the job and not settled yet: a later poll leaves them alone.
  const handed = new Set<string>();
  // Said once until it changes, not every poll while Firestore is out of reach.
  let lastWarning = '';
  const warn = (what: string, e: unknown) => {
    const line = `${what} (${firstLine(e)})`;
    if (line === lastWarning) return;
    lastWarning = line;
    deps.log.warn(`prices: ${line}`);
  };

  /** The heartbeat; it also looks the account up again, so a newly named one is served. */
  const beat = async () => {
    if (deps.signal.aborted || deps.quota?.out()) return;
    try {
      uid = (await deps.job.account())?.uid ?? null;
      if (!uid) return;
      await deps.store().commit([
        {
          path: `${DESKTOP_STATUS_COLLECTION}/${uid}`,
          fields: { lastSeenAt: now().toISOString() },
        },
      ]);
      lastWarning = '';
    } catch (e) {
      if (isFirestoreQuotaError(e)) return;
      warn('the heartbeat could not be written', e);
    }
  };

  let polling = false;
  const poll = async () => {
    if (deps.signal.aborted || !uid || polling || deps.quota?.out()) return;
    polling = true;
    try {
      const pending = await deps.store().where(REFRESH_REQUESTS_COLLECTION, {
        userId: uid,
        status: 'pending',
      });
      for (const doc of pending) {
        const { status, requestedAt } = doc.data;
        const fresh =
          typeof requestedAt === 'string' &&
          shouldClaim({ status: status as RefreshRequest['status'], requestedAt }, now().getTime());
        if (handed.has(doc.id) || !fresh) continue;
        handed.add(doc.id);
        void deps.job
          .runRequest(doc.id, deps.signal)
          .catch(() => {})
          .finally(() => handed.delete(doc.id));
      }
    } catch (e) {
      if (!isFirestoreQuotaError(e)) warn('the refresh requests could not be read', e);
    } finally {
      polling = false;
    }
  };

  const started = beat().then(poll);
  const beatTimer = setInterval(() => void beat(), deps.heartbeatMs ?? HEARTBEAT_MS);
  const pollTimer = setInterval(() => void poll(), deps.pollMs ?? POLL_MS);
  const stop = () => {
    clearInterval(beatTimer);
    clearInterval(pollTimer);
  };
  if (deps.signal.aborted) stop();
  else deps.signal.addEventListener('abort', stop, { once: true });
  return { started, beat, poll, stop };
}
