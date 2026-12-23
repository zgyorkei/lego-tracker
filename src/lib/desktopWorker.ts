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
 * desktop-kit's jobs on this app's collections: the website's hand-off (delegate) and the daily request
 * (scheduleDaily). The page does not use the kit's watchDesktop (a live listener, one read per heartbeat for every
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

// ---- The daily 4AM refresh -------------------------------------------------
//
// Each desktop app used to run its own 4AM refresh, so two machines signed in
// to the same account loaded every shop page twice and wrote two price-history
// entries per set per day. Now the run is a request with a fixed id per day:
// whichever desktop finds it missing creates it, the normal worker claim makes
// exactly one desktop run it, and every desktop sees when it is done.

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

/** Random request id (24 hex digits) that satisfies the rules' isValidId. */
export const newRequestId = (): string => newJobId();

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
