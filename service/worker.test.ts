import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CLAIM_TIMEOUT_MS,
  dailyRequestId,
  HEARTBEAT_MS,
  STALE_PENDING_MS,
} from '../src/lib/desktopWorker';
import { createQuotaMemory, FirestoreQuotaError, type QuotaMemory } from '../src/lib/quotaReset';
import { ACCOUNT_CACHE_MS, ACCOUNT_DOC, createRefreshJob, type LastRun } from './refresh';
import { memoryStore } from './testStore';
import { CLOSE_AT_MOST, DAILY_PREFIX, POLL_MS, startRequestWorker } from './worker';

const T0 = new Date('2026-12-01T10:00:00Z');
const uid = 'user1';

describe("the local service's worker for the website", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const pending = (secondsAgo: number, userId = uid) => ({
    userId,
    kind: 'prices',
    setIds: ['s0'],
    status: 'pending',
    requestedAt: new Date(Date.now() - secondsAgo * 1000).toISOString(),
  });

  function setup(
    seed: Record<string, Record<string, unknown>> = {},
    account: string | null = uid,
    pollMs?: number,
    quota?: QuotaMemory
  ) {
    const mem = memoryStore(seed);
    const controller = new AbortController();
    let finish: (() => void) | null = null;
    const runRequest = vi.fn(
      (_id: string, _signal?: AbortSignal) =>
        new Promise<LastRun>((resolve) => {
          finish = () => resolve({} as LastRun);
        })
    );
    const job = {
      account: vi.fn(async () => (account ? { uid: account, from: 'app' as const } : null)),
      runRequest,
    };
    const log = { warn: vi.fn() };
    const worker = startRequestWorker({
      store: () => mem.store,
      job,
      log,
      signal: controller.signal,
      now: () => new Date(),
      pollMs,
      ...(quota ? { quota } : {}),
    });
    return { ...mem, controller, job, runRequest, log, worker, finish: () => finish?.() };
  }

  const beats = (docs: Map<string, { data: Record<string, unknown> }>) =>
    docs.get(`desktopStatus/${uid}`)?.data;

  it('says it is alive at once and every 4 minutes, as the desktop app does', async () => {
    const { docs, commits, worker, controller } = setup();
    await worker.started;
    expect(beats(docs)).toEqual({ lastSeenAt: T0.toISOString() });
    expect(commits[0][0]).not.toHaveProperty('mask');

    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
    expect(beats(docs)).toEqual({
      lastSeenAt: new Date(T0.getTime() + HEARTBEAT_MS).toISOString(),
    });
    controller.abort();
  });

  it("asks only for the account's pending requests and hands each fresh one over once", async () => {
    const { queries, runRequest, worker, finish, controller } = setup({
      'refreshRequests/fresh': pending(5),
      'refreshRequests/stale': pending(120),
      'refreshRequests/done': { ...pending(5), status: 'done' },
      'refreshRequests/theirs': pending(5, 'someone'),
    });
    await worker.started;
    expect(queries.at(-1)).toEqual({
      collection: 'refreshRequests',
      equals: { userId: uid, status: 'pending' },
    });
    expect(runRequest.mock.calls.map((c) => c[0])).toEqual(['fresh']);
    expect(runRequest.mock.calls[0][1]).toBe(controller.signal);

    // Still waiting for its turn: the next poll leaves it to the job.
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(runRequest).toHaveBeenCalledTimes(1);
    finish();
    controller.abort();
  });

  it('does nothing until an account is known', async () => {
    const { docs, queries, worker, controller } = setup({}, null);
    await worker.started;
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(beats(docs)).toBeUndefined();
    expect(queries).toHaveLength(0);
    controller.abort();
  });

  it('stops with the service', async () => {
    const { docs, queries, worker, controller } = setup();
    await worker.started;
    const polls = queries.length;
    controller.abort();
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 2);
    expect(beats(docs)).toEqual({ lastSeenAt: T0.toISOString() });
    expect(queries).toHaveLength(polls);
  });

  it("reads the pending requests once a minute, inside the website's claim wait (LT.FIRESTORE-QUOTA.FIX-1)", async () => {
    expect(POLL_MS).toBe(60_000);
    // a request made just after a poll is seen by the next one, before the website gives up on it
    expect(POLL_MS).toBeLessThan(CLAIM_TIMEOUT_MS);
    const { queries, worker, controller } = setup();
    await worker.started;
    expect(queries).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(POLL_MS - 1);
    expect(queries).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(queries).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(queries).toHaveLength(3);
    controller.abort();
  });

  it('still hands over a request that waited out a whole poll, but not one the website has given up on', async () => {
    // seen by the next poll at up to POLL_MS old, inside the 90 s claim wait and the 105 s stale window
    const waited = Math.round(POLL_MS / 1000) + 30;
    const gone = Math.round(STALE_PENDING_MS / 1000) + 5;
    const { runRequest, worker, controller, finish } = setup({
      'refreshRequests/waited': pending(waited),
      'refreshRequests/gone': pending(gone),
    });
    await worker.started;
    expect(runRequest.mock.calls.map((c) => c[0])).toEqual(['waited']);
    finish();
    controller.abort();
  });

  describe('old pending requests (LT.REFRESH-STRIP.429)', () => {
    const gone = Math.round(STALE_PENDING_MS / 1000) + 5;
    const statusOf = (docs: Map<string, { data: Record<string, unknown> }>, id: string) =>
      docs.get(`refreshRequests/${id}`)?.data.status;

    it('ends the ones nobody will answer, as the website cancels, and leaves every other one alone', async () => {
      const { docs, worker, controller } = setup({
        'refreshRequests/old': pending(gone),
        'refreshRequests/ancient': pending(86_400),
        'refreshRequests/odd': { ...pending(5), requestedAt: 'not a time' },
        'refreshRequests/fresh': pending(5),
        'refreshRequests/theirs': pending(86_400, 'someone'),
        'refreshRequests/running': { ...pending(86_400), status: 'running' },
        [`refreshRequests/${dailyRequestId(uid, '2026-11-30')}`]: pending(86_400),
      });
      await worker.started;
      expect(statusOf(docs, 'old')).toBe('cancelled');
      expect(statusOf(docs, 'ancient')).toBe('cancelled');
      expect(statusOf(docs, 'odd')).toBe('cancelled');
      expect(docs.get('refreshRequests/old')?.data.finishedAt).toBe(T0.toISOString());
      // Nothing else was touched: a fresh one is the job's, another account's is not ours,
      // a running one is not pending, and the day's fixed-id request keeps dailyRunAction's meaning.
      expect(statusOf(docs, 'fresh')).toBe('pending');
      expect(statusOf(docs, 'theirs')).toBe('pending');
      expect(statusOf(docs, 'running')).toBe('running');
      expect(statusOf(docs, dailyRequestId(uid, '2026-11-30'))).toBe('pending');
      controller.abort();
    });

    it('closes each one once: the next poll finds nothing left to read or write', async () => {
      const { commits, queries, worker, controller } = setup({
        'refreshRequests/old': pending(gone),
      });
      await worker.started;
      const writes = commits.filter((c) => c[0].path === 'refreshRequests/old').length;
      expect(writes).toBe(1);
      await vi.advanceTimersByTimeAsync(POLL_MS * 3);
      expect(commits.filter((c) => c[0].path === 'refreshRequests/old')).toHaveLength(1);
      expect(queries.length).toBeGreaterThan(1);
      controller.abort();
    });

    it('works a long backlog off a few at a time', async () => {
      const seed: Record<string, Record<string, unknown>> = {};
      for (let i = 0; i < CLOSE_AT_MOST + 10; i++) seed[`refreshRequests/old${i}`] = pending(gone);
      const { docs, worker, controller } = setup(seed);
      await worker.started;
      const open = () => [...docs.entries()].filter(([, d]) => d.data.status === 'pending').length;
      expect(open()).toBe(10);
      await vi.advanceTimersByTimeAsync(POLL_MS);
      expect(open()).toBe(0);
      controller.abort();
    });

    it('leaves a request a page or another device changed in the meantime to them', async () => {
      const { docs, store, worker, controller } = setup({ 'refreshRequests/old': pending(gone) });
      // The version moved under us: the write is refused as a conflict, not an error.
      store.commit = async () => false;
      await worker.started;
      expect(statusOf(docs, 'old')).toBe('pending');
      controller.abort();
    });

    it('names the day request prefix the same way the page does', () => {
      expect(dailyRequestId(uid, '2026-11-30').startsWith(DAILY_PREFIX)).toBe(true);
    });
  });

  it('polls as often as the caller says (the default is only the default)', async () => {
    const { queries, worker, controller } = setup({}, uid, 5_000);
    await worker.started;
    expect(queries).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(queries).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(queries).toHaveLength(4);
    controller.abort();
  });

  it('says once, not every poll, that Firestore is out of reach', async () => {
    const { store, log, worker, controller } = setup();
    let reads = 0;
    store.where = async () => {
      reads += 1;
      throw new Error('fetch failed');
    };
    await worker.started;
    // Past the start, one more poll, still short of the next heartbeat (a
    // good heartbeat forgets the last warning, so a later one is said again).
    expect(POLL_MS * 1.5).toBeLessThan(HEARTBEAT_MS);
    await vi.advanceTimersByTimeAsync(POLL_MS * 1.5);
    expect(reads).toBeGreaterThan(1);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn.mock.calls[0][0]).toMatch(
      /refresh requests could not be read \(fetch failed\)/
    );
    controller.abort();
  });

  describe('the free quota used up (LT.FIRESTORE-QUOTA.FIX-8)', () => {
    // The memory reads the (fake) clock, as the service's own does.
    const memory = () => createQuotaMemory({ locale: 'en-GB', timeZone: 'Europe/Budapest' });

    it('sends no heartbeat and reads no requests while it is out, and says nothing of it', async () => {
      const quota = memory();
      quota.markOut();
      const { docs, queries, commits, job, log, worker, controller } = setup(
        { 'refreshRequests/fresh': pending(5) },
        uid,
        undefined,
        quota
      );
      await worker.started;
      await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 3);
      expect(beats(docs)).toBeUndefined();
      expect(queries).toHaveLength(0);
      expect(commits).toHaveLength(0);
      expect(job.account).not.toHaveBeenCalled();
      expect(log.warn).not.toHaveBeenCalled();
      controller.abort();
    });

    it('does not warn for a quota refusal that comes back from a call, as the service has a status line for it', async () => {
      // The store's own memory is not the worker's here: only the error's kind is what counts.
      const { store, log, runRequest, worker, controller } = setup({}, uid, undefined, memory());
      let refused = 0;
      const refuse = () => {
        refused += 1;
        throw new FirestoreQuotaError(
          new Date('2026-12-02T08:02:00Z'),
          'Firebase quota used up, resumes about 09:02'
        );
      };
      store.commit = () => Promise.resolve().then(refuse);
      store.where = () => Promise.resolve().then(refuse);
      await worker.started;
      await vi.advanceTimersByTimeAsync(POLL_MS * 2);
      // The heartbeat and the polls were tried, and none was a warning.
      expect(refused).toBeGreaterThan(1);
      expect(log.warn).not.toHaveBeenCalled();
      expect(runRequest).not.toHaveBeenCalled();
      controller.abort();
    });

    it('still warns for an ordinary failure', async () => {
      const quota = memory();
      const { store, log, worker, controller } = setup({}, uid, undefined, quota);
      store.commit = () => Promise.reject(new Error('fetch failed'));
      await worker.started;
      expect(log.warn).toHaveBeenCalledWith(
        expect.stringMatching(/heartbeat could not be written \(fetch failed\)/)
      );
      controller.abort();
    });

    it('goes on by itself once the reset has passed', async () => {
      const quota = memory();
      quota.markOut();
      const { docs, queries, runRequest, worker, controller, finish } = setup(
        {},
        uid,
        undefined,
        quota
      );
      await worker.started;
      expect(queries).toHaveLength(0);

      // The reset is at 08:00 UTC the next morning, and the service waits two minutes more.
      vi.setSystemTime(new Date('2026-12-02T08:00:00Z'));
      await vi.advanceTimersByTimeAsync(POLL_MS);
      expect(queries).toHaveLength(0);
      expect(beats(docs)).toBeUndefined();

      vi.setSystemTime(new Date('2026-12-02T08:03:00Z'));
      await vi.advanceTimersByTimeAsync(HEARTBEAT_MS + POLL_MS);
      expect(beats(docs)).toEqual({ lastSeenAt: expect.stringMatching(/^2026-12-02T08:0[3-9]/) });
      expect(queries.length).toBeGreaterThan(0);
      expect(runRequest).not.toHaveBeenCalled();
      finish();
      controller.abort();
    });
  });

  it('looks the account up through the real job once in 30 minutes, not at every heartbeat (LT.FIRESTORE-QUOTA.FIX-2)', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-worker-'));
    try {
      const mem = memoryStore({ [ACCOUNT_DOC]: { uid } });
      const controller = new AbortController();
      const job = createRefreshJob({
        store: () => mem.store,
        prices: vi.fn(),
        machine: { id: 'm1', name: 'PC' },
        dataDir,
        log: { info: vi.fn(), warn: vi.fn() },
        env: {},
      });
      const worker = startRequestWorker({
        store: () => mem.store,
        job,
        log: { warn: vi.fn() },
        signal: controller.signal,
      });
      const accountReads = () => mem.gets.filter((p) => p === ACCOUNT_DOC).length;
      await worker.started;
      expect(accountReads()).toBe(1);

      // the beats up to the last one before the cache runs out (at 4, 8, ... 28 minutes with a
      // 4-minute heartbeat; a status poll each minute too) read nothing
      const lastBeatInCache = Math.floor((ACCOUNT_CACHE_MS - 1) / HEARTBEAT_MS) * HEARTBEAT_MS;
      await vi.advanceTimersByTimeAsync(lastBeatInCache);
      expect(mem.docs.get(`desktopStatus/${uid}`)!.data.lastSeenAt).toBe(
        new Date(T0.getTime() + lastBeatInCache).toISOString()
      );
      expect((await job.status()).account).toEqual({ uid, from: 'app' });
      expect(accountReads()).toBe(1);

      // the first beat after the 30 minutes asks again, and keeps the answer
      await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
      expect(accountReads()).toBe(2);
      await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
      expect(accountReads()).toBe(2);
      controller.abort();
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
