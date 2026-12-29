import { isValidThreshold } from './deals';

// LT.DEAL-SAVE-PHONE: how the account-wide deal percentage reaches the account.
//
// The stepper changes the value on every tap, so the write waits for a pause (one write
// per change, not per tap). That wait used to be a bare timer: a phone that locks, goes to
// the background or closes the app inside it never runs the timer, and the page then
// believed the value was saved. Now:
//   - the write is sent at once when the page is hidden (visibilitychange, pagehide) or the
//     saver is disposed (unmount, another account), not only when the pause ends;
//   - a value the account has not confirmed is remembered on the device (the store) and is
//     sent again the next time the app opens, and until then no stored value replaces it
//     (it used to: an older value on the server won on the next load);
//   - a refused write is reported (onError), never swallowed.
// Plain TypeScript with the page and the storage handed in, so it runs under Vitest.

/** The stepper saves on every click, so the write waits for a pause. */
export const SAVE_DEBOUNCE_MS = 700;

/** The page going out of sight: the moment a timer may never fire. */
export interface PageEvents {
  /** Calls `listener` whenever the page is hidden or being left; returns the unsubscribe. */
  onHide(listener: () => void): () => void;
}

/** The browser's page events (visibilitychange to hidden, pagehide); none where there is no window. */
export function browserPage(): PageEvents {
  return {
    onHide(listener) {
      if (typeof document === 'undefined' || typeof window === 'undefined') return () => {};
      const onVisibility = () => {
        if (document.visibilityState === 'hidden') listener();
      };
      document.addEventListener('visibilitychange', onVisibility);
      window.addEventListener('pagehide', listener);
      return () => {
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('pagehide', listener);
      };
    },
  };
}

/** The value this device holds that the account has not confirmed (null when there is none). */
export interface UnsavedStore {
  read(): number | null;
  write(value: number | null): void;
}

export interface ThresholdSaverOptions {
  /** Writes the value to the account; resolves when the account has it, rejects when it is refused. */
  save: (value: number) => Promise<void>;
  store: UnsavedStore;
  /** The newest save's failure (any error), or null once a save has gone through. */
  onError: (error: unknown) => void;
  page?: PageEvents;
  debounceMs?: number;
}

export interface ThresholdSaver {
  /** A change: written after a pause, or at once when the page is hidden or the saver is disposed. */
  queue(value: number): void;
  /** Writes a waiting change now. Resolves when that write has settled (an error goes to onError). */
  flush(): Promise<void>;
  /** Sends a value an earlier visit left unconfirmed, if there is one. */
  resume(): void;
  /** A change is waiting, being written, or not confirmed yet: a stored value must not replace it. */
  dirty(): boolean;
  /** Flushes, stops listening to the page. Later results are not reported. */
  dispose(): void;
}

export function createThresholdSaver(options: ThresholdSaverOptions): ThresholdSaver {
  const { save, store, onError } = options;
  const debounceMs = options.debounceMs ?? SAVE_DEBOUNCE_MS;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let waiting: { value: number; seq: number } | null = null;
  let seq = 0;
  let inFlight = 0;
  let disposed = false;
  let last: Promise<void> = Promise.resolve();

  const run = (): Promise<void> => {
    if (timer) clearTimeout(timer);
    timer = null;
    const job = waiting;
    waiting = null;
    if (!job) return last;
    inFlight++;
    let written: Promise<void>;
    try {
      written = save(job.value);
    } catch (err) {
      written = Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
    last = written.then(
      () => {
        inFlight--;
        // Only the newest change decides whether the device still holds something unconfirmed.
        if (job.seq !== seq) return;
        store.write(null);
        if (!disposed) onError(null);
      },
      (err: unknown) => {
        inFlight--;
        // A change made since replaces this one; its own result is the one to report.
        if (job.seq !== seq) return;
        if (!disposed) onError(err);
      }
    );
    return last;
  };

  const flush = () => (waiting ? run() : last);

  const page = options.page;
  const unsubscribe = page ? page.onHide(() => void flush()) : () => {};

  return {
    queue(value) {
      if (disposed) return;
      seq++;
      waiting = { value, seq };
      store.write(value);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void run(), debounceMs);
    },
    flush,
    resume() {
      if (disposed) return;
      const unconfirmed = store.read();
      if (unconfirmed === null) return;
      if (!isValidThreshold(unconfirmed)) {
        store.write(null);
        return;
      }
      seq++;
      waiting = { value: unconfirmed, seq };
      void run();
    },
    dirty: () => waiting !== null || inFlight > 0 || store.read() !== null,
    dispose() {
      if (disposed) return;
      void flush();
      disposed = true;
      unsubscribe();
    },
  };
}
