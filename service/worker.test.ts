import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HEARTBEAT_MS } from '../src/lib/desktopWorker';
import type { LastRun } from './refresh';
import { memoryStore } from './testStore';
import { POLL_MS, startRequestWorker } from './worker';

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

  function setup(seed: Record<string, Record<string, unknown>> = {}, account: string | null = uid) {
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
    });
    return { ...mem, controller, job, runRequest, log, worker, finish: () => finish?.() };
  }

  const beats = (docs: Map<string, { data: Record<string, unknown> }>) =>
    docs.get(`desktopStatus/${uid}`)?.data;

  it('says it is alive at once and every 2 minutes, as the desktop app does', async () => {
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

  it('says once, not every 15 s, that Firestore is out of reach', async () => {
    const { store, log, worker, controller } = setup();
    store.where = async () => {
      throw new Error('fetch failed');
    };
    await worker.started;
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn.mock.calls[0][0]).toMatch(
      /refresh requests could not be read \(fetch failed\)/
    );
    controller.abort();
  });
});
