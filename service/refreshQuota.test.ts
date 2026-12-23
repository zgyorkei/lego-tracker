// The daily run the free quota stops, and its one catch-up after the reset
// (LT.FIRESTORE-QUOTA.FIX-8). The host (desktop-kit) marks the day done before it runs the
// job and never tries a failed one again, so the job keeps the missed day itself.
//
// The clock is a variable. The quota's own midnight is Los Angeles's, the refresh day is
// the machine's (04:00 to 03:59), so the zone is set to Budapest's, the user's, for the file.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { quotaDay } from '../src/lib/dailyRun';
import { dailyRequestId } from '../src/lib/desktopWorker';
import { createQuotaMemory, isFirestoreQuotaError, type QuotaMemory } from '../src/lib/quotaReset';
import type { MarketPrices, PriceSource } from '../src/types';
import type { FirestoreRest } from './firestoreRest';
import { ACCOUNT_DOC, createRefreshJob, STATUS_FILE } from './refresh';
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
const BUDAPEST = 'Europe/Budapest';
/** A morning run, 08:40 in Budapest: the refresh day is 1 December. The reset is at 08:00 UTC, the retry at 08:02. */
const FIRST_RUN = '2026-12-01T07:40:00Z';
const BEFORE_RETRY = '2026-12-01T08:01:00Z';
/** 23 minutes after the stopped run's claim: inside the kit's 45 minute wait for a run. */
const AFTER_RETRY = '2026-12-01T08:03:00Z';
const DAY = '2026-12-01';

