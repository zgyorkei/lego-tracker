// When Firestore's free daily quota (50,000 reads, 20,000 writes and 20,000
// deletes a day) comes back, and what the app does until then
// (LT.FIRESTORE-QUOTA.FIX-8). The quota resets at midnight Pacific time, which is
// 09:00 in central Europe, except for the few weeks a year in which the two
// zones' clock changes do not fall together: it is computed from the time
// zone's own rules with Intl, never from a fixed offset.
//
// Pure and free of heavy imports: the local services (service/) and the page
// both use it.

/** The zone Google's quota day is counted in. */
export const QUOTA_TIME_ZONE = 'America/Los_Angeles';

/**
 * Added to the reset before the app tries again: the counters do not turn over to
 * the second, and a try a second too early only spends another refusal.
 */
export const QUOTA_RESET_SLACK_MS = 2 * 60_000;

interface Wall {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** What the clock on the wall of `timeZone` reads at the instant `ms`. */
function wallClock(ms: number, timeZone: string): Wall {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, f);
  }
  const out: Record<string, number> = {};
  for (const p of f.formatToParts(ms)) if (p.type !== 'literal') out[p.type] = Number(p.value);
  return {
    year: out.year,
    month: out.month,
    day: out.day,
    hour: out.hour % 24,
    minute: out.minute,
    second: out.second,
  };
}

