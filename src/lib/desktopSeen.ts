// ---------------------------------------------------------------------------
// When the page last saw the desktop's heartbeat (LT.FIRESTORE-QUOTA.FIX-3).
//
// The desktop app and the local price service write `desktopStatus/<uid>`
// every 4 minutes (every 2 until LT.FIRESTORE-QUOTA.KIT-HEARTBEAT). A live
// listener on that document made every open client pay one read per heartbeat
// (30 an hour, 720 a day at 2 minutes, for a window left open), a share of
// Firestore's free 50,000 reads a day. This reads it on demand
// instead, one plain `read()` at a time:
//
//   - when the page becomes visible (and when it starts visible),
//   - at most every 5 minutes while it stays visible,
//   - at once before a refresh is handed over (`readNow`), so the answer is
//     exact when it matters,
//
// and never while the page is hidden. A read that fails (a missing rule,
// offline) reads as no desktop (null), as the listener's error callback did.
// ---------------------------------------------------------------------------

/** While the page stays visible, the heartbeat is read no more often than this. */
export const SEEN_REFRESH_MS = 5 * 60 * 1000;
/** A page that becomes visible again reads only if the last read is older than this (tab flipping costs nothing). */
export const SEEN_VISIBLE_GAP_MS = 60 * 1000;
/** A read this young answers `readNow` again (a card refresh a moment after the visible read). */
export const SEEN_REUSE_MS = 10 * 1000;

/** What the reader needs to know about the page: whether it is shown, and when that changes. */
export interface PageVisibility {
  visible(): boolean;
  onChange(listener: (visible: boolean) => void): () => void;
}

export interface DesktopSeenReader {
  /**
   * The desktop's last heartbeat, read now (a read in flight, or one under SEEN_REUSE_MS old, answers it
   * instead). Call it right before handing work over. Restarts the 5-minute clock.
   */
  readNow(): Promise<string | null>;
  /** Stops reading; a read still in flight is not reported. */
  stop(): void;
}

export interface DesktopSeenOptions {
  /** One Firestore read of the heartbeat; null for none. A rejection counts as null. */
  read: () => Promise<string | null>;
  /** Each fresh value, for the page to show. */
  onSeen: (lastSeenAt: string | null) => void;
  /** The page's visibility; null (no document) counts as always visible. */
  page: PageVisibility | null;
  now?: () => number;
}

/** The browser's page visibility, or null outside a browser. */
export function browserPageVisibility(): PageVisibility | null {
  if (typeof document === 'undefined') return null;
  return {
    visible: () => document.visibilityState === 'visible',
    onChange(listener) {
      const changed = () => listener(document.visibilityState === 'visible');
      document.addEventListener('visibilitychange', changed);
      return () => document.removeEventListener('visibilitychange', changed);
    },
  };
}

/** Starts reading the heartbeat on demand (see the header); returns what the caller needs to read now and stop. */
export function startDesktopSeenReader({
  read,
  onSeen,
  page,
  now = Date.now,
}: DesktopSeenOptions): DesktopSeenReader {
  let stopped = false;
  let startedAt: number | null = null;
  let last: string | null = null;
  let inFlight: Promise<string | null> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const visible = () => (page ? page.visible() : true);

  const doRead = (): Promise<string | null> => {
    if (inFlight) return inFlight;
    startedAt = now();
    const mine = read().then(
      (seen) => seen ?? null,
      () => null
    );
    const tracked: Promise<string | null> = mine.then((seen) => {
      if (inFlight === tracked) inFlight = null;
      last = seen;
      if (!stopped) onSeen(seen);
      return seen;
    });
    inFlight = tracked;
    return tracked;
  };

  /** The next timed read: 5 minutes after the last one started, only while the page is shown. */
  const schedule = () => {
    clearTimeout(timer);
    timer = undefined;
    if (stopped || !visible()) return;
    const wait = Math.max(0, (startedAt ?? now()) + SEEN_REFRESH_MS - now());
    timer = setTimeout(() => {
      timer = undefined;
      if (stopped || !visible()) return;
      void doRead().finally(schedule);
    }, wait);
  };

  const offChange = page?.onChange((isVisible) => {
    if (stopped) return;
    if (!isVisible) {
      clearTimeout(timer);
      timer = undefined;
      return;
    }
    if (startedAt == null || now() - startedAt >= SEEN_VISIBLE_GAP_MS) void doRead();
    schedule();
  });

  if (visible()) void doRead();
  schedule();

  return {
    readNow() {
      if (stopped) return Promise.resolve(last);
      if (inFlight) return inFlight;
      if (startedAt != null && now() - startedAt < SEEN_REUSE_MS) return Promise.resolve(last);
      const result = doRead();
      schedule();
      return result;
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      timer = undefined;
      offChange?.();
    },
  };
}
