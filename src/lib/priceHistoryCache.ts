// The price-history chart's copy of each set's rows (LT.FIRESTORE-QUOTA.FIX-7).
//
// Opening the chart used to read the whole `priceHistory` subcollection every
// time (about 150 reads a set, one more a day, against Firestore's free 50,000
// a day). The rows are only ever created, each with the server's `createdAt`,
// so a copy of what was read stays right: the next open reads only the rows
// created since the newest one it holds (the same append-only rule the Chrome
// app's backup uses, service/backupService.ts) and adds them.
//
// The copy lives in IndexedDB (a history is hundreds of KB over the years, too
// much for localStorage's quota), keyed by account and set, so a second account
// on the same browser never finds the first one's rows even if a sign-out could
// not clear them. It is cleared at sign-out together with `cachedSets`
// (firebaseSession, googleWebSession). Pure apart from `indexedDbStore`, so the
// specs drive it with an in-memory store.

import type { PriceHistory } from '../types';
import { toMillis } from '../../lib/data/timestamps';

/** One set's cached rows, oldest first (by date, then id, the order the chart reads). */
export interface HistoryCacheEntry {
  rows: PriceHistory[];
  /** When the whole history was last read from the server (ms since the epoch). */
  fullReadAt: number;
}

/** Where entries are kept: IndexedDB (`indexedDbStore`), or memory when that is unavailable. */
export interface HistoryCacheStore {
  get(key: string): Promise<HistoryCacheEntry | undefined>;
  put(key: string, entry: HistoryCacheEntry): Promise<void>;
  /** Every account's entries. */
  clear(): Promise<void>;
}

/** What one Firestore read gave back. */
export interface FetchedRows {
  /** Every row the read returned, to show. */
  rows: PriceHistory[];
  /** The ones safe to remember: confirmed by the server, not a local write still waiting to be sent. */
  settled: PriceHistory[];
  /** False when the SDK answered from its own offline copy: nothing from it is remembered. */
  fromServer: boolean;
}

/** The two reads a backend offers the cache. */
export interface HistoryFetch {
  /** The whole history, oldest first by date. */
  all(): Promise<FetchedRows>;
  /** The rows created at or after `since` (an ISO time), oldest first by creation. */
  since(since: string): Promise<FetchedRows>;
}

/**
 * How long a copy is trusted to be complete before the whole history is read
 * again. Rows are created and never changed, so this only catches what an
 * incremental read cannot: a row deleted in the console, one written without a
 * `createdAt`. A week of that costs about a seventh of one full read a day.
 */
export const FULL_REREAD_MS = 7 * 24 * 60 * 60 * 1000;

/** How long sign-out waits for the copy to be removed before it goes on. */
export const CLEAR_WAIT_MS = 2000;

/** The key of one set's entry: the account first, so another account has its own. */
export const historyCacheKey = (uid: string, setId: string) =>
  `${encodeURIComponent(uid)}/${encodeURIComponent(setId)}`;

const byDateThenId = (a: PriceHistory, b: PriceHistory) =>
  a.date < b.date
    ? -1
    : a.date > b.date
      ? 1
      : (a.id ?? '') < (b.id ?? '')
        ? -1
        : (a.id ?? '') > (b.id ?? '')
          ? 1
          : 0;

/** `cached` plus `fresh`, a row of the same id taken from `fresh`, in chart order. */
export function mergeHistoryRows(cached: PriceHistory[], fresh: PriceHistory[]): PriceHistory[] {
  const byId = new Map<string, PriceHistory>();
  const noId: PriceHistory[] = [];
  for (const row of [...cached, ...fresh]) {
    if (typeof row.id === 'string') byId.set(row.id, row);
    else noId.push(row);
  }
  return [...byId.values(), ...noId].sort(byDateThenId);
}

/** The newest `createdAt` among the rows (an ISO string), or undefined when none has one. */
export function newestCreatedAt(rows: PriceHistory[]): string | undefined {
  let newest: { ms: number; iso: string } | undefined;
  for (const row of rows) {
    const ms = toMillis(row.createdAt);
    if (ms !== undefined && (!newest || ms > newest.ms)) {
      newest = { ms, iso: new Date(ms).toISOString() };
    }
  }
  return newest?.iso;
}

