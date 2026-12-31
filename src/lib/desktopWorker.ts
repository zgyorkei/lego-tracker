// ---------------------------------------------------------------------------
// The desktop app as the website's scraper.
//
// The desktop app reads shop pages with a real browser on the owner's home
// connection, which gets past bot checks that block Vercel's data-centre IPs,
// and spends no AI tokens. So when it is running, the website hands it the
// refresh instead of asking Gemini:
//
//   website  -> refreshRequests/{id}  status "pending"
//   desktop  -> claims it              status "running"   (transaction)
//   desktop  -> runs the refresh, writes the sets as usual
//   desktop  -> finishes it            status "done" | "failed"
//
// The website falls back to Gemini when the desktop has not been seen
// recently, does not claim the request in time (it then cancels it, also in a
// transaction, so the desktop cannot pick it up afterwards), or reports a
// failure. The protocol is desktop-kit's (desktop-kit/sync/jobs, made general
// from this file), kept here under this app's names with its own collections
// and payload (`setIds`), so the rules stay as they are; the Firestore side is
// in src/hooks/useDesktopWorker.ts.
// ---------------------------------------------------------------------------

import type { Firestore } from 'firebase/firestore';
import {
  JOB_TIMING,
  canCancel as jobCanCancel,
  createJobs,
  dailyJobAction,
  dailyJobId,
  isDesktopOnline as jobDesktopOnline,
  newJob,
  newJobId,
  outcomeFor as jobOutcomeFor,
  shouldClaim as jobShouldClaim,
  stalePendingMs,
  type DailyJobAction,
  type JobOutcome,
  type JobStatus,
  type JobTiming,
  type JobsApi,
} from 'desktop-kit/sync/jobs';
import { SCRAPER_UNAVAILABLE_STATUS } from '../../lib/scraperErrors';

export const DESKTOP_STATUS_COLLECTION = 'desktopStatus';
export const REFRESH_REQUESTS_COLLECTION = 'refreshRequests';

/**
 * desktop-kit's timing with this app's claim timeout (LT.FIRESTORE-QUOTA.FIX-1): the price service reads the
 * pending requests once a minute (service/worker.ts POLL_MS, REST has no listener), so the website waits 90 s for
 * a claim, not the kit's 45 s, which suits a listener that sees a request at once. The kit's default stays as it is
 * for the other apps; every helper and `createJobs` below is given this timing, so the page's wait, the daily
 * run's stale window and the service's claim rule agree.
 *
 * The heartbeat is 4 minutes and the online window 10 (LT.FIRESTORE-QUOTA.KIT-HEARTBEAT): the desktop app and the
 * price service write `desktopStatus/<uid>` half as often (360 writes a day, not 720). These are the kit's own
 * defaults since desktop-kit 0f22529, which the vendored copy (vendor/desktop-kit-0.2.1.tgz) holds too; they stay
 * set here so the numbers this page's reads depend on are visible beside it. The window must stay above the heartbeat plus SEEN_REFRESH_MS, the page's read
 * cadence (src/lib/desktopSeen.ts): a beat up to 4 minutes old that the page read up to 5 minutes ago (4 + 5 = 9) is
 * still inside 10, so the page does not show a running desktop as offline; desktopWorker.test.ts holds that.
 */
const TIMING: JobTiming = {
  ...JOB_TIMING,
  claimTimeoutMs: 90 * 1000,
  heartbeatMs: 4 * 60 * 1000,
  onlineWindowMs: 10 * 60 * 1000,
};

/** How often the desktop app says it is alive. */
export const HEARTBEAT_MS = TIMING.heartbeatMs;
/** A desktop not seen for this long is treated as offline. */
export const ONLINE_WINDOW_MS = TIMING.onlineWindowMs;
/** How long the website waits for the desktop to claim a request. */
export const CLAIM_TIMEOUT_MS = TIMING.claimTimeoutMs;
/** How long the website waits for a claimed request to finish. */
export const RUN_TIMEOUT_MS = TIMING.runTimeoutMs;
/** Pending requests older than this are never picked up (the website gave up). */
export const STALE_PENDING_MS = stalePendingMs(TIMING);

/** Matches the refreshRequests rule's cap. */
export const MAX_REQUEST_SETS = 500;

