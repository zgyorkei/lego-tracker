// How long the page keeps saying "the quota is used up" (LT.FIRESTORE-QUOTA.FIX-8).
//
// The Firestore SDK never fails a listener or a write for the quota: it logs
// each refusal (src/lib/firestoreLog.ts onQuotaExhausted) and retries at its
// longest interval, about every minute or two, so while the quota is out the
// page hears of it that often, and once Firestore answers again it hears
// nothing more. So the notice is held while reports keep coming and goes after
// a quiet stretch longer than the SDK's longest retry interval: there is no
// timer to the reset to get wrong, and it follows what Firestore really does.

/** Longer than the SDK's longest retry interval (60 s plus jitter) with room to spare. */
export const QUOTA_QUIET_MS = 5 * 60_000;

export interface QuotaWatchOptions {
  /** The quota was reported just now (also repeatedly: it is called for every report). */
  onOut: (detail: string) => void;
  /** No report for QUOTA_QUIET_MS: the quota is back, as far as anyone can tell. */
  onQuiet: () => void;
  quietMs?: number;
}

export interface QuotaWatch {
  report: (detail: string) => void;
  stop: () => void;
}

export function createQuotaWatch(o: QuotaWatchOptions): QuotaWatch {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    report(detail) {
      o.onOut(detail);
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        o.onQuiet();
      }, o.quietMs ?? QUOTA_QUIET_MS);
    },
    stop() {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}
