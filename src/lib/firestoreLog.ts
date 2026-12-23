import { onLog } from 'firebase/app';

// Firestore (12.12) reports a database that does not exist only as a logged
// warning, "Database '<id>' not found. Please check your project
// configuration.", and keeps retrying: listeners and writes never get an
// error, so the app would just look offline (a cached, empty snapshot). This
// turns that warning into something the app can show.
//
// The free quota being used up is the same: RESOURCE_EXHAUSTED is a transient
// error to the SDK (isPermanentError says false), so a listener never gets an
// error and a write stays pending; the SDK only logs the error and "Using
// maximum backoff delay to prevent overloading the backend." and retries at its
// longest interval, so it recovers by itself after the reset. That second line
// is how the page learns the quota is out (LT.FIRESTORE-QUOTA.FIX-8).
//
// onLog sets Firebase's one user log handler, and only on the SDK loggers
// that exist when it is called, so it is installed once, on first use (by
// then the Firestore module has loaded), and shared by every caller.

const MISSING_DATABASE = /Database '([^']*)' not found/;
const QUOTA_BACKOFF = /Using maximum backoff delay to prevent overloading the backend/;

/** The database id a Firestore log message says does not exist, or null. */
export function missingDatabaseIn(message: string): string | null {
  const m = MISSING_DATABASE.exec(message);
  return m ? m[1] : null;
}

/**
 * Whether a Firestore log message is the SDK backing off after RESOURCE_EXHAUSTED
 * (the free quota used up, or, rarely, its queue full), which it logs on every retry.
 */
export function isQuotaBackoffLog(message: string): boolean {
  return QUOTA_BACKOFF.test(message);
}

type Listener = (databaseId: string, message: string) => void;
type QuotaListener = (message: string) => void;
const listeners = new Set<Listener>();
const quotaListeners = new Set<QuotaListener>();
let installed = false;

function install(): void {
  if (installed) return;
  installed = true;
  onLog(
    ({ message }) => {
      const id = missingDatabaseIn(message);
      if (id !== null) for (const l of [...listeners]) l(id, message);
      if (isQuotaBackoffLog(message)) for (const l of [...quotaListeners]) l(message);
    },
    { level: 'warn' }
  );
}

/** Calls back each time Firestore logs that its database does not exist. Returns the unsubscribe. */
export function onMissingDatabase(listener: Listener): () => void {
  listeners.add(listener);
  install();
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Calls back each time the SDK logs that it is backing off because the quota refused it.
 * While the quota is out that is about every minute or two per stream, and it stops
 * once Firestore answers again. Returns the unsubscribe.
 */
export function onQuotaExhausted(listener: QuotaListener): () => void {
  quotaListeners.add(listener);
  install();
  return () => {
    quotaListeners.delete(listener);
  };
}
