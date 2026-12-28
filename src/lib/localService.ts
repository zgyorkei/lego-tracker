// The desktop-kit local service on this PC (http://127.0.0.1:47380), as the
// Chrome app sees it. Brick Tracker's services there (service/): lt-prices
// runs the 04:00 price refresh on the machine that holds the app's lease, and
// "Refresh now" asks it for one more; lt-lookup answers the set lookup and
// price routes with the local browser on every PC it is switched on. Every
// call is health-checked first: a service answers only while it runs on this
// PC. The page never says which machine runs lt-prices (the health route
// would tell it; the user has no use for the name).

export const LOCAL_SERVICE_URL = 'http://127.0.0.1:47380';
export const SERVICE_APP = 'lego-tracker';
export const PRICES_SERVICE = 'lt-prices';
export const LOOKUP_SERVICE = 'lt-lookup';
const TIMEOUT_MS = 2500;

/** The service's last run, as GET /services/lt-prices/status reports it (service/refresh.ts). */
export interface ServiceLastRun {
  /** request: a refresh a website handed to the service (service/worker.ts). */
  kind: 'daily' | 'manual' | 'request';
  day?: string;
  startedAt: string;
  finishedAt: string;
  /** stopped: the service was stopped under the run (the tray's Exit): no failure, it runs again when the app opens. */
  outcome: 'done' | 'failed' | 'skipped' | 'stopped';
  machine: string;
  sets: number;
  priced: number;
  note?: string;
}

export interface ServiceRefreshStatus {
  machine: string;
  dailyAt: string;
  account: { uid: string; from: 'environment' | 'app' } | null;
  running: { kind: ServiceLastRun['kind']; done: number; total: number } | null;
  lastRun: ServiceLastRun | null;
  /** Set while Firestore's free quota is used up (LT.FIRESTORE-QUOTA.FIX-8): until when (ISO) and the service's sentence for it. A service from before it has neither. */
  quota?: { until: string; text: string } | null;
  /** Today's 04:00 refresh, which the quota stopped and the service runs once after the reset. */
  missedDaily?: { day: string; until: string } | null;
}

/**
 * The line for a quota that is used up, or null: the service's own sentence
 * ("Firebase quota used up, resumes about 09:02"), and that today's refresh
 * runs then when the quota stopped it.
 */
export function quotaLine(status: ServiceRefreshStatus | null): string | null {
  if (!status?.quota) return null;
  return status.missedDaily
    ? `${status.quota.text}. Today's refresh runs once then.`
    : `${status.quota.text}.`;
}

/**
 * absent: no local service answers on this PC (or the browser refused the
 * local network request). standby: it runs, but lt-prices does not run here
 * (another machine holds the lease, or the service is off). here: lt-prices
 * runs on this PC. No view names a machine: which PC does the refresh is not
 * something the page shows (the service's own status still carries it).
 */
export type ServiceView =
  | { kind: 'absent' }
  | { kind: 'standby'; state: string | null }
  | { kind: 'here' };

/** What the health route (desktop-kit's Health with ?app=lego-tracker) says about lt-prices on this PC. */
export function viewFromHealth(health: unknown): ServiceView {
  const h = health as {
    ok?: unknown;
    service?: unknown;
    services?: { name?: unknown; state?: unknown }[];
    app?: { holdsLease?: unknown };
  } | null;
  if (!h || h.ok !== true || h.service !== 'desktop-kit-service') return { kind: 'absent' };
  const entry = Array.isArray(h.services)
    ? h.services.find((s) => s?.name === PRICES_SERVICE)
    : undefined;
  const state = typeof entry?.state === 'string' ? entry.state : null;
  if (state === 'running' && h.app?.holdsLease === true) return { kind: 'here' };
  return { kind: 'standby', state };
}