describe('the daily run the free quota stops', () => {
  let originalZone: string | undefined;
  beforeAll(() => {
    originalZone = process.env.TZ;
    process.env.TZ = BUDAPEST;
  });
  afterAll(() => {
    if (originalZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalZone;
  });

  let dataDir: string;
  beforeEach(() => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-quota-'));
  });
  afterEach(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const requestPath = `refreshRequests/${dailyRequestId(uid, DAY)}`;

  /**
   * Firestore as the service sees it, with the quota memory in front of it as
   * service/firestoreRest.ts does: a call is refused before it is sent while the memory is
   * out, and `allow` is how many commits are let through before the quota runs out.
   */
  function guarded(
    mem: ReturnType<typeof memoryStore>,
    quota: QuotaMemory,
    gate: { allow: number }
  ) {
    const sent = { commits: 0, calls: 0 };
    const store: FirestoreRest = {
      async get(p) {
        quota.guard();
        sent.calls++;
        const doc = await mem.store.get(p);
        return doc;
      },
      async where(c, e) {
        quota.guard();
        sent.calls++;
        const docs = await mem.store.where(c, e);
        return docs;
      },
      async commit(w) {
        quota.guard();
        if (sent.commits >= gate.allow) throw quota.markOut();
        sent.commits++;
        sent.calls++;
        const done = await mem.store.commit(w);
        return done;
      },
    };
    return { store, sent };
  }

  function setup(
    o: {
      seed?: Record<string, Record<string, unknown>>;
      allow?: number;
      prices?: (n: string[]) => Promise<Record<string, MarketPrices>>;
    } = {}
  ) {
    let t = new Date(FIRST_RUN);
    const quota = createQuotaMemory({ now: () => t, locale: 'en-GB', timeZone: BUDAPEST });
    const mem = memoryStore({
      [ACCOUNT_DOC]: { uid },
      [`userSettings/${uid}`]: { priceSources: SOURCES },
      'sets/s0': { userId: uid, setNumber: '10000', name: 'Set 0', productImage: null },
      'sets/s1': { userId: uid, setNumber: '11000', name: 'Set 1', productImage: null },
      ...o.seed,
    });
    const gate = { allow: o.allow ?? 1 };
    const { store, sent } = guarded(mem, quota, gate);
    const prices = vi.fn(
      o.prices ??
        (async (setNumbers: string[]) =>
          Object.fromEntries(setNumbers.map((n) => [n, quoteFor(n)])))
    );
    const log = { info: vi.fn(), warn: vi.fn() };
    const make = () =>
      createRefreshJob({
        store: () => store,
        quota,
        prices,
        machine: { id: 'm1', name: 'MINI-PC' },
        dataDir,
        log,
        env: {},
        now: () => t,
      });
    return {
      ...mem,
      job: make(),
      make,
      quota,
      gate,
      sent,
      prices,
      log,
      at: (s: string) => void (t = new Date(s)),
    };
  }

  /** The first run: the claim is let through, then the quota runs out under the first write. */
  async function stoppedFirstRun(s: ReturnType<typeof setup>) {
    const failure = await s.job.runDaily().catch((e: unknown) => e);
    expect(isFirestoreQuotaError(failure)).toBe(true);
    return failure as Error;
  }

  it('is recorded as missed, with its day and when the quota is back, and kept in the status file', async () => {
    const s = setup();
    expect(quotaDay(new Date(FIRST_RUN))).toBe(DAY);
    const failure = await stoppedFirstRun(s);
    expect(failure.message).toBe('Firebase quota used up, resumes about 09:02');

    const status = await s.job.status();
    expect(status.quota).toEqual({
      until: '2026-12-01T08:02:00.000Z',
      text: 'Firebase quota used up, resumes about 09:02',
    });
    expect(status.missedDaily).toEqual({ day: DAY, until: '2026-12-01T08:02:00.000Z' });
    expect(status.lastRun).toMatchObject({
      kind: 'daily',
      day: DAY,
      outcome: 'failed',
      note: 'Firebase quota used up, resumes about 09:02',
    });

    const saved = JSON.parse(fs.readFileSync(path.join(dataDir, STATUS_FILE), 'utf8'));
    expect(saved.missedDaily).toMatchObject({ day: DAY, until: '2026-12-01T08:02:00.000Z' });

    // A restarted service still knows it has the day to make up.
    expect((await s.make().status()).missedDaily).toEqual(status.missedDaily);
  });

  it('is said once, by the memory, and not as a failed refresh in the log', async () => {
    const s = setup();
    await stoppedFirstRun(s);
    expect(s.log.warn).not.toHaveBeenCalled();
  });

  it('is recorded when the quota is already out at the start, before anything is claimed', async () => {
    const s = setup();
    s.quota.markOut();
    await s.job.runDaily().catch(() => {});
    expect((await s.job.status()).missedDaily).toEqual({
      day: DAY,
      until: '2026-12-01T08:02:00.000Z',
    });
    expect(s.sent.calls).toBe(0);
    expect(s.docs.has(requestPath)).toBe(false);
  });

  it('is not made up before the quota is back, and costs no call to Firestore while it waits', async () => {
    const s = setup();
    await stoppedFirstRun(s);
    const calls = s.sent.calls;
    s.at(BEFORE_RETRY);
    expect(await s.job.catchUpDaily()).toBeNull();
    expect(s.sent.calls).toBe(calls);
    expect(s.prices).toHaveBeenCalledTimes(1);
  });

  it('is made up once after the reset, taking over its own stopped claim at once, and then is done', async () => {
    const s = setup();
    await stoppedFirstRun(s);
    // The stopped run left the day's request running, claimed 23 minutes before the retry.
    expect(s.docs.get(requestPath)!.data).toMatchObject({
      status: 'running',
      claimedAt: '2026-12-01T07:40:00.000Z',
    });

    s.at(AFTER_RETRY);
    s.gate.allow = Infinity;
    const run = await s.job.catchUpDaily();
    expect(run).toMatchObject({ kind: 'daily', day: DAY, outcome: 'done', sets: 2, priced: 2 });
    expect(s.docs.get(requestPath)!.data).toMatchObject({
      status: 'done',
      claimedAt: '2026-12-01T08:03:00.000Z',
    });
    expect(s.docs.get('sets/s0')!.data.marketPrices).toBeDefined();
    expect(s.docs.get('sets/s1')!.data.marketPrices).toBeDefined();

    const status = await s.job.status();
    expect(status.quota).toBeNull();
    expect(status.missedDaily).toBeNull();
    const saved = JSON.parse(fs.readFileSync(path.join(dataDir, STATUS_FILE), 'utf8'));
    expect(saved.missedDaily).toBeUndefined();
    expect(saved.lastRun).toMatchObject({ outcome: 'done' });

    // Once: a later check finds nothing to do and prices nothing.
    const pricedBefore = s.prices.mock.calls.length;
    expect(await s.job.catchUpDaily()).toBeNull();
    expect(s.prices.mock.calls.length).toBe(pricedBefore);
  });

  it('does not start a second catch-up while one is under way', async () => {
    const s = setup();
    await stoppedFirstRun(s);
    s.at(AFTER_RETRY);
    s.gate.allow = Infinity;
    const first = s.job.catchUpDaily();
    const second = s.job.catchUpDaily();
    expect(await second).toBeNull();
    expect(await first).toMatchObject({ outcome: 'done' });
    // 1 call of the stopped run, 1 of the catch-up.
    expect(s.prices).toHaveBeenCalledTimes(2);
  });

  it('is not run again when a desktop app finished the day meanwhile', async () => {
    const s = setup();
    await stoppedFirstRun(s);
    const prices = s.prices.mock.calls.length;
    s.docs.set(requestPath, {
      data: {
        userId: uid,
        kind: 'prices',
        setIds: ['s0', 's1'],
        status: 'done',
        requestedAt: '2026-12-01T07:00:00.000Z',
        finishedAt: '2026-12-01T07:55:00.000Z',
      },
      version: 99,
    });
    s.at(AFTER_RETRY);
    s.gate.allow = Infinity;
    expect(await s.job.catchUpDaily()).toMatchObject({
      outcome: 'skipped',
      note: "Today's refresh was already done",
    });
    expect(s.prices.mock.calls.length).toBe(prices);
    expect((await s.job.status()).missedDaily).toBeNull();
    expect(await s.job.catchUpDaily()).toBeNull();
  });

  it("leaves a run another device has under way, even though the request is the day's own", async () => {
    const s = setup();
    await stoppedFirstRun(s);
    const prices = s.prices.mock.calls.length;
    // A desktop app claimed the request after the stopped run, not inside that run's own window.
    s.docs.set(requestPath, {
      data: {
        userId: uid,
        kind: 'prices',
        setIds: ['s0', 's1'],
        status: 'running',
        requestedAt: '2026-12-01T07:00:00.000Z',
        claimedAt: '2026-12-01T08:00:00.000Z',
      },
      version: 99,
    });
    s.at(AFTER_RETRY);
    s.gate.allow = Infinity;
    expect(await s.job.catchUpDaily()).toMatchObject({
      outcome: 'skipped',
      note: "A desktop app is running today's refresh",
    });
    expect(s.prices.mock.calls.length).toBe(prices);
    expect(s.docs.get(requestPath)!.data.claimedAt).toBe('2026-12-01T08:00:00.000Z');
    expect((await s.job.status()).missedDaily).toBeNull();
  });

  it('is not made up on another refresh day: that day has its own 04:00 run', async () => {
    const s = setup();
    await stoppedFirstRun(s);
    // 09:03 on 2 December in Budapest is refresh day 2 December.
    s.at('2026-12-02T08:03:00Z');
    s.gate.allow = Infinity;
    expect(quotaDay(new Date('2026-12-02T08:03:00Z'))).toBe('2026-12-02');
    expect(await s.job.catchUpDaily()).toBeNull();
    expect((await s.job.status()).missedDaily).toBeNull();
    expect(s.prices).toHaveBeenCalledTimes(1);
  });

  it('moves to the next reset when the quota refuses the catch-up again, and does not loop', async () => {
    const s = setup();
    await stoppedFirstRun(s);
    s.at(AFTER_RETRY);
    // The quota is out again at the first write: the claim is refused.
    s.gate.allow = s.sent.commits;
    expect(await s.job.catchUpDaily()).toBeNull();
    const status = await s.job.status();
    expect(status.quota).toMatchObject({ until: '2026-12-02T08:02:00.000Z' });
    // Still the same refresh day, so it stays on the list, now for the next reset.
    expect(status.missedDaily).toEqual({ day: DAY, until: '2026-12-02T08:02:00.000Z' });

    const calls = s.sent.calls;
    s.at('2026-12-01T08:10:00Z');
    expect(await s.job.catchUpDaily()).toBeNull();
    expect(await s.job.catchUpDaily()).toBeNull();
    expect(s.sent.calls).toBe(calls);

    // And on the next day it is another refresh day's: not made up.
    s.at('2026-12-02T08:03:00Z');
    s.gate.allow = Infinity;
    expect(await s.job.catchUpDaily()).toBeNull();
    expect((await s.job.status()).missedDaily).toBeNull();
  });

  it('is not recorded for a failure that is not the quota', async () => {
    const s = setup({
      prices: async () => {
        throw new Error('The browser did not start');
      },
    });
    s.gate.allow = Infinity;
    await expect(s.job.runDaily()).rejects.toThrow('The browser did not start');
    expect((await s.job.status()).missedDaily).toBeNull();
    expect(s.log.warn).toHaveBeenCalledWith(expect.stringMatching(/daily refresh failed/));
    s.at(AFTER_RETRY);
    expect(await s.job.catchUpDaily()).toBeNull();
  });

  it('forgets an earlier missed day when the next daily run fails for another reason', async () => {
    const s = setup();
    await stoppedFirstRun(s);
    s.at(AFTER_RETRY);
    s.gate.allow = Infinity;
    s.prices.mockRejectedValueOnce(new Error('The browser did not start'));
    expect(await s.job.catchUpDaily()).toBeNull();
    // The kit's and the desktop's own retry rules handle that failure; nothing is left to make up here.
    expect((await s.job.status()).missedDaily).toBeNull();
  });

  it("is not recorded for a website's request the quota stops", async () => {
    const s = setup({
      seed: {
        'refreshRequests/r1': {
          userId: uid,
          kind: 'prices',
          setIds: ['s0'],
          status: 'pending',
          requestedAt: FIRST_RUN,
        },
      },
    });
    const failure = await s.job.runRequest('r1').catch((e: unknown) => e);
    expect(isFirestoreQuotaError(failure)).toBe(true);
    expect((await s.job.status()).missedDaily).toBeNull();
    s.at(AFTER_RETRY);
    s.gate.allow = Infinity;
    expect(await s.job.catchUpDaily()).toBeNull();
  });

  it("is not touched by a later website request's own success or failure", async () => {
    const s = setup({
      seed: {
        'refreshRequests/r1': {
          userId: uid,
          kind: 'prices',
          setIds: ['s0'],
          status: 'pending',
          requestedAt: '2026-12-01T08:02:30.000Z',
        },
      },
    });
    await stoppedFirstRun(s);
    s.at('2026-12-01T08:03:00Z');
    s.gate.allow = Infinity;
    expect(await s.job.runRequest('r1')).toMatchObject({ kind: 'request', outcome: 'done' });
    expect((await s.job.status()).missedDaily).toEqual({
      day: DAY,
      until: '2026-12-01T08:02:00.000Z',
    });
  });
});
