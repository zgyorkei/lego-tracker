/**
 * What the website says about its data in one line: the tray icon's tooltip of the local service (trayService.ts),
 * the way the desktop app's tray says "Brick Tracker: in sync, 57 sets". Pure, so the tooltip and the storage dialog
 * word it alike.
 */
import type { DataSource } from './dataSource';
import type { LegoSet } from '../types';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The newest price refresh of any set, or null when none was ever refreshed. */
export function newestPriceRefresh(
  sets: readonly Pick<LegoSet, 'lastPricesRefreshTime'>[]
): number | null {
  let newest: number | null = null;
  for (const s of sets) {
    const t = s.lastPricesRefreshTime;
    if (typeof t === 'number' && Number.isFinite(t) && t > 0 && (newest === null || t > newest))
      newest = t;
  }
  return newest;
}

/** "1 Dec, 04:02" in local time: short enough for the tooltip's 63 characters. */
export function shortWhen(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export interface StorageLineInput {
  signedIn: boolean;
  /** The sets have not loaded yet. */
  loading: boolean;
  source: DataSource;
  /** Firestore failed with a problem the page shows (not just offline). */
  problem: boolean;
  online: boolean;
  sets: readonly Pick<LegoSet, 'lastPricesRefreshTime'>[];
}

const count = (n: number) => `${n} set${n === 1 ? '' : 's'}`;

/**
 * "57 sets in Firebase, prices 1 Dec, 04:02", "57 sets via your desktop, no prices yet", "offline, 57 sets, ...",
 * "Firebase has a problem", "not signed in".
 */
export function storageLine(i: StorageLineInput): string {
  if (!i.signedIn) return 'not signed in';
  if (i.source === 'firestore' && i.problem) return 'Firebase has a problem';
  if (i.loading) return i.online ? 'loading your sets' : 'offline';
  const n = i.sets.length;
  const where = !i.online
    ? `offline, ${count(n)}`
    : i.source === 'drive'
      ? `${count(n)} via your desktop`
      : i.source === 'local'
        ? `${count(n)} on this PC`
        : `${count(n)} in Firebase`;
  const newest = newestPriceRefresh(i.sets);
  if (!n) return where;
  return `${where}, ${newest === null ? 'no prices yet' : `prices ${shortWhen(newest)}`}`;
}