const at = (iso: string) =>
  new Date(iso).toLocaleString('hu-HU', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

/** The panel's line for the last run: when and how it went, never on which machine. */
export function lastRunLine(run: ServiceLastRun | null): string {
  if (!run) return 'No refresh by the local service yet';
  const what =
    run.kind === 'daily' ? 'Daily refresh' : run.kind === 'request' ? 'Website refresh' : 'Refresh';
  if (run.outcome === 'done')
    return `${what} ${at(run.finishedAt)}: ${run.priced} of ${run.sets} sets`;
  if (run.outcome === 'skipped') return `${what} ${at(run.finishedAt)}: ${run.note ?? 'skipped'}`;
  // A stop is not a failure: no "failed" on the line (the app was closed, the run starts again when it opens).
  if (run.outcome === 'stopped')
    return `${what} ${at(run.finishedAt)}: ${run.note ?? 'stopped when the app was closed'}`;
  return `${what} failed ${at(run.finishedAt)}: ${run.note ?? 'no reason given'}`;
}

/**
 * What this page did on the strip's last Refresh now (LT.REFRESH-STRIP.429): the same path as Update All, run
 * here over the planned sets, not by the service. Kept in memory for the page's life.
 */
export interface PageRun {
  finishedAt: string;
  /** The planned sets the run covered. */
  sets: number;
}

/** The strip's hand-over to the page: Refresh now runs Update All's path here instead of asking the service. */
export interface StripPageRefresh {
  /** That path is running now (Update All's button, the tray's quick action or this strip started it). */
  busy: boolean;
  last: PageRun | null;
  run(): void;
}

/** The strip's line while the page runs the refresh itself. */
export const PAGE_RUNNING_LINE = 'Refreshing prices in this window, the way Update All does';

/**
 * The strip's line for the last run, from whichever is newer: the page's own (Refresh now, run here) or the
 * service's (the 04:00 run, a website request, an older Refresh now). A service run that failed before the
 * page ran does not stay on the strip once the page has refreshed.
 */
export function stripRunLine(page: PageRun | null, service: ServiceLastRun | null): string {
  if (page && (!service || Date.parse(page.finishedAt) >= Date.parse(service.finishedAt)))
    return `Refresh ${at(page.finishedAt)}: ${page.sets} sets`;
  return lastRunLine(service);
}

/** The panel's line while a run is under way: its progress, never which machine. */
export function runningLine(running: { done: number; total: number }): string {
  return `Refreshing prices: ${running.done} of ${running.total}`;
}

/** What the panel says when the refresh does not run on this PC. */
export function notHereLine(view: Exclude<ServiceView, { kind: 'here' }>): string {
  if (view.kind === 'absent')
    return "The local service is not running on this PC. The PC that holds Brick Tracker's lease runs the 04:00 refresh.";
  if (view.state === 'failed')
    return "The local service's price refresh failed to start on this PC (desktop-kit-service log).";
  return "The local service runs on this PC, but its price refresh does not: the PC that holds Brick Tracker's lease runs it.";
}

async function call(path: string, init: RequestInit = {}, fetchFn: typeof fetch = fetch) {
  return fetchFn(`${LOCAL_SERVICE_URL}${path}`, {
    ...init,
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

/** The health check: never throws; a PC without the service is 'absent'. */
export async function checkLocalService(fetchFn: typeof fetch = fetch): Promise<ServiceView> {
  try {
    const res = await call(`/health?app=${SERVICE_APP}`, {}, fetchFn);
    if (!res.ok) return { kind: 'absent' };
    return viewFromHealth(await res.json());
  } catch {
    return { kind: 'absent' };
  }
}

/** Whether the health route says lt-lookup runs on this PC (it is local, so the lease does not matter). */
export function lookupRunning(health: unknown): boolean {
  const h = health as { ok?: unknown; service?: unknown; services?: unknown } | null;
  if (!h || h.ok !== true || h.service !== 'desktop-kit-service' || !Array.isArray(h.services))
    return false;
  return (h.services as { name?: unknown; state?: unknown }[]).some(
    (s) => s?.name === LOOKUP_SERVICE && s.state === 'running'
  );
}

/** The lookup service's health check: never throws; false without the service. */
export async function checkLookupService(fetchFn: typeof fetch = fetch): Promise<boolean> {
  try {
    const res = await call(`/health?app=${SERVICE_APP}`, {}, fetchFn);
    return res.ok && lookupRunning(await res.json());
  } catch {
    return false;
  }
}

/**
 * Whether lt-lookup can teach a shop: true or false for whether GEMINI_API_KEY
 * is set on this PC (the service never sends the key), null when it does not answer.
 */
export async function checkServiceGemini(fetchFn: typeof fetch = fetch): Promise<boolean | null> {
  try {
    const res = await call(`/services/${LOOKUP_SERVICE}/teach`, {}, fetchFn);
    if (!res.ok) return null;
    const body = (await res.json()) as { gemini?: unknown } | null;
    return typeof body?.gemini === 'boolean' ? body.gemini : null;
  } catch {
    return null;
  }
}

const servicePath = (route: string) => `/services/${PRICES_SERVICE}${route}`;

async function json<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => null)) as (T & { error?: unknown }) | null;
  if (!res.ok && !(res.status === 409 && body)) {
    const error =
      typeof body?.error === 'string' ? body.error : `The local service answered ${res.status}`;
    throw new Error(error);
  }
  return body as T;
}

export async function fetchRefreshStatus(
  fetchFn: typeof fetch = fetch
): Promise<ServiceRefreshStatus> {
  return json<ServiceRefreshStatus>(await call(servicePath('/status'), {}, fetchFn));
}

/** Starts a refresh on this PC's service; false when one was already running. */
export async function startServiceRefresh(fetchFn: typeof fetch = fetch): Promise<boolean> {
  const body = await json<{ started: boolean }>(
    await call(servicePath('/refresh'), { method: 'POST' }, fetchFn)
  );
  return body.started === true;
}

/** Names the account the service refreshes: taken when it has none, or with `replace`. */
export async function setServiceAccount(
  uid: string,
  replace = false,
  fetchFn: typeof fetch = fetch
): Promise<'set' | 'kept' | 'environment'> {
  const res = await call(
    servicePath('/account'),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid, replace }),
    },
    fetchFn
  );
  return (await json<{ outcome: 'set' | 'kept' | 'environment' }>(res)).outcome;
}
