import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scraperUnavailable } from '../lib/scraperErrors';
import { quotaDay } from '../src/lib/dailyRun';
import { dailyRequestId } from '../src/lib/desktopWorker';
import type { MarketPrices, PriceSource } from '../src/types';
import type { FirestoreRest, RestDoc, RestWrite } from './firestoreRest';
import {
  ACCOUNT_DOC,
  CHUNK,
  createRefreshJob,
  NO_ACCOUNT,
  STATUS_FILE,
  UID_VARIABLE,
} from './refresh';

const SERVER_TIME = 'SERVER_TIME';

/** Firestore in memory: versions, preconditions and server times as the REST commit applies them. */
function memoryStore(seed: Record<string, Record<string, unknown>> = {}) {
  const docs = new Map<string, { data: Record<string, unknown>; version: number }>();
  let clock = 0;
  for (const [p, data] of Object.entries(seed)) docs.set(p, { data, version: ++clock });
  const commits: RestWrite[][] = [];
  const store: FirestoreRest = {
    async get(p) {
      const d = docs.get(p);
      return d
        ? { id: p.split('/').pop()!, data: structuredClone(d.data), version: String(d.version) }
        : null;
    },
    async where(collection, field, value) {
      const out: RestDoc[] = [];
      for (const [p, d] of docs) {
        const parts = p.split('/');
        if (parts.length === 2 && parts[0] === collection && d.data[field] === value)
          out.push({ id: parts[1], data: structuredClone(d.data), version: String(d.version) });
      }
      return out;
    },
    async commit(writes) {
      commits.push(writes);
      for (const w of writes) {
        const d = docs.get(w.path);
        const pre = w.precondition;
        if (pre && 'exists' in pre && pre.exists !== Boolean(d)) return false;
        if (pre && 'version' in pre && (!d || String(d.version) !== pre.version)) return false;
      }
      for (const w of writes) {
        const d = docs.get(w.path);
        const fields = structuredClone(w.fields);
        const data = w.mask
          ? { ...(d?.data ?? {}), ...Object.fromEntries(w.mask.map((k) => [k, fields[k]])) }
          : fields;
        for (const k of w.serverTime ?? []) data[k] = SERVER_TIME;
        docs.set(w.path, { data, version: ++clock });
      }
      return true;
    },
  };
  return { store, docs, commits };
}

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

  it('starts one manual refresh at a time', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { job } = setup(sets(1), {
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
});
