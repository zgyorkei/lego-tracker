// The price refresh cut off by the service's stop (DK.TRAY.EXIT.LT-CHECK): the tray's Exit stops the
// app's services, which aborts the signal the run was given. The run throws (the kit's host marks
// the day done only for a job that returns, so the throw is what makes the day run again), but what
// it leaves behind must not look like a failure: the run is recorded as stopped, the day's request
// is released so the run after the app opens takes it at once, and nothing is written after the
// stop (the browser it was reading with is closed by then).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { quotaDay } from '../src/lib/dailyRun';
import { dailyRequestId, outcomeFor } from '../src/lib/desktopWorker';
import { lastRunLine, type ServiceLastRun } from '../src/lib/localService';
import type { MarketPrices, PriceSource } from '../src/types';
import type { FirestoreRest, RestWrite } from './firestoreRest';
import {
  ACCOUNT_DOC,
  CHUNK,
  createRefreshJob,
  STATUS_FILE,
  STOPPED,
  type DetailsReader,
} from './refresh';
import { memoryStore } from './testStore';

const SOURCES: PriceSource[] = [
  {
    id: 'shopA',
    name: 'Shop A',
    urlTemplate: 'https://a.example/s?q={setNumber}',
    currency: 'EUR',
    color: '#000000',
  },
];

const quoteFor = (setNumber: string): MarketPrices => ({
  exchangeRate: 400,
  shopA: {
    price: Number(setNumber.slice(0, 2)),
    priceHuf: Number(setNumber.slice(0, 2)) * 400,
    url: `https://a.example/p/${setNumber}`,
  },
});

const uid = 'user1';
const NOW = new Date('2026-12-01T05:00:00');
const DAY = quotaDay(NOW);
const requestPath = `refreshRequests/${dailyRequestId(uid, DAY)}`;

const sets = (n: number) =>
  Object.fromEntries(
    Array.from({ length: n }, (_, i) => [
      `sets/s${i}`,
      { userId: uid, setNumber: `${10 + i}000`, name: `Set ${i}`, productImage: null },
    ])
  );

