// The desktop-kit local service on this PC (http://127.0.0.1:47380), as the
// Chrome app sees it. Brick Tracker's services there (service/): lt-prices
// runs the 04:00 price refresh on the machine that holds the app's lease, and
// "Refresh now" asks it for one more; lt-lookup answers the set lookup and
// price routes with the local browser on every PC it is switched on. Every
// call is health-checked first: a service answers only while it runs on this
// PC, and on a standby PC the health route names the machine that runs
// lt-prices instead.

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
  outcome: 'done' | 'failed' | 'skipped';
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
}

/**
 * absent: no local service answers on this PC (or the browser refused the
 * local network request). standby: it runs, but lt-prices does not run here
 * (another machine holds the lease, or the service is off); `holder` names
 * the machine that holds it when known. here: lt-prices runs on this PC.
 */
export type ServiceView =
  | { kind: 'absent' }
  | { kind: 'standby'; holder: string | null; state: string | null }
  | { kind: 'here'; machine: string };

/** What the health route (desktop-kit's Health with ?app=lego-tracker) says about lt-prices on this PC. */
export function viewFromHealth(health: unknown): ServiceView {
  const h = health as {
    ok?: unknown;
    service?: unknown;
    machine?: { name?: unknown };
    services?: { name?: unknown; state?: unknown }[];
    app?: { holdsLease?: unknown; holder?: { name?: unknown } };
  } | null;
  if (!h || h.ok !== true || h.service !== 'desktop-kit-service') return { kind: 'absent' };
  const entry = Array.isArray(h.services)
    ? h.services.find((s) => s?.name === PRICES_SERVICE)
    : undefined;
  const state = typeof entry?.state === 'string' ? entry.state : null;
  const holder = typeof h.app?.holder?.name === 'string' ? h.app.holder.name : null;
  if (state === 'running' && h.app?.holdsLease === true)
    return { kind: 'here', machine: typeof h.machine?.name === 'string' ? h.machine.name : '' };
  return { kind: 'standby', holder, state };
}

const at = (iso: string) =>
  new Date(iso).toLocaleString('hu-HU', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

/** The panel's line for the last run: when, on which machine, and how it went. */
export function lastRunLine(run: ServiceLastRun | null): string {
  if (!run) return 'No refresh by the local service yet';
  const what =
    run.kind === 'daily' ? 'Daily refresh' : run.kind === 'request' ? 'Website refresh' : 'Refresh';
  const where = run.machine ? ` on ${run.machine}` : '';
  if (run.outcome === 'done')
    return `${what} ${at(run.finishedAt)}${where}: ${run.priced} of ${run.sets} sets`;
  if (run.outcome === 'skipped')
    return `${what} ${at(run.finishedAt)}${where}: ${run.note ?? 'skipped'}`;
  return `${what} failed ${at(run.finishedAt)}${where}: ${run.note ?? 'no reason given'}`;
}

/** What the panel says when the refresh does not run on this PC. */
export function notHereLine(view: Exclude<ServiceView, { kind: 'here' }>): string {
  if (view.kind === 'absent')
    return "The local service is not running on this PC. The PC that holds Brick Tracker's lease runs the 04:00 refresh.";
  if (view.state === 'failed')
    return "The local service's price refresh failed to start on this PC (desktop-kit-service log).";
  if (view.holder) return `${view.holder} holds Brick Tracker's lease and runs the 04:00 refresh.`;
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
