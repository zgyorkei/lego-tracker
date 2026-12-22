import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PriceHistory } from '../types';
import {
  CLEAR_WAIT_MS,
  FULL_REREAD_MS,
  createHistoryCache,
  historyCacheKey,
  memoryStore,
  mergeHistoryRows,
  newestCreatedAt,
  type FetchedRows,
  type HistoryCacheEntry,
  type HistoryCacheStore,
} from './priceHistoryCache';

const row = (id: string, date: string, createdAt?: string): PriceHistory => ({
  id,
  date,
  exchangeRate: 400,
  ...(createdAt ? { createdAt } : {}),
});

const served = (rows: PriceHistory[], over: Partial<FetchedRows> = {}): FetchedRows => ({
  rows,
  settled: rows,
  fromServer: true,
  ...over,
});

/** A backend that counts what it is asked for, with rows it holds sorted the way Firestore would. */
function server(initial: PriceHistory[]) {
  const held = [...initial];
  const reads = { all: 0, since: [] as string[], rowsRead: 0 };
  return {
    held,
    reads,
    fetch: {
      async all() {
        reads.all += 1;
        const rows = [...held].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
        reads.rowsRead += rows.length;
        return served(rows);
      },
      async since(since: string) {
        reads.since.push(since);
        const rows = held
          .filter((r) => typeof r.createdAt === 'string' && r.createdAt >= since)
          .sort((a, b) => ((a.createdAt as string) < (b.createdAt as string) ? -1 : 1));
        reads.rowsRead += rows.length;
        return served(rows);
      },
    },
  };
}

const KEY = historyCacheKey('uid-1', 'set-1');
const T1 = '2026-12-01T04:00:01.000Z';
const T2 = '2026-12-02T04:00:01.000Z';
const T3 = '2026-12-03T04:00:01.000Z';

