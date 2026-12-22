import { describe, it, expect, vi } from 'vitest';
import type { Firestore } from 'firebase/firestore';
import type { JobsApi } from 'desktop-kit/sync/jobs';
import {
  CLAIM_TIMEOUT_MS,
  DAILY_RETRY_MS,
  HEARTBEAT_MS,
  MAX_REQUEST_SETS,
  ONLINE_WINDOW_MS,
  RUN_TIMEOUT_MS,
  STALE_PENDING_MS,
  canCancel,
  dailyRequestId,
  dailyRunAction,
  isDesktopOnline,
  newRequest,
  newRequestId,
  outcomeFor,
  refreshJobs,
  requestSetIds,
  scraperFailureOf,
  shouldClaim,
} from './desktopWorker';
import { SEEN_REFRESH_MS } from './desktopSeen';

describe('scraperFailureOf', () => {
  const answer = (status: number, body: unknown) => ({
    status,
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
  });

  it('reads the reason of a "the desktop browser did not start" answer', async () => {
    const reason = 'The desktop browser did not start: Timeout 60000ms exceeded.';
    expect(await scraperFailureOf(answer(503, { error: reason, scraperUnavailable: true }))).toBe(
      reason
    );
    expect(await scraperFailureOf(answer(503, { scraperUnavailable: true }))).toBe(
      'The desktop browser did not start'
    );
  });

  it('is null for any other answer: success, another 503, a body that is not JSON', async () => {
    expect(await scraperFailureOf(answer(200, { name: 'x' }))).toBeNull();
    expect(
      await scraperFailureOf(answer(500, { error: 'x', scraperUnavailable: true }))
    ).toBeNull();
    expect(await scraperFailureOf(answer(503, { error: 'Service Unavailable' }))).toBeNull();
    expect(await scraperFailureOf(answer(503, 'not json'))).toBeNull();
  });
});

const now = Date.parse('2026-10-26T12:00:00Z');
const ago = (msAgo: number) => new Date(now - msAgo).toISOString();

describe('isDesktopOnline', () => {
  it('is online within the window and offline after it', () => {
    expect(isDesktopOnline(ago(60_000), now)).toBe(true);
    expect(isDesktopOnline(ago(ONLINE_WINDOW_MS + 1), now)).toBe(false);
  });
  it('tolerates a slightly fast desktop clock but not nonsense', () => {
    expect(isDesktopOnline(ago(-30_000), now)).toBe(true);
    expect(isDesktopOnline(ago(-ONLINE_WINDOW_MS * 10), now)).toBe(false);
    expect(isDesktopOnline(null, now)).toBe(false);
    expect(isDesktopOnline('not a date', now)).toBe(false);
  });
});

describe('shouldClaim', () => {
  it('claims fresh pending requests only', () => {
    expect(shouldClaim({ status: 'pending', requestedAt: ago(5_000) }, now)).toBe(true);
    expect(shouldClaim({ status: 'running', requestedAt: ago(5_000) }, now)).toBe(false);
    expect(shouldClaim({ status: 'cancelled', requestedAt: ago(5_000) }, now)).toBe(false);
    expect(shouldClaim(undefined, now)).toBe(false);
  });
  it('never claims a request the website has had time to give up on', () => {
    expect(STALE_PENDING_MS).toBeGreaterThan(CLAIM_TIMEOUT_MS);
    expect(shouldClaim({ status: 'pending', requestedAt: ago(STALE_PENDING_MS + 1) }, now)).toBe(
      false
    );
  });
  it('still claims a request the service has not polled for yet: it polls once a minute, the website waits 90 s', () => {
    // up to a minute old when a poll first sees it, and the website has not given up before 90 s
    expect(shouldClaim({ status: 'pending', requestedAt: ago(60_000) }, now)).toBe(true);
    expect(shouldClaim({ status: 'pending', requestedAt: ago(100_000) }, now)).toBe(true);
    expect(shouldClaim({ status: 'pending', requestedAt: ago(110_000) }, now)).toBe(false);
  });
});