describe('a price refresh cut off by the service stopping', () => {
  let dataDir: string;
  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-stop-'));
  });
  afterEach(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  /**
   * One service's Firestore and job. `make()` is the same service started again (the app opened
   * again): a new job over the same data folder and the same Firestore. `afterCommit` sees each
   * commit once it has landed.
   */
  function setup(
    o: {
      seed?: Record<string, Record<string, unknown>>;
      prices?: (n: string[]) => Promise<Record<string, MarketPrices>>;
      details?: DetailsReader;
      afterCommit?: (writes: RestWrite[]) => void;
    } = {}
  ) {
    const mem = memoryStore({
      [ACCOUNT_DOC]: { uid },
      [`userSettings/${uid}`]: { priceSources: SOURCES },
      ...o.seed,
    });
    const store: FirestoreRest = {
      get: (p) => mem.store.get(p),
      where: (c, e) => mem.store.where(c, e),
      async commit(writes) {
        const done = await mem.store.commit(writes);
        o.afterCommit?.(writes);
        return done;
      },
    };
    const prices = vi.fn(
      o.prices ??
        (async (setNumbers: string[]) =>
          Object.fromEntries(setNumbers.map((n) => [n, quoteFor(n)])))
    );
    const log = { info: vi.fn(), warn: vi.fn() };
    const make = () =>
      createRefreshJob({
        store: () => store,
        prices,
        ...(o.details ? { details: o.details } : {}),
        machine: { id: 'm1', name: 'MINI-PC' },
        dataDir,
        log,
        env: {},
        now: () => NOW,
        setGapMs: 0,
      });
    return { ...mem, make, job: make(), prices, log };
  }

  const statusFile = () =>
    JSON.parse(fs.readFileSync(path.join(dataDir, STATUS_FILE), 'utf8')) as {
      lastRun: ServiceLastRun;
      missedDaily?: { day: string; until: string };
    };

  /** Aborts once the first batch's last history row has landed: the stop comes between two batches. */
  const stopAfterFirstBatch = (controller: AbortController) => {
    let rows = 0;
    return (writes: RestWrite[]) => {
      if (writes.some((w) => w.path.includes('/priceHistory/')) && ++rows === CHUNK)
        controller.abort();
    };
  };

  describe("the day's run (04:00)", () => {
    it('is recorded as stopped, not failed: no warning, no error on the request, how far it got', async () => {
      const controller = new AbortController();
      const { job, prices, log, docs } = setup({
        seed: sets(CHUNK + 2),
        afterCommit: stopAfterFirstBatch(controller),
      });

      // it still throws: the kit's host marks the day done only for a job that returns
      await expect(job.runDaily(controller.signal)).rejects.toThrow(STOPPED);
      expect(prices).toHaveBeenCalledTimes(1);

      const lastRun = (await job.status()).lastRun!;
      expect(lastRun).toMatchObject({
        kind: 'daily',
        day: DAY,
        outcome: 'stopped',
        sets: CHUNK + 2,
        priced: CHUNK,
        note: `${STOPPED} (${CHUNK} of ${CHUNK + 2} sets read)`,
      });
      // the page's line reads as a stop, never as "failed"
      expect(lastRunLine(lastRun)).toContain(STOPPED);
      expect(lastRunLine(lastRun)).not.toMatch(/failed/i);

      expect(log.warn).not.toHaveBeenCalled();
      expect(log.info).toHaveBeenCalledWith(expect.stringMatching(/refresh was stopped/));

      // the day's request is released, with no error text: nothing alarming for any client
      const request = docs.get(requestPath)!.data;
      expect(request).toMatchObject({ status: 'cancelled', finishedAt: NOW.toISOString() });
      expect(request).not.toHaveProperty('error');
      // the first batch is written, the second is not
      expect(docs.get('sets/s0')!.data.marketPrices).toBeDefined();
      expect(docs.get(`sets/s${CHUNK}`)!.data.marketPrices).toBeUndefined();

      // and it is remembered for the run after the stop (the status file survives the restart)
      expect(statusFile().lastRun.outcome).toBe('stopped');
      expect(statusFile().missedDaily).toMatchObject({ day: DAY });
    });

    it('is taken again at once when the app opens, with every set priced and the day done', async () => {
      const controller = new AbortController();
      const { make, prices, log, docs } = setup({
        seed: sets(CHUNK + 2),
        afterCommit: stopAfterFirstBatch(controller),
      });
      await expect(make().runDaily(controller.signal)).rejects.toThrow(STOPPED);
      expect(docs.get(requestPath)!.data.status).toBe('cancelled');

      // the app opens again: a new job over the same folder, the same minute (inside the kit's half
      // hour for a failed run, which is not waited out for a run the service's own stop cut off)
      const again = make();
      expect((await again.status()).lastRun?.outcome).toBe('stopped');
      await expect(again.runDaily(new AbortController().signal)).resolves.toMatchObject({
        kind: 'daily',
        day: DAY,
        outcome: 'done',
        sets: CHUNK + 2,
        priced: CHUNK + 2,
      });
      // the first batch is read again (nothing was kept of the cut run), then the second
      expect(prices).toHaveBeenCalledTimes(3);
      expect(docs.get(requestPath)!.data).toMatchObject({ status: 'done' });
      expect(docs.get(`sets/s${CHUNK + 1}`)!.data.marketPrices).toBeDefined();
      expect(log.warn).not.toHaveBeenCalled();

      // nothing is left to make up, and the status says it ran
      expect(statusFile().lastRun.outcome).toBe('done');
      expect(statusFile().missedDaily).toBeUndefined();
      expect((await again.status()).missedDaily).toBeNull();
      // and the day is not run a third time
      expect(await again.catchUpDaily()).toBeNull();
      await expect(make().runDaily()).resolves.toMatchObject({ outcome: 'skipped' });
    });

    it("is made up by the catch-up too, once the service runs: the host's own retry is not the only way", async () => {
      const controller = new AbortController();
      const { make, docs } = setup({
        seed: sets(CHUNK + 2),
        afterCommit: stopAfterFirstBatch(controller),
      });
      await expect(make().runDaily(controller.signal)).rejects.toThrow(STOPPED);

      const again = make();
      await expect(again.catchUpDaily(new AbortController().signal)).resolves.toMatchObject({
        outcome: 'done',
        priced: CHUNK + 2,
      });
      expect(docs.get(requestPath)!.data.status).toBe('done');
    });

    it('writes nothing once the stop has come: a batch the closed browser answered empty is dropped', async () => {
      const controller = new AbortController();
      const known = quoteFor('10000');
      const { job, prices, commits, docs } = setup({
        seed: {
          ...sets(3),
          'sets/s0': {
            userId: uid,
            setNumber: '10000',
            name: 'Set 0',
            productImage: null,
            marketPrices: known,
          },
        },
        // the stop comes while the batch is being read; the closed browser finds nothing
        prices: async (numbers) => {
          controller.abort();
          return Object.fromEntries(numbers.map((n) => [n, { exchangeRate: 400 }]));
        },
      });

      await expect(job.runDaily(controller.signal)).rejects.toThrow(STOPPED);
      expect(prices).toHaveBeenCalledTimes(1);
      // no set document and no history row: the known prices are not wiped by an empty reading
      expect(commits.flat().filter((w) => w.path.startsWith('sets/'))).toEqual([]);
      expect(docs.get('sets/s0')!.data.marketPrices).toEqual(known);
      expect([...docs.keys()].filter((p) => p.includes('/priceHistory/'))).toEqual([]);
      expect((await job.status()).lastRun).toMatchObject({ outcome: 'stopped', priced: 0 });
    });

    it('is a stop, not a failure, when the closed browser made the read throw', async () => {
      const controller = new AbortController();
      const { job, log, docs } = setup({
        seed: sets(3),
        prices: async () => {
          controller.abort();
          throw new Error('Target page, context or browser has been closed');
        },
      });
      await expect(job.runDaily(controller.signal)).rejects.toThrow(/browser has been closed/);
      expect((await job.status()).lastRun).toMatchObject({ outcome: 'stopped', day: DAY });
      expect(log.warn).not.toHaveBeenCalled();
      expect(docs.get(requestPath)!.data).toMatchObject({ status: 'cancelled' });
      expect(docs.get(requestPath)!.data).not.toHaveProperty('error');
    });

    it('releases its claim when the stop was there before it began: nothing is read', async () => {
      const controller = new AbortController();
      controller.abort();
      const { job, make, prices, docs } = setup({ seed: sets(2) });
      await expect(job.runDaily(controller.signal)).rejects.toThrow(STOPPED);
      expect(prices).not.toHaveBeenCalled();
      expect(docs.get(requestPath)!.data.status).toBe('cancelled');
      await expect(make().runDaily()).resolves.toMatchObject({ outcome: 'done', priced: 2 });
    });

    it('stays a failure, with its error on the request and a warning, when nothing stopped it', async () => {
      const controller = new AbortController();
      const { job, log, docs } = setup({
        seed: sets(2),
        prices: async () => {
          throw new Error('the shop answered nonsense');
        },
      });
      await expect(job.runDaily(controller.signal)).rejects.toThrow(/nonsense/);
      expect((await job.status()).lastRun).toMatchObject({ outcome: 'failed' });
      expect(docs.get(requestPath)!.data).toMatchObject({
        status: 'failed',
        error: 'the shop answered nonsense',
      });
      expect(log.warn).toHaveBeenCalledWith(expect.stringMatching(/refresh failed/));
      expect(statusFile().missedDaily).toBeUndefined();
    });
  });

  describe("the website's request and Refresh now", () => {
    const at = 'refreshRequests/r1';
    const request = (o: Record<string, unknown> = {}) => ({
      userId: uid,
      kind: 'prices',
      setIds: Array.from({ length: CHUNK + 2 }, (_, i) => `s${i}`),
      status: 'pending',
      requestedAt: new Date(NOW.getTime() - 5_000).toISOString(),
      ...o,
    });

    it('a request cut by the stop is cancelled with no error, so the page goes its own way quietly', async () => {
      const controller = new AbortController();
      const { job, docs, log } = setup({
        seed: { ...sets(CHUNK + 2), [at]: request() },
        afterCommit: stopAfterFirstBatch(controller),
      });
      await expect(job.runRequest('r1', controller.signal)).rejects.toThrow(STOPPED);

      const doc = docs.get(at)!.data;
      expect(doc).toMatchObject({ status: 'cancelled' });
      expect(doc).not.toHaveProperty('error');
      // the page reads a cancelled request as "no PC did it" and falls back, without the failure message
      expect(outcomeFor('cancelled')).toBe('unavailable');
      expect(outcomeFor('failed')).toBe('failed');

      expect((await job.status()).lastRun).toMatchObject({
        kind: 'request',
        outcome: 'stopped',
        priced: CHUNK,
      });
      expect(log.warn).not.toHaveBeenCalled();
      // not the day's run: nothing is held back for the next start
      expect(statusFile().missedDaily).toBeUndefined();
      expect((await job.status()).missedDaily).toBeNull();
    });

    it("a request that is the day's own (the daily id) is held back for the next start as the day's run", async () => {
      const controller = new AbortController();
      const { job, make, docs } = setup({
        seed: {
          ...sets(CHUNK + 2),
          [requestPath]: request({ requestedAt: NOW.toISOString() }),
        },
        afterCommit: stopAfterFirstBatch(controller),
      });
      await expect(job.runRequest(dailyRequestId(uid, DAY), controller.signal)).rejects.toThrow(
        STOPPED
      );
      expect(docs.get(requestPath)!.data).toMatchObject({ status: 'cancelled' });
      expect((await job.status()).lastRun).toMatchObject({ kind: 'daily', outcome: 'stopped' });
      expect(statusFile().missedDaily).toMatchObject({ day: DAY });

      await expect(make().runDaily()).resolves.toMatchObject({ outcome: 'done' });
    });

    it('Refresh now cut by the stop is recorded as stopped and leaves no day to make up', async () => {
      const controller = new AbortController();
      const { job } = setup({
        seed: sets(CHUNK + 2),
        afterCommit: stopAfterFirstBatch(controller),
      });
      expect(job.refreshNow(controller.signal)).toEqual({ started: true });
      await vi.waitFor(async () =>
        expect((await job.status()).lastRun).toMatchObject({ kind: 'manual', outcome: 'stopped' })
      );
      expect((await job.status()).running).toBeNull();
      expect(statusFile().missedDaily).toBeUndefined();
      // the next one starts as usual
      expect(job.refreshNow(new AbortController().signal)).toEqual({ started: true });
      await vi.waitFor(async () =>
        expect((await job.status()).lastRun).toMatchObject({ kind: 'manual', outcome: 'done' })
      );
    });

    it('a details run whose browser closed under a read is a stop, with no warning for that set', async () => {
      const controller = new AbortController();
      const reader: DetailsReader = {
        set: vi.fn(async () => {
          controller.abort();
          throw new Error('Target page, context or browser has been closed');
        }),
        minifigures: vi.fn(async () => []),
        images: vi.fn(async () => {}),
      };
      const { job, docs, log } = setup({
        seed: { ...sets(3), [at]: request({ kind: 'details', setIds: ['s0', 's1', 's2'] }) },
        details: reader,
      });
      await expect(job.runRequest('r1', controller.signal)).rejects.toThrow(STOPPED);
      expect(reader.set).toHaveBeenCalledTimes(1);
      expect(reader.images).not.toHaveBeenCalled();
      expect(log.warn).not.toHaveBeenCalled();
      expect(docs.get(at)!.data).toMatchObject({ status: 'cancelled' });
      expect((await job.status()).lastRun).toMatchObject({ kind: 'request', outcome: 'stopped' });
    });
  });
});