/**
 * all: set details and images, then market prices ("Update all").
 * details: set details and images only (a card's info refresh, new sets).
 * prices: market prices only (a card's price refresh).
 */
export type RefreshKind = 'all' | 'details' | 'prices';
export type RequestStatus = JobStatus;

export interface RefreshRequest {
  userId: string;
  kind: RefreshKind;
  setIds: string[];
  status: RequestStatus;
  requestedAt: string;
  claimedAt?: string;
  finishedAt?: string;
  error?: string;
  /**
   * What a finished run found (LT.PHONE.LOOKUP-FEEDBACK), written by the service beside `done`. Only the
   * service writes it, and nothing updates a finished request afterwards (the website deletes it), so the
   * rules' `hasOnly` list needs no entry for it; a request finished by an older service has none.
   */
  result?: RequestResult;
}

/**
 * What a run of a request found, per set it named (service/refresh.ts): a lookup that ended "done" can still have
 * found nothing, and the page says which. `found` + `nothing` + `failed` is at most `sets` (a set deleted while the
 * run was on is in none of them).
 */
export interface RequestResult {
  /** Sets of the account the request named. */
  sets: number;
  /** Sets the run found something to save for (details: a price and the rest; prices: a shop with a price). */
  found: number;
  /** Sets it read properly and found nothing for. */
  nothing: number;
  /** Sets it could not read (the page or shop failed). */
  failed: number;
  /** Prices only: the shops with a price, added over the sets, and the shops asked for each set. */
  quotes?: number;
  sources?: number;
}

const wholeCount = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100_000;

/** A request's `result` as the page may trust it: every count a whole number, else none. */
export function readRequestResult(raw: unknown): RequestResult | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  if (
    !wholeCount(r.sets) ||
    !wholeCount(r.found) ||
    !wholeCount(r.nothing) ||
    !wholeCount(r.failed)
  )
    return undefined;
  return {
    sets: r.sets,
    found: r.found,
    nothing: r.nothing,
    failed: r.failed,
    ...(wholeCount(r.quotes) && wholeCount(r.sources)
      ? { quotes: r.quotes, sources: r.sources }
      : {}),
  };
}

/**
 * What a website caller should do next. Only "done" means the desktop did the
 * work; on anything else the caller runs its own (Gemini) path.
 */
export type DelegateOutcome = JobOutcome;

/** Whether a desktop heartbeat is recent enough to hand it work (a clock slightly ahead still counts). */
export const isDesktopOnline = (lastSeenAt: string | null | undefined, now = Date.now()): boolean =>
  jobDesktopOnline(lastSeenAt, now, TIMING);

/** Whether the desktop should claim this request now. */
export const shouldClaim = (
  req: Pick<RefreshRequest, 'status' | 'requestedAt'> | undefined,
  now = Date.now()
): boolean => jobShouldClaim(req, now, TIMING);

/** Whether a website that stopped waiting may cancel the request. */
export const canCancel = (req: Pick<RefreshRequest, 'status'> | undefined): boolean =>
  jobCanCancel(req);

/** The outcome a website waiter reports for a request's current state, or null to keep waiting. */
export const outcomeFor = (status: RequestStatus | undefined): DelegateOutcome | null =>
  jobOutcomeFor(status);

/** A request's set ids: de-duplicated and capped. */
export const requestSetIds = (setIds: string[]): string[] =>
  [...new Set(setIds)].slice(0, MAX_REQUEST_SETS);

/** A new request document; set ids are de-duplicated and capped. */
export function newRequest(
  userId: string,
  kind: RefreshKind,
  setIds: string[],
  now = new Date()
): RefreshRequest {
  return newJob(userId, kind, { setIds: requestSetIds(setIds) }, now) as RefreshRequest;
}

/**
 * desktop-kit's jobs on this app's collections: the website's hand-off (delegate). The page does not use the kit's watchDesktop (a live listener, one read per heartbeat for every
 * open window): it reads the heartbeat on demand, see watchDesktopSeen in hooks/useDesktopWorker.ts.
 * Pass the set ids through requestSetIds.
 */
export const refreshJobs = (api: JobsApi, db: Firestore) =>
  createJobs<{ setIds: string[] }>(api, db, {
    statusCollection: DESKTOP_STATUS_COLLECTION,
    jobsCollection: REFRESH_REQUESTS_COLLECTION,
    timing: TIMING,
    warn: (message, err) => console.warn(message, err),
  });