describe('dailyRunAction', () => {
  it("creates the day's run once and reports it done for every desktop", () => {
    expect(dailyRunAction(undefined, now)).toBe('create');
    expect(dailyRunAction({ status: 'done', requestedAt: ago(3_600_000) }, now)).toBe('done');
  });
  it('waits while another desktop is on it', () => {
    expect(dailyRunAction({ status: 'pending', requestedAt: ago(5_000) }, now)).toBe('wait');
    expect(
      dailyRunAction({ status: 'running', requestedAt: ago(600_000), claimedAt: ago(600_000) }, now)
    ).toBe('wait');
  });
  it('retries a failed, unclaimed or abandoned run, but not straight away', () => {
    expect(
      dailyRunAction({ status: 'failed', requestedAt: ago(0), finishedAt: ago(60_000) }, now)
    ).toBe('wait');
    expect(
      dailyRunAction(
        { status: 'failed', requestedAt: ago(0), finishedAt: ago(DAILY_RETRY_MS + 1) },
        now
      )
    ).toBe('retry');
    expect(dailyRunAction({ status: 'pending', requestedAt: ago(STALE_PENDING_MS + 1) }, now)).toBe(
      'retry'
    );
    expect(
      dailyRunAction(
        { status: 'running', requestedAt: ago(0), claimedAt: ago(RUN_TIMEOUT_MS + 1) },
        now
      )
    ).toBe('retry');
  });
  it('builds a per-day id the rules accept', () => {
    expect(dailyRequestId('AbC123xyz', '2026-10-26')).toMatch(/^[a-zA-Z0-9_-]+$/);
  });
});

describe('request lifecycle', () => {
  it('only a pending request can be cancelled', () => {
    expect(canCancel({ status: 'pending' })).toBe(true);
    expect(canCancel({ status: 'running' })).toBe(false);
  });
  it('maps statuses to what the website does next', () => {
    expect(outcomeFor('done')).toBe('done');
    expect(outcomeFor('failed')).toBe('failed');
    expect(outcomeFor('cancelled')).toBe('unavailable');
    expect(outcomeFor('pending')).toBeNull();
    expect(outcomeFor('running')).toBeNull();
  });
  it('builds requests the rules accept', () => {
    const r = newRequest('uid', 'prices', ['a', 'b', 'a'], new Date(now));
    expect(r).toEqual({
      userId: 'uid',
      kind: 'prices',
      setIds: ['a', 'b'],
      status: 'pending',
      requestedAt: '2026-10-26T12:00:00.000Z',
    });
    expect(
      newRequest(
        'uid',
        'all',
        Array.from({ length: 600 }, (_, i) => `s${i}`)
      ).setIds
    ).toHaveLength(MAX_REQUEST_SETS);
    expect(newRequestId()).toMatch(/^[0-9a-f]{24}$/);
  });
});

describe("the protocol is desktop-kit's, with this app's numbers and names", () => {
  it("keeps the kit's timings and the daily id, but waits 90 s for a claim (the service polls every minute) and beats every 4 minutes", () => {
    expect([
      HEARTBEAT_MS,
      ONLINE_WINDOW_MS,
      CLAIM_TIMEOUT_MS,
      RUN_TIMEOUT_MS,
      STALE_PENDING_MS,
      DAILY_RETRY_MS,
    ]).toEqual([240_000, 600_000, 90_000, 2_700_000, 105_000, 1_800_000]);
    expect(dailyRequestId('AbC123xyz', '2026-10-26')).toBe('daily-AbC123xyz-2026-10-26');
    expect(requestSetIds(['a', 'b', 'a'])).toEqual(['a', 'b']);
  });
});

