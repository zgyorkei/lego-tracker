import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The website's side of the refresh hand-off: it reads the desktop's heartbeat
// on demand and hands a request over only to a desktop seen lately. (The
// Electron desktop's own claim queue, firestoreChannel and serveRefreshes, were
// removed with the app, LT.FIRESTORE-QUOTA.FIX-9.) Firestore is an in-memory fake
// keyed by document path.
const fake = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
  listeners: [] as ((snap: unknown) => void)[],
  /** Every path a listener was opened on, and every document read once. */
  listened: [] as string[],
  readOnce: [] as string[],
  readFails: false,
}));

vi.mock('firebase/firestore', () => {
  const snapOf = (path: string) => ({
    id: path.split('/').pop(),
    data: () => fake.docs.get(path),
  });
  return {
    collection: (_db: unknown, ...path: string[]) => ({ path: path.join('/') }),
    doc: (_db: unknown, ...path: string[]) => ({ path: path.join('/') }),
    getDoc: vi.fn(async (ref: { path: string }) => {
      fake.readOnce.push(ref.path);
      if (fake.readFails) throw new Error('Missing or insufficient permissions');
      return snapOf(ref.path);
    }),
    query: (ref: { path: string }, ...constraints: unknown[]) => ({ ref, constraints }),
    where: (...args: unknown[]) => ({ where: args }),
    setDoc: vi.fn(async (ref: { path: string }, data: Record<string, unknown>) => {
      fake.docs.set(ref.path, data);
    }),
    updateDoc: vi.fn(async (ref: { path: string }, patch: Record<string, unknown>) => {
      fake.docs.set(ref.path, { ...fake.docs.get(ref.path), ...patch });
    }),
    deleteDoc: vi.fn(),
    onSnapshot: (q: { ref?: { path: string }; path?: string }, next: (snap: unknown) => void) => {
      const listenedPath = q.ref?.path ?? q.path ?? '';
      fake.listened.push(listenedPath);
      const emit = () =>
        next({
          docs: [...fake.docs.keys()]
            .filter((p) => p.startsWith(`${listenedPath}/`))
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

const { delegateWhenOnline, reportWhenOnline, watchDesktopSeen } =
  await import('./useDesktopWorker');

const UID = 'user-1';

// LT.FIRESTORE-QUOTA.FIX-3: the website reads the desktop's heartbeat on demand instead of listening to it.
describe('the website reads the desktop heartbeat on demand, with no listener', () => {
  const STATUS = `desktopStatus/${UID}`;
  const pageOf = (initial: boolean) => {
    let shown = initial;
    const listeners = new Set<(visible: boolean) => void>();
    return {
      page: {
        visible: () => shown,
        onChange(listener: (visible: boolean) => void) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
      set(visible: boolean) {
        shown = visible;
        [...listeners].forEach((l) => l(visible));
      },
    };
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-22T10:00:00.000Z'));
    fake.docs.clear();
    fake.listeners.length = 0;
    fake.listened.length = 0;
    fake.readOnce.length = 0;
    fake.readFails = false;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens no listener on desktopStatus: one plain read when the page is shown', async () => {
    fake.docs.set(STATUS, { lastSeenAt: '2026-12-22T09:59:00.000Z' });
    const onSeen = vi.fn();
    const reader = watchDesktopSeen(UID, onSeen, pageOf(true).page);
    await vi.advanceTimersByTimeAsync(0);

    expect(fake.listened).toEqual([]);
    expect(fake.readOnce).toEqual([STATUS]);
    expect(onSeen).toHaveBeenCalledWith('2026-12-22T09:59:00.000Z');
    reader.stop();
  });

  it('reads nothing while the page is hidden, and once when it is shown', async () => {
    fake.docs.set(STATUS, { lastSeenAt: '2026-12-22T09:59:00.000Z' });
    const p = pageOf(false);
    const reader = watchDesktopSeen(UID, vi.fn(), p.page);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(fake.readOnce).toEqual([]);

    p.set(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.readOnce).toEqual([STATUS]);
    reader.stop();
  });

  it('reads no more than once every 5 minutes while the page stays visible', async () => {
    fake.docs.set(STATUS, { lastSeenAt: '2026-12-22T09:59:00.000Z' });
    const reader = watchDesktopSeen(UID, vi.fn(), pageOf(true).page);
    await vi.advanceTimersByTimeAsync(60 * 60_000);

    // The first read and one every 5 minutes: 13 in an hour, not a read per 4-minute heartbeat (15; 30 at the old 2 minutes).
    expect(fake.readOnce).toHaveLength(13);
    expect(fake.listened).toEqual([]);
    reader.stop();
  });

  it('reads a heartbeat read right before a hand-off, and a document that is not there, as it is', async () => {
    const onSeen = vi.fn();
    const reader = watchDesktopSeen(UID, onSeen, pageOf(true).page);
    await vi.advanceTimersByTimeAsync(0);
    expect(onSeen).toHaveBeenLastCalledWith(null);

    fake.docs.set(STATUS, { lastSeenAt: '2026-12-22T10:00:00.000Z' });
    await vi.advanceTimersByTimeAsync(30_000);
    await expect(reader.readNow()).resolves.toBe('2026-12-22T10:00:00.000Z');
    expect(fake.readOnce).toEqual([STATUS, STATUS]);
    reader.stop();
  });

  it('reads a refused read (no rule, offline) as no desktop', async () => {
    fake.readFails = true;
    const onSeen = vi.fn();
    const reader = watchDesktopSeen(UID, onSeen, pageOf(true).page);
    await vi.advanceTimersByTimeAsync(0);

    expect(onSeen).toHaveBeenCalledWith(null);
    reader.stop();
  });

  it('reports why a heartbeat read failed, and clears it after a good read (LT.PHONE.LOOKUP-FEEDBACK)', async () => {
    fake.readFails = true;
    const onProblem = vi.fn();
    const reader = watchDesktopSeen(UID, vi.fn(), pageOf(true).page, onProblem);
    await vi.advanceTimersByTimeAsync(0);
    expect(onProblem).toHaveBeenLastCalledWith('Missing or insufficient permissions');

    fake.readFails = false;
    fake.docs.set(STATUS, { lastSeenAt: '2026-12-22T10:00:00.000Z' });
    await vi.advanceTimersByTimeAsync(30_000);
    await reader.readNow();
    expect(onProblem).toHaveBeenLastCalledWith(null);
    reader.stop();
  });

  it('keeps no desktop listener in the hook (the effect cannot run here, so the source is read)', () => {
    const source = readFileSync(new URL('./useDesktopWorker.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/\.watchDesktop\(/);
  });
});

describe('the hand-off reads the heartbeat first', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-22T10:00:00.000Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('hands the request over, with the heartbeat it read, when the desktop was seen lately', async () => {
    const seen = '2026-12-22T09:59:00.000Z';
    const readSeen = vi.fn(async () => seen);
    const hand = vi.fn(async () => 'done' as const);

    await expect(delegateWhenOnline(readSeen, hand)).resolves.toBe('done');
    expect(readSeen).toHaveBeenCalledTimes(1);
    expect(hand).toHaveBeenCalledWith(seen);
  });

  it('writes no request for a desktop not seen lately, and leaves it to the caller (Gemini)', async () => {
    const hand = vi.fn(async () => 'done' as const);

    await expect(delegateWhenOnline(async () => '2026-12-22T09:50:00.000Z', hand)).resolves.toBe(
      'unavailable'
    );
    await expect(delegateWhenOnline(async () => null, hand)).resolves.toBe('unavailable');
    expect(hand).not.toHaveBeenCalled();
  });

  it('passes the hand-off outcome through unchanged', async () => {
    const seen = '2026-12-22T09:59:30.000Z';
    await expect(
      delegateWhenOnline(
        async () => seen,
        async () => 'failed'
      )
    ).resolves.toBe('failed');
  });
});

// LT.PHONE.LOOKUP-FEEDBACK: the same check, with the reason kept.
describe('the hand-off with the reason kept', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-22T10:00:00.000Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('hands over to a PC seen lately and returns its report as it is', async () => {
    const seen = '2026-12-22T09:59:00.000Z';
    const hand = vi.fn(async () => ({ outcome: 'done', reason: 'done' }) as const);
    await expect(reportWhenOnline(async () => seen, hand)).resolves.toEqual({
      outcome: 'done',
      reason: 'done',
    });
    expect(hand).toHaveBeenCalledWith(seen);
  });

  it('says no-pc with the heartbeat it read, and writes nothing', async () => {
    const hand = vi.fn();
    const old = '2026-12-22T09:50:00.000Z';
    await expect(reportWhenOnline(async () => old, hand)).resolves.toEqual({
      outcome: 'unavailable',
      reason: 'no-pc',
      lastSeenAt: old,
    });
    await expect(reportWhenOnline(async () => null, hand)).resolves.toEqual({
      outcome: 'unavailable',
      reason: 'no-pc',
      lastSeenAt: null,
    });
    expect(hand).not.toHaveBeenCalled();
  });

  it('names the problem when the heartbeat could not be read, so "no PC" is not told as fact', async () => {
    await expect(
      reportWhenOnline(
        async () => null,
        vi.fn(),
        () => 'permission-denied'
      )
    ).resolves.toEqual({
      outcome: 'unavailable',
      reason: 'no-pc',
      lastSeenAt: null,
      error: 'permission-denied',
    });
  });

  it('gives the card the report, and Update All the outcome alone (the source is read)', () => {
    const source = readFileSync(new URL('./useDesktopWorker.ts', import.meta.url), 'utf8');
    expect(source).toMatch(/delegateReport,\r?\n\s*\};/);
    expect(source).toMatch(/\(await delegateReport\(kind, setIds\)\)\.outcome/);
  });
});
