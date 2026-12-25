import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DataError } from './types';
import type { PriceSource } from '../types';

// Firestore itself is replaced by recorders: these tests pin down what the
// backend asks Firestore for, which is what moving the code must not change.
const fs = vi.hoisted(() => ({
  onSnapshot: vi.fn(),
  addDoc: vi.fn(),
  updateDoc: vi.fn(),
  deleteDoc: vi.fn(),
  setDoc: vi.fn(),
  getDocs: vi.fn(),
  where: vi.fn((...args: unknown[]) => ({ where: args })),
}));

vi.mock('firebase/firestore', () => ({
  ...fs,
  collection: (_db: unknown, ...path: string[]) => ({ path: path.join('/') }),
  doc: (_db: unknown, ...path: string[]) => ({ path: path.join('/') }),
  query: (ref: unknown, ...constraints: unknown[]) => ({ ref, constraints }),
  orderBy: (...args: unknown[]) => ({ orderBy: args }),
  startAt: (...args: unknown[]) => ({ startAt: args }),
  serverTimestamp: () => 'SERVER_TIMESTAMP',
}));
vi.mock('../lib/firebase', () => ({ getDb: () => ({}) }));
const missingDb = vi.hoisted(() => ({
  listeners: [] as ((id: string, message: string) => void)[],
}));
vi.mock('../lib/firestoreLog', () => ({
  onMissingDatabase: (l: (id: string, message: string) => void) => {
    missingDb.listeners.push(l);
    return () => missingDb.listeners.splice(missingDb.listeners.indexOf(l), 1);
  },
}));

const { createFirestoreBackend } = await import('./firestoreBackend');
const { clearPriceHistoryCache } = await import('../lib/priceHistoryCache');

const denied = () => Object.assign(new Error('denied'), { code: 'permission-denied' });
const ACCESS = 'You do not have access to this data. Try signing out and back in.';

/** A history snapshot as the SDK gives it: `createdAt` is a Timestamp, `hasPendingWrites` per document. */
const historyDoc = (id: string, date: string, createdAtSeconds?: number, pending = false) => ({
  id,
  data: () => ({
    date,
    ...(createdAtSeconds === undefined
      ? {}
      : { createdAt: { seconds: createdAtSeconds, nanoseconds: 0 } }),
  }),
  metadata: { hasPendingWrites: pending },
});
const historySnapshot = (docs: ReturnType<typeof historyDoc>[], fromCache = false) => ({
  docs,
  metadata: { fromCache },
});

beforeEach(async () => {
  vi.clearAllMocks();
  fs.getDocs.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await clearPriceHistoryCache();
});

