import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isSetUpdatableField } from '../lib/data/setFields';
import { scraperUnavailable } from '../lib/scraperErrors';
import { quotaDay } from '../src/lib/dailyRun';
import { dailyRequestId, readRequestResult, type RefreshRequest } from '../src/lib/desktopWorker';
import type { MarketPrices, PriceQuote, PriceSource } from '../src/types';
import {
  ACCOUNT_CACHE_MS,
  ACCOUNT_DOC,
  CHUNK,
  createRefreshJob,
  NO_ACCOUNT,
  STATUS_FILE,
  UID_VARIABLE,
  type DetailsReader,
} from './refresh';
import { memoryStore, SERVER_TIME } from './testStore';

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

describe('the local service refresh job', () => {
  let dataDir: string;
  const NOW = new Date('2026-12-01T05:00:00');
  const uid = 'user1';

  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-refresh-'));
  });
  afterEach(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  function setup(
    seed: Record<string, Record<string, unknown>>,
    o: {
      env?: Record<string, string>;
      prices?: (n: string[]) => Promise<Record<string, MarketPrices>>;
    } = {}
  ) {
    const mem = memoryStore({
      [ACCOUNT_DOC]: { uid },
      [`userSettings/${uid}`]: { priceSources: SOURCES },
      ...seed,
    });
    const prices = vi.fn(
      o.prices ??
        (async (setNumbers: string[]) =>
          Object.fromEntries(setNumbers.map((n) => [n, quoteFor(n)])))
    );
    const log = { info: vi.fn(), warn: vi.fn() };
    const job = createRefreshJob({
      store: () => mem.store,
      prices,
      machine: { id: 'm1', name: 'MINI-PC' },
      dataDir,
      log,
      env: o.env ?? {},
      now: () => NOW,
    });
    return { ...mem, job, prices, log };
  }

  const sets = (n: number, owner = uid) =>
    Object.fromEntries(
      Array.from({ length: n }, (_, i) => [
        `sets/s${i}`,
        { userId: owner, setNumber: `${10 + i}000`, name: `Set ${i}`, productImage: null },
      ])
    );

  const requestPath = `refreshRequests/${dailyRequestId(uid, quotaDay(NOW))}`;

  it("reads all of the account's sets, and only its own, in the daily run (FIX-5 leaves it as it was)", async () => {
    const { job, queries, gets, docs } = setup({
      ...sets(3),
      'sets/other': { userId: 'someone', setNumber: '99999', name: 'Not mine', productImage: null },
    });
    expect(await job.runDaily()).toMatchObject({ outcome: 'done', sets: 3, priced: 3 });
    expect(queries).toEqual([{ collection: 'sets', equals: { userId: uid } }]);
    expect(gets.filter((p) => /^sets\/[^/]+$/.test(p))).toEqual([]);
    expect(docs.get('sets/other')!.data.marketPrices).toBeUndefined();
  });

  it("creates the day's request as running, writes prices and history, and finishes it done", async () => {
    const { job, docs } = setup(sets(2));
    const run = await job.runDaily();

    expect(run).toMatchObject({
      kind: 'daily',
      outcome: 'done',
      machine: 'MINI-PC',
      sets: 2,
      priced: 2,
    });
    const request = docs.get(requestPath)!.data;
    expect(request).toMatchObject({
      userId: uid,
      kind: 'prices',
      status: 'done',
      claimedAt: NOW.toISOString(),
    });
    expect(new Set(request.setIds as string[])).toEqual(new Set(['s0', 's1']));
    expect(
      Object.keys(request).every((k) =>
        [
          'userId',
          'kind',
          'setIds',
          'status',
          'requestedAt',
          'claimedAt',
          'finishedAt',
          'error',
        ].includes(k)
      )
    ).toBe(true);

    const set = docs.get('sets/s0')!.data;
    expect(set).toMatchObject({
      userId: uid,
      name: 'Set 0',
      updatedAt: SERVER_TIME,
      lastPricesRefreshTime: NOW.getTime(),
    });
    expect((set.marketPrices as MarketPrices).shopA).toMatchObject({ price: 10, priceHuf: 4000 });

    const history = [...docs].filter(([p]) => p.startsWith('sets/s0/priceHistory/'));
    expect(history).toHaveLength(1);
    expect(history[0][1].data).toEqual({
      date: NOW.toISOString().split('T')[0],
      exchangeRate: 400,
      shopAPrice: 10,
      shopAPriceHuf: 4000,
      createdAt: SERVER_TIME,
    });
  });

  it('keeps the last run, with the machine that ran it, in its status file', async () => {
    const { job } = setup(sets(1));
    await job.runDaily();
    const saved = JSON.parse(fs.readFileSync(path.join(dataDir, STATUS_FILE), 'utf8'));
    expect(saved.lastRun).toMatchObject({ outcome: 'done', machine: 'MINI-PC', priced: 1 });

    const again = setup(sets(1));
    expect((await again.job.status()).lastRun).toMatchObject({
      outcome: 'done',
      machine: 'MINI-PC',
    });
  });

  it("does nothing when some device already finished today's run", async () => {
    const { job, prices } = setup({
      ...sets(1),
      [requestPath]: {
        userId: uid,
        kind: 'prices',
        setIds: ['s0'],
        status: 'done',
        requestedAt: NOW.toISOString(),
      },
    });
    const run = await job.runDaily();
    expect(run.outcome).toBe('skipped');
    expect(run.note).toMatch(/already done/);
    expect(prices).not.toHaveBeenCalled();
  });

  it('leaves a run a desktop app is on to it', async () => {
    const { job, prices } = setup({
      ...sets(1),
      [requestPath]: {
        userId: uid,
        kind: 'prices',
        setIds: ['s0'],
        status: 'running',
        requestedAt: NOW.toISOString(),
        claimedAt: new Date(NOW.getTime() - 60_000).toISOString(),
      },
    });
    expect((await job.runDaily()).outcome).toBe('skipped');
    expect(prices).not.toHaveBeenCalled();
  });

  it('claims a fresh pending request a desktop app made, and runs it', async () => {
    const { job, docs } = setup({
      ...sets(1),
      [requestPath]: {
        userId: uid,
        kind: 'prices',
        setIds: ['s0'],
        status: 'pending',
        requestedAt: new Date(NOW.getTime() - 5_000).toISOString(),
      },
    });
    expect((await job.runDaily()).outcome).toBe('done');
    expect(docs.get(requestPath)!.data).toMatchObject({
      status: 'done',
      claimedAt: NOW.toISOString(),
    });
  });

  it('runs again a day whose run failed more than half an hour ago', async () => {
    const { job, docs } = setup({
      ...sets(1),
      [requestPath]: {
        userId: uid,
        kind: 'prices',
        setIds: ['s0'],
        status: 'failed',
        requestedAt: '2026-12-01T04:00:00.000Z',
        finishedAt: new Date(NOW.getTime() - 31 * 60_000).toISOString(),
        error: 'old',
      },
    });
    expect((await job.runDaily()).outcome).toBe('done');
    const request = docs.get(requestPath)!.data;
    expect(request.status).toBe('done');
    expect(request.error).toBeUndefined();
  });

  it('marks the request failed with the reason when the browser does not start', async () => {
    const { job, docs } = setup(sets(1), {
      prices: async () => {
        throw scraperUnavailable("The local service's browser did not start: " + 'x'.repeat(400));
      },
    });
    await expect(job.runDaily()).rejects.toThrow(/did not start/);
    const request = docs.get(requestPath)!.data;
    expect(request.status).toBe('failed');
    expect((request.error as string).length).toBeLessThanOrEqual(300);
    expect((await job.status()).lastRun).toMatchObject({ outcome: 'failed', machine: 'MINI-PC' });
  });

  it('prices the sets a batch at a time and counts only the sets it wrote', async () => {
    const { job, prices, docs } = setup(sets(CHUNK + 3), {
      prices: async (setNumbers) => {
        // A set deleted on another device while the run is on.
        docs.delete('sets/s1');
        return Object.fromEntries(setNumbers.map((n) => [n, quoteFor(n)]));
      },
    });
    const run = await job.runDaily();
    expect(prices).toHaveBeenCalledTimes(2);
    expect(prices.mock.calls[0][0]).toHaveLength(CHUNK);
    expect(prices.mock.calls[1][0]).toHaveLength(3);
    expect(run).toMatchObject({ sets: CHUNK + 3, priced: CHUNK + 2 });
    expect(docs.has('sets/s1')).toBe(false);
  });

  // LT.FIRESTORE-QUOTA.FIX-6: a set document is written only when what it shows changed.
  describe('a run that finds the prices a set already holds', () => {
    const seeded = (n: number, changed: number[] = []) =>
      Object.fromEntries(
        Array.from({ length: n }, (_, i) => {
          const setNumber = `${10 + i}000`;
          const found = quoteFor(setNumber);
          // stored with another exchange rate and EUR figure: that alone is no change
          const quote: PriceQuote = {
            ...(found.shopA as PriceQuote),
            priceEur: 1,
            ...(changed.includes(i) ? { price: 99, priceHuf: 99 * 400 } : {}),
          };
          return [
            `sets/s${i}`,
            {
              userId: uid,
              setNumber,
              name: `Set ${i}`,
              productImage: null,
              marketPrices: { exchangeRate: 390, shopA: quote },
              lastPricesRefreshTime: 1,
            },
          ];
        })
      );
    const setWrites = (commits: { path: string }[][]) =>
      commits.flat().filter((w) => /^sets\/[^/]+$/.test(w.path));
    const historyWrites = (commits: { path: string }[][]) =>
      commits.flat().filter((w) => w.path.includes('/priceHistory/'));

    it('writes each set its history row, and the set itself only to stamp the first with the run time', async () => {
      const { job, docs, commits } = setup(seeded(3));
      expect(await job.runDaily()).toMatchObject({ outcome: 'done', sets: 3, priced: 3 });
      expect(historyWrites(commits)).toHaveLength(3);
      expect(setWrites(commits).map((w) => w.path)).toEqual(['sets/s0']);
      expect(docs.get('sets/s0')!.data.lastPricesRefreshTime).toBe(NOW.getTime());
      expect(docs.get('sets/s1')!.data.lastPricesRefreshTime).toBe(1);
      expect(docs.get('sets/s2')!.data.lastPricesRefreshTime).toBe(1);
      // the stamp touches nothing else of the set
      expect(docs.get('sets/s0')!.data.marketPrices).toEqual(seeded(3)['sets/s0'].marketPrices);
      expect(docs.get('sets/s1')!.data.updatedAt).toBeUndefined();
    });

    it('writes both for a set whose price changed, and the stamp on the first', async () => {
      const { job, docs, commits } = setup(seeded(3, [1]));
      await job.runDaily();
      expect(setWrites(commits).map((w) => w.path)).toEqual(['sets/s0', 'sets/s1']);
      expect(historyWrites(commits)).toHaveLength(3);
      const changed = docs.get('sets/s1')!.data;
      expect((changed.marketPrices as MarketPrices).shopA).toMatchObject({
        price: 11,
        priceHuf: 4400,
      });
      expect(changed).toMatchObject({
        lastPricesRefreshTime: NOW.getTime(),
        updatedAt: SERVER_TIME,
      });
      expect(docs.get('sets/s0')!.data.lastPricesRefreshTime).toBe(NOW.getTime());
      expect(docs.get('sets/s2')!.data.lastPricesRefreshTime).toBe(1);
    });

    it('needs no separate stamp when the first set changed itself', async () => {
      const { job, commits } = setup(seeded(3, [0]));
      await job.runDaily();
      expect(setWrites(commits).map((w) => w.path)).toEqual(['sets/s0']);
      expect(historyWrites(commits)).toHaveLength(3);
    });

    it('carries one run time on every set it writes', async () => {
      const { job, docs } = setup(seeded(3, [0, 2]));
      await job.runDaily();
      const times = ['s0', 's1', 's2'].map(
        (id) => docs.get(`sets/${id}`)!.data.lastPricesRefreshTime
      );
      expect(times).toEqual([NOW.getTime(), 1, NOW.getTime()]);
    });

    it('moves the stamp to the next set when the first was deleted while the run was on', async () => {
      const { job, docs } = setup(seeded(3), {
        prices: async (setNumbers) => {
          docs.delete('sets/s0');
          return Object.fromEntries(setNumbers.map((n) => [n, quoteFor(n)]));
        },
      });
      // s0 carries the stamp and is gone, so its commit fails on the set's precondition and s1 takes the stamp
      expect(await job.runDaily()).toMatchObject({ outcome: 'done', sets: 3, priced: 2 });
      expect(docs.get('sets/s1')!.data.lastPricesRefreshTime).toBe(NOW.getTime());
    });

    it('writes an unchanged set deleted while the run was on only as an orphan history row (no set write to fail)', async () => {
      const { job, docs, commits } = setup(seeded(3), {
        prices: async (setNumbers) => {
          docs.delete('sets/s2');
          return Object.fromEntries(setNumbers.map((n) => [n, quoteFor(n)]));
        },
      });
      // s2 is not the stamped set, so its commit holds the history row alone and nothing refuses it
      expect(await job.runDaily()).toMatchObject({ outcome: 'done', sets: 3, priced: 3 });
      expect(docs.has('sets/s2')).toBe(false);
      expect(historyWrites(commits)).toHaveLength(3);
    });
  });

  it("refreshes only the account's own sets", async () => {
    const { job, prices } = setup({
      ...sets(1),
      'sets/other': { userId: 'someone', setNumber: '99999' },
    });
    await job.runDaily();
    expect(prices.mock.calls.flatMap((c) => c[0])).toEqual(['10000']);
  });

  it('fails in words when no account is known', async () => {
    const mem = memoryStore();
    const job = createRefreshJob({
      store: () => mem.store,
      prices: vi.fn(),
      machine: { id: 'm1', name: 'PC' },
      dataDir,
      log: { info: vi.fn(), warn: vi.fn() },
      env: {},
      now: () => NOW,
    });
    await expect(job.runDaily()).rejects.toThrow(NO_ACCOUNT);
  });

  it("carries the service's own read tally in its status when it keeps one, and not otherwise", async () => {
    const mem = memoryStore();
    const tally = {
      since: NOW.toISOString(),
      total: 3,
      by: [{ collection: 'sets', documents: 3 }],
    };
    const make = (reads?: () => typeof tally) =>
      createRefreshJob({
        store: () => mem.store,
        prices: vi.fn(),
        machine: { id: 'm1', name: 'PC' },
        dataDir,
        log: { info: vi.fn(), warn: vi.fn() },
        env: { [UID_VARIABLE]: 'user1' },
        now: () => NOW,
        ...(reads ? { reads } : {}),
      });
    expect((await make(() => tally).status()).reads).toEqual(tally);
    expect('reads' in (await make().status())).toBe(false);
  });

  it('takes the account from BRICK_TRACKER_UID over the one the app named', async () => {
    const { job, prices } = setup(
      { ...sets(1), 'sets/e0': { userId: 'fromEnv', setNumber: '20000', name: 'Env set' } },
      { env: { [UID_VARIABLE]: 'fromEnv' } }
    );
    expect((await job.status()).account).toEqual({ uid: 'fromEnv', from: 'environment' });
    expect(await job.setAccount('user1')).toBe('environment');
    await job.runDaily();
    expect(prices.mock.calls.flatMap((c) => c[0])).toEqual(['20000']);
  });

  it('takes the account the Chrome app names only when it has none, or when asked to replace it', async () => {
    const mem = memoryStore();
    const job = createRefreshJob({
      store: () => mem.store,
      prices: vi.fn(),
      machine: { id: 'm1', name: 'PC' },
      dataDir,
      log: { info: vi.fn(), warn: vi.fn() },
      env: {},
      now: () => NOW,
    });
    expect(await job.setAccount('first')).toBe('set');
    expect(mem.docs.get(ACCOUNT_DOC)!.data).toMatchObject({ uid: 'first', setOn: 'PC' });
    expect(await job.setAccount('second')).toBe('kept');
    expect(await job.setAccount('second', true)).toBe('set');
    expect((await job.status()).account).toEqual({ uid: 'second', from: 'app' });
  });

  describe('the account is read from Firestore at most every 30 minutes (LT.FIRESTORE-QUOTA.FIX-2)', () => {
    function cached(
      seed: Record<string, Record<string, unknown>> = { [ACCOUNT_DOC]: { uid } },
      env: Record<string, string> = {}
    ) {
      const mem = memoryStore(seed);
      const clock = { at: NOW.getTime() };
      const job = createRefreshJob({
        store: () => mem.store,
        prices: vi.fn(async (numbers: string[]) =>
          Object.fromEntries(numbers.map((n) => [n, quoteFor(n)]))
        ),
        machine: { id: 'm1', name: 'PC' },
        dataDir,
        log: { info: vi.fn(), warn: vi.fn() },
        env,
        now: () => new Date(clock.at),
      });
      const reads = () => mem.gets.filter((p) => p === ACCOUNT_DOC).length;
      return { ...mem, job, clock, reads };
    }

    it('keeps the cache for 30 minutes, for the heartbeat and the idle status alike', async () => {
      expect(ACCOUNT_CACHE_MS).toBe(30 * 60_000);
      const { job, clock, reads } = cached();
      expect(await job.account()).toEqual({ uid, from: 'app' });
      expect(reads()).toBe(1);

      // the 4-minute heartbeat and the page's 60 s status polls, for just under 30 minutes
      for (let minute = 1; minute < 30; minute++) {
        clock.at = NOW.getTime() + minute * 60_000;
        expect(await job.account()).toEqual({ uid, from: 'app' });
        expect((await job.status()).account).toEqual({ uid, from: 'app' });
      }
      expect(reads()).toBe(1);
    });

    it('asks again once the 30 minutes are over, and keeps the new answer for 30 more', async () => {
      const { job, clock, docs, reads } = cached();
      await job.account();
      docs.set(ACCOUNT_DOC, { data: { uid: 'moved' }, version: 99 });

      clock.at = NOW.getTime() + ACCOUNT_CACHE_MS - 1;
      expect(await job.account()).toEqual({ uid, from: 'app' });
      expect(reads()).toBe(1);

      clock.at = NOW.getTime() + ACCOUNT_CACHE_MS;
      expect(await job.account()).toEqual({ uid: 'moved', from: 'app' });
      expect(reads()).toBe(2);

      clock.at += ACCOUNT_CACHE_MS - 1;
      await job.account();
      expect((await job.status()).account).toEqual({ uid: 'moved', from: 'app' });
      expect(reads()).toBe(2);
    });

    it('is cleared by setAccount, so a new account takes effect at once', async () => {
      const { job, docs, reads } = cached();
      await job.account();
      expect(reads()).toBe(1);

      expect(await job.setAccount('second', true)).toBe('set');
      expect(docs.get(ACCOUNT_DOC)!.data).toMatchObject({ uid: 'second' });
      const afterSet = reads();

      // the next look reads Firestore again and sees the new account, no 30 minutes later
      expect(await job.account()).toEqual({ uid: 'second', from: 'app' });
      expect(reads()).toBe(afterSet + 1);
      // and that read is kept in turn
      await job.account();
      expect(reads()).toBe(afterSet + 1);
    });

    it('is not used to decide what setAccount does', async () => {
      const { job, docs } = cached();
      await job.account();
      // another PC's service names a different account behind this one's back
      docs.set(ACCOUNT_DOC, { data: { uid: 'elsewhere' }, version: 99 });
      expect(await job.setAccount('elsewhere')).toBe('kept');
      expect(await job.setAccount('mine')).toBe('kept');
      expect(docs.get(ACCOUNT_DOC)!.data).toMatchObject({ uid: 'elsewhere' });
    });

    it('has a run read the account afresh', async () => {
      const { job, docs, reads } = cached({
        [ACCOUNT_DOC]: { uid },
        ...sets(1),
        'sets/o0': { userId: 'moved', setNumber: '20000', name: 'Other', productImage: null },
        [`userSettings/${uid}`]: { priceSources: SOURCES },
        'userSettings/moved': { priceSources: SOURCES },
      });
      await job.account();
      docs.set(ACCOUNT_DOC, { data: { uid: 'moved' }, version: 99 });
      const before = reads();
      const run = await job.runDaily();
      expect(reads()).toBe(before + 1);
      expect(run).toMatchObject({ outcome: 'done', sets: 1 });
      expect(docs.has(`refreshRequests/${dailyRequestId('moved', quotaDay(NOW))}`)).toBe(true);
    });

    it('does not cache a failed read, nor lose the account it had', async () => {
      const mem = memoryStore({ [ACCOUNT_DOC]: { uid } });
      let down = false;
      let gets = 0;
      const clock = { at: NOW.getTime() };
      const job = createRefreshJob({
        store: () => ({
          ...mem.store,
          get: (p: string) => {
            gets++;
            return down ? Promise.reject(new Error('quota exceeded')) : mem.store.get(p);
          },
        }),
        prices: vi.fn(),
        machine: { id: 'm1', name: 'PC' },
        dataDir,
        log: { info: vi.fn(), warn: vi.fn() },
        env: {},
        now: () => new Date(clock.at),
      });
      await job.account();
      expect(gets).toBe(1);

      // expired, and Firestore refuses: the error comes out, nothing is cached from it
      down = true;
      clock.at = NOW.getTime() + ACCOUNT_CACHE_MS;
      await expect(job.account()).rejects.toThrow('quota exceeded');
      await expect(job.account()).rejects.toThrow('quota exceeded');
      expect(gets).toBe(3);

      // Firestore answers again: read at once, not waited out
      down = false;
      expect(await job.account()).toEqual({ uid, from: 'app' });
      expect(gets).toBe(4);
    });

    it('does not keep "no account yet", so a newly named one is seen at the next look', async () => {
      const { job, docs, reads } = cached({});
      expect(await job.account()).toBeNull();
      expect(await job.account()).toBeNull();
      expect(reads()).toBe(2);
      docs.set(ACCOUNT_DOC, { data: { uid: 'named' }, version: 1 });
      expect(await job.account()).toEqual({ uid: 'named', from: 'app' });
      expect(reads()).toBe(3);
    });

    it('lets BRICK_TRACKER_UID win, with no read at all', async () => {
      const { job, reads } = cached(undefined, { [UID_VARIABLE]: 'fromEnv' });
      expect(await job.account()).toEqual({ uid: 'fromEnv', from: 'environment' });
      expect((await job.status()).account).toEqual({ uid: 'fromEnv', from: 'environment' });
      expect(reads()).toBe(0);
    });

    it('takes BRICK_TRACKER_UID over an account it had cached', async () => {
      const env: Record<string, string> = {};
      const mem = memoryStore({ [ACCOUNT_DOC]: { uid } });
      const job = createRefreshJob({
        store: () => mem.store,
        prices: vi.fn(),
        machine: { id: 'm1', name: 'PC' },
        dataDir,
        log: { info: vi.fn(), warn: vi.fn() },
        env,
        now: () => NOW,
      });
      expect(await job.account()).toEqual({ uid, from: 'app' });
      env[UID_VARIABLE] = 'fromEnv';
      expect(await job.account()).toEqual({ uid: 'fromEnv', from: 'environment' });
    });
  });

  it('starts one manual refresh at a time', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { job, queries } = setup(sets(1), {
      prices: async (setNumbers) => {
        await gate;
        return Object.fromEntries(setNumbers.map((n) => [n, quoteFor(n)]));
      },
    });
    expect(job.refreshNow()).toEqual({ started: true });
    await vi.waitFor(async () =>
      expect((await job.status()).running).toMatchObject({ kind: 'manual', total: 1 })
    );
    expect(job.refreshNow()).toEqual({ started: false });
    // Refresh now reads the whole account (one query), as the daily run does
    expect(queries).toEqual([{ collection: 'sets', equals: { userId: uid } }]);
    release();
    await vi.waitFor(async () =>
      expect((await job.status()).lastRun).toMatchObject({ kind: 'manual', outcome: 'done' })
    );
  });

  it('stops between batches when the service stops', async () => {
    const controller = new AbortController();
    const { job, prices } = setup(sets(CHUNK + 1), {
      prices: async (setNumbers) => {
        controller.abort();
        return Object.fromEntries(setNumbers.map((n) => [n, quoteFor(n)]));
      },
    });
    await expect(job.runDaily(controller.signal)).rejects.toThrow(/stopped/);
    expect(prices).toHaveBeenCalledTimes(1);
  });
  // A purchased set (status 'ordered') is not priced: the price-drop alerts ignore it, so reading
  // its shops is wasted browser time. Its stored prices and history stay as they are.
  describe('purchased sets', () => {
    const mixed = () => ({
      'sets/p0': {
        userId: uid,
        setNumber: '10000',
        name: 'Planned 0',
        status: 'planned',
        productImage: null,
      },
      'sets/o0': {
        userId: uid,
        setNumber: '20000',
        name: 'Bought 0',
        status: 'ordered',
        productImage: null,
        marketPrices: { exchangeRate: 390, shopA: { price: 1, priceHuf: 390 } },
      },
      'sets/o0/priceHistory/h1': { date: '2026-11-30', exchangeRate: 390, shopAPrice: 1 },
      'sets/p1': {
        userId: uid,
        setNumber: '30000',
        name: 'Planned 1',
        status: 'planned',
        productImage: null,
      },
      // an old record with no status counts as planned
      'sets/n0': { userId: uid, setNumber: '40000', name: 'No status', productImage: null },
    });

    it('the daily run prices only the planned sets and counts only those', async () => {
      const { job, docs, prices } = setup(mixed());
      const run = await job.runDaily();

      expect(prices.mock.calls.flatMap((c) => c[0]).sort()).toEqual(['10000', '30000', '40000']);
      expect(run).toMatchObject({ kind: 'daily', outcome: 'done', sets: 3, priced: 3 });
      // the day's request names only the planned sets
      expect(new Set(docs.get(requestPath)!.data.setIds as string[])).toEqual(
        new Set(['p0', 'p1', 'n0'])
      );
      // the purchased set is untouched: no new prices, no new history row
      expect(docs.get('sets/o0')!.data.marketPrices).toEqual({
        exchangeRate: 390,
        shopA: { price: 1, priceHuf: 390 },
      });
      expect(docs.get('sets/o0')!.data.lastPricesRefreshTime).toBeUndefined();
      expect([...docs].filter(([p]) => p.startsWith('sets/o0/priceHistory/'))).toHaveLength(1);
      expect([...docs].filter(([p]) => p.startsWith('sets/p0/priceHistory/'))).toHaveLength(1);
    });

    it('Refresh now follows the same rule, and its progress counts the sets it prices', async () => {
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const { job, prices } = setup(mixed(), {
        prices: async (setNumbers) => {
          await gate;
          return Object.fromEntries(setNumbers.map((n) => [n, quoteFor(n)]));
        },
      });
      expect(job.refreshNow()).toEqual({ started: true });
      await vi.waitFor(async () =>
        expect((await job.status()).running).toMatchObject({ kind: 'manual', total: 3 })
      );
      release();
      await vi.waitFor(async () =>
        expect((await job.status()).lastRun).toMatchObject({
          kind: 'manual',
          outcome: 'done',
          sets: 3,
          priced: 3,
        })
      );
      expect(prices.mock.calls.flatMap((c) => c[0])).not.toContain('20000');
    });

    it('an account of only purchased sets runs through with nothing priced', async () => {
      const { job, docs, prices } = setup({
        'sets/o0': {
          userId: uid,
          setNumber: '20000',
          name: 'Bought',
          status: 'ordered',
          productImage: null,
        },
      });
      expect(await job.runDaily()).toMatchObject({ outcome: 'done', sets: 0, priced: 0 });
      expect(prices).not.toHaveBeenCalled();
      expect(docs.get(requestPath)!.data).toMatchObject({ status: 'done', setIds: [] });
    });
  });
});