describe('the heartbeat and the online window (LT.FIRESTORE-QUOTA.KIT-HEARTBEAT)', () => {
  it('beats every 4 minutes and counts a desktop as online for 10', () => {
    expect(HEARTBEAT_MS).toBe(4 * 60 * 1000);
    expect(ONLINE_WINDOW_MS).toBe(10 * 60 * 1000);
  });

  it("keeps the window above the heartbeat plus the page's read cadence", () => {
    // A beat up to HEARTBEAT_MS old, read by the page up to SEEN_REFRESH_MS ago, is still inside the window.
    expect(ONLINE_WINDOW_MS).toBeGreaterThan(HEARTBEAT_MS + SEEN_REFRESH_MS);
  });

  it('still shows a running desktop as online in the worst case of beat and read timing', () => {
    // The page's last read found a beat nearly HEARTBEAT_MS old, and its value is judged again nearly
    // SEEN_REFRESH_MS later, just before the next read: the beat is then nearly the sum old.
    const worstAge = HEARTBEAT_MS + SEEN_REFRESH_MS - 1;
    expect(isDesktopOnline(ago(worstAge), now)).toBe(true);
    expect(isDesktopOnline(ago(ONLINE_WINDOW_MS + 1), now)).toBe(false);
  });
});

type Snap = { exists: () => boolean; data: () => Record<string, unknown> | undefined };

/** Firestore as desktop-kit's jobs use it, in memory: documents by path, listeners on single documents. */
function fakeFirestore() {
  const docs = new Map<string, Record<string, unknown>>();
  const writes: {
    op: 'set' | 'update' | 'delete';
    path: string;
    data?: Record<string, unknown>;
  }[] = [];
  const listeners = new Map<string, Set<(snap: Snap) => void>>();
  const snapOf = (path: string): Snap => ({
    exists: () => docs.has(path),
    data: () => docs.get(path),
  });
  const notify = (path: string) => {
    for (const cb of listeners.get(path) ?? []) queueMicrotask(() => cb(snapOf(path)));
  };
  const set = (path: string, data: Record<string, unknown>) => {
    docs.set(path, data);
    writes.push({ op: 'set', path, data });
    notify(path);
  };
  const update = (path: string, data: Record<string, unknown>) => {
    docs.set(path, { ...docs.get(path), ...data });
    writes.push({ op: 'update', path, data });
    notify(path);
  };
  type Ref = { path: string };
  const api = {
    doc: (_db: unknown, coll: string, id: string): Ref => ({ path: `${coll}/${id}` }),
    collection: (_db: unknown, coll: string) => ({ coll }),
    where: (...args: unknown[]) => args,
    query: (c: unknown, ...w: unknown[]) => ({ c, w }),
    onSnapshot: (ref: Ref | object, next: (snap: Snap) => void) => {
      if (!('path' in ref)) return () => {};
      const set = listeners.get(ref.path) ?? new Set();
      listeners.set(ref.path, set);
      set.add(next);
      queueMicrotask(() => next(snapOf(ref.path)));
      return () => set.delete(next);
    },
    setDoc: async (ref: Ref, data: Record<string, unknown>) => set(ref.path, data),
    updateDoc: async (ref: Ref, data: Record<string, unknown>) => update(ref.path, data),
    deleteDoc: async (ref: Ref) => {
      docs.delete(ref.path);
      writes.push({ op: 'delete', path: ref.path });
    },
    runTransaction: async <T>(
      _db: unknown,
      fn: (tx: {
        get: (ref: Ref) => Promise<Snap>;
        set: (ref: Ref, data: Record<string, unknown>) => void;
        update: (ref: Ref, data: Record<string, unknown>) => void;
      }) => Promise<T>
    ) =>
      fn({
        get: async (ref) => snapOf(ref.path),
        set: (ref, data) => set(ref.path, data),
        update: (ref, data) => update(ref.path, data),
      }),
  };
  return { api: api as unknown as JobsApi, docs, writes, update };
}