/** Settles with `work`, or after `ms` whichever comes first (rejects only when `work` fails first). */
async function within(work: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      work,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export interface HistoryCache {
  /** One set's history: from the copy plus the server's newer rows, or all of it when there is no usable copy. */
  read(key: string, fetch: HistoryFetch): Promise<PriceHistory[]>;
  /** Removes every account's copy (sign-out). Never rejects. */
  clear(): Promise<void>;
}

export function createHistoryCache(
  store: HistoryCacheStore,
  now: () => number = Date.now
): HistoryCache {
  // A read that began before a clear must not write after it, or the signed-out
  // account's rows would be on disk again.
  let epoch = 0;
  const inflight = new Map<string, Promise<PriceHistory[]>>();

  async function load(key: string, fetch: HistoryFetch): Promise<PriceHistory[]> {
    const began = epoch;
    let cached: HistoryCacheEntry | undefined;
    try {
      cached = await store.get(key);
    } catch {
      cached = undefined; // an unreadable copy is no copy
    }
    const cursor =
      cached && now() - cached.fullReadAt < FULL_REREAD_MS
        ? newestCreatedAt(cached.rows)
        : undefined;
    const base = cached && cursor !== undefined ? cached.rows : [];

    // The cursor is read inclusively (the newest cached row comes back once, and
    // a row sharing its time is not missed); the merge drops the duplicate.
    const fetched = cursor !== undefined ? await fetch.since(cursor) : await fetch.all();
    const shown = mergeHistoryRows(base, fetched.rows);

    if (fetched.fromServer && epoch === began) {
      const remembered = mergeHistoryRows(base, fetched.settled);
      // An incremental read that found nothing new changes nothing: no write.
      if (cursor === undefined || remembered.length !== base.length) {
        try {
          await store.put(key, {
            rows: remembered,
            fullReadAt: cursor === undefined ? now() : (cached?.fullReadAt ?? now()),
          });
        } catch (err) {
          console.warn('Could not keep the price history copy', err);
        }
      }
    }
    return shown;
  }

  return {
    read(key, fetch) {
      // Two cards (or a strict-mode double effect) asking at once share one read.
      let pending = inflight.get(key);
      if (!pending) {
        pending = load(key, fetch).finally(() => {
          if (inflight.get(key) === pending) inflight.delete(key);
        });
        inflight.set(key, pending);
      }
      return pending;
    },

    async clear() {
      epoch += 1;
      inflight.clear();
      try {
        await within(store.clear(), CLEAR_WAIT_MS);
      } catch (err) {
        console.warn('Could not clear the price history copy', err);
      }
    },
  };
}

/** Session-only copy: used when IndexedDB is missing or refuses to open (private mode, blocked storage). */
export function memoryStore(): HistoryCacheStore {
  const entries = new Map<string, HistoryCacheEntry>();
  return {
    get: (key) => Promise.resolve(entries.get(key)),
    put: (key, entry) => {
      entries.set(key, entry);
      return Promise.resolve();
    },
    clear: () => {
      entries.clear();
      return Promise.resolve();
    },
  };
}

const DB_NAME = 'bt-price-history';
const STORE_NAME = 'rows';

const request = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });

const finished = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });

/**
 * IndexedDB, one object store keyed by `historyCacheKey`. It opens on first use
 * and stays open; if it cannot open at all, the copy is kept in memory for the
 * session instead, so the chart still works (and still reads only new rows
 * until the page is closed).
 */
export function indexedDbStore(): HistoryCacheStore {
  const fallback = memoryStore();
  let opened: Promise<IDBDatabase | null> | undefined;

  const open = () =>
    (opened ??= new Promise<IDBDatabase | null>((resolve) => {
      if (typeof indexedDB === 'undefined') return resolve(null);
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE_NAME);
        req.onsuccess = () => {
          const db = req.result;
          // Another tab upgrading or deleting the database: let go and reopen on the next use.
          db.onversionchange = () => {
            db.close();
            opened = undefined;
          };
          resolve(db);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    }));

  return {
    async get(key) {
      const db = await open();
      if (!db) return fallback.get(key);
      const tx = db.transaction(STORE_NAME, 'readonly');
      return (await request(tx.objectStore(STORE_NAME).get(key))) as HistoryCacheEntry | undefined;
    },
    async put(key, entry) {
      const db = await open();
      if (!db) return fallback.put(key, entry);
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(entry, key);
      await finished(tx);
    },
    async clear() {
      await fallback.clear();
      const db = await open();
      if (!db) return;
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      await finished(tx);
    },
  };
}

/** The page's one copy. */
export const priceHistoryCache = createHistoryCache(indexedDbStore());

/** Removes every account's price-history copy; called at sign-out. */
export const clearPriceHistoryCache = () => priceHistoryCache.clear();