// ---- A hand-off that says what happened (LT.PHONE.LOOKUP-FEEDBACK) ------------------------------
//
// desktop-kit's `delegate` answers only done / failed / unavailable, and "unavailable" is five different things (no PC
// seen, the request could not be written, nobody claimed it in 90 s, the service stopped under it, the watch broke).
// A card's lookup has to tell the user which, so it goes through `delegateReported`, the same protocol (the kit's own
// helpers, this app's timing) returning the reason, the service's error text and what the run found. The batch
// refresh keeps the kit's `delegate` (it only needs the outcome).

/** Why a hand-off ended as it did. `done` is the only one where the PC did the work. */
export type RelayReason =
  | 'done'
  /** No heartbeat, or one older than the online window: nothing was written. */
  | 'no-pc'
  /** The request could not be written (rules, offline, quota). */
  | 'not-sent'
  /** Written, but no PC claimed it within the claim wait; it was cancelled. */
  | 'no-claim'
  /** The service ended it without running it (it was stopped, e.g. the tray's Exit). */
  | 'cancelled'
  /** A PC claimed it and the run failed (`error` has its reason). */
  | 'failed'
  /** A PC claimed it and did not finish within the run wait. */
  | 'timeout'
  /** The watch on the request broke (permission, offline). */
  | 'lost'
  /** A hand-off that only says its outcome (the Drive mailbox's): which of the above is not known. */
  | 'unknown';

export interface RelayReport {
  outcome: DelegateOutcome;
  reason: RelayReason;
  /** `failed`: the service's own words; `not-sent` and `lost`: the Firestore error code or message. */
  error?: string;
  /** `done`: what the run found, when the service wrote it (an older service does not). */
  result?: RequestResult;
  /** `no-pc`: the heartbeat the page read (null: none, or it could not be read). */
  lastSeenAt?: string | null;
}

/** A report for a hand-off that answers only its outcome (the Drive backend's `delegateRefresh`). */
export function reportOfOutcome(outcome: DelegateOutcome | RelayReport): RelayReport {
  if (typeof outcome !== 'string') return outcome;
  return {
    outcome,
    reason: outcome === 'done' ? 'done' : outcome === 'failed' ? 'failed' : 'unknown',
  };
}

/** The short text of an error from Firestore: its code when it has one, else its first line. */
export function errorText(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && code) return code.replace(/^firestore\//, '');
  const message = err instanceof Error ? err.message : String(err);
  return message.split('\n')[0].slice(0, 200);
}

/**
 * desktop-kit's `delegate` with the reason kept: writes a pending request for `kind` and the sets, waits for a PC to
 * claim it (CLAIM_TIMEOUT_MS, then cancels it in a transaction so no PC can pick it up afterwards) and to finish it
 * (RUN_TIMEOUT_MS), and removes the request. `outcome` is exactly what the kit's would be.
 */