const until = async (done: () => boolean) => {
  for (let i = 0; i < 200 && !done(); i++) await new Promise((r) => setTimeout(r, 1));
  if (!done()) throw new Error('timed out waiting');
};

describe('refreshJobs: desktop-kit jobs on refreshRequests and desktopStatus', () => {
  const db = {} as Firestore;

  it("writes the day's request once, under the same id and shape as before", async () => {
    const f = fakeFirestore();
    const jobs = refreshJobs(f.api, db);
    const payload = { setIds: requestSetIds(['a', 'b', 'a']) };
    expect(await jobs.scheduleDaily('uid', '2026-10-26', 'prices', payload)).toBe('create');
    expect(f.writes).toHaveLength(1);
    expect(f.writes[0].path).toBe('refreshRequests/daily-uid-2026-10-26');
    expect(f.writes[0].data).toEqual({
      ...newRequest('uid', 'prices', ['a', 'b']),
      requestedAt: expect.any(String),
    });
    // a fresh pending one: another desktop's call waits
    expect(await jobs.scheduleDaily('uid', '2026-10-26', 'prices', payload)).toBe('wait');
    expect(f.writes).toHaveLength(1);
  });

  it('hands a refresh to an online desktop and removes the request once it is done', async () => {
    const f = fakeFirestore();
    const jobs = refreshJobs(f.api, db);
    const outcome = jobs.delegate(
      'uid',
      'prices',
      { setIds: requestSetIds(['a', 'a', 'b']) },
      new Date().toISOString()
    );
    await until(() => f.writes.length === 1);
    const { path, data } = f.writes[0];
    expect(path).toMatch(/^refreshRequests\/[0-9a-f]{24}$/);
    expect(data).toEqual({
      ...newRequest('uid', 'prices', ['a', 'b']),
      requestedAt: expect.any(String),
    });
    f.update(path, { status: 'running', claimedAt: new Date().toISOString() });
    f.update(path, { status: 'done', finishedAt: new Date().toISOString() });
    expect(await outcome).toBe('done');
    expect(f.writes.at(-1)).toEqual({ op: 'delete', path });
  });

  it('gives the jobs this app timing and waits the whole 90 s for a claim before it cancels', async () => {
    const f = fakeFirestore();
    expect(refreshJobs(f.api, db).timing).toMatchObject({
      claimTimeoutMs: 90_000,
      runTimeoutMs: RUN_TIMEOUT_MS,
      heartbeatMs: HEARTBEAT_MS,
    });
    vi.useFakeTimers();
    try {
      const jobs = refreshJobs(f.api, db);
      let outcome: string | undefined;
      const done = jobs
        .delegate('uid', 'prices', { setIds: ['a'] }, new Date().toISOString())
        .then((o) => {
          outcome = o;
        });
      // the kit's own 45 s has gone by: a service that polls once a minute may still claim it
      await vi.advanceTimersByTimeAsync(CLAIM_TIMEOUT_MS - 1);
      expect(f.writes.map((w) => w.op)).toEqual(['set']);
      expect(outcome).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      await done;
      expect(outcome).toBe('unavailable');
      expect(f.writes.some((w) => w.op === 'update' && w.data?.status === 'cancelled')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('writes nothing for a desktop not seen lately, and reads the heartbeat from desktopStatus', async () => {
    const f = fakeFirestore();
    const jobs = refreshJobs(f.api, db);
    const old = new Date(Date.now() - ONLINE_WINDOW_MS - 1).toISOString();
    expect(await jobs.delegate('uid', 'all', { setIds: ['a'] }, old)).toBe('unavailable');
    expect(f.writes).toEqual([]);
    f.docs.set('desktopStatus/uid', { lastSeenAt: '2026-10-26T12:00:00.000Z' });
    const seen: (string | null)[] = [];
    const stop = jobs.watchDesktop('uid', (s) => seen.push(s));
    await until(() => seen.length === 1);
    expect(seen).toEqual(['2026-10-26T12:00:00.000Z']);
    stop();
  });
});