/** The zone's offset from UTC at the instant `ms`, in ms (negative west of Greenwich). */
function offsetAt(ms: number, timeZone: string): number {
  const w = wallClock(ms, timeZone);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  // The formatter has whole seconds only.
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/**
 * The first instant after `now` at which the clock in `timeZone` reads 00:00.
 * The zone's UTC offset is read at a first guess and again at the result, twice,
 * so a day on which the clocks change (the offset differs before and after the
 * midnight asked for) still lands on the real midnight.
 */
export function nextQuotaReset(now: Date, timeZone: string = QUOTA_TIME_ZONE): Date {
  const w = wallClock(now.getTime(), timeZone);
  // Midnight that starts the next calendar day on the wall, read as if it were UTC.
  const guess = Date.UTC(w.year, w.month - 1, w.day + 1, 0, 0, 0);
  let instant = guess - offsetAt(guess, timeZone);
  for (let i = 0; i < 2; i++) instant = guess - offsetAt(instant, timeZone);
  return new Date(instant);
}

/** When the app tries Firestore again after the quota ran out at `now`: the reset plus a little. */
export function quotaResumeAt(now: Date, timeZone: string = QUOTA_TIME_ZONE): Date {
  return new Date(nextQuotaReset(now, timeZone).getTime() + QUOTA_RESET_SLACK_MS);
}

/**
 * The time `until` on the reader's clock as "09:02", with the weekday ("Thu 09:02")
 * when that is not today there. `timeZone` is the reader's own (the machine's,
 * unless a test names one).
 */
export function resumeClock(until: Date, now: Date, locale = 'en-GB', timeZone?: string): string {
  const zone = timeZone ? { timeZone } : {};
  const day = (d: Date) =>
    new Intl.DateTimeFormat('en-CA', {
      ...zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
  const time = new Intl.DateTimeFormat(locale, {
    ...zone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(until);
  const weekday =
    day(until) === day(now)
      ? ''
      : `${new Intl.DateTimeFormat(locale, { ...zone, weekday: 'short' }).format(until)} `;
  return `${weekday}${time}`;
}

/**
 * The plain sentence the services' status shows while the quota is out:
 * "Firebase quota used up, resumes about 09:02" (resumeClock's time).
 */
export function describeResume(
  until: Date,
  now: Date,
  locale = 'en-GB',
  timeZone?: string
): string {
  return `Firebase quota used up, resumes about ${resumeClock(until, now, locale, timeZone)}`;
}

/** The page's sentence for the same moment: what happens to the user's changes, and when. */
export function describeResumeForPage(
  now: Date,
  locale = 'en-GB',
  timeZone?: string
): string {
  const clock = resumeClock(quotaResumeAt(now), now, locale, timeZone);
  return `Firebase's free daily quota is used up. Changes are kept on this device and sent after the reset, about ${clock}.`;
}

/** How soon the page asks again when the reset has passed and Firestore still refuses. */
export const QUOTA_RETRY_MS = 30 * 60_000;

/**
 * How long the page waits before it listens for the sets again after the quota
 * refused the listener: the first time until the reset (and a little), then, if
 * Firestore still refuses (the reset estimate was off, or the quota was used up
 * again), every QUOTA_RETRY_MS.
 */
export function quotaRetryDelay(attempt: number, now: Date, timeZone?: string): number {
  if (attempt > 0) return QUOTA_RETRY_MS;
  return Math.max(0, quotaResumeAt(now, timeZone).getTime() - now.getTime());
}

/** Firestore's free quota is used up until `until`; the message says so in words. */
export class FirestoreQuotaError extends Error {
  readonly until: Date;
  constructor(until: Date, message: string) {
    super(message);
    this.name = 'FirestoreQuotaError';
    this.until = until;
  }
}

export const isFirestoreQuotaError = (e: unknown): e is FirestoreQuotaError =>
  e instanceof FirestoreQuotaError ||
  (e instanceof Error && e.name === 'FirestoreQuotaError' && 'until' in e);

/**
 * Whether an answer from Firestore's REST API is the quota refusing: HTTP 429 or
 * RESOURCE_EXHAUSTED whose message is about the quota (or says nothing). Another
 * RESOURCE_EXHAUSTED ("too many requests" on a hot document, for one) is an
 * ordinary refusal, not a day of backing off.
 */
export function isQuotaAnswer(status: number, errorStatus: string | null, message: string): boolean {
  if (status !== 429 && errorStatus !== 'RESOURCE_EXHAUSTED') return false;
  return message === '' || /quota|exhausted/i.test(message);
}

/**
 * A fetch for code that reads Firestore through someone else's client (the kit's
 * backup reader), made quota-aware: while the quota is out it sends nothing and
 * throws the FirestoreQuotaError; an answer that is the quota refusing sets the
 * memory and throws it too, so the caller's own error text (its note in the
 * status) is the plain sentence, not "Firestore refused the read (429 ...)".
 * Only for Firestore's own calls.
 */
export function quotaAwareFetch(quota: QuotaMemory, f: typeof fetch = fetch): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    quota.guard();
    const res = await f(input, init);
    // Firestore's REST API answers RESOURCE_EXHAUSTED with HTTP 429.
    if (res.status === 429) {
      const body = (await res
        .clone()
        .json()
        .catch(() => null)) as { error?: { status?: unknown; message?: unknown } } | null;
      const errorStatus = typeof body?.error?.status === 'string' ? body.error.status : null;
      const message = typeof body?.error?.message === 'string' ? body.error.message : '';
      if (isQuotaAnswer(res.status, errorStatus, message)) throw quota.markOut();
    }
    return res;
  }) as typeof fetch;
}

export interface QuotaMemory {
  /** Until when the quota is out, or null (also once that time has passed: the memory lets go by itself). */
  out(): { until: Date; text: string } | null;
  /** Throws the FirestoreQuotaError while the quota is out, so a call is not even sent. */
  guard(): void;
  /** Firestore refused for the quota: out until the next reset. Returns the error to throw. */
  markOut(): FirestoreQuotaError;
  /** Forgets it, for when a call got through. */
  clear(): void;
}

export interface QuotaMemoryOptions {
  now?: () => Date;
  /** Called with the new state whenever it changes (out, or back to null), for the service's status line. */
  onChange?: (state: { until: Date; text: string } | null) => void;
  /** The reader's zone and locale for the sentence (the machine's own unless a test names one). */
  locale?: string;
  timeZone?: string;
}

/**
 * What a process remembers of the quota being out. In memory only: a restarted
 * service asks Firestore once, is refused once and remembers again, which costs
 * one call, so nothing is kept on disk to go stale.
 */
export function createQuotaMemory(o: QuotaMemoryOptions = {}): QuotaMemory {
  const now = o.now ?? (() => new Date());
  let until: Date | null = null;
  const state = (u: Date) => ({ until: u, text: describeResume(u, now(), o.locale, o.timeZone) });
  const out = () => {
    if (until && now().getTime() >= until.getTime()) {
      until = null;
      o.onChange?.(null);
    }
    return until ? state(until) : null;
  };
  return {
    out,
    guard() {
      const s = out();
      if (s) throw new FirestoreQuotaError(s.until, s.text);
    },
    markOut() {
      const resume = quotaResumeAt(now());
      const changed = !until || until.getTime() !== resume.getTime();
      until = resume;
      const s = state(resume);
      if (changed) o.onChange?.(s);
      return new FirestoreQuotaError(resume, s.text);
    },
    clear() {
      if (!until) return;
      until = null;
      o.onChange?.(null);
    },
  };
}
