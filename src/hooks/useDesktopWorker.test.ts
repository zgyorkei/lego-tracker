import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RefreshRequest } from '../lib/desktopWorker';

// The phone's refresh path (desktop-kit sync plan 4.2): the website or phone
// writes a refreshRequests doc, and the desktop answers it over Firestore
// alone, with no Drive mailbox in the loop. Firestore is an in-memory fake
// keyed by document path.
const fake = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
  listeners: [] as ((snap: unknown) => void)[],
}));

vi.mock('firebase/firestore', () => {
  const snapOf = (path: string) => ({
    id: path.split('/').pop(),
    data: () => fake.docs.get(path),
  });
  return {
    collection: (_db: unknown, ...path: string[]) => ({ path: path.join('/') }),
    doc: (_db: unknown, ...path: string[]) => ({ path: path.join('/') }),
    query: (ref: { path: string }, ...constraints: unknown[]) => ({ ref, constraints }),
    where: (...args: unknown[]) => ({ where: args }),
    setDoc: vi.fn(async (ref: { path: string }, data: Record<string, unknown>) => {
      fake.docs.set(ref.path, data);
    }),
    updateDoc: vi.fn(async (ref: { path: string }, patch: Record<string, unknown>) => {
      fake.docs.set(ref.path, { ...fake.docs.get(ref.path), ...patch });
    }),
    deleteDoc: vi.fn(),
    onSnapshot: (q: { ref: { path: string } }, next: (snap: unknown) => void) => {
      const emit = () =>
        next({
          docs: [...fake.docs.keys()]
            .filter((p) => p.startsWith(`${q.ref.path}/`))
            .filter((p) => fake.docs.get(p)?.status === 'pending')
            .map(snapOf),
        });
      fake.listeners.push(emit);
      emit();
      return () => fake.listeners.splice(fake.listeners.indexOf(emit), 1);
    },
    runTransaction: async (
      _db: unknown,
      fn: (tx: {
        get(ref: { path: string }): Promise<unknown>;
        update(ref: { path: string }, patch: Record<string, unknown>): void;
      }) => Promise<unknown>
    ) =>
      fn({
        get: async (ref) => snapOf(ref.path),
        update: (ref, patch) => fake.docs.set(ref.path, { ...fake.docs.get(ref.path), ...patch }),
      }),
  };
});
vi.mock('../lib/firebase', () => ({ getDb: () => ({}) }));

const { firestoreChannel, serveRefreshes } = await import('./useDesktopWorker');

const UID = 'user-1';
const request = (over: Partial<RefreshRequest> = {}): Record<string, unknown> => {
  const req: RefreshRequest = {
    userId: UID,
    kind: 'prices',
    setIds: ['s1', 's2'],
    status: 'pending',
    requestedAt: new Date().toISOString(),
    ...over,
  };
  return { ...req };
};

/** Lets the run queue's promise chain settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('a refresh request answered over Firestore, with no Drive channel', () => {
  beforeEach(() => {
    fake.docs.clear();
    fake.listeners.length = 0;
  });

  it('beats the heartbeat, claims the request, runs it and marks it done', async () => {
    fake.docs.set('refreshRequests/r1', request());
    const run = vi.fn(async () => {
      // Claimed before the run starts, so the website stops waiting for a claim.
      expect(fake.docs.get('refreshRequests/r1')?.status).toBe('running');
    });

    const stop = serveRefreshes([firestoreChannel(UID)], () => run);
    await settle();

    expect(fake.docs.get(`desktopStatus/${UID}`)?.lastSeenAt).toEqual(expect.any(String));
    expect(run).toHaveBeenCalledWith('prices', ['s1', 's2']);
    expect(fake.docs.get('refreshRequests/r1')).toMatchObject({
      status: 'done',
      claimedAt: expect.any(String),
      finishedAt: expect.any(String),
    });
    stop();
  });

  it('runs one request at a time and leaves a stale one for the website to take back', async () => {
    const stale = new Date(Date.now() - 10 * 60_000).toISOString();
    fake.docs.set('refreshRequests/old', request({ requestedAt: stale }));
    fake.docs.set('refreshRequests/a', request({ setIds: ['a'] }));
    fake.docs.set('refreshRequests/b', request({ kind: 'all', setIds: [] }));
    let running = 0;
    let most = 0;
    const run = vi.fn(async () => {
      most = Math.max(most, ++running);
      await settle();
      running--;
    });

    const stop = serveRefreshes([firestoreChannel(UID)], () => run);
    for (let i = 0; i < 6; i++) await settle();

    expect(run).toHaveBeenCalledTimes(2);
    expect(most).toBe(1);
    expect(fake.docs.get('refreshRequests/a')?.status).toBe('done');
    expect(fake.docs.get('refreshRequests/b')?.status).toBe('done');
    expect(fake.docs.get('refreshRequests/old')?.status).toBe('pending');
    stop();
  });

  it('marks a failed run failed, with its reason, so the website falls back', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    fake.docs.set('refreshRequests/r1', request());
    const stop = serveRefreshes([firestoreChannel(UID)], () => async () => {
      throw new Error('LEGO.com did not answer');
    });
    await settle();

    expect(fake.docs.get('refreshRequests/r1')).toMatchObject({
      status: 'failed',
      error: 'LEGO.com did not answer',
    });
    stop();
    error.mockRestore();
  });

  it('does not run a request another desktop claimed first', async () => {
    fake.docs.set('refreshRequests/r1', request());
    const run = vi.fn(async () => {});
    const channel = firestoreChannel(UID);
    const stop = serveRefreshes(
      [
        {
          start(submit) {
            // Another desktop's transaction wins between the snapshot and the claim.
            return channel.start((job) => {
              fake.docs.set('refreshRequests/r1', { ...request(), status: 'running' });
              submit(job);
            });
          },
        },
      ],
      () => run
    );
    await settle();

    expect(run).not.toHaveBeenCalled();
    stop();
  });
});