describe('createFirestoreBackend', () => {
  it("subscribes to the user's sets, newest first, with ISO dates", () => {
    const backend = createFirestoreBackend('uid-1');
    const onSets = vi.fn();
    backend.subscribeSets(onSets, vi.fn());

    const [q, next] = fs.onSnapshot.mock.calls[0];
    expect(q.ref.path).toBe('sets');
    expect(fs.where).toHaveBeenCalledWith('userId', '==', 'uid-1');
    expect(q.constraints).toContainEqual({ orderBy: ['createdAt', 'desc'] });

    const data = vi.fn(() => ({
      name: 'A',
      createdAt: { seconds: 1730000000, nanoseconds: 0 },
      updatedAt: { seconds: 1730000000, nanoseconds: 0 },
    }));
    next({ forEach: (cb: (d: unknown) => void) => cb({ id: 's1', data }) });
    expect(data).toHaveBeenCalledWith({ serverTimestamps: 'estimate' });
    expect(onSets).toHaveBeenCalledWith([
      {
        id: 's1',
        name: 'A',
        createdAt: '2024-10-27T03:33:20.000Z',
        updatedAt: '2024-10-27T03:33:20.000Z',
      },
    ]);
  });

  it('reports a failed subscription as a DataError with the UI message', () => {
    const onError = vi.fn();
    createFirestoreBackend('uid-1').subscribeSets(vi.fn(), onError);
    fs.onSnapshot.mock.calls[0][2](denied());
    const err = onError.mock.calls[0][0];
    expect(err).toBeInstanceOf(DataError);
    expect(err.message).toBe(ACCESS);
  });

  it('reports a missing database once, instead of showing its empty cache as no sets', () => {
    missingDb.listeners.length = 0;
    fs.onSnapshot.mockReturnValueOnce(() => {});
    const onSets = vi.fn();
    const onError = vi.fn();
    const unsubscribe = createFirestoreBackend('uid-1').subscribeSets(onSets, onError);
    const next = fs.onSnapshot.mock.calls[0][1];
    const snapshot = (fromCache: boolean) => ({ forEach: () => {}, metadata: { fromCache } });

    for (const l of [...missingDb.listeners]) l('typo', 'warning');
    for (const l of [...missingDb.listeners]) l('typo', 'warning');
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0]).toMatchObject({
      name: 'DataError',
      code: 'not-found',
      message: expect.stringContaining('"typo" was not found'),
    });
    next(snapshot(true));
    expect(onSets).not.toHaveBeenCalled();
    // The server answered after all: back to normal.
    next(snapshot(false));
    expect(onSets).toHaveBeenCalledWith([]);

    unsubscribe();
    expect(missingDb.listeners).toHaveLength(0);
  });

  it('writes sets with the uid and server timestamps', async () => {
    const backend = createFirestoreBackend('uid-1');
    await backend.addSet({ setNumber: '10333' });
    expect(fs.addDoc).toHaveBeenCalledWith(
      { path: 'sets' },
      {
        setNumber: '10333',
        userId: 'uid-1',
        addedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
        createdAt: 'SERVER_TIMESTAMP',
        updatedAt: 'SERVER_TIMESTAMP',
      }
    );
    // An upload keeps the date the set was added.
    await backend.addSet({ setNumber: '10334', addedAt: '2025-05-05T00:00:00.000Z' });
    expect(fs.addDoc.mock.calls[1][1].addedAt).toBe('2025-05-05T00:00:00.000Z');
    await backend.updateSet('s1', { name: 'B' });
    expect(fs.updateDoc).toHaveBeenCalledWith(
      { path: 'sets/s1' },
      { name: 'B', updatedAt: 'SERVER_TIMESTAMP' }
    );
    await backend.deleteSet('s1');
    expect(fs.deleteDoc).toHaveBeenCalledWith({ path: 'sets/s1' });
  });

  it('turns a failed write into a DataError', async () => {
    fs.updateDoc.mockRejectedValueOnce(denied());
    await expect(createFirestoreBackend('uid-1').updateSet('s1', {})).rejects.toMatchObject({
      name: 'DataError',
      message: ACCESS,
      code: 'permission-denied',
    });
  });

  it('appends and reads price history, oldest first', async () => {
    const backend = createFirestoreBackend('uid-1');
    await backend.addPriceHistory('s1', { date: '2026-01-01', exchangeRate: 400 });
    expect(fs.addDoc).toHaveBeenCalledWith(
      { path: 'sets/s1/priceHistory' },
      { date: '2026-01-01', exchangeRate: 400, createdAt: 'SERVER_TIMESTAMP' }
    );

    fs.getDocs.mockResolvedValueOnce(historySnapshot([historyDoc('h1', '2026-01-01', 1730000000)]));
    expect(await backend.getPriceHistory('s1')).toEqual([
      { id: 'h1', date: '2026-01-01', createdAt: '2024-10-27T03:33:20.000Z' },
    ]);
    expect(fs.getDocs.mock.calls[0][0].ref.path).toBe('sets/s1/priceHistory');
    expect(fs.getDocs.mock.calls[0][0].constraints).toEqual([{ orderBy: ['date', 'asc'] }]);
  });

  describe('price history cache', () => {
    const first = historyDoc('h1', '2026-12-01', 1_700_000_000);
    const second = historyDoc('h2', '2026-12-02', 1_700_086_400);
    const third = historyDoc('h3', '2026-12-03', 1_700_172_800);

    it('reads only the rows created after the newest cached one the second time', async () => {
      const backend = createFirestoreBackend('uid-1');
      fs.getDocs.mockResolvedValueOnce(historySnapshot([first, second]));
      expect((await backend.getPriceHistory('s1')).map((r) => r.id)).toEqual(['h1', 'h2']);

      // The second open: the server returns the newest cached row again (the
      // cursor is inclusive) and the one created since.
      fs.getDocs.mockResolvedValueOnce(historySnapshot([second, third]));
      const rows = await backend.getPriceHistory('s1');

      expect(rows.map((r) => r.id)).toEqual(['h1', 'h2', 'h3']);
      expect(fs.getDocs).toHaveBeenCalledTimes(2);
      const q = fs.getDocs.mock.calls[1][0];
      expect(q.ref.path).toBe('sets/s1/priceHistory');
      expect(q.constraints).toEqual([
        { orderBy: ['createdAt', 'asc'] },
        // The newest cached row's createdAt (h2's), as a Date.
        { startAt: [new Date(1_700_086_400 * 1000)] },
      ]);
    });

    it('reads again from the same cursor while nothing new arrives', async () => {
      const backend = createFirestoreBackend('uid-1');
      fs.getDocs.mockResolvedValueOnce(historySnapshot([first, second]));
      await backend.getPriceHistory('s1');
      fs.getDocs.mockResolvedValue(historySnapshot([second]));
      await backend.getPriceHistory('s1');
      await backend.getPriceHistory('s1');

      const cursors = fs.getDocs.mock.calls.slice(1).map((c) => c[0].constraints[1]);
      expect(cursors).toEqual([cursors[0], cursors[0]]);
      expect(cursors[0].startAt[0]).toEqual(new Date(1_700_086_400 * 1000));
    });

    it('keeps one set apart from another', async () => {
      const backend = createFirestoreBackend('uid-1');
      fs.getDocs.mockResolvedValue(historySnapshot([first]));
      await backend.getPriceHistory('s1');
      await backend.getPriceHistory('s2');

      expect(fs.getDocs.mock.calls.map((c) => c[0].constraints)).toEqual([
        [{ orderBy: ['date', 'asc'] }],
        [{ orderBy: ['date', 'asc'] }],
      ]);
    });

    it('does not give a new account the previous account’s rows', async () => {
      fs.getDocs.mockResolvedValueOnce(historySnapshot([first, second]));
      await createFirestoreBackend('uid-1').getPriceHistory('s1');

      // Same browser, same set id, another account (the sign-out clear did not run).
      fs.getDocs.mockResolvedValueOnce(historySnapshot([third]));
      const rows = await createFirestoreBackend('uid-2').getPriceHistory('s1');

      expect(rows.map((r) => r.id)).toEqual(['h3']);
      expect(fs.getDocs.mock.calls[1][0].constraints).toEqual([{ orderBy: ['date', 'asc'] }]);
    });

    it('reads everything again after the copy is cleared (sign-out)', async () => {
      const backend = createFirestoreBackend('uid-1');
      fs.getDocs.mockResolvedValueOnce(historySnapshot([first, second]));
      await backend.getPriceHistory('s1');

      await clearPriceHistoryCache();
      fs.getDocs.mockResolvedValueOnce(historySnapshot([first, second]));
      await backend.getPriceHistory('s1');

      expect(fs.getDocs.mock.calls[1][0].constraints).toEqual([{ orderBy: ['date', 'asc'] }]);
    });

    it('does not remember rows the SDK served from its offline copy or a write not yet sent', async () => {
      const backend = createFirestoreBackend('uid-1');
      const waiting = historyDoc('h9', '2026-12-04', undefined, true);
      fs.getDocs.mockResolvedValueOnce(historySnapshot([first, waiting]));
      expect((await backend.getPriceHistory('s1')).map((r) => r.id)).toEqual(['h1', 'h9']);

      // The cursor comes from h1 alone, and h9 is not in the copy.
      fs.getDocs.mockResolvedValueOnce(historySnapshot([first, second], true));
      expect((await backend.getPriceHistory('s1')).map((r) => r.id)).toEqual(['h1', 'h2']);
      expect(fs.getDocs.mock.calls[1][0].constraints[1].startAt[0]).toEqual(
        new Date(1_700_000_000 * 1000)
      );

      // The offline answer was not kept, so the cursor is still h1's.
      fs.getDocs.mockResolvedValueOnce(historySnapshot([first, second]));
      await backend.getPriceHistory('s1');
      expect(fs.getDocs.mock.calls[2][0].constraints[1].startAt[0]).toEqual(
        new Date(1_700_000_000 * 1000)
      );
    });

    it('turns a failed incremental read into a DataError and keeps the copy', async () => {
      const backend = createFirestoreBackend('uid-1');
      fs.getDocs.mockResolvedValueOnce(historySnapshot([first]));
      await backend.getPriceHistory('s1');

      fs.getDocs.mockRejectedValueOnce(denied());
      await expect(backend.getPriceHistory('s1')).rejects.toMatchObject({
        name: 'DataError',
        message: ACCESS,
      });
      fs.getDocs.mockResolvedValueOnce(historySnapshot([first, second]));
      expect((await backend.getPriceHistory('s1')).map((r) => r.id)).toEqual(['h1', 'h2']);
      expect(fs.getDocs.mock.calls[2][0].constraints[0]).toEqual({ orderBy: ['createdAt', 'asc'] });
    });
  });

  it('reads the stored price sources, null when none, with fromCache passed on', () => {
    const onSources = vi.fn();
    createFirestoreBackend('uid-1').subscribePriceSources(onSources, vi.fn());
    const [ref, next] = fs.onSnapshot.mock.calls[0];
    expect(ref.path).toBe('userSettings/uid-1');

    next({ data: () => undefined, metadata: { fromCache: true } });
    next({ data: () => ({ priceSources: [] }), metadata: { fromCache: false } });
    next({ data: () => ({ priceSources: [{ id: 'x' }] }), metadata: { fromCache: false } });
    expect(onSources.mock.calls).toEqual([
      [null, true],
      [null, false],
      [[{ id: 'x' }], false],
    ]);
  });

  it('saves price sources in their stored form', async () => {
    const source: PriceSource = {
      id: 'shop',
      name: 'Shop',
      urlTemplate: 'https://shop.example/?q={set}',
      currency: 'HUF',
      color: '#000000',
    };
    await createFirestoreBackend('uid-1').savePriceSources([source]);
    const [ref, body] = fs.setDoc.mock.calls[0];
    expect(ref.path).toBe('userSettings/uid-1');
    expect(body.priceSources).toHaveLength(1);
    expect(body.priceSources[0]).toMatchObject({ id: 'shop' });
    expect(typeof body.updatedAt).toBe('string');
    // A merge, so the global deal percentage in the same document survives.
    expect(fs.setDoc.mock.calls[0][2]).toEqual({ merge: true });
  });

  it('reads the global deal percentage from the settings document, null when none or invalid', () => {
    const onThreshold = vi.fn();
    createFirestoreBackend('uid-1').subscribeDealThreshold!(onThreshold, vi.fn());
    const [ref, next] = fs.onSnapshot.mock.calls[0];
    expect(ref.path).toBe('userSettings/uid-1');
    next({ data: () => undefined, metadata: { fromCache: true } });
    next({ data: () => ({ priceSources: [], dealThreshold: 25 }), metadata: { fromCache: false } });
    next({ data: () => ({ dealThreshold: 0 }), metadata: { fromCache: false } });
    expect(onThreshold.mock.calls).toEqual([[null], [25], [null]]);
  });

  it('saves the global deal percentage alone, merged, as a whole number from 1 to 90', async () => {
    await createFirestoreBackend('uid-1').saveDealThreshold!(120.4);
    const [ref, body, options] = fs.setDoc.mock.calls[0];
    expect(ref.path).toBe('userSettings/uid-1');
    expect(Object.keys(body).sort()).toEqual(['dealThreshold', 'updatedAt']);
    expect(body.dealThreshold).toBe(90);
    expect(options).toEqual({ merge: true });
  });
});