describe('mergeHistoryRows', () => {
  it('takes a row of the same id from the newer read and keeps chart order', () => {
    const merged = mergeHistoryRows(
      [row('b', '2026-12-02'), row('a', '2026-12-01')],
      [{ ...row('b', '2026-12-02'), exchangeRate: 500 }, row('c', '2026-12-02')]
    );
    expect(merged.map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(merged[1].exchangeRate).toBe(500);
  });

  it('orders rows of one date by id, as Firestore does', () => {
    const merged = mergeHistoryRows([row('z', '2026-12-01')], [row('m', '2026-12-01')]);
    expect(merged.map((r) => r.id)).toEqual(['m', 'z']);
  });
});

describe('newestCreatedAt', () => {
  it('is the newest valid createdAt, or nothing when no row has one', () => {
    expect(newestCreatedAt([row('a', 'd', T2), row('b', 'd', T3), row('c', 'd', T1)])).toBe(T3);
    expect(newestCreatedAt([row('a', 'd'), row('b', 'd', 'not a date')])).toBeUndefined();
    expect(newestCreatedAt([])).toBeUndefined();
  });
});

describe('the price history cache', () => {
  let store: HistoryCacheStore;
  let now = Date.parse('2026-12-10T10:00:00Z');

  beforeEach(() => {
    store = memoryStore();
    now = Date.parse('2026-12-10T10:00:00Z');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const cacheOf = (s: HistoryCacheStore = store) => createHistoryCache(s, () => now);

  it('reads all of a history the first time and keeps it', async () => {
    const srv = server([row('a', '2026-12-01', T1), row('b', '2026-12-02', T2)]);
    const rows = await cacheOf().read(KEY, srv.fetch);

    expect(rows.map((r) => r.id)).toEqual(['a', 'b']);
    expect(srv.reads).toMatchObject({ all: 1, since: [] });
    expect((await store.get(KEY))?.rows.map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('reads only the rows created since the newest cached one the second time', async () => {
    const srv = server([row('a', '2026-12-01', T1), row('b', '2026-12-02', T2)]);
    const cache = cacheOf();
    await cache.read(KEY, srv.fetch);

    srv.held.push(row('c', '2026-12-03', T3));
    srv.reads.rowsRead = 0;
    const rows = await cache.read(KEY, srv.fetch);

    expect(rows.map((r) => r.id)).toEqual(['a', 'b', 'c']);
    // No second full read: one incremental read from the newest cached row's time.
    expect(srv.reads.all).toBe(1);
    expect(srv.reads.since).toEqual([T2]);
    // The newest cached row is read again (the cursor is inclusive) plus the new one,
    // not the whole history.
    expect(srv.reads.rowsRead).toBe(2);
    expect((await store.get(KEY))?.rows.map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });

  it('reads one row when nothing is new, and does not write the copy again', async () => {
    const srv = server([row('a', '2026-12-01', T1), row('b', '2026-12-02', T2)]);
    const put = vi.spyOn(store, 'put');
    const cache = cacheOf();
    await cache.read(KEY, srv.fetch);
    put.mockClear();
    srv.reads.rowsRead = 0;

    const rows = await cache.read(KEY, srv.fetch);

    expect(rows.map((r) => r.id)).toEqual(['a', 'b']);
    expect(srv.reads.rowsRead).toBe(1);
    expect(put).not.toHaveBeenCalled();
  });

  it('does not lose a row created at the same time as the newest cached one', async () => {
    const srv = server([row('a', '2026-12-02', T2)]);
    const cache = cacheOf();
    await cache.read(KEY, srv.fetch);

    srv.held.push(row('b', '2026-12-02', T2));
    const rows = await cache.read(KEY, srv.fetch);

    expect(rows.map((r) => r.id)).toEqual(['a', 'b']);
  });

  it('keeps each set and each account apart', async () => {
    const srv = server([row('a', '2026-12-01', T1)]);
    const cache = cacheOf();
    await cache.read(historyCacheKey('uid-1', 'set-1'), srv.fetch);

    // Same set id, another account: no copy, so a full read.
    await cache.read(historyCacheKey('uid-2', 'set-1'), srv.fetch);
    // Another set of the first account: also a full read.
    await cache.read(historyCacheKey('uid-1', 'set-2'), srv.fetch);

    expect(srv.reads.all).toBe(3);
    expect(srv.reads.since).toEqual([]);
  });

  it('reads the whole history again once the copy is a week old', async () => {
    const srv = server([row('a', '2026-12-01', T1)]);
    const cache = cacheOf();
    await cache.read(KEY, srv.fetch);

    now += FULL_REREAD_MS - 1;
    await cache.read(KEY, srv.fetch);
    expect(srv.reads.all).toBe(1);

    now += 2;
    await cache.read(KEY, srv.fetch);
    expect(srv.reads.all).toBe(2);
    // The new full read starts the week again.
    now += FULL_REREAD_MS - 10;
    await cache.read(KEY, srv.fetch);
    expect(srv.reads.all).toBe(2);
  });

  it('drops a row deleted on the server at the next full read', async () => {
    const srv = server([row('a', '2026-12-01', T1), row('b', '2026-12-02', T2)]);
    const cache = cacheOf();
    await cache.read(KEY, srv.fetch);

    srv.held.splice(1, 1);
    now += FULL_REREAD_MS + 1;
    const rows = await cache.read(KEY, srv.fetch);

    expect(rows.map((r) => r.id)).toEqual(['a']);
  });

  it('reads everything when the copy has no row with a createdAt', async () => {
    const srv = server([row('a', '2026-12-01'), row('b', '2026-12-02')]);
    const cache = cacheOf();
    await cache.read(KEY, srv.fetch);
    await cache.read(KEY, srv.fetch);

    expect(srv.reads.all).toBe(2);
    expect(srv.reads.since).toEqual([]);
  });

  it('shows rows the SDK answered from its offline copy but does not remember them', async () => {
    const offline = {
      all: async () => served([row('a', '2026-12-01', T1)], { fromServer: false }),
      since: async () => served([], { fromServer: false }),
    };
    const cache = cacheOf();
    expect((await cache.read(KEY, offline)).map((r) => r.id)).toEqual(['a']);
    expect(await store.get(KEY)).toBeUndefined();

    // And when a copy exists, an offline incremental read keeps it as it was.
    const srv = server([row('a', '2026-12-01', T1)]);
    await cache.read(KEY, srv.fetch);
    const before = await store.get(KEY);
    const rows = await cache.read(KEY, {
      all: offline.all,
      since: async () => served([row('b', '2026-12-02', T2)], { fromServer: false }),
    });
    expect(rows.map((r) => r.id)).toEqual(['a', 'b']);
    expect(await store.get(KEY)).toEqual(before);
  });

  it('shows a row still waiting to be sent but does not remember it', async () => {
    const pending = row('p', '2026-12-03');
    const cache = cacheOf();
    const rows = await cache.read(KEY, {
      all: async () => ({
        rows: [row('a', '2026-12-01', T1), pending],
        settled: [row('a', '2026-12-01', T1)],
        fromServer: true,
      }),
      since: async () => served([]),
    });

    expect(rows.map((r) => r.id)).toEqual(['a', 'p']);
    expect((await store.get(KEY))?.rows.map((r) => r.id)).toEqual(['a']);
  });

  it('works without a usable store: an unreadable copy is a miss, a failed write is only a warning', async () => {
    const broken: HistoryCacheStore = {
      get: async () => {
        throw new Error('unreadable');
      },
      put: async () => {
        throw new Error('full');
      },
      clear: async () => {
        throw new Error('blocked');
      },
    };
    const srv = server([row('a', '2026-12-01', T1)]);
    const cache = cacheOf(broken);

    expect((await cache.read(KEY, srv.fetch)).map((r) => r.id)).toEqual(['a']);
    expect(srv.reads.all).toBe(1);
    await expect(cache.clear()).resolves.toBeUndefined();
  });

  it('gives a failed read to the caller and keeps the copy', async () => {
    const srv = server([row('a', '2026-12-01', T1)]);
    const cache = cacheOf();
    await cache.read(KEY, srv.fetch);

    const failing = {
      all: srv.fetch.all,
      since: async (): Promise<FetchedRows> => {
        throw Object.assign(new Error('unavailable'), { code: 'unavailable' });
      },
    };
    await expect(cache.read(KEY, failing)).rejects.toThrow('unavailable');
    expect((await store.get(KEY))?.rows).toHaveLength(1);
    // The failure is not remembered: the next try reads again.
    expect((await cache.read(KEY, srv.fetch)).map((r) => r.id)).toEqual(['a']);
  });

  it('shares one read between two callers asking at once', async () => {
    const srv = server([row('a', '2026-12-01', T1)]);
    const cache = cacheOf();
    const [one, two] = await Promise.all([cache.read(KEY, srv.fetch), cache.read(KEY, srv.fetch)]);

    expect(srv.reads.all).toBe(1);
    expect(one).toBe(two);
  });

  describe('clear (sign-out)', () => {
    it('removes every account’s copy, so the next open reads everything', async () => {
      const srv = server([row('a', '2026-12-01', T1)]);
      const cache = cacheOf();
      await cache.read(historyCacheKey('uid-1', 'set-1'), srv.fetch);
      await cache.read(historyCacheKey('uid-2', 'set-9'), srv.fetch);

      await cache.clear();

      expect(await store.get(historyCacheKey('uid-1', 'set-1'))).toBeUndefined();
      expect(await store.get(historyCacheKey('uid-2', 'set-9'))).toBeUndefined();
      srv.reads.all = 0;
      await cache.read(historyCacheKey('uid-1', 'set-1'), srv.fetch);
      expect(srv.reads.all).toBe(1);
      expect(srv.reads.since).toEqual([]);
    });

    it('is not undone by a read that was under way: it writes nothing after the clear', async () => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const slow = {
        all: async () => {
          await gate;
          return served([row('a', '2026-12-01', T1)]);
        },
        since: async () => served([]),
      };
      const cache = cacheOf();
      const reading = cache.read(KEY, slow);
      await Promise.resolve();

      await cache.clear();
      release();
      // The reader still gets its rows; the store stays empty.
      expect((await reading).map((r) => r.id)).toEqual(['a']);
      expect(await store.get(KEY)).toBeUndefined();
    });

    it('does not hold sign-out up when the store never answers', async () => {
      vi.useFakeTimers();
      const stuck: HistoryCacheStore = {
        get: async () => undefined,
        put: async () => {},
        clear: () => new Promise<void>(() => {}),
      };
      const cleared = vi.fn();
      const done = createHistoryCache(stuck, () => now)
        .clear()
        .then(cleared);

      await vi.advanceTimersByTimeAsync(CLEAR_WAIT_MS - 1);
      expect(cleared).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2);
      await done;
      expect(cleared).toHaveBeenCalled();
    });
  });
});

describe('memoryStore', () => {
  it('keeps entries until cleared', async () => {
    const store = memoryStore();
    const entry: HistoryCacheEntry = { rows: [row('a', '2026-12-01', T1)], fullReadAt: 1 };
    await store.put('k', entry);
    expect(await store.get('k')).toEqual(entry);
    await store.clear();
    expect(await store.get('k')).toBeUndefined();
  });
});

describe('historyCacheKey', () => {
  it('puts the account first and cannot be forged by an id holding a slash', () => {
    expect(historyCacheKey('uid-1', 'set-1')).not.toBe(historyCacheKey('uid-1/set', '1'));
    expect(historyCacheKey('uid-1', 'set-1').startsWith('uid-1/')).toBe(true);
  });
});