describe("the website's refresh requests in the local service", () => {
  let dataDir: string;
  const NOW = new Date('2026-12-01T10:00:00');
  const uid = 'user1';
  const at = 'refreshRequests/r1';

  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-requests-'));
  });
  afterEach(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const request = (o: Partial<RefreshRequest> = {}) => ({
    userId: uid,
    kind: 'prices',
    setIds: ['s0'],
    status: 'pending',
    requestedAt: new Date(NOW.getTime() - 5_000).toISOString(),
    ...o,
  });

  function setup(seed: Record<string, Record<string, unknown>>, o: Partial<DetailsReader> = {}) {
    const mem = memoryStore({
      [ACCOUNT_DOC]: { uid },
      [`userSettings/${uid}`]: { priceSources: SOURCES },
      'sets/s0': { userId: uid, setNumber: '10305', name: 'Castle', productImage: null },
      'sets/s1': {
        userId: uid,
        setNumber: '71045',
        name: 'Minifigures Series 25',
        productImage: 'https://img/kept.png',
        legoPriceHuf: 1990,
      },
      'sets/s2': { userId: uid, setNumber: '42143', name: 'Ferrari', productImage: null },
      ...seed,
    });
    const prices = vi.fn(async (setNumbers: string[]) =>
      Object.fromEntries(setNumbers.map((n) => [n, quoteFor(n)]))
    );
    const set = vi.fn(
      o.set ??
        (async (n: string) => ({
          name: `Set ${n}`,
          priceHuf: 1000,
          image: null,
          url: `https://www.lego.com/hu-hu/product/${n}`,
        }))
    );
    const minifigures = vi.fn(async () => [{ id: 'col25-1', name: 'Knight', image: null }]);
    const images = vi.fn(async (setNumbers: string[], found: Record<string, string>) => {
      for (const n of setNumbers) found[n] = `https://img/${n}.png`;
    });
    const job = createRefreshJob({
      store: () => mem.store,
      prices,
      details: { set, minifigures, images },
      machine: { id: 'm1', name: 'MINI-PC' },
      dataDir,
      log: { info: vi.fn(), warn: vi.fn() },
      env: {},
      now: () => NOW,
      setGapMs: 0,
    });
    return { ...mem, job, prices, set, minifigures, images };
  }

  it('claims a pending request, prices only its sets and finishes it done', async () => {
    const { job, docs, prices, set } = setup({ [at]: request({ setIds: ['s0', 's2'] }) });
    expect(await job.runRequest('r1')).toMatchObject({
      kind: 'request',
      outcome: 'done',
      sets: 2,
      priced: 2,
    });
    expect(prices.mock.calls.map((c) => c[0])).toEqual([['10305', '42143']]);
    expect(set).not.toHaveBeenCalled();
    expect(docs.get(at)!.data).toEqual({
      ...request({ setIds: ['s0', 's2'] }),
      status: 'done',
      claimedAt: NOW.toISOString(),
      finishedAt: NOW.toISOString(),
      // what it found, for the page to say (LT.PHONE.LOOKUP-FEEDBACK): two sets, a price from one shop for each; the
      // shops asked are the account's list as shown (the default shops join it), for each of the two sets
      result: { sets: 2, found: 2, nothing: 0, failed: 0, quotes: 2, sources: expect.any(Number) },
    });
    expect(docs.get('sets/s0')!.data.marketPrices).toBeDefined();
    expect(docs.get('sets/s1')!.data.marketPrices).toBeUndefined();
    expect((await job.status()).lastRun).toMatchObject({ kind: 'request', machine: 'MINI-PC' });
  });

  describe("says what a request found in its 'result' (LT.PHONE.LOOKUP-FEEDBACK)", () => {
    it('prices: a set whose shops have no price is "nothing", one with no answer is "failed"', async () => {
      const { job, docs, prices } = setup({
        [at]: request({ setIds: ['s0', 's1', 's2'] }),
      });
      prices.mockImplementation(async (setNumbers: string[]) =>
        Object.fromEntries(
          setNumbers
            .filter((n) => n !== '42143')
            .map((n) => [n, n === '71045' ? { exchangeRate: 400 } : quoteFor(n)])
        )
      );
      await job.runRequest('r1');
      // 10305 has a price, 71045 was read and no shop has it, 42143 got no answer at all
      expect(docs.get(at)!.data.result).toEqual({
        sets: 3,
        found: 1,
        nothing: 1,
        failed: 1,
        quotes: 1,
        sources: expect.any(Number),
      });
      // the shops asked count for each set that was saved (two of the three), and are at least those with a price
      const result = docs.get(at)!.data.result as { sources: number; quotes: number };
      expect(result.sources % 2).toBe(0);
      expect(result.sources).toBeGreaterThanOrEqual(result.quotes);
    });

    it('details: found, nothing (the pages name nothing) and failed (the read threw)', async () => {
      const { job, docs } = setup(
        { [at]: request({ kind: 'details', setIds: ['s0', 's1', 's2'] }) },
        {
          set: async (n: string) => {
            if (n === '71045') return null;
            if (n === '42143') throw new Error('Brickset answered 502');
            return { name: `Set ${n}`, priceHuf: 1000, image: null };
          },
        }
      );
      await job.runRequest('r1');
      expect(docs.get(at)!.data.status).toBe('done');
      expect(docs.get(at)!.data.result).toEqual({ sets: 3, found: 1, nothing: 1, failed: 1 });
    });

    it('counts only the named sets that exist, and a set that is not there is in none of the counts', async () => {
      const { job, docs } = setup({
        [at]: request({ kind: 'details', setIds: ['s0', 'gone'] }),
      });
      await job.runRequest('r1');
      expect(docs.get(at)!.data.result).toEqual({ sets: 1, found: 1, nothing: 0, failed: 0 });
    });

    it("writes no result for 'all' (two steps over different sets) or for a failed request", async () => {
      const all = setup({ [at]: request({ kind: 'all' }) });
      await all.job.runRequest('r1');
      expect(all.docs.get(at)!.data.status).toBe('done');
      expect(all.docs.get(at)!.data).not.toHaveProperty('result');

      const failed = setup(
        { [at]: request({ kind: 'details' }) },
        {
          set: async () => {
            throw scraperUnavailable("The local service's browser did not start");
          },
        }
      );
      await expect(failed.job.runRequest('r1')).rejects.toThrow();
      expect(failed.docs.get(at)!.data.status).toBe('failed');
      expect(failed.docs.get(at)!.data).not.toHaveProperty('result');
    });

    it('keeps the result to whole counts, the shape the page reads back', async () => {
      const { job, docs } = setup({ [at]: request() });
      await job.runRequest('r1');
      expect(readRequestResult(docs.get(at)!.data.result)).toEqual(docs.get(at)!.data.result);
    });
  });

  it('reads details, minifigures and missing images for a details request, as the page does', async () => {
    const { job, docs, prices, minifigures, images, commits } = setup({
      [at]: request({ kind: 'details', setIds: ['s0', 's1'] }),
    });
    expect(await job.runRequest('r1')).toMatchObject({ outcome: 'done', sets: 2, priced: 2 });
    expect(prices).not.toHaveBeenCalled();
    expect(docs.get('sets/s0')!.data).toMatchObject({
      name: 'Set 10305',
      legoUrl: 'https://www.lego.com/hu-hu/product/10305',
      legoPriceHuf: 1000,
      hasFetchedLegoInfo: true,
      lastLegoPriceRefreshTime: NOW.getTime(),
      productImage: 'https://img/10305.png',
      updatedAt: SERVER_TIME,
    });
    expect(docs.get('sets/s0')!.data.minifigures).toBeUndefined();
    expect(docs.get('sets/s1')!.data).toMatchObject({
      minifigures: [{ id: 'col25-1', name: 'Knight', image: null }],
      minifiguresStatus: {},
      productImage: 'https://img/kept.png',
    });
    expect(minifigures).toHaveBeenCalledTimes(1);
    expect(images.mock.calls[0][0]).toEqual(['10305']);
    const setWrites = commits.flat().filter((w) => w.path.startsWith('sets/'));
    expect(setWrites.every((w) => w.mask!.every(isSetUpdatableField))).toBe(true);
    expect(setWrites.every((w) => !('userId' in w.fields))).toBe(true);
  });

  it("runs the details, then the prices with the new name, for 'all'", async () => {
    const { job, docs, prices, set } = setup({ [at]: request({ kind: 'all' }) });
    expect(await job.runRequest('r1')).toMatchObject({ outcome: 'done', priced: 1 });
    expect(set.mock.invocationCallOrder[0]).toBeLessThan(prices.mock.invocationCallOrder[0]);
    expect(docs.get('sets/s0')!.data).toMatchObject({
      name: 'Set 10305',
      hasFetchedLegoInfo: true,
    });
    expect(docs.get('sets/s0')!.data.marketPrices).toBeDefined();
  });

  it("files a set under Brickset's theme only while it has none (LT.THEME-FILTER)", async () => {
    const { job, docs, set } = setup(
      {
        [at]: request({ kind: 'details', setIds: ['s0', 's2'] }),
        'sets/s2': {
          userId: uid,
          setNumber: '42143',
          name: 'Ferrari',
          productImage: null,
          theme: 'My shelf',
        },
      },
      { set: async (n: string) => ({ name: `Set ${n}`, priceHuf: 1000, theme: 'Icons' }) }
    );
    await job.runRequest('r1');
    // The theme is asked for only for the set that has none, and never overwrites one.
    expect(set.mock.calls).toEqual([
      ['10305', true],
      ['42143', false],
    ]);
    expect(docs.get('sets/s0')!.data.theme).toBe('Icons');
    expect(docs.get('sets/s2')!.data.theme).toBe('My shelf');
  });

  it("keeps a set's name to the rule's cap", async () => {
    const { job, docs } = setup(
      { [at]: request({ kind: 'details' }) },
      { set: async () => ({ name: 'x'.repeat(300), priceHuf: 1 }) }
    );
    await job.runRequest('r1');
    expect((docs.get('sets/s0')!.data.name as string).length).toBe(200);
  });

  it.each([
    ['one another device is running', { status: 'running' as const }],
    ['a cancelled one', { status: 'cancelled' as const }],
    ['a stale one', { requestedAt: new Date(NOW.getTime() - 2 * 60_000).toISOString() }],
    ["another account's", { userId: 'someone' }],
    ['one of a kind it does not know', { kind: 'everything' as RefreshRequest['kind'] }],
  ])('leaves alone %s', async (_, change) => {
    const { job, docs, prices } = setup({ [at]: request(change) });
    const before = structuredClone(docs.get(at));
    expect(await job.runRequest('r1')).toMatchObject({ outcome: 'skipped' });
    expect(docs.get(at)).toEqual(before);
    expect(prices).not.toHaveBeenCalled();
    expect((await job.status()).lastRun).toBeNull();
  });

  it('loses the claim to a website that cancelled it first', async () => {
    const { job, docs, store, prices } = setup({ [at]: request() });
    const get = store.get.bind(store);
    store.get = async (p) => {
      const doc = await get(p);
      if (p === at && doc)
        docs.set(at, { data: { ...doc.data, status: 'cancelled' }, version: 999 });
      return doc;
    };
    expect(await job.runRequest('r1')).toMatchObject({ outcome: 'skipped' });
    expect(docs.get(at)!.data.status).toBe('cancelled');
    expect(prices).not.toHaveBeenCalled();
  });

  it('fails the request with the reason when the browser does not start, and stops there', async () => {
    const { job, docs, set, images } = setup(
      { [at]: request({ kind: 'details', setIds: ['s0', 's2'] }) },
      {
        set: async () => {
          throw scraperUnavailable("The local service's browser did not start");
        },
      }
    );
    await expect(job.runRequest('r1')).rejects.toThrow(/did not start/);
    expect(set).toHaveBeenCalledTimes(1);
    expect(images).not.toHaveBeenCalled();
    expect(docs.get(at)!.data).toMatchObject({
      status: 'failed',
      error: "The local service's browser did not start",
    });
  });

  it("runs a desktop app's 04:00 request as the day's run", async () => {
    const day = quotaDay(NOW);
    const daily = `refreshRequests/${dailyRequestId(uid, day)}`;
    const { job, docs, prices } = setup({ [daily]: request() });
    expect(await job.runRequest(dailyRequestId(uid, day))).toMatchObject({
      kind: 'daily',
      day,
      outcome: 'done',
    });
    expect(docs.get(daily)!.data.status).toBe('done');
    expect(await job.runDaily()).toMatchObject({ outcome: 'skipped' });
    expect(prices).toHaveBeenCalledTimes(1);
  });

  describe('reads only the sets it names (LT.FIRESTORE-QUOTA.FIX-5)', () => {
    /** s3 .. s99: 97 more sets of the account beside setup()'s s0 .. s2. */
    const hundred = Object.fromEntries(
      Array.from({ length: 97 }, (_, i) => [
        `sets/s${i + 3}`,
        { userId: uid, setNumber: `${60000 + i}`, name: `Extra ${i}`, productImage: null },
      ])
    );
    const setReads = (gets: string[]) => gets.filter((p) => /^sets\/[^/]+$/.test(p));

    it('a request naming 1 of 100 sets reads that one set, not the account', async () => {
      const { job, gets, queries, prices } = setup({ ...hundred, [at]: request() });
      expect(await job.runRequest('r1')).toMatchObject({ outcome: 'done', sets: 1, priced: 1 });
      expect(queries).toEqual([]);
      expect(setReads(gets)).toEqual(['sets/s0']);
      // the account, the request, the one set and the shops: 4 reads, not 4 + 100
      expect(gets).toEqual([ACCOUNT_DOC, at, 'sets/s0', `userSettings/${uid}`]);
      expect(prices.mock.calls.map((c) => c[0])).toEqual([['10305']]);
    });

    it('reads each named set once and keeps the order named', async () => {
      const { job, gets, prices } = setup({
        [at]: request({ setIds: ['s2', 's0', 's2', 's0'] }),
      });
      expect(await job.runRequest('r1')).toMatchObject({ outcome: 'done', sets: 2, priced: 2 });
      expect(setReads(gets)).toEqual(['sets/s2', 'sets/s0']);
      expect(prices.mock.calls.map((c) => c[0])).toEqual([['42143', '10305']]);
    });

    it("skips another user's set: it is not priced, read for details or written", async () => {
      const { job, docs, commits, set, prices } = setup({
        'sets/x1': { userId: 'someone', setNumber: '75192', name: 'Falcon', productImage: null },
        [at]: request({ kind: 'all', setIds: ['s0', 'x1'] }),
      });
      expect(await job.runRequest('r1')).toMatchObject({ outcome: 'done', sets: 1, priced: 1 });
      expect(prices.mock.calls.map((c) => c[0])).toEqual([['10305']]);
      expect(set.mock.calls.map((c) => c[0])).toEqual(['10305']);
      expect(docs.get('sets/x1')!.data).toEqual({
        userId: 'someone',
        setNumber: '75192',
        name: 'Falcon',
        productImage: null,
      });
      expect(commits.flat().some((w) => w.path.startsWith('sets/x1'))).toBe(false);
    });

    it("a request that names only another user's set finishes done with nothing to do", async () => {
      const { job, docs, prices, set } = setup({
        'sets/x1': { userId: 'someone', setNumber: '75192', name: 'Falcon', productImage: null },
        [at]: request({ setIds: ['x1'] }),
      });
      expect(await job.runRequest('r1')).toMatchObject({ outcome: 'done', sets: 0, priced: 0 });
      expect(prices).not.toHaveBeenCalled();
      expect(set).not.toHaveBeenCalled();
      expect(docs.get(at)!.data.status).toBe('done');
    });

    it('skips an id that does not exist and runs the rest', async () => {
      const { job, docs, prices } = setup({ [at]: request({ setIds: ['gone', 's0'] }) });
      expect(await job.runRequest('r1')).toMatchObject({ outcome: 'done', sets: 1, priced: 1 });
      expect(prices.mock.calls.map((c) => c[0])).toEqual([['10305']]);
      expect(docs.get(at)!.data.status).toBe('done');
      expect(docs.has('sets/gone')).toBe(false);
    });

    it('a request whose sets are all missing finishes done with nothing to do', async () => {
      const { job, docs, prices } = setup({ [at]: request({ setIds: ['gone', 'nope'] }) });
      expect(await job.runRequest('r1')).toMatchObject({ outcome: 'done', sets: 0, priced: 0 });
      expect(prices).not.toHaveBeenCalled();
      expect(docs.get(at)!.data.status).toBe('done');
    });

    it('never builds a path from an id that is not a document id', async () => {
      const { job, gets, prices } = setup({
        [at]: request({ setIds: ['../userSettings/user1', 'a/b', '', 's0'] }),
      });
      expect(await job.runRequest('r1')).toMatchObject({ outcome: 'done', sets: 1, priced: 1 });
      expect(setReads(gets)).toEqual(['sets/s0']);
      expect(gets.filter((p) => p.startsWith('userSettings'))).toEqual([`userSettings/${uid}`]);
      expect(prices.mock.calls.map((c) => c[0])).toEqual([['10305']]);
    });

    it("a card refresh's request still leaves a purchased set unpriced", async () => {
      const { job, prices } = setup({
        'sets/o0': {
          userId: uid,
          setNumber: '20000',
          name: 'Bought',
          status: 'ordered',
          productImage: null,
        },
        [at]: request({ setIds: ['o0', 's2'] }),
      });
      expect(await job.runRequest('r1')).toMatchObject({ outcome: 'done', sets: 1, priced: 1 });
      expect(prices.mock.calls.map((c) => c[0])).toEqual([['42143']]);
    });
  });

  describe('purchased sets', () => {
    const bought = {
      'sets/o0': {
        userId: uid,
        setNumber: '20000',
        name: 'Bought',
        status: 'ordered',
        productImage: null,
        marketPrices: { exchangeRate: 390, shopA: { price: 1, priceHuf: 390 } },
      },
      'sets/o0/priceHistory/h1': { date: '2026-11-30', exchangeRate: 390, shopAPrice: 1 },
    };

    it('a prices request that names a purchased set finishes done and reads nothing for it', async () => {
      const { job, docs, prices, set } = setup({
        ...bought,
        [at]: request({ setIds: ['o0'] }),
      });
      expect(await job.runRequest('r1')).toMatchObject({
        kind: 'request',
        outcome: 'done',
        sets: 0,
        priced: 0,
      });
      expect(prices).not.toHaveBeenCalled();
      expect(set).not.toHaveBeenCalled();
      expect(docs.get(at)!.data.status).toBe('done');
      expect(docs.get('sets/o0')!.data.marketPrices).toEqual(bought['sets/o0'].marketPrices);
      expect([...docs].filter(([p]) => p.startsWith('sets/o0/priceHistory/'))).toHaveLength(1);
    });

    it('a prices request naming planned and purchased sets prices only the planned one', async () => {
      const { job, prices } = setup({ ...bought, [at]: request({ setIds: ['s0', 'o0'] }) });
      expect(await job.runRequest('r1')).toMatchObject({ outcome: 'done', sets: 1, priced: 1 });
      expect(prices.mock.calls.map((c) => c[0])).toEqual([['10305']]);
    });

    it("an 'all' request reads the purchased set's details but not its prices", async () => {
      const { job, docs, prices, set } = setup({
        ...bought,
        [at]: request({ kind: 'all', setIds: ['s0', 'o0'] }),
      });
      expect(await job.runRequest('r1')).toMatchObject({ outcome: 'done', sets: 1 });
      expect(set.mock.calls.map((c) => c[0]).sort()).toEqual(['10305', '20000']);
      expect(prices.mock.calls.map((c) => c[0])).toEqual([['10305']]);
      expect(docs.get('sets/o0')!.data).toMatchObject({
        name: 'Set 20000',
        hasFetchedLegoInfo: true,
      });
      expect(docs.get('sets/o0')!.data.marketPrices).toEqual(bought['sets/o0'].marketPrices);
      expect([...docs].filter(([p]) => p.startsWith('sets/o0/priceHistory/'))).toHaveLength(1);
    });

    it('a details request is unchanged: the purchased set is covered and counted', async () => {
      const { job, set, prices } = setup({
        ...bought,
        [at]: request({ kind: 'details', setIds: ['s0', 'o0'] }),
      });
      expect(await job.runRequest('r1')).toMatchObject({ outcome: 'done', sets: 2, priced: 2 });
      expect(set.mock.calls.map((c) => c[0]).sort()).toEqual(['10305', '20000']);
      expect(prices).not.toHaveBeenCalled();
    });
  });
});