export function delegateReported(
  api: JobsApi,
  db: Firestore,
  uid: string,
  kind: RefreshKind,
  setIds: string[],
  lastSeenAt: string | null,
  now: () => Date = () => new Date()
): Promise<RelayReport> {
  if (!isDesktopOnline(lastSeenAt, now().getTime()))
    return Promise.resolve({ outcome: 'unavailable', reason: 'no-pc', lastSeenAt });
  const ref = api.doc(db, REFRESH_REQUESTS_COLLECTION, newJobId());
  return (async (): Promise<RelayReport> => {
    try {
      await api.setDoc(ref, newJob(uid, kind, { setIds: requestSetIds(setIds) }, now()));
    } catch (err) {
      return { outcome: 'unavailable', reason: 'not-sent', error: errorText(err) };
    }
    const report = await new Promise<RelayReport>((resolve) => {
      let settled = false;
      const timers: { claim?: ReturnType<typeof setTimeout>; run?: ReturnType<typeof setTimeout> } =
        {};
      let unsubscribe = () => {};
      // Set inside the cancel transaction: the cancel this page writes after the claim wait fires the listener
      // below with `cancelled` before the transaction returns, and that is "nobody claimed it", not "the PC stopped".
      let cancelledHere = false;
      const settle = (x: RelayReport) => {
        if (settled) return;
        settled = true;
        clearTimeout(timers.claim);
        clearTimeout(timers.run);
        unsubscribe();
        resolve(x);
      };
      unsubscribe = api.onSnapshot(
        ref,
        (snap: { data(): unknown }) => {
          const job = snap.data() as Partial<RefreshRequest> | undefined;
          const outcome = jobOutcomeFor(job?.status);
          if (outcome === 'done') {
            const result = readRequestResult(job?.result);
            return settle({ outcome, reason: 'done', ...(result ? { result } : {}) });
          }
          if (outcome === 'failed')
            return settle({
              outcome,
              reason: 'failed',
              ...(typeof job?.error === 'string' && job.error ? { error: job.error } : {}),
            });
          if (outcome) return settle({ outcome, reason: cancelledHere ? 'no-claim' : 'cancelled' });
          if (job?.status === 'running' && !timers.run) {
            clearTimeout(timers.claim);
            timers.run = setTimeout(
              () => settle({ outcome: 'failed', reason: 'timeout' }),
              TIMING.runTimeoutMs
            );
          }
        },
        (err: unknown) => settle({ outcome: 'unavailable', reason: 'lost', error: errorText(err) })
      );
      if (settled) return unsubscribe();
      const cancelUnclaimed = async () => {
        try {
          const cancelled = await api.runTransaction(db, async (tx) => {
            const snap = await tx.get(ref);
            if (!jobCanCancel(snap.data() as Pick<RefreshRequest, 'status'> | undefined))
              return false;
            cancelledHere = true;
            tx.update(ref, { status: 'cancelled', finishedAt: now().toISOString() });
            return true;
          });
          if (cancelled) settle({ outcome: 'unavailable', reason: 'no-claim' });
        } catch (err) {
          settle({ outcome: 'unavailable', reason: 'lost', error: errorText(err) });
        }
      };
      timers.claim = setTimeout(() => {
        void cancelUnclaimed();
      }, TIMING.claimTimeoutMs);
    });
    await api.deleteDoc(ref).catch(() => {});
    return report;
  })();
}

// ---- The daily 4AM refresh -------------------------------------------------
//
// Each desktop app used to run its own 4AM refresh, so two machines signed in
// to the same account loaded every shop page twice and wrote two price-history
// entries per set per day. So the run is a request with a fixed id per day:
// whichever runner finds it missing creates it, the normal claim makes exactly
// one run it, and the rest see when it is done. Only the local service
// (service/refresh.ts) runs it now: the page's own 04:00 scheduler went with
// the Electron desktop app (CHROME.RETIRE, LT.FIRESTORE-QUOTA.FIX-9).

/** After a failed daily run, wait this long before trying again. */
export const DAILY_RETRY_MS = TIMING.dailyRetryMs;

/** The day's request id; satisfies isValidId (Firebase uids are alphanumeric). */
export const dailyRequestId = (uid: string, day: string) => dailyJobId(uid, day);

/**
 * create: no request for today yet. retry: today's run failed (or was
 * abandoned) long enough ago to try again. done: finished, by any desktop.
 * wait: someone is on it. A pending one nobody claimed in time (every desktop
 * busy or gone) is made fresh; a running one a desktop died in is given up on
 * after RUN_TIMEOUT_MS.
 */
export type DailyRunAction = DailyJobAction;

export const dailyRunAction = (
  existing: Pick<RefreshRequest, 'status' | 'requestedAt' | 'claimedAt' | 'finishedAt'> | undefined,
  now = Date.now()
): DailyRunAction => dailyJobAction(existing, now, TIMING);

/**
 * The reason a route answered "the desktop browser did not start" (503 with
 * scraperUnavailable, lib/scraperErrors.ts), or null for any other answer. A
 * refresh stops at it and fails with the reason: every later page would fail
 * the same way, and a request run for the website or the Drive mailbox must
 * end as failed, not done.
 */
export async function scraperFailureOf(
  res: Pick<Response, 'status' | 'json'>
): Promise<string | null> {
  if (res.status !== SCRAPER_UNAVAILABLE_STATUS) return null;
  try {
    const body = (await res.json()) as { error?: unknown; scraperUnavailable?: unknown } | null;
    if (body?.scraperUnavailable !== true) return null;
    return typeof body.error === 'string' && body.error
      ? body.error
      : 'The desktop browser did not start';
  } catch {
    return null;
  }
}
