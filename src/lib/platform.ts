import { LOCAL_SERVICE_URL, LOOKUP_SERVICE } from './localService';

// The Electron desktop app that once wrapped the page and exposed a bridge on
// window (window.legoTrackerDesktop) is retired and its page code is removed
// (CHROME.RETIRE, LT.FIRESTORE-QUOTA.FIX-9).

// Who reads LEGO.com, Brickset and the shops with a real browser, no AI: the
// local service on this PC (service/lookup.mjs) while its health route says it
// runs. Without it, the website's routes answer, with Gemini where they need
// it. The service's state is set by useLocalBrowser's health check.
export type LocalBrowser = 'service' | null;

let lookupServiceUp = false;
const localBrowserListeners = new Set<() => void>();

export const localBrowser = (): LocalBrowser => (lookupServiceUp ? 'service' : null);

export const hasLocalBrowser = (): boolean => localBrowser() !== null;

export function setLookupServiceUp(up: boolean): void {
  if (up === lookupServiceUp) return;
  lookupServiceUp = up;
  localBrowserListeners.forEach((listener) => listener());
}

export function subscribeLocalBrowser(listener: () => void): () => void {
  localBrowserListeners.add(listener);
  return () => {
    localBrowserListeners.delete(listener);
  };
}

const serviceUrl = (path: string) => `${LOCAL_SERVICE_URL}/services/${LOOKUP_SERVICE}${path}`;

/**
 * Where a route only the local browser answers (/api/teach-source) is asked:
 * the local service, or nowhere (null).
 */
export function localBrowserUrl(path: string): string | null {
  return localBrowser() === 'service' ? serviceUrl(path) : null;
}

/** The host's own answers for a service that is not there or not running (desktop-kit's host.ts). */
async function serviceAbsent(res: Response): Promise<boolean> {
  if (res.status !== 404 && res.status !== 503) return false;
  const body = (await res
    .clone()
    .json()
    .catch(() => null)) as { error?: unknown } | null;
  return body?.error === 'No such service' || body?.error === 'Service not running';
}

/**
 * fetch for the lookup routes (/api/lego, /api/minifigures, /api/batch-images,
 * /api/prices, /api/prices-batch): the local service's when it is up, else the
 * website's. A service that stopped answering is marked down and the website's
 * route asked instead; the scraper's own failures (503 scraperUnavailable)
 * come back as they are.
 */
export async function lookupFetch(
  path: string,
  init?: RequestInit,
  fetchFn: typeof fetch = fetch
): Promise<Response> {
  if (localBrowser() !== 'service') return fetchFn(path, init);
  try {
    const res = await fetchFn(serviceUrl(path), {
      ...init,
      cache: 'no-store',
    });
    if (!(await serviceAbsent(res))) return res;
  } catch (err) {
    if (init?.signal?.aborted) throw err;
  }
  setLookupServiceUp(false);
  return fetchFn(path, init);
}
