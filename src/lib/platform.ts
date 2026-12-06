import { firebaseMissing, usesFirebase, type DesktopAppConfig } from '../../lib/appConfig';
import type { DesktopStoreBridge } from '../../lib/data/storeBridge';
import type { DesktopDriveBridge } from '../../lib/drive/bridge';
import { LOCAL_SERVICE_URL, LOOKUP_SERVICE } from './localService';

// A host that wraps the page can expose a bridge object on window. The Electron
// app that did is retired (CHROME.RETIRE), so nothing sets it any more: every
// check below is false in the Chrome app and the website, and the local browser
// is the local service (useLocalBrowser). The bridge's shape stays declared
// here until the code that still reads it is removed.
declare global {
  interface Window {
    legoTrackerDesktop?: {
      isDesktop: true;
      /** Google sign-in in the system browser; resolves with a Google ID token. */
      signInWithGoogle(): Promise<string>;
      /**
       * The Firebase project and website address entered in the desktop app's
       * setup (lib/appConfig.ts). Desktop builds carry no config of their own.
       */
      config: DesktopAppConfig;
      /** The account's copy on this PC (lib/data/storeBridge.ts). Absent in builds before it. */
      store?: DesktopStoreBridge;
      /** The tray icon's tooltip line. Absent in builds before it. */
      setTrayStatus?(text: string): void;
      /** Opens the settings window; saving restarts the app. Absent in builds before it. */
      openSettings?(): Promise<void>;
      /** The Google Drive mailbox (lib/drive/bridge.ts). Absent in builds before it. */
      drive?: DesktopDriveBridge;
      /** A fresh Google ID token from the desktop's Drive session, or null without one. */
      googleIdToken?(): Promise<string | null>;
      /** Tells the desktop the page signed out, so it forgets its Google session. */
      googleSignedOut?(): Promise<void>;
    };
  }
}

export const isDesktopApp: boolean =
  typeof window !== 'undefined' && window.legoTrackerDesktop?.isDesktop === true;

/** The desktop app's settings, or null on the website. */
export const desktopConfig: DesktopAppConfig | null =
  (isDesktopApp && window.legoTrackerDesktop?.config) || null;

/**
 * The desktop app's storage as it runs: 'both' syncs with Firebase, 'local'
 * keeps the sets on this PC only (also when 'both' is chosen but no project
 * is saved, which `desktopFirebaseMissing` reports). Null on the website.
 */
export const desktopMode: 'local' | 'both' | null = desktopConfig
  ? usesFirebase(desktopConfig)
    ? 'both'
    : 'local'
  : null;

export const desktopFirebaseMissing: boolean = firebaseMissing(desktopConfig);

/** Desktop app: opens its settings window (no-op on the website). */
export const openDesktopSettings = (): void =>
  void window.legoTrackerDesktop?.openSettings?.().catch((err: unknown) => {
    console.error('Could not open the settings', err);
  });

// Who reads LEGO.com, Brickset and the shops with a real browser, no AI: the
// desktop app (its own server answers /api/*), or on the website the local
// service on this PC (service/lookup.mjs) while its health route says it
// runs. Without either, the website's routes answer, with Gemini where they
// need it. The service's state is set by useLocalBrowser's health check.
export type LocalBrowser = 'desktop' | 'service' | null;

let lookupServiceUp = false;
const localBrowserListeners = new Set<() => void>();

export const localBrowser = (): LocalBrowser =>
  isDesktopApp ? 'desktop' : lookupServiceUp ? 'service' : null;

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
 * the desktop app's own server, the local service, or nowhere (null).
 */
export function localBrowserUrl(path: string): string | null {
  const reader = localBrowser();
  return reader === 'desktop' ? path : reader === 'service' ? serviceUrl(path) : null;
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
